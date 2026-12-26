/**
 * Prepare an application's form before the click (`prepare.application`): read the form schema, look the form up in the
 * recipe cache, build the answer plan (profile slots, answer bank, at most one small and one large model call), store
 * the answers on the application and the classifications in the cache. Required questions nobody can answer come back as
 * pending, so the person answers them (batched with every other pending question) before the click, not after.
 */
import { fieldAnswerKey, planForm, type FormPlan, type Slot } from "@norinote/answers";
import { evidenceState, applications, companies, eq, jobs, type Db } from "@norinote/db";
import { isHandedIn } from "@norinote/ingest";
import type { PendingQuestion } from "@norinote/shared";
import { detectDriver, driverForPosting } from "./drivers/index.js";
import type { Driver } from "./types.js";
import { stagehandEnabled } from "./browser-router.js";
import { robotsAllowsUrl } from "./careers.js";
import { isManagedForm, managedNames, NOT_YET_REASON } from "./drivers/managed.js";
import { discoverFields, manualUploadReason, PREFERRED_FORM_SELECTORS } from "./form.js";
import type { BrowserPool } from "./pool.js";
import type { DraftedAnswer } from "./receipt.js";
import { answerNotes, keptDrafts, preparedQuestions, type AnswerNote } from "./review.js";
import { isStaleRecipe, labelKey, loadRecipe, RECIPE_CLASSIFIER_VERSION, saveRecipe, touchRecipe, type RecipeField } from "./recipes.js";
import { fetchGreenhouseSchema, formFingerprint, greenhouseFormIsOffsite, parseJobUrl, schemaFieldsFromDom, type AtsName, type FormSchema } from "./schema.js";
import { loadApplication, logEvent, saveAnswers } from "./store.js";

export type PrepareFormDeps = {
  /** Warm browser pool, for forms read from the page (Lever, Ashby, Greenhouse when its API fails). */
  pool?: BrowserPool;
  fetch?: typeof fetch;
  /** No model calls (tests, budget exhausted). */
  noModel?: boolean;
};

export type PrepareFormResult = {
  outcome: "prepared" | "needs_user" | "failed";
  reason?: string;
  pending: PendingQuestion[];
  schema?: FormSchema;
  plan?: FormPlan;
  fingerprint?: string;
  recipeHit?: boolean;
  timings: Record<string, number>;
};


/** Read a form from the page without filling anything. */
export async function readFormFromPage(pool: BrowserPool, url: string, label: string, enrich?: Driver["enrich"]): Promise<ReturnType<typeof schemaFieldsFromDom>> {
  const run = await pool.run(`read-${label}`, async (page) => {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.locator("input:not([type=hidden]), textarea").first().waitFor({ state: "attached", timeout: 15_000 }).catch(() => {});
    const deny = page.getByRole("button", { name: /^(deny|decline|reject( all)?)$/i }).first();
    if (await deny.isVisible().catch(() => false)) await deny.click({ timeout: 2000 }).catch(() => {});
    const preferred = [".ashby-application-form-container", ...PREFERRED_FORM_SELECTORS, "form.application--form"];
    const fields = await discoverFields(page, preferred, { comboOptions: true });
    return enrich ? enrich(page, fields) : fields;
  }, { timeoutMs: 60_000 });
  return schemaFieldsFromDom(run.value);
}

/**
 * Read the schema for an apply URL: Greenhouse's public API, else the page itself. Null when no form could be read.
 * `board` names the Greenhouse posting when the URL cannot: a job listed under the company's own address. The page behind
 * such an address is the company's, not a form, so it is never read here.
 */
export async function loadFormSchema(applyUrl: string, deps: PrepareFormDeps, atsType?: string, board?: { token: string; jobId: string } | null): Promise<FormSchema | null> {
  if (board) {
    const api = await fetchGreenhouseSchema(board.token, board.jobId, deps.fetch ? { fetch: deps.fetch } : {}).catch(() => null);
    return api?.fields.length ? api : null;
  }
  const parsed = parseJobUrl(applyUrl);
  // A careers-site posting sits on the company's own domain, where no URL driver matches: its stored ATS picks it.
  const driver = detectDriver(applyUrl) ?? (atsType === "careers-site" ? driverForPosting(applyUrl, atsType) : null);
  if (parsed?.ats === "greenhouse" && parsed.token) {
    const api = await fetchGreenhouseSchema(parsed.token, parsed.jobId, deps.fetch ? { fetch: deps.fetch } : {}).catch(() => null);
    if (api && api.fields.length) return api;
  }
  if (!deps.pool || !driver) return null;
  // A form that cannot be read before the click (no public schema): filled page by page at apply time.
  if (driver.readable === false) return null;
  const formUrl = driver.formUrl(applyUrl) ?? applyUrl;
  // A careers-site form sits on the company's own domain: robots.txt gates the read as it gates the walk.
  if (driver.name === "careers-site" && !(await robotsAllowsUrl(formUrl))) return null;
  // A driver that reads its own form (Rippling's form sits behind its Apply button) replaces the shared reader.
  const fields = driver.readForm
    ? schemaFieldsFromDom(await (await deps.pool.run(`read-${parsed?.ats ?? "form"}`, (page) => driver.readForm!(page, formUrl), { timeoutMs: 60_000 })).value)
    : await readFormFromPage(deps.pool, formUrl, parsed?.ats ?? "form", driver.enrich);
  if (!fields.length) return null;
  // A careers-site form is its own system: the recipe is keyed by the company's host, like every page-read form.
  const ats: AtsName = driver.name === "careers-site" ? "careers-site" : parsed?.ats ?? "unknown";
  return { ats, companyToken: parsed?.token ?? new URL(applyUrl).hostname, jobId: parsed?.jobId ?? "", formUrl, source: "dom", fields };
}

