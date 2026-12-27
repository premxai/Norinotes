import { learnProfileFacts } from "@norinote/answers";
import { PendingQuestion, type ApplicationStatus } from "@norinote/shared";
import { and, resumes, applications, applicationSends, companies, eq, gte, inboxAddresses, inArray, isNull, jobs, ne, or, profiles, runEvents, shortlist, sql, users } from "@norinote/db";
import type { Db } from "@norinote/db";
import { pipelineEventsForTransition, recordOutcomeEvent, shortlistStatuses } from "@norinote/match";
import { capDayStart, effectiveDailyCap, readTimeZone } from "./day.js";
import { parkForChrome, personSends } from "./person-sends.js";
import { closePress, pressOpenSql } from "./press.js";
import { checkTransition, submitMayHaveHappened, transitionPatch, unansweredQuestions, type AppSnapshot, type TransitionOptions } from "./state.js";
import { canonicalJobUrl } from "./schema.js";

export type ApplicationRow = typeof applications.$inferSelect;

export const DUPLICATE_WINDOW_DAYS = 30;

/** Why an approval stops on a job the board has taken down (`jobs.closed_at`). The run's own check has its own wording. */
export const JOB_CLOSED_PARK_REASON = "This job has closed";

const snapshot = (row: ApplicationRow): AppSnapshot => ({
  status: row.status,
  resumeId: row.resumeId,
  answers: row.answers,
  pendingQuestions: row.pendingQuestions,
  receipt: row.receipt,
  error: row.error,
  attempts: row.attempts,
  approvedAt: row.approvedAt, pressOpenAt: row.pressOpenAt,
});

export async function loadApplication(db: Db, applicationId: string): Promise<ApplicationRow | null> {
  const [row] = await db.select().from(applications).where(eq(applications.id, applicationId)).limit(1);
  return row ?? null;
}

export type LogOptions = { level?: "info" | "warn" | "error"; data?: Record<string, unknown> | null };

/** Append one line to the application's run log. Every state change and every driver step goes through here. */
export async function logEvent(db: Db, applicationId: string, step: string, message: string, opts: LogOptions = {}): Promise<void> {
  await db.insert(runEvents).values({ applicationId, step, level: opts.level ?? "info", message, data: opts.data ?? null });
}

export type TransitionResult =
  | { ok: true; noop: boolean; application: ApplicationRow }
  | { ok: false; reason: string; application: ApplicationRow | null };

export type StoreTransitionOptions = TransitionOptions & {
  /** Run-log message. Default: "<from> -> <to>". */
  message?: string;
  data?: Record<string, unknown> | null;
  /** Expected current status. The update only applies when the row still has it. */
  from?: ApplicationStatus;
  /** Stamp `approved_at` as part of this move (a user click, or autopilot). */
  approve?: boolean;
};

/** Lower-cased, or null when it is not an address. No plus-tag stripping: the plus tag may be the application's identity. */
export function emailKey(raw: string | null | undefined): string | null {
  const address = raw?.trim().toLowerCase() ?? "";
  return address.includes("@") ? address : null;
}

/**
 * The addresses employer replies may surface at for this person (docs/outcomes.md): the one submitted from (the contact
 * email, kept exactly as filled - a plus tag carries the application's identity), the account email, and the person's
 * Nori inbox address.
 */
async function replyAddressKeys(db: Db, userId: string): Promise<string[]> {
  const [profile] = await db.select({ contact: profiles.contact }).from(profiles).where(eq(profiles.userId, userId)).limit(1);
  const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  const [address] = await db.select({ address: inboxAddresses.address }).from(inboxAddresses).where(eq(inboxAddresses.userId, userId)).limit(1);
  const keys = new Set<string>();
  for (const k of [emailKey(profile?.contact?.email), emailKey(user?.email), emailKey(address?.address)]) if (k) keys.add(k);
  return [...keys];
}

/**
 * Move an application to a new status if the state machine allows it, with an optimistic update (the row must still be in
 * the status we read), and write the run event. Asking for the status it already has succeeds as a no-op, so retries are safe.
 */
