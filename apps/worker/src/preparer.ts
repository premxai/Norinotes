import { profiles, resumes, evidenceState, and, applications, companies, desc, eq, inArray, jobs, runEvents, shortlist, sql, type Db } from "@norinote/db";
import { STRONG_FIT_STEP, applyYourselfReason, dropPlace, logEvent, prepareForm, pressOpenSql, saveAnswers, questionId, type BrowserPool, type PrepareFormDeps, type PrepareResult, type Preparer } from "@norinote/apply";
import { answerQuestions, applicationInbox, loadBank } from "@norinote/answers";
import { assignInboxAddress } from "@norinote/inbox";
import { isHandedIn } from "@norinote/ingest";
import { tailorResume, type RenderScorer } from "@norinote/tailor";
import { checkJobLiveness, type LivenessResult } from "./liveness.js";
import type { RenderLoopDeps } from "./render-score.js";
import type { PendingQuestion } from "@norinote/shared";

/**
 * Questions nearly every application form asks. They are answered ahead of time from the profile and the answer bank,
 * so the form is mostly filled the moment the user clicks. None is required: a question with no answer yet is simply
 * left out, and the real form's own questions are handled when it is opened (see the worker's apply consumer).
 */
export const STANDARD_QUESTIONS: readonly PendingQuestion[] = [
  { id: "q-work-auth", text: "Are you legally authorized to work in this country?", type: "boolean", options: [], required: false },
  { id: "q-sponsorship", text: "Will you now or in the future require visa sponsorship?", type: "boolean", options: [], required: false },
  { id: "q-salary", text: "What are your salary expectations?", type: "text", options: [], required: false },
  { id: "q-start", text: "When can you start?", type: "text", options: [], required: false },
  { id: "q-relocate", text: "Are you willing to relocate?", type: "boolean", options: [], required: false },
  { id: "q-hear", text: "How did you hear about us?", type: "text", options: [], required: false },
];

/** The two functions of the tailor and answers packages the Preparer uses; tests replace them. */
export type PreparerDeps = {
  tailor?: typeof tailorResume;
  answer?: typeof answerQuestions;
  artifactsDir?: string;
  /** Warm browser pool, to read Lever and Ashby forms ahead of the click. */
  pool?: BrowserPool;
  /** Reads the form and plans its answers (apply package); tests replace it. */
  form?: (db: Db, applicationId: string, deps: PrepareFormDeps) => ReturnType<typeof prepareForm>;
  /** The fit-tuned render loop's settings and scorer factory (render-score.ts, wired from the worker config). */
  renderLoop?: RenderLoopDeps;
  /** Makes sure the person has a Nori address on this domain before their resume and form are made. Absent: not checked (tests). */
  inbox?: { domain: string | undefined };
  /** Pre-tailor HTTP liveness check; tests replace it so no outbound HTTP runs. */
  checkLiveness?: (applyUrl: string) => Promise<LivenessResult>;
};

/** The tailor arguments the render loop adds, or empty when the loop is off (no settings, or no scorer for this pair). */
async function loopTailorArgs(renderLoop: RenderLoopDeps | undefined, userId: string, jobId: string): Promise<Partial<Parameters<typeof tailorResume>[1]>> {
  if (!renderLoop) return {};
  const scorer: RenderScorer | null = renderLoop.scorerFor ? await renderLoop.scorerFor(userId, jobId) : null;
  if (!scorer) return {};
  return {
    scorer,
    renderLoop: { target: renderLoop.target, ...(renderLoop.maxRounds != null ? { maxRounds: renderLoop.maxRounds } : {}) },
    ...(renderLoop.maxModelCalls != null ? { maxModelCalls: renderLoop.maxModelCalls } : {}),
  };
}

export const NO_INBOX_REASON = "Nori could not set up your Nori email address, where employers send their codes and replies. Try again later, or choose your own email under Inbox settings.";

