import { z } from "zod";
import { and, eq, evidenceState, jobs, resumes } from "@norinote/db";
import { LEAVE_BLANK, rememberCorrection } from "@norinote/answers";
import { isAiTrap, safeCorrection, unsafeControl } from "@norinote/shared/autofill";
import {
  ashbyFormUrl, greenhouseFormUrl, learnable, leverFormUrl, loadApplicant, loadRecipe,
  submitMayHaveHappened, transitionApplication, workdayApplyUrl, type ApplicationRow,
} from "@norinote/apply";
import { HttpError, notFound } from "../http.js";
import type { Ctx } from "../types.js";
import { signedResume } from "./files.js";

export const Completion = z.object({
  submitted: z.literal(true),
  confirmationText: z.string().trim().min(1).max(500),
  confirmationUrl: z.url({ protocol: /^https$/ }).max(2048),
  changes: z.array(z.object({
    label: z.string().trim().min(1).max(500),
    value: z.string().trim().min(1).max(2000),
    kind: z.enum(["text", "textarea", "select", "checkbox", "radio"]),
  }).strict()).max(50).default([]),
}).strict();

async function target({ db }: Ctx, app: ApplicationRow) {
  // A positive rejection keeps the click marker to prevent automated retries, but permits manual local completion.
  const rejected = app.status === "needs_user" && (app.receipt?.needsUser as { kind?: string })?.kind === "blocked";
  if (!["ready_to_finish", "needs_user", "failed"].includes(app.status) || (!rejected && submitMayHaveHappened(app))) {
    throw new HttpError(409, "Check the application status before filling again");
  }
  const [job] = await db.select({ url: jobs.applyUrl, title: jobs.title }).from(jobs).where(eq(jobs.id, app.jobId));
  if (!job) throw notFound("Job not found");
  const { url } = job;
  if (!URL.canParse(url)) throw new HttpError(409, "Invalid application URL");
  const applyUrl = ashbyFormUrl(url) ?? leverFormUrl(url) ?? greenhouseFormUrl(url) ?? workdayApplyUrl(url) ?? url;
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
  return {
    ...job,
    answers: Object.fromEntries(Object.entries(app.answers).filter(([key, value]) =>
      value !== LEAVE_BLANK && key.startsWith("field:") && !unsafeControl.test(key) && !isAiTrap(key))),
    slots: {
      first_name: p.firstName, last_name: p.lastName, full_name: p.fullName, email: p.email,
      phone: p.phone, linkedin: p.linkedin, github: p.github, website: p.website, location: p.location,
      country: p.country, address: p.address?.line1, city: p.address?.city, state: p.address?.state, zip: p.address?.zip,
    },
    resume: resume?.pdfPath ? { url: signedResume(ctx, app.userId, resume.id), filename: "Resume.pdf" } : null,
    hints: recipe?.fields.map(({ label, slot, strategy }) => ({ label, slot, strategy })) ?? [],
  };
}

export async function complete(ctx: Ctx, app: ApplicationRow, body: z.output<typeof Completion>) {
  if (app.status === "submitted" && app.receipt?.extensionConfirmed) return;
  const job = await target(ctx, app);
  const url = new URL(body.confirmationUrl);
  if (url.origin !== new URL(job.applyUrl).origin || url.username || url.password) throw new HttpError(400, "Wrong confirmation site");
  const now = ctx.now();
  const receipt = { ...app.receipt };
  delete receipt.needsUser;
  delete receipt.handoff;
  delete receipt.captchaHeld;
  const result = await transitionApplication(ctx.db, app.id, "submitted", {
    from: app.status, by: "user", now, message: "You confirmed submission in Chrome",
    receipt: { ...receipt, dryRun: false, submitted: true, summary: "You confirmed submission in Chrome", finishedAt: now.toISOString(),
      markedSent: true, markedSentAt: now.toISOString(), extensionConfirmed: true,
      confirmationText: body.confirmationText, formUrl: url.origin + url.pathname },
  });
  if (!result.ok) throw new HttpError(409, "Application status changed", result.reason);
  if (result.noop) return;
  for (const { label, value, kind } of body.changes) {
    if (!safeCorrection(label, value) || !learnable({ label, kind, required: false, selector: "" })) continue;
    await rememberCorrection(ctx.db, app.userId, label, value).catch(() => ctx.log("Could not save an extension correction"));
  }
}