export async function transitionApplication(db: Db, applicationId: string, to: ApplicationStatus, opts: StoreTransitionOptions = {}): Promise<TransitionResult> {
  const row = await loadApplication(db, applicationId);
  if (!row) return { ok: false, reason: "application not found", application: null };
  if (opts.from && row.status !== opts.from) {
    if (row.status === to) return { ok: true, noop: true, application: row };
    return { ok: false, reason: `expected ${opts.from} but found ${row.status}`, application: row };
  }
  if (row.status === to) return { ok: true, noop: true, application: row };

  const now = opts.now ?? new Date();
  const snap = snapshot(row);
  if (opts.approve && !snap.approvedAt) snap.approvedAt = now;
  const check = checkTransition(snap, to, opts);
  if (!check.ok) return { ok: false, reason: check.reason, application: row };

  const patch = transitionPatch(snap, to, { ...opts, now });
  const [updated] = await db.update(applications)
    .set({ ...patch, ...(opts.approve && !row.approvedAt ? { approvedAt: now } : {}) })
    .where(and(eq(applications.id, applicationId), eq(applications.status, row.status)))
    .returning();
  if (!updated) return { ok: false, reason: "status changed concurrently", application: await loadApplication(db, applicationId) };
  if (to === "queued") await dropPlace(db, applicationId);

  // Stamped at submission (docs/outcomes.md): employer mail is mapped back to this application by matching a message's
  // recipient headers against these addresses. Best effort - missing profile or inbox address just means no keys.
  if (to === "submitted") {
    const keys = await replyAddressKeys(db, updated.userId);
    if (keys.length) {
      const [stamped] = await db.update(applications).set({ replyAddresses: keys }).where(eq(applications.id, applicationId)).returning();
      if (stamped) updated.replyAddresses = keys;
    }
  }

  await logEvent(db, applicationId, `status:${to}`, opts.message ?? `${row.status} -> ${to}`, {
    level: to === "failed" ? "error" : to === "needs_user" ? "warn" : "info",
    data: { from: row.status, to, ...(opts.data ?? {}) },
  });
  // The outcome ledger (docs/outcomes.md): the person-visible pipeline events of this move. Fired after the write, so an
  // event never describes a transition that did not happen.
  for (const ev of pipelineEventsForTransition({ from: row.status, to, by: opts.by, error: opts.error ?? null, receipt: opts.receipt ?? updated.receipt, data: opts.data ?? null })) {
    await recordOutcomeEvent(db, { userId: updated.userId, jobId: updated.jobId, applicationId: updated.id, kind: ev.kind, at: now, source: "pipeline", data: ev.data });
  }
  return { ok: true, noop: false, application: updated };
}

// ---------------------------------------------------------------------------------------------------------------------
// Creating, approving, retrying
// ---------------------------------------------------------------------------------------------------------------------

/** Lower case, no punctuation or parentheticals, "Sr." -> "senior": so "Sr. Software Engineer (Remote)" matches "Senior Software Engineer". */
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\bsr\b\.?/g, "senior")
    .replace(/\bjr\b\.?/g, "junior")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export const normalizeCompany = (name: string): string => name.toLowerCase().replace(/\b(inc|llc|ltd|corp|corporation|co|gmbh)\b\.?/g, "").replace(/[^a-z0-9]+/g, " ").trim();

export type CreateApplicationResult =
  | { created: true; application: ApplicationRow }
  /** The user already has an application for this very job. */
  | { created: false; reason: "already_exists"; application: ApplicationRow }
  /** A different posting of the same company and title was applied to within the last 30 days. */
  | { created: false; reason: "duplicate_recent"; application: ApplicationRow }
  | { created: false; reason: "job_not_found"; application: null };

/**
 * Queue an application for a job. One per user and job. Also refuses a second posting of the same company and normalised
 * title within 30 days (the same role listed on two boards, or reposted), so the employer never hears from us twice.
 */