/** The person's Nori address, made now when they have none. False when it is needed and cannot be made. */
async function ensureInbox(db: Db, userId: string, domain: string | undefined): Promise<boolean> {
  const [profile] = await db.select({ contact: profiles.contact, preferences: profiles.preferences }).from(profiles).where(eq(profiles.userId, userId)).limit(1);
  if ((profile?.preferences as { inbox?: { useInboxEmail?: unknown } } | undefined)?.inbox?.useInboxEmail === false) return true;
  if (await applicationInbox(db, userId, profile?.preferences)) return true;
  if (!domain) return false;
  await assignInboxAddress(db, userId, domain, { name: profile?.contact?.name ?? profile?.contact?.fullName ?? null });
  return true;
}

class SafetyVeto extends Error {}

async function parkForReview(db: Db, applicationId: string, userId: string, jobId: string, reason: string) {
  await db.transaction(async (tx) => {
    const pair = and(eq(shortlist.userId, userId), eq(shortlist.jobId, jobId));
    // The lane migration ships separately. Until then, keep the reason on the existing shortlist.
    const [row] = await tx.select({ lane: sql<string | null>`to_jsonb(${shortlist})->>'lane'` }).from(shortlist).where(pair).limit(1);
    if (row?.lane != null) {
      await tx.execute(sql`update ${shortlist} set lane = 'review', lane_reason = ${reason}, status = 'new' where ${pair} and status <> 'dismissed'`);
    } else {
      await tx.update(shortlist).set({ status: "new", reasons: sql`array_prepend(${reason}::text, ${shortlist.reasons})` })
        .where(and(pair, sql`${shortlist.status} <> 'dismissed'`));
    }
    await logEvent(tx, applicationId, "safety_veto", reason, { level: "warn", data: { safetyVeto: true, safetyVetoReason: reason } });
  });
}

/**
 * The real Preparer: tailors the resume for the job (tailor package: one-page PDF, `applications.resume_id`), then answers
 * the standard questions (answers package) and stores the answers on the application. A form Nori will not fill at all
 * (Workday, a job system it does not send through, an unknown form: `applyYourselfReason`) is parked before any of that,
 * so no resume is tailored and no model call is made for a job the person sends themselves (`tailorForApplication` makes
 * the resume on demand), unless they pressed Apply on it. A user with no career points yet is parked as `needs_user` instead of failing; any other error
 * throws so the queue retries with backoff.
 */
