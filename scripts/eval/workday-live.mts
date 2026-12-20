/**
 * Workday readiness: dry-fill fresh public Workday postings with the fictional applicant and measure what Nori can do.
 * Prepare and fill run for real; the run stops before submit: ALLOW_REAL_SUBMIT is forced off, dryRun is true, and
 * submit is never called.
 *
 * Workday needs an account per employer, and the benchmark never creates one, so the wall is the expected stopping point: the
 * first measurement is how many postings reach the application flow and park as one step left (kind `account`) instead of
 * dead-ending. What the wizard would then ask is measured without an account: the posting's public questionnaire API and
 * the progress bar's step names are read in the same browser, and every question is classified the way the planner
 * classifies it, so the numbers separate "the plan answers it" from "only the person can".
 *
 *   npx tsx scripts/eval/workday-live.mts --targets <targets.json> [--limit 20] [--json <out.json>]
 *
 * targets.json: [{ company, tenant, wd, site, id, title, location, url }], from scripts/eval/workday-targets.mts.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Page } from "playwright";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applications, companies, connect, eq, jobs, loadDotEnv, migrate, resumes, type Db } from "@norinote/db";
import { createApplication, createBrowserPool, prepareForm, submitAllowed, workdayDriver, workdaySite, readWorkdayStep, type BrowserPool, type DriverContext, type FillResult } from "@norinote/apply";
import { browserTier, runBrowser } from "../../packages/apply/src/browser-router.js";
import { measureTransfer, readiness } from "./lib/workday.js";
import { classifySlot, EEO_SLOTS, LEGAL_SLOTS, type SlotField } from "@norinote/answers";
import { htmlToText } from "@norinote/ingest";
import { seedApplicant, APPLICANT_PROFILE } from "./lib/applicant.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
loadDotEnv(path.join(root, ".env"));
delete process.env.ALLOW_REAL_SUBMIT;
process.env.AI_DAILY_TOKEN_BUDGET = "0";
const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const targetsFile = opt("targets");
if (!targetsFile) { console.error("Pass --targets <targets.json>"); process.exit(2); }
const outJson = path.resolve(opt("json", "scripts/eval/results/workday-live-run1.json")!);
const onlyIds = opt("ids")?.split(",");

type Target = { company: string; tenant: string; wd: string; site: string; id: string; title: string; location: string; url: string };
const limit = Number(opt("limit", "20"));
if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw new Error("Choose --limit 1–20");
const targets: Target[] = [];
const seen = new Set<string>();
for (const t of JSON.parse(readFileSync(targetsFile, "utf8")) as Target[]) {
  if (onlyIds && !onlyIds.includes(t.id)) continue;
  const url = new URL(t.url);
  const site = workdaySite(t.url);
  if (!site || site.tenant !== t.tenant || url.protocol !== "https:" || url.username || url.password || url.port) {
    throw new Error("Expected an HTTPS Workday posting for the named tenant");
  }
  if (seen.has(site.tenant)) continue;
  seen.add(site.tenant);
  targets.push(t);
  if (targets.length === limit) break;
}
if (!targets.length) throw new Error("No matching tenants");
const tier = browserTier("workday");
console.log(`Workday dry run: ${targets.length} tenants, ${tier}`);

/** Slots the fictional applicant's profile answers without help (contact, links, address, work authorisation, salary, EEO). */
const PROFILE_SLOTS = new Set(["first_name", "last_name", "full_name", "email", "phone", "phone_country", "linkedin", "github", "website",
  "location", "city", "state", "country", "zip", "address", "resume", "current_company", "current_title", "school", "degree", "discipline",
  "work_auth", "sponsorship", "salary", "relocation", "start_date", "eeo_gender", "eeo_race", "eeo_hispanic", "eeo_veteran", "eeo_disability"]);

type Question = { id: string; label: string; type: string; required: boolean; options: string[] };
type Reading = { steps: { index: number; total: number; name: string }; questions: Question[]; wall: string | null };

/** Workday's question types as the planner's field types. */
function fieldType(type: string): SlotField["type"] {
  const t = type.toLowerCase();
  if (/textarea|text question|essay/.test(t)) return "textarea";
  if (/multi|check/.test(t)) return "multiselect";
  if (/single|select|radio/.test(t)) return "select";
  if (/date/.test(t)) return "date";
  if (/number/.test(t)) return "number";
  return "text";
}