export async function createApplication(db: Db, userId: string, jobId: string, opts: { now?: Date; by?: "person" | "system" } = {}): Promise<CreateApplicationResult> {
  const now = opts.now ?? new Date();
  const [existing] = await db.select().from(applications).where(and(eq(applications.userId, userId), eq(applications.jobId, jobId))).limit(1);
  if (existing) return { created: false, reason: "already_exists", application: existing };

  const [job] = await db.select({ id: jobs.id, title: jobs.title, companyId: jobs.companyId, companyName: companies.name, applyUrl: jobs.applyUrl })
    .from(jobs).innerJoin(companies, eq(companies.id, jobs.companyId)).where(eq(jobs.id, jobId)).limit(1);
  if (!job) return { created: false, reason: "job_not_found", application: null };
  // The same posting reached through another job row (another board, a tracking link): one application per URL.
  const canonicalUrl = canonicalJobUrl(job.applyUrl);
  const [sameUrl] = await db.select().from(applications).where(and(eq(applications.userId, userId), eq(applications.canonicalUrl, canonicalUrl))).limit(1);
  if (sameUrl) return { created: false, reason: "already_exists", application: sameUrl };

  const cutoff = new Date(now.getTime() - DUPLICATE_WINDOW_DAYS * 86_400_000);
  const recent = await db.select({ app: applications, title: jobs.title, companyId: jobs.companyId, companyName: companies.name })
    .from(applications)
    .innerJoin(jobs, eq(jobs.id, applications.jobId))
    .innerJoin(companies, eq(companies.id, jobs.companyId))
    .where(and(eq(applications.userId, userId), gte(applications.createdAt, cutoff)));
  const title = normalizeTitle(job.title);
  const company = normalizeCompany(job.companyName);
  const duplicate = recent.find((r) =>
    countsAsApplication(r.app) && normalizeTitle(r.title) === title && (r.companyId === job.companyId || normalizeCompany(r.companyName) === company));
  if (duplicate) return { created: false, reason: "duplicate_recent", application: duplicate.app };

  // Two inserts at once: the unique (user, job) and (user, canonical URL) indexes let one through. `onConflictDoNothing`
  // keeps a caller's surrounding transaction usable when it loses that race.
  const [row] = await db.insert(applications).values({ userId, jobId, canonicalUrl, status: "queued", createdAt: now, updatedAt: now }).onConflictDoNothing().returning();
  if (!row) {
    const [again] = await db.select().from(applications).where(and(eq(applications.userId, userId), or(eq(applications.jobId, jobId), eq(applications.canonicalUrl, canonicalUrl)))).limit(1);
    if (again) return { created: false, reason: "already_exists", application: again };
    throw new Error("an application for this job was refused as a duplicate but no existing row was found");
  }
  await logEvent(db, row.id, "created", `Queued ${job.title} at ${job.companyName}`);
  // Whoever started it (Apply, a batch, Telegram), the job leaves the person's recommended list - a maybe row included:
  // the person decided, and an application the decision never auto-sends is what a maybe can become.
  const actedOn = await shortlistStatuses(db, userId, jobId);
  await db.update(shortlist).set({ status: "applied" }).where(and(eq(shortlist.userId, userId), eq(shortlist.jobId, jobId), inArray(shortlist.status, ["new", "maybe"])));
  // The outcome ledger (docs/outcomes.md): an Apply on a maybe row is a person action. Autopilot (by: "system") never
  // sees a maybe, so the event would never fire from a system path anyway - the guard keeps the ledger honest about who acted.
  const maybeRow = (opts.by ?? "person") === "person" ? actedOn.find((r) => r.status === "maybe") : undefined;
  if (maybeRow) await recordOutcomeEvent(db, { userId, jobId, applicationId: row.id, kind: "maybe_applied", at: now, source: "person", data: { shortlistId: maybeRow.id } });
  return { created: true, application: row };
}

/**
 * Whether this application counts as one the employer may have: anything but a failure, and a failure that came after
 * the submit click (press.ts). A failed row the person cancelled, or one that never reached the
 * click, does not hold the job or the company.
 */
export function countsAsApplication(row: Pick<ApplicationRow, "status" | "pressOpenAt">): boolean {
  return row.status !== "failed" || submitMayHaveHappened(row);
}

export type ApproveResult =
  | { ok: true; status: ApplicationStatus; /** True when this call started the apply step; the caller should enqueue `apply.run`. */ started: boolean }
  | { ok: false; status: ApplicationStatus | null; reason: string; /** Set when today's limit stopped it. */ cap?: DailyCap };