export function createPreparer(db: Db, deps: PreparerDeps = {}): Preparer {
  const tailor = deps.tailor ?? tailorResume;
  const answer = deps.answer ?? answerQuestions;
  return {
    async prepare(applicationId): Promise<PrepareResult> {
      const [app] = await db.select({
        userId: applications.userId, jobId: applications.jobId, resumeId: applications.resumeId,
        approvedAt: applications.approvedAt, batchId: applications.batchId,
      }).from(applications).where(eq(applications.id, applicationId)).limit(1);
      if (!app) return { outcome: "failed", error: "application not found" };

      // A job whose form Nori never fills is parked first: tailoring it would spend the model budget on an application
      // nobody sends.
      const [job] = await db.select({ applyUrl: jobs.applyUrl, atsType: jobs.atsType, externalId: jobs.externalId, closedAt: jobs.closedAt }).from(jobs).innerJoin(companies, eq(companies.id, jobs.companyId)).where(eq(jobs.id, app.jobId)).limit(1);
      if (job?.closedAt) {
        const msg = "This role closed before Nori could apply — skipped before tailoring.";
        await logEvent(db, applicationId, "prepare_closed", msg, { level: "warn" });
        return { outcome: "failed", error: msg };
      }
      const applyYourself = job ? applyYourselfReason(job.applyUrl, job.atsType) : null;
      // The person's own Apply is another matter: the extension fills in the form in front of them, with the resume made here.
      if (applyYourself && !app.approvedAt) {
        await logEvent(db, applicationId, "prepare_parked", applyYourself, { level: "warn" });
        return { outcome: "needs_user", reason: applyYourself };
      }

      // Before the resume and the answers: both carry the address codes and replies come back to.
      if (deps.inbox && !(await ensureInbox(db, app.userId, deps.inbox.domain))) {
        await logEvent(db, applicationId, "no_inbox", NO_INBOX_REASON, { level: "error" });
        return { outcome: "needs_user", reason: NO_INBOX_REASON };
      }

      const { version } = await evidenceState(db, app.userId);
      const [current] = app.resumeId ? await db.select({ id: resumes.id }).from(resumes)
        .where(and(eq(resumes.id, app.resumeId), eq(resumes.applicationId, applicationId),
          eq(resumes.evidenceVersion, version))) : [];

      if (app.resumeId && !current) {
        const [reset] = await db.update(applications).set({
          resumeId: null, approvedAt: null, pendingQuestions: [], answers: {},
          answersBeforeGraphReview: sql`coalesce(${applications.answersBeforeGraphReview}, '{}'::jsonb) || ${applications.answers}`,
          receipt: null,
        }).where(and(eq(applications.id, applicationId), eq(applications.resumeId, app.resumeId), sql`not ${pressOpenSql}`)).returning({ id: applications.id });
        // They pressed Submit in the old form meanwhile. The receipt that says so stays, and this preparation is over.
        if (!reset) return { outcome: "failed", error: "Submit was pressed while this was being prepared" };
        app.approvedAt = null;
        await dropPlace(db, applicationId);
      }

      // Pre-tailor liveness check: verify the posting is still live before spending LLM tokens on tailoring.
      if (!current && job?.applyUrl && !isHandedIn(job.externalId)) {
        const probe = await (deps.checkLiveness ?? checkJobLiveness)(job.applyUrl);
        if (!probe.live) {
          await db.update(jobs).set({ closedAt: new Date() }).where(eq(jobs.id, app.jobId));
          const msg = `${probe.reason} — skipped before tailoring.`;
          await logEvent(db, applicationId, "prepare_closed", msg, { level: "warn" });
          return { outcome: "failed", error: msg };
        }
      }

      const [marker] = await db.select({ step: runEvents.step, id: runEvents.id, message: runEvents.message }).from(runEvents)
        .where(and(eq(runEvents.applicationId, applicationId), inArray(runEvents.step, [STRONG_FIT_STEP, "safety_veto"])))
        .orderBy(desc(runEvents.id)).limit(1);
      if (marker?.step === "safety_veto") {
        // A queue retry between recording the veto and parking the runner is not a user resume.
        const [resume] = await db.select({ id: runEvents.id }).from(runEvents)
          .where(and(eq(runEvents.applicationId, applicationId), sql`${runEvents.id} > ${marker.id}`,
            sql`(${runEvents.step}, ${runEvents.data}->>'from') in (('status:preparing', 'needs_user'), ('status:queued', 'failed'))`)).limit(1);
        if (!resume) return { outcome: "needs_user", reason: marker.message };
        // Keep parked jobs in batch summaries, but never inherit batch approval on resume.
        if (app.batchId) await db.update(applications).set({ batchId: null }).where(eq(applications.id, applicationId));
      }

      // Preparing again after the person answered questions: the tailored resume is already there.
      if (!current) {
        const automatic = !app.approvedAt && marker?.step !== "safety_veto" && (marker?.step === STRONG_FIT_STEP || app.batchId != null);
        try {
          await tailor(db, {
            userId: app.userId, jobId: app.jobId, applicationId,
            onSafetyVeto: automatic ? (reason) => { throw new SafetyVeto(reason); } : undefined,
            ...(deps.artifactsDir ? { artifactsDir: deps.artifactsDir } : {}),
            ...await loopTailorArgs(deps.renderLoop, app.userId, app.jobId),
          });
        } catch (err) {
          if (err instanceof SafetyVeto) {
            await parkForReview(db, applicationId, app.userId, app.jobId, err.message);
            return { outcome: "needs_user", reason: err.message };
          }
          const message = err instanceof Error ? err.message : String(err);
          if (/no career points/i.test(message)) return { outcome: "needs_user", reason: "Upload your resume first: there is nothing to build an application from yet." };
          throw err;
        }
      }

      // What is stored here reads as the person's own answer, so nothing a model wrote may be in it, now or earlier: such a sentence comes
      // from the form's own plan, which marks it for the person to read.
      const res = await answer(db, { userId: app.userId, jobId: app.jobId, questions: [...STANDARD_QUESTIONS], maxDrafts: 0 });
      const wrote = new Set((await loadBank(db, app.userId)).filter((r) => r.source === "model").map((r) => r.answer));
      // Keyed the way the form drivers look answers up: by the id derived from the question text.
      const keyed: Record<string, string> = {};
      for (const q of STANDARD_QUESTIONS) {
        const a = res.answers[q.id];
        if (a && res.sources[q.id] !== "model" && !wrote.has(a)) keyed[questionId(q.text)] = a;
      }
      const [before] = await db.select({ answers: applications.answers }).from(applications).where(eq(applications.id, applicationId)).limit(1);
      const old = STANDARD_QUESTIONS.filter((q) => q.type === "text" && !keyed[questionId(q.text)] && before?.answers[questionId(q.text)] && !before.answers[q.text]).map((q) => questionId(q.text));
      if (old.length) await db.update(applications).set({ answers: Object.fromEntries(Object.entries(before!.answers).filter(([k]) => !old.includes(k))) }).where(eq(applications.id, applicationId));
      if (Object.keys(keyed).length > 0) await db.transaction(async (tx) => {
        await evidenceState(tx, app.userId, version);
        await saveAnswers(tx, applicationId, keyed, { learn: false });
      });

      // The real form: its schema, the recipe cache, the answer plan. Questions only the person can answer park it now,
      // batched with their other pending questions, so the click itself never waits on them.
      const form = await (deps.form ?? prepareForm)(db, applicationId, { ...(deps.pool ? { pool: deps.pool } : {}) });
      if (form.outcome === "needs_user") return { outcome: "needs_user", reason: form.reason ?? "Needs your input", pending: form.pending };
      if (form.outcome === "failed") return { outcome: "failed", error: form.reason ?? "Could not prepare the form" };
      return { outcome: "prepared" };
    },
  };
}

