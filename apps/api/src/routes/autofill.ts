import { z } from "zod";
import { and, companies, eq, evidenceState, jobs, resumes } from "@norinote/db";
import { asAsked, fieldAnswerKey, LEAVE_BLANK, rememberCorrection } from "@norinote/answers";
import { isAiTrap, safeCorrection, unsafeControl, withoutIds } from "@norinote/shared/autofill";
import {
  ashbyFormUrl, endSend, formAnswers, greenhouseFormUrl, learnable, leverFormUrl, loadApplicant, loadApplication, loadRecipe,
  personSends, REFUSED_BY_SITE, resumeFileName, personPressed, submitMarked, transitionApplication, workdayApplyUrl, type ApplicationRow,
} from "@norinote/apply";
import { HttpError, notFound } from "../http.js";
import type { Ctx } from "../types.js";
import { signedResume } from "./files.js";

export const Completion = z.object({
  submitted: z.literal(true),
  /** The extension saw the employer's own confirmation after the person's click; else it is the person's word. */
  detected: z.literal(true).optional(),
  confirmationText: z.string().trim().min(1).max(500),
  confirmationUrl: z.url({ protocol: /^https$/ }).max(2048),
  changes: z.array(z.object({
    label: z.string().trim().min(1).max(500),
    value: z.string().trim().min(1).max(2000),
    kind: z.enum(["text", "textarea", "select", "checkbox", "radio"]),
  }).strict()).max(50).default([]),
}).strict();

/** By the job (person-sends.ts), or by where a run found the form. */
export const sentFromChrome = (receipt: ApplicationRow["receipt"], job: { atsType: string; applyUrl: string }): boolean =>
  personSends(job) || (receipt?.needsUser as { kind?: string } | undefined)?.kind === "own_chrome";

/** The address of the form itself, when it can be told from the posting's. */
const formUrl = (url: string) => ashbyFormUrl(url) ?? leverFormUrl(url);

/** The form's address and the job's title. `confirming`: the employer's own answer to a press, which is then no reason to stop. */
export async function target({ db }: Ctx, app: ApplicationRow, confirming = false) {
  // A positive rejection keeps the click marker to prevent automated retries, but permits manual local completion.
  const [job] = await db.select({ url: jobs.applyUrl, title: jobs.title, atsType: jobs.atsType, externalId: jobs.externalId, token: companies.atsToken })
    .from(jobs).innerJoin(companies, eq(companies.id, jobs.companyId)).where(eq(jobs.id, app.jobId));
  if (!job) throw notFound("Job not found");
  const { kind, reason } = (app.receipt?.needsUser ?? {}) as { kind?: string; reason?: string };
  const rejected = app.status === "needs_user" && (kind === "blocked" || (!!reason?.startsWith(REFUSED_BY_SITE) && personSends({ atsType: job.atsType, applyUrl: job.url })));
  if (!["ready_to_finish", "needs_user", "failed"].includes(app.status) || (!rejected && !confirming && submitMarked(app))) {
    throw new HttpError(409, "Check the application status before filling again");
  }
  const { url } = job;
  if (!URL.canParse(url)) throw new HttpError(409, "Invalid application URL");
  // Where the run found the form, when the posting led elsewhere; an Ashby posting kept on the company's site has its form
  // on Ashby's own board.
  const found = typeof app.receipt?.formUrl === "string" && URL.canParse(app.receipt.formUrl) ? formUrl(app.receipt.formUrl) : null;
  const hosted = job.atsType === "ashby" ? formUrl(`https://jobs.ashbyhq.com/${encodeURIComponent(job.token)}/${job.externalId}`) : null;
  // Greenhouse has its own page for every job a company shows on its site; it leads back there when the company wants that.
  const board = job.atsType === "greenhouse" ? greenhouseFormUrl(`https://job-boards.greenhouse.io/${encodeURIComponent(job.token)}/jobs/${job.externalId}`) : null;
  const applyUrl = formUrl(url) ?? found ?? hosted ?? greenhouseFormUrl(url) ?? board ?? workdayApplyUrl(url) ?? url;
  const parsed = new URL(applyUrl);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new HttpError(409, "This job needs a secure application URL");
  return { applyUrl, title: job.title };
}