/** The user's daily limit and today's approvals against it. */
export type DailyCap = { cap: number; used: number };

/** The day a daily limit counts in, and how a stored 0 reads: see day.ts. Re-exported here for the callers that use it. */
export { capDayStart, DEFAULT_DAILY_CAP, effectiveDailyCap } from "./day.js";

/** Pressed, and the page then asked for an emailed code that nobody has entered: the site holds the form, so it is not sent. */
const heldForCode = sql`(${applications.receipt}->>'awaitingCode' is not distinct from 'true' and ${applications.receipt}->>'codePressed' is distinct from 'true')`;
/**
 * When an application went out, for the day it counts in: the press of Submit, else the moment it was marked as sent. One moment, so a
 * send counts once. A form whose tab was lost while it waited for a code never went out.
 */
export const sentAtSql = (now: Date) => sql`coalesce(case when not (${heldForCode} and coalesce(${applicationSends.leaseUntil} <= ${now.toISOString()}::timestamptz, true)) then ${applicationSends.pressedAt} end, ${applications.submittedAt})`;
/**
 * The moment that counts against the daily limit: the approval, or for one in the sending line the press. One that left the line and was
 * approved again after that counts from its approval. Needs `application_sends` joined.
 */
export const countsAtSql = (now: Date) => sql`case when ${applicationSends.applicationId} is null
  or (${applicationSends.step} = 'done' and ${applications.submittedAt} is null and coalesce(${applications.approvedAt} > ${applicationSends.pressedAt}, true)) then ${applications.approvedAt} else ${sentAtSql(now)} end`;

/** Its approval is gone, so is its place in the sending line: the next approval may be autopilot's, and only the person's click puts one in. */
export const dropPlace = (db: Db, applicationId: string) => db.update(applicationSends).set({ step: "done", lease: null, leaseUntil: null }).where(eq(applicationSends.applicationId, applicationId));

/**
 * The daily limit (`profiles.daily_cap`, 0 = not set, so `DEFAULT_DAILY_CAP`) and how many applications count against it in
 * the person's own day (their schedule's time zone, see day.ts). An application counts from its approval, by a click,
 * Telegram, autopilot or a batch; one in the sending line (sending.ts) when it goes out. `except` leaves one application out.
 */
export async function dailyCapUse(db: Db, userId: string, now: Date, except?: string): Promise<DailyCap> {
  const [profile] = await db.select({ cap: profiles.dailyCap, preferences: profiles.preferences }).from(profiles).where(eq(profiles.userId, userId)).limit(1);
  const [used] = await db.select({ n: sql<number>`count(*)::int` }).from(applications).leftJoin(applicationSends, eq(applicationSends.applicationId, applications.id))
    .where(and(eq(applications.userId, userId), sql`${countsAtSql(now)} >= ${capDayStart(now, readTimeZone(profile?.preferences)).toISOString()}::timestamptz`, except ? ne(applications.id, except) : undefined));
  return { cap: effectiveDailyCap(profile?.cap), used: used?.n ?? 0 };
}

/**
 * The limit and today's use when one more approval would go over it; null when there is room. `limit` replaces the
 * person's own limit (a batch passes the same one when they set none).
 */
export async function dailyCapReached(db: Db, userId: string, now: Date, except?: string, limit?: number): Promise<DailyCap | null> {
  const use = await dailyCapUse(db, userId, now, except);
  const cap = { cap: limit ?? use.cap, used: use.used };
  return cap.used >= cap.cap ? cap : null;
}

/**
 * Runs `fn` in a transaction that holds the user's row lock, so one user's approvals (a click, Telegram, a batch) and
 * their batches' inserts take turns: each counts today's approvals and stamps its own before the next one counts, and a
 * batch's company checks see the applications another batch just added. `fn` must use the `tx` it gets.
 */
export function withUserLock<T>(db: Db, userId: string, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    return fn(tx);
  });
}

export type ApproveLaterResult = { ok: true; approved: boolean } | { ok: false; cap: DailyCap };