/** The posting's own questions, from the public questionnaire API, read in the browser the same way the driver reads pages. */
async function readQuestions(page: Page, slug: string, tenant: string, site: string): Promise<Question[]> {
  const url = `https://${new URL(page.url()).hostname}/wday/cxs/${tenant}/${site}/job/${slug}`;
  const id = await page.evaluate(async (u) => {
    const r = await fetch(u, { headers: { accept: "application/json" } });
    if (!r.ok) return null;
    const j = await r.json() as { jobPostingInfo?: { questionnaireId?: string }; questionnaireId?: string };
    return j?.jobPostingInfo?.questionnaireId ?? j?.questionnaireId ?? null;
  }, url).catch(() => null);
  if (!id) return [];
  const raw = await page.evaluate(async (u) => {
    const r = await fetch(u, { headers: { accept: "application/json" } });
    return r.ok ? await r.json() as { questions?: unknown[] } : null;
  }, `https://${new URL(page.url()).hostname}/wday/calypso/cxs/common/${tenant}/questionnaire/${id}`).catch(() => null);
  const questions = (raw?.questions ?? []) as { id?: string; body?: string; required?: boolean; type?: { descriptor?: string }; possibleAnswers?: { answerText?: string }[] }[];
  return questions.filter((q) => q.id).map((q) => ({
    id: `primaryQuestionnaire--${q.id}`,
    label: htmlToText(q.body ?? "").replace(/\s+/g, " ").trim(),
    type: q.type?.descriptor ?? "Text",
    required: q.required !== false,
    options: (q.possibleAnswers ?? []).map((a) => (a.answerText ?? "").trim()).filter(Boolean),
  }));
}

async function ensureJob(db: Db, t: Target): Promise<string> {
  const [co] = await db.insert(companies).values({ atsType: "workday", atsToken: `${t.tenant}|${t.wd}|${t.site}`, name: t.company })
    .onConflictDoUpdate({ target: [companies.atsType, companies.atsToken], set: { name: t.company } }).returning();
  const [job] = await db.insert(jobs).values({ companyId: co!.id, atsType: "workday", externalId: `${t.tenant}|${t.id}`, title: t.title, applyUrl: t.url, dedupeKey: `workday-live|${t.tenant}|${t.id}`, descriptionText: `${t.title} at ${t.company}.` })
    .onConflictDoUpdate({ target: [jobs.atsType, jobs.externalId], set: { applyUrl: t.url } }).returning();
  return job!.id;
}