export async function bundle(ctx: Ctx, app: ApplicationRow) {
  const job = await target(ctx, app);
  const p = await loadApplicant(ctx.db, app.userId);
  const [resume] = app.resumeId ? await ctx.db.select().from(resumes)
    .where(and(eq(resumes.id, app.resumeId), eq(resumes.evidenceVersion, (await evidenceState(ctx.db, app.userId)).version), eq(resumes.applicationId, app.id))) : [];
  const fingerprint = (app.receipt?.prepared as { fingerprint?: unknown })?.fingerprint;
  const recipe = typeof fingerprint === "string" ? await loadRecipe(ctx.db, fingerprint) : null;
  // An answer kept under its question's text too (forms that rename their fields on every load) is found by the label.
  const texts = new Set(((app.receipt?.prepared as { questions?: { text: string }[] } | undefined)?.questions ?? []).map((q) => asAsked(q.text)));
  // Written by Nori for a question this form no longer lists: the person was never shown it, so the page asks if it does have it.
  const { questions, drafted } = (app.receipt?.prepared ?? {}) as { questions?: { id: string }[]; drafted?: { key: string; value: string }[] };
  const unseen = new Set(!questions?.length ? [] : (drafted ?? []).filter((d) => app.answers[fieldAnswerKey(d.key)] === d.value).map((d) => fieldAnswerKey(d.key)).filter((id) => !questions.some((q) => q.id === id)));
  const answers = Object.entries(formAnswers(app, p)).filter(([key]) => !unseen.has(key))
    // Ashby names a choice "<id of one page load>_<question>": only the question's part is the same on the person's page.
    .flatMap(([key, value]): [string, string][] => key.startsWith("field:") ? [[key.replace(/^field:[0-9a-f]{8}-[0-9a-f-]{27}_/, "field:"), value]] : texts.has(key) ? [["field:" + key, value]] : [])
    .filter(([key]) => !unsafeControl.test(withoutIds(key)) && !isAiTrap(key));
  return {
    ...job,
    answers: Object.fromEntries(answers.filter(([, value]) => value !== LEAVE_BLANK)),
    /** Shown to the person as left blank: the profile does not fill these either. */
    blank: answers.filter(([, value]) => value === LEAVE_BLANK).map(([key]) => key.slice("field:".length)),
    slots: {
      first_name: p.firstName, last_name: p.lastName, full_name: p.fullName, email: p.email,
      phone: p.phone, linkedin: p.linkedin, github: p.github, website: p.website, location: p.location,
      country: p.country, address: p.address?.line1, city: p.address?.city, state: p.address?.state, zip: p.address?.zip,
    },
    resume: resume?.pdfPath ? { url: signedResume(ctx, app.userId, resume.id), filename: resumeFileName(p.fullName) } : null,
    hints: recipe?.fields.map(({ label, slot, strategy }) => ({ label, slot, strategy })) ?? [],
  };
}

export async function complete(ctx: Ctx, app: ApplicationRow, body: z.output<typeof Completion>) {
  if (app.status === "submitted" && app.receipt?.extensionConfirmed) return;
  // The employer has it, and here it was being prepared again: the word of the press never came. This is that word.
  const late = ["queued", "preparing", "prepared", "applying"].includes(app.status);
  if (late) {
    await personPressed(ctx.db, app.userId, app.id, ctx.now());
    app = (await loadApplication(ctx.db, app.id)) ?? app;
  }
  const job = await target(ctx, app, late || body.detected === true && (app.receipt?.sentByNori === true || typeof app.receipt?.chromeClickedAt === "string"));
  const url = new URL(body.confirmationUrl);
  // Greenhouse answers for one posting on two hosts.
  const site = (u: URL) => u.origin.replace(/^https:\/\/boards\.((eu\.)?greenhouse\.io)$/, "https://job-boards.$1");
  if (site(url) !== site(new URL(job.applyUrl)) || url.username || url.password) throw new HttpError(400, "Wrong confirmation site");
  const now = ctx.now();
  const receipt = { ...app.receipt };
  delete receipt.needsUser;
  delete receipt.handoff;
  delete receipt.captchaHeld;
  const said = body.detected ? app.receipt?.sentByNori ? "Nori sent it from your Chrome: the employer's page confirmed it" : "Sent from your Chrome: the employer's page confirmed it" : "You confirmed submission in Chrome";
  const result = await transitionApplication(ctx.db, app.id, "submitted", {
    from: app.status, by: "user", now, message: said, data: { confirmed: true },
    receipt: { ...receipt, dryRun: false, submitted: true, summary: said, finishedAt: now.toISOString(),
      ...(body.detected ? {} : { markedSent: true, markedSentAt: now.toISOString() }), extensionConfirmed: true,
      confirmationText: body.confirmationText, formUrl: url.origin + url.pathname },
  });
  if (!result.ok) throw new HttpError(409, "Application status changed", result.reason);
  if (result.noop) return;
  await endSend(ctx.db, app.id, now);
  for (const { label, value, kind } of body.changes) {
    if (!safeCorrection(label, value) || !learnable({ label, kind, required: false, selector: "" })) continue;
    await rememberCorrection(ctx.db, app.userId, label, value).catch(() => ctx.log("Could not save an extension correction"));
  }
}