/**
 * Approval of an application that is not prepared yet (Apply with send, a Telegram tap): stamps `approved_at` so the
 * worker sends it once it is prepared. Counts against the daily limit under the user's lock. `approved` is false when
 * nothing changed (already approved, or no longer queued or preparing).
 */
export async function approveBeforePrepared(db: Db, applicationId: string, opts: { now?: Date; message: string; data?: Record<string, unknown>; limit?: number }): Promise<ApproveLaterResult> {
  const head = await loadApplication(db, applicationId);
  if (!head) return { ok: true, approved: false };
  const now = opts.now ?? new Date();
  return withUserLock(db, head.userId, async (tx) => {
    const row = await loadApplication(tx, applicationId);
    if (!row || row.approvedAt || (row.status !== "queued" && row.status !== "preparing")) return { ok: true, approved: false };
    const cap = await dailyCapReached(tx, row.userId, now, row.id, opts.limit);
    if (cap) return { ok: false, cap };
    const marked = await tx.update(applications).set({ approvedAt: now, updatedAt: now })
      .where(and(eq(applications.id, applicationId), isNull(applications.approvedAt))).returning({ id: applications.id });
    if (!marked.length) return { ok: true, approved: false };
    await logEvent(tx, applicationId, "approved", opts.message, { data: opts.data ?? null });
    return { ok: true, approved: true };
  });
}

/**
 * A user click on a prepared application: approve it and move it to `applying`. Safe to call twice (a double click):
 * the second call finds it already underway and changes nothing. The caller enqueues `apply.run` when `started` is true.
 * A first approval counts against the daily limit; when the limit is used up nothing changes and `cap` says so. One
 * approved earlier (Telegram before it was prepared, or before its questions were answered) has already counted.
 * `by: "user"` when the person answered or clicked: a parked application then starts a fresh set of attempts.
 * `limit` replaces the profile's daily limit (a batch passes its own). The count and the approval happen under the
 * user's lock, so two approvals at once cannot both take the last place.
 */
export async function approveAndSubmit(db: Db, applicationId: string, opts: { now?: Date; by?: "system" | "user"; limit?: number } = {}): Promise<ApproveResult> {
  const head = await loadApplication(db, applicationId);
  if (!head) return { ok: false, status: null, reason: "application not found" };
  // A job the board has taken down is not sent: a batch can approve hours after it was prepared, and an old prepared
  // row can be approved days later. Stopped here, the person sees why instead of waiting on a run that cannot happen.
  if (head.status === "prepared" || head.status === "needs_user") {
    const [job] = await db.select({ closedAt: jobs.closedAt }).from(jobs).where(eq(jobs.id, head.jobId)).limit(1);
    if (job?.closedAt) return stopClosedJob(db, head, opts.now ?? new Date());
  }
  return withUserLock(db, head.userId, (tx) => approveLocked(tx, applicationId, opts));
}

/** Stops an application whose job the board has taken down, with the reason the person sees. */
async function stopClosedJob(db: Db, row: ApplicationRow, now: Date): Promise<ApproveResult> {
  const res = await transitionApplication(db, row.id, "failed", { now, from: row.status, error: JOB_CLOSED_PARK_REASON, message: JOB_CLOSED_PARK_REASON });
  return { ok: false, status: res.ok ? "failed" : row.status, reason: JOB_CLOSED_PARK_REASON };
}

/** It has a place in the sending line (sending.ts). */
async function hasPlace(db: Db, applicationId: string): Promise<boolean> {
  const [send] = await db.select({ step: applicationSends.step }).from(applicationSends).where(eq(applicationSends.applicationId, applicationId)).limit(1);
  return !!send && send.step !== "done";
}