/**
 * Tailors and stores the resume for one application on demand (queue `prepare.resume`), for a job the person sends
 * themselves or a resume they deleted: the same tailoring the Preparer does, without reading the form or answering
 * anything.
 */
export async function tailorForApplication(
  db: Db, applicationId: string,
  deps: { artifactsDir?: string; tailor?: typeof tailorResume; renderLoop?: RenderLoopDeps } = {},
): Promise<{ ok: boolean; resumeId: string | null; reason?: string }> {
  const [app] = await db.select({ userId: applications.userId, jobId: applications.jobId }).from(applications).where(eq(applications.id, applicationId)).limit(1);
  if (!app) return { ok: false, resumeId: null, reason: "application not found" };
  try {
    const res = await (deps.tailor ?? tailorResume)(db, {
      userId: app.userId, jobId: app.jobId, applicationId,
      ...(deps.artifactsDir ? { artifactsDir: deps.artifactsDir } : {}),
      ...await loopTailorArgs(deps.renderLoop, app.userId, app.jobId),
    });
    await logEvent(db, applicationId, "resume", "Tailored the resume for this job", { data: { resumeId: res.resumeId, pages: res.pages } });
    return { ok: true, resumeId: res.resumeId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/no career points/i.test(message)) return { ok: false, resumeId: null, reason: "Upload your resume first: there is nothing to build it from yet." };
    throw err;
  }
}