async function main() {
  const handle = await connect({ pgliteDir: path.join(os.tmpdir(), `norinote-workday-live-${Date.now()}`) });
  await migrate(handle);
  const db = handle.db;
  const { userId, resumePath } = await seedApplicant(db);
  const pool = createBrowserPool({ size: 1, artifactsDir: path.join(os.tmpdir(), "norinote-workday-live-artifacts"), spareContexts: 1 });

  const results = [];
  try {
    for (const t of targets) {
      const jobId = await ensureJob(db, t);
      const app = await createApplication(db, userId, jobId);
      const appId = app.application!.id;
      const [resume] = await db.insert(resumes).values({ applicationId: appId, content: {}, pdfPath: resumePath }).returning();
      await db.update(applications).set({ status: "preparing", resumeId: resume!.id, receipt: null, answers: {}, pendingQuestions: [] }).where(eq(applications.id, appId));

      let prep: Awaited<ReturnType<typeof prepareForm>> | null = null;
      const events: { step: string; message: string; data?: Record<string, unknown> }[] = [];
      const reading: Reading = { steps: { index: 0, total: 0, name: "" }, questions: [], wall: null };
      let fill: FillResult;
      let proxyMB: number | null = null;
      try {
        const run = await runBrowser(pool, "workday", `workday-${t.tenant}`, async (page, handle) => {
          const finish = measureTransfer(page);
          // Reuse the routed page for the public questionnaire instead of launching a second browser.
          const scoped: BrowserPool = {
            ...pool, run: async (_label, read) => ({ value: await read(page, handle), artifacts: {} }),
          };
          const prepared = await prepareForm(db, appId, { pool: scoped, noModel: true }).catch(() => null);
          const [row] = await db.select().from(applications).where(eq(applications.id, appId));
          const ctx: DriverContext = {
            applicationId: appId, applyUrl: t.url, profile: APPLICANT_PROFILE, resumePdfPath: resumePath, answers: row?.answers ?? {}, dryRun: true,
            onEvent: (step, message, data) => { events.push({ step, message, data }); },
            recordSubmitClick: async () => { throw new Error("live dry runs never submit"); },
          };
          if (submitAllowed(ctx)) throw new Error("refusing: submit would be allowed");
          const f = await workdayDriver.fill(page, ctx);
          reading.steps = await readWorkdayStep(page);
          reading.wall = f.needsUser?.kind ?? null;
          const site = workdaySite(t.url);
          // The questionnaire API takes the posting's path after "job/".
          if (site) reading.questions = await readQuestions(page, site.jobPath.replace(/^job\//, ""), site.tenant, site.site);
          return { fill: f, prep: prepared, proxyMB: await finish() };
        }, { timeoutMs: 120_000 });
        ({ fill, prep, proxyMB } = run.value);
      } catch (err) {
        fill = { status: "failed", formUrl: null, fields: [], files: [], pending: [], error: String(err).slice(0, 300), durationMs: 0 };
      }

      const wizardReached = events.some((e) => e.step === "workday_step");
      const botCheck = fill.needsUser?.kind === "captcha" || fill.needsUser?.kind === "blocked";
      const parked = fill.needsUser?.kind === "account";
      const reachable = parked || wizardReached;
      const required = reading.questions.filter((q) => q.required);
      const classified = required.map((q) => ({
        ...q,
        slot: classifySlot({ key: q.id, label: q.label, type: fieldType(q.type), required: q.required, options: q.options }),
      }));
      const answered = classified.filter((q) => PROFILE_SLOTS.has(q.slot));
      // The rest: legal, EEO and the person's own facts, which the planner never drafts (docs/applying.md).
      const legal = classified.filter((q) => !PROFILE_SLOTS.has(q.slot));
      void LEGAL_SLOTS; void EEO_SLOTS;
      const r = {
        company: t.company, tenant: t.tenant, wd: t.wd, id: t.id, url: t.url, title: t.title, location: t.location,
        prepare: prep ? { outcome: prep.outcome, reason: prep.reason } : null,
        wizardReached, botCheck, proxyMB,
        status: fill.status, needsUser: fill.needsUser, error: fill.error, reachable, parkedAccount: parked,
        steps: reading.steps, sections: events.filter((e) => e.step === "workday_step").map((e) => String(e.data?.step && (e.data.step as { name?: string }).name || e.message)),
        fieldsFilled: fill.fields.length, files: fill.files.length, pending: fill.pending.map((p) => p.text),
        questions: { required: required.length, answeredByProfile: answered.length, toThePerson: legal.map((q) => ({ label: q.label.slice(0, 90), slot: q.slot })) },
        problems: events.filter((e) => /error|unresolved|validation|captcha|unsupported/.test(e.step)).map((e) => `${e.step}: ${e.message.slice(0, 160)}`),
        ms: fill.durationMs,
      };
      results.push(r);
      console.log(`${t.company}/${t.id.slice(0, 24)}: ${fill.status}${fill.needsUser ? ` (${fill.needsUser.kind})` : ""} steps ${reading.steps.total || "?"}${reading.steps.name ? ` @${reading.steps.name}` : ""}, questions ${answered.length}/${required.length} answered by the plan, ${legal.length} for the person${fill.error ? ` [${fill.error.slice(0, 80)}]` : ""}`);
      for (const p of r.problems) console.log(`    problem: ${p}`);
      await new Promise((res) => setTimeout(res, 2000));
    }
  } finally {
    await pool.close();
    await handle.close();
  }
  const forms = results.length;
  const reachable = results.filter((r) => r.reachable).length;
  const parked = results.filter((r) => r.parkedAccount).length;
  const questions = results.reduce((n, r) => n + r.questions.required, 0);
  const answeredByProfile = results.reduce((n, r) => n + r.questions.answeredByProfile, 0);
  const toThePerson = Math.max(0, questions - answeredByProfile);
  const summary = {
    tier, provider: tier === "managed-cloud" ? process.env.CLOUD_BROWSER_PROVIDER || "browser-use" : null,
    ...readiness(results),
    forms, reachedTheApplication: reachable, parkedAsOneStepLeft: parked,
    requiredQuestions: questions, answeredByProfile, toThePerson,
    planCoverage: questions ? answeredByProfile / questions : 0,
    fullyHandled: results.filter((r) => r.status === "filled").length,
  };
  mkdirSync(path.dirname(outJson), { recursive: true });
  writeFileSync(outJson, JSON.stringify({ at: new Date().toISOString(), summary, results }, null, 1));
  console.log(JSON.stringify(summary));
}

main().catch((err) => { console.error(err); process.exit(1); });