async function approveLocked(db: Db, applicationId: string, opts: { now?: Date; by?: "system" | "user"; limit?: number }): Promise<ApproveResult> {
  const row = await loadApplication(db, applicationId);
  if (!row) return { ok: false, status: null, reason: "application not found" };
  if (row.status === "applying" || row.status === "awaiting_code" || row.status === "submitted") return { ok: true, status: row.status, started: false };
  // Approved already and waiting for the person's own Chrome: a double click changes nothing.
  if (row.status === "ready_to_finish" && row.approvedAt) return { ok: true, status: row.status, started: false };
  if (row.status !== "prepared" && row.status !== "needs_user") return { ok: false, status: row.status, reason: `not ready to submit (${row.status})` };
  // Parked with no question to answer (a captcha, an unsupported form, a code that never came): approving again would
  // only run into the same thing. Retry is the way back once the person has sorted it out.
  if (row.status === "needs_user" && row.pendingQuestions.length === 0) {
    return { ok: false, status: row.status, reason: `nothing to answer here${row.error ? ` (${row.error})` : ""}; use Retry once it is sorted out` };
  }
  if (!row.approvedAt) {
    const cap = await dailyCapReached(db, row.userId, opts.now ?? new Date(), row.id, opts.limit);
    if (cap) return { ok: false, status: row.status, reason: `today's limit of ${cap.cap} applications is used up`, cap };
  }

  // In the sending line nothing waits in Nori for an answer: the form opens, and the person fills in there what is missing.
  if (row.status === "needs_user" && (row.approvedAt || opts.by === "user") && await hasPlace(db, applicationId)) {
    const left = unansweredQuestions(row);
    if (left.length) await db.update(applications).set({
      pendingQuestions: [], receipt: { ...row.receipt, leftForPage: left.map((q) => (q as { text?: unknown }).text).filter((t) => typeof t === "string") },
    }).where(and(eq(applications.id, applicationId), eq(applications.status, "needs_user")));
  }
  const res = await transitionApplication(db, applicationId, "applying", {
    now: opts.now, approve: true, from: row.status, by: opts.by,
    message: row.status === "prepared" ? "Approved by the user; applying" : "Approved; applying with the new answers",
    data: { approvedBy: "user" },
  });
  if (res.ok) {
    // The person sends these from their own Chrome: no run is started, so nobody waits for one.
    const [job] = res.noop ? [] : await db.select({ atsType: jobs.atsType, applyUrl: jobs.applyUrl }).from(jobs).where(eq(jobs.id, row.jobId)).limit(1);
    const parked = job && personSends(job) ? await parkForChrome(db, applicationId) : null;
    return parked?.ok ? { ok: true, status: parked.application.status, started: false } : { ok: true, status: res.application.status, started: !res.noop };
  }
  // Needs the user's answers first: remember the approval, wait for the answers.
  if (row.status === "needs_user" && !row.approvedAt) {
    await db.update(applications).set({ approvedAt: opts.now ?? new Date() }).where(eq(applications.id, applicationId));
  }
  return { ok: false, status: res.application?.status ?? row.status, reason: res.reason };
}

/**
 * Merge answers the user gave (question id or text -> answer) into the application. What they say about something Settings
 * has empty is kept there too, so it is asked once; pass `learn: false` for answers Nori worked out itself.
 */
export async function saveAnswers(db: Db, applicationId: string, answers: Record<string, string>, opts: { learn?: boolean } = {}): Promise<ApplicationRow | null> {
  const [updated] = await db.update(applications).set({
    answers: sql`${applications.answers} || ${JSON.stringify(answers)}::jsonb`, updatedAt: new Date(),
  }).where(eq(applications.id, applicationId)).returning();
  if (!updated) return null;
  await logEvent(db, applicationId, "answers", `Saved ${Object.keys(answers).length} answer(s)`, { data: { questions: Object.keys(answers) } });
  const asked = updated.pendingQuestions.flatMap((q) => { const p = PendingQuestion.safeParse(q); return p.success ? [p.data] : []; });
  if (opts.learn !== false && asked.length) {
    // Never in the way of the answer itself: if this fails, the next form asks again.
    const learned = await learnProfileFacts(db, updated.userId, updated.jobId, asked, answers).catch(() => []);
    if (learned.length) await logEvent(db, applicationId, "answers_remembered", "Kept in your settings, so Nori does not ask again", { data: { kinds: learned } });
  }
  return updated ?? null;
}

/**
 * The person says an application reached the employer after all (Nori clicked submit and could not confirm it, or they
 * finished it themselves on the employer's site). Only their own word moves it: the worker never does.
 */