/**
 * Why Nori will not fill this form at all, decided from the apply URL alone: a job system it does not send through yet,
 * or a form with no driver. Null when the form is one Nori fills. `createPreparer` asks before it tailors, so a resume is
 * not tailored for a job Nori will only ever hand to the person. Workday, Workable and Rippling are fillable: Workday
 * parks at the employer sign-in for Finish, then fills the wizard from the prepared plan.
 */
export function applyYourselfReason(applyUrl: string, atsType?: string | null): string | null {
  // A job whose stored ATS Nori fills is fillable even when its address is the company's own page: the driver follows
  // that page to the form (an Ashby posting on a company careers site, an embedded Ashby form).
  const driver = driverForPosting(applyUrl, atsType);
  if (stagehandEnabled(applyUrl)) return null;
  if (driver && isManagedForm(driver.name)) {
    return NOT_YET_REASON(managedNames[driver.name]);
  }
  if (!driver) return "This form type is not supported yet: open the posting and apply yourself.";
  return null;
}

export async function prepareForm(db: Db, applicationId: string, deps: PrepareFormDeps = {}): Promise<PrepareFormResult> {
  const t0 = Date.now();
  const timings: Record<string, number> = {};
  const row = await loadApplication(db, applicationId);
  if (!row) return { outcome: "failed", reason: "application not found", pending: [], timings };
  const [job] = await db.select({ applyUrl: jobs.applyUrl, atsType: jobs.atsType, externalId: jobs.externalId, company: companies.name, boardAts: companies.atsType, boardToken: companies.atsToken }).from(jobs).innerJoin(companies, eq(companies.id, jobs.companyId)).where(eq(jobs.id, row.jobId)).limit(1);
  if (!job) return { outcome: "failed", reason: "job not found", pending: [], timings };

  const unsupported = applyYourselfReason(job.applyUrl, job.atsType);
  if (unsupported) return { outcome: "needs_user", reason: unsupported, pending: [], timings };

  // A Greenhouse job kept on the company's own site, by its address or because the hosted page sends people there. The
  // questions are still in Greenhouse's public feed, so they are asked now, all at once. What the page turns out to hold
  // (an embedded Greenhouse form, another system, a bot check) is known only at the click, where anything new is asked.
  const gh = parseJobUrl(job.applyUrl);
  let board: { token: string; jobId: string } | null = null;
  if (gh?.ats === "greenhouse" && gh.jobId) {
    if (!gh.token) board = job.boardAts === "greenhouse" && job.boardToken ? { token: job.boardToken, jobId: gh.jobId } : null;
    else if ((await greenhouseFormIsOffsite(gh.token, gh.jobId, deps.fetch ? { fetch: deps.fetch } : {})) === true) board = { token: gh.token, jobId: gh.jobId };
    if (board) await logEvent(db, applicationId, "prepare_form", "The form is on the company's own careers site; Nori follows the posting there at the click", { level: "warn" });
  }

  let schema: FormSchema | null = null;
  try {
    if (!isHandedIn(job.externalId)) schema = await loadFormSchema(job.applyUrl, deps, job.atsType, board);
  } catch (err) {
    await logEvent(db, applicationId, "prepare_form_warn", `Could not read the form ahead of time: ${err instanceof Error ? err.message : String(err)}`, { level: "warn" });
  }
  timings.schemaMs = Date.now() - t0;
  if (!schema) {
    // The form is read again at the click; prepared answers for the standard questions still apply.
    await logEvent(db, applicationId, "prepare_form", "Form schema not available ahead of time; it will be read at the click", { level: "warn", data: { timings } });
    return { outcome: "prepared", pending: [], timings };
  }

  const manual = manualUploadReason(schema.fields);
  // The person adds that file on the form, in their own Chrome; everything else is ready for it.
  if (manual) await logEvent(db, applicationId, "prepare_form", manual, { level: "warn" });

  const fingerprint = formFingerprint(schema.ats, schema.companyToken, schema.fields);
  const recipe = await loadRecipe(db, fingerprint);
  const recipeStale = recipe ? isStaleRecipe(recipe) : false;
  // Keyed by label and type: two fields may share a label ("Phone" and the SMS consent under it).
  // Stale fields (older classifierVersion) are re-classified instead of trusting an outdated slot hint.
  const hints = new Map<string, Slot>(
    (recipe?.fields ?? [])
      .filter((f) => (f.classifierVersion ?? 1) >= RECIPE_CLASSIFIER_VERSION)
      .map((f) => [`${f.labelKey}|${f.type}`, f.slot]),
  );
  const { version } = await evidenceState(db, row.userId);
  const plan = await planForm(db, {
    userId: row.userId, jobId: row.jobId, explicit: row.answers, noModel: deps.noModel,
    fields: schema.fields.map((f) => ({ ...f, slotHint: hints.get(`${labelKey(f.label)}|${f.type}`) ?? null })),
  });
  timings.planMs = plan.timings.totalMs ?? 0;

  // Answers keyed field:<key>; the person's own answers already on the application always win.
  const fresh: Record<string, string> = {};
  // Do not copy voluntary profile disclosures onto an application that may be sent much later.
  for (const entry of plan.entries) {
    const key = fieldAnswerKey(entry.key);
    if (entry.source !== "eeo" && row.answers[key] === undefined && plan.answers[key] !== undefined) fresh[key] = plan.answers[key];
  }


  const fields: RecipeField[] = schema.fields.map((f) => ({
    labelKey: labelKey(f.label), label: f.label, type: f.type,
    slot: (plan.learned[labelKey(f.label)] ?? plan.entries.find((e) => e.key === f.key)?.slot ?? "custom") as Slot,
    classifierVersion: RECIPE_CLASSIFIER_VERSION,
  }));
  const recipeHit = !!recipe && !recipeStale;
  if (recipeHit) await touchRecipe(db, fingerprint);
  if (!recipe || recipeStale || fields.some((f) => !hints.has(`${f.labelKey}|${f.type}`))) {
    await saveRecipe(db, { fingerprint, ats: schema.ats, companyToken: schema.companyToken, fields });
  }

  const counts = { fields: plan.entries.length, ready: plan.entries.filter((e) => e.status === "ready").length, pending: plan.pending.length, skipped: plan.entries.filter((e) => e.status === "skip").length };
  const sources: Record<string, number> = {};
  for (const e of plan.entries) if (e.source) sources[e.source] = (sources[e.source] ?? 0) + 1;
  timings.totalMs = Date.now() - t0;
  // Every sentence Nori wrote (group "drafted"), marked "Nori wrote this" on the receipt. A draft from an earlier preparation
  // comes back as an answer on the application; it stays marked while the form still gets the same text.
  await db.transaction(async (tx) => {
    await evidenceState(tx, row.userId, version);
    if (Object.keys(fresh).length) await saveAnswers(tx, applicationId, fresh, { learn: false });
    const latest = await loadApplication(tx, applicationId);
    const before = latest?.receipt?.prepared as { drafted?: DraftedAnswer[]; notes?: Record<string, AnswerNote> } | undefined;
    const earlier = keptDrafts(before?.drafted, row.answers);
    const drafted: DraftedAnswer[] = [...earlier, ...plan.entries.filter((e) => e.group === "drafted" && e.value !== undefined && !earlier.some((d) => d.key === e.key)).map((e) => ({ key: e.key, label: e.label, value: e.value! }))];
    const prepared = { fingerprint, ats: schema.ats, schemaSource: schema.source, recipeHit, ...counts, sources, usage: plan.usage, timings, drafted, ...(plan.noAi ? { noAi: true } : {}), at: new Date().toISOString() };
    const questions = preparedQuestions(schema.fields, plan);
    await tx.update(applications).set({ receipt: { ...(latest?.receipt ?? {}), prepared: { ...prepared, questions, notes: answerNotes(plan, before?.notes) } }, updatedAt: new Date() }).where(eq(applications.id, applicationId));
    await logEvent(tx, applicationId, "prepare_form", `Form read (${schema.source}${recipeHit ? ", recipe hit" : recipeStale ? ", recipe refreshed" : ""}): ${counts.ready} of ${counts.fields} fields ready, ${counts.pending} pending`, { data: prepared });
  });

  if (plan.pending.length) {
    const n = plan.pending.length;
    return { outcome: "needs_user", reason: `The form asks ${n} question${n === 1 ? "" : "s"} only you can answer.`, pending: plan.pending, schema, plan, fingerprint, recipeHit, timings };
  }
  return { outcome: "prepared", pending: [], schema, plan, fingerprint, recipeHit, timings };
}