export async function markSent(db: Db, applicationId: string, opts: { now?: Date } = {}): Promise<TransitionResult> {
  const row = await loadApplication(db, applicationId);
  if (!row) return { ok: false, reason: "application not found", application: null };
  const now = opts.now ?? new Date();
  return transitionApplication(db, applicationId, "submitted", {
    by: "user", now, from: row.status,
    receipt: { ...(row.receipt ?? {}), markedSent: true, markedSentAt: now.toISOString() },
    message: "You marked it as sent",
  });
}

/**
 * The person says it did not reach the employer: the submit-click mark goes, so Retry may send it again and Cancel is
 * allowed. Only a parked application with a press can be cleared, and only by the person: this is the one place that closes the record (press.ts).
 */
export async function clearSubmitClick(db: Db, applicationId: string, opts: { now?: Date } = {}): Promise<{ ok: boolean; reason?: string; /** A career fact changed since: the resume, the answers and the approval are gone. */ stale?: boolean; application: ApplicationRow | null }> {
  const row = await loadApplication(db, applicationId);
  if (!row) return { ok: false, reason: "application not found", application: null };
  if (!["needs_user", "failed", "ready_to_finish"].includes(row.status)) return { ok: false, reason: `this application is ${row.status}`, application: row };
  if (!submitMayHaveHappened(row)) return { ok: false, reason: "no submit click is marked on this application", application: row };
  const now = opts.now ?? new Date();
  const { submitClicked: _clicked, awaitingCode: _code, codeMissing: _missing, captchaHeld: _held, chromeClickedAt: _chrome, codePressed: _entered, personPressed: _theirs, pressedAfterRefusal: _again, sentByNori: _nori, ...rest } = (row.receipt ?? {}) as Record<string, unknown>;
  let stale = false;
  const [updated] = await db.transaction(async (tx) => {
    const [owner] = await tx.select({ version: users.evidenceVersion }).from(users)
      .where(eq(users.id, row.userId)).for("update");
    const [attachment] = row.resumeId ? await tx.select({ version: resumes.evidenceVersion }).from(resumes)
      .where(and(eq(resumes.id, row.resumeId), eq(resumes.applicationId, applicationId))) : [];
    stale = !!attachment && attachment.version !== owner?.version;
    return tx.update(applications).set({
      ...(stale ? {
        resumeId: null, approvedAt: null, pendingQuestions: [], answers: {},
        answersBeforeGraphReview: sql`coalesce(${applications.answersBeforeGraphReview}, '{}'::jsonb) || ${applications.answers}`,
      } : {}),
      ...closePress(now),
      receipt: { ...(stale ? { needsUser: rest.needsUser } : rest), clickClearedAt: now.toISOString() }, updatedAt: now,
    }).where(and(eq(applications.id, applicationId), eq(applications.status, row.status), pressOpenSql)).returning();
  });
  if (!updated) return { ok: false, reason: "status changed concurrently", application: await loadApplication(db, applicationId) };
  await logEvent(db, applicationId, "click_cleared", "You said it did not go through; the submit mark is cleared", { level: "warn", data: { from: row.status } });
  return { ok: true, stale, application: updated };
}

/** The user asks to try again: a failed application goes back to the queue, a parked one resumes. */
export async function retryApplication(db: Db, applicationId: string): Promise<TransitionResult> {
  const row = await loadApplication(db, applicationId);
  if (!row) return { ok: false, reason: "application not found", application: null };
  // The employer may already have it: say which first (markSent, or clearSubmitClick), then Retry can send it again.
  if (submitMayHaveHappened(row)) return { ok: false, reason: "submit was already clicked; say whether it reached the employer first", application: row };
  if (row.status === "failed") return transitionApplication(db, applicationId, "queued", { by: "user", message: "Retry requested by the user" });
  if (row.status === "needs_user") {
    const to = row.resumeId && row.approvedAt ? "applying" : "preparing";
    return transitionApplication(db, applicationId, to, { by: "user", message: "Resumed by the user" });
  }
  // One step left, tried again without the live view: a captcha is not always shown twice.
  if (row.status === "ready_to_finish") return transitionApplication(db, applicationId, "applying", { by: "user", message: "Tried again by the user" });
  return { ok: false, reason: `nothing to retry in ${row.status}`, application: row };
}
