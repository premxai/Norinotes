import type { ApplicationStatus } from "@norinote/shared";
import { and, applications, asc, desc, eq, inArray, isNotNull, jobs, lt, or, profiles, runEvents, sql } from "@norinote/db";
import type { Db } from "@norinote/db";
import type { Payload } from "@norinote/queue";
import { defaultUnknownFormHandler, driverForPosting, DRIVERS } from "./drivers/index.js";
import { isManagedForm } from "./drivers/managed.js";
import { submitFlow, FINISH_ACCOUNT_REASON, FINISH_CAPTCHA_REASON, submitAllowed } from "./flow.js";
import { loadApplyInputs, type ApplyInputs } from "./inputs.js";
import { stagehandFallback, type StagehandSecrets } from "./stagehand-fallback.js";
import { browserTier, prepareManagedView, runBrowser, stagehandEnabled, verificationBudget } from "./browser-router.js";
import { tenantAccount } from "./vault.js";
import { PoolRunError, type BrowserPool, type PoolArtifacts } from "./pool.js";
import { buildReceipt, type DraftedAnswer } from "./receipt.js";
import { keptDrafts } from "./review.js";
import { OWN_CHROME_REASON, parkForChrome, personSends } from "./person-sends.js";
import { companyGateFor, type CompanyGate } from "./gate.js";
import { recordStrategies, type WidgetStrategy } from "./recipes.js";
import { takePress } from "./press.js";
import { isTerminal, MAX_ATTEMPTS, submitMayHaveHappened } from "./state.js";
import { approveAndSubmit, loadApplication, logEvent, transitionApplication, type ApplicationRow } from "./store.js";
import { JOB_CLOSED_REASON, OPEN_CHECK_FRESH_MS, type StillOpen } from "./still-open.js";
import { startLiveFrames, type LiveFrameSink } from "./live.js";
import { ControlStopped, handoffFields, learnChanges, trackEdits, snapshot } from "./corrections.js";
import { fillFields, uploadBlocked, uploadsConfirmed } from "./fill.js";
import { displayUrl, openScreencast } from "./screencast.js";
import { applyLiveInput, type LiveInput, type LiveInputBus } from "./control.js";
import { detectCaptcha, discoverFields } from "./form.js";
import { PASSWORD_SCRIPT, runScript } from "./dom.js";
import type { Page } from "playwright";
import type { RunHandle } from "./pool.js";
import type {
  AiBrowserFallback, AwaitVerification, CodeWaiter, Driver, DriverContext, EventLevel, FillResult, LiveHandoff, NeedsUserKind, Preparer, SubmitResult, UnknownFormHandler,
} from "./types.js";

export type ApplyDeps = {
  inputs?: LiveInputBus;
  pool: BrowserPool;
  /** Tailors the resume and drafts answers (tailor + answers packages, wired by the worker). */
  preparer: Preparer;
  /**
   * Delivers the emailed verification code. Optional: without it (or `verification`) an email-code prompt parks the
   * application as needs_user with the reason. The owned-inbox flow plugs in here later.
   */
  codes?: CodeWaiter;
  /** The owned inbox's awaitVerification({ applicationId, since, timeoutMs }), when wired. Takes precedence over `codes`. */
  verification?: AwaitVerification;
  /** Hook for a future AI browser agent; unset = needs_user (today's behaviour). */
  aiFallback?: AiBrowserFallback;
  /** One application per company at a time, plus a cooldown. Default: the process-wide gate (APPLY_COMPANY_COOLDOWN_MS). */
  companyGate?: CompanyGate;
  /** Longest wait for the company gate before the step is retried later (default 120 s). */
  companyWaitMs?: number;
  /** Fallback for forms no driver recognises. Default: park as needs_user "This form type is not supported yet". */
  unknownForm?: UnknownFormHandler;
  /** Optional per-application credential provider; never forward answers or Workday credentials to arbitrary sites. */
  stagehandSecrets?: (applicationId: string) => Promise<StagehandSecrets | null>;
  drivers?: readonly Driver[];
  /** Test seam: how the inputs are read. Default: from the database. */
  loadInputs?: (db: Db, applicationId: string) => Promise<ApplyInputs>;
  /** How long to wait for an emailed code (default 90 s). */
  codeTimeoutMs?: number;
  /** Limit for fill + submit, excluding the code wait (default 150 s). */
  runTimeoutMs?: number;
  /** "Watch Nori apply": receives a viewport JPEG about every `liveFrameMs` while the run is on the page. Unset = none. */
  liveFrames?: LiveFrameSink;
  /**
   * The person sent this one themselves just now, so they are likely there: a bot check is handed to them on the page it
   * came up on, for this long, before the application parks for Finish. Unset = parks at once.
   */
  handoffNowMs?: number;
  /** Interval between live frames (default 1000 ms). */
  liveFrameMs?: number;
  /**
   * Is the job still open? Asked before preparing and before the browser step (`checkStillOpen`, wired by the worker).
   * Unset = not checked.
   */
  stillOpen?: (db: Db, jobId: string) => Promise<StillOpen>;
  now?: () => Date;
};

export type WaitingFor = "approval" | "user" | "code" | "concurrent" | "done";

export type StepResult = {
  applicationId: string;
  status: ApplicationStatus | "missing";
  /** This call moved the application to a new status (or finished the dry run back at prepared). */
  advanced: boolean;
  /** Nothing more to do until this happens. */
  waiting?: WaitingFor;
  /** A transient failure: the status is unchanged and calling again retries. The queue handler throws on this. */
  retry?: boolean;
  message?: string;
};

const DEFAULT_CODE_TIMEOUT_MS = 90_000;
/** The API stamps a mail when it arrives, the worker the click: their clocks may differ a little. */
const CODE_CLOCK_SLACK_MS = 5000;
const DEFAULT_RUN_TIMEOUT_MS = 150_000;

/** Applications whose browser step is running in this process. Guards against two workers' handlers overlapping on one. */
const inflight = new Set<string>();

const WAITING_AFTER: Partial<Record<ApplicationStatus, WaitingFor>> = { submitted: "done", failed: "done", needs_user: "user", ready_to_finish: "user", prepared: "approval" };

/** Walls only the person can get past, in Nori's live view: the application parks as ready_to_finish, not needs_user. */
const FINISH_REASON: Partial<Record<NeedsUserKind, string>> = { captcha: FINISH_CAPTCHA_REASON, account: FINISH_ACCOUNT_REASON };

const result = (applicationId: string, status: StepResult["status"], extra: Partial<StepResult> = {}): StepResult =>
  ({ applicationId, status, advanced: false, ...extra });

/**
 * Advance one application by one step and report. Safe to call again at any point (a retry after a crash, a duplicate
 * queue message): each step checks the current status first, moves it with an optimistic update, and does nothing when
 * the work is already done.
 *
 *   queued          -> preparing
 *   preparing       -> prepared | needs_user | failed         (runs the Preparer)
 *   prepared        -> waits for the user's click             (approveAndSubmit moves it to applying)
 *   applying        -> submitted | needs_user | failed | prepared (dry run)   (runs the browser)
 *   awaiting_code   -> applying again if the waiting page is gone
 *   needs_user      -> applying / preparing once the questions are answered
 *   ready_to_finish -> waits for the person's Finish (a captcha or a sign-in only they can do), or for them to send it
 *                      from their own Chrome (person-sends.ts)
 */
export async function runApplication(db: Db, applicationId: string, deps: ApplyDeps): Promise<StepResult> {
  const row = await loadApplication(db, applicationId);
  if (!row) return result(applicationId, "missing", { waiting: "done", message: "application not found" });

  switch (row.status) {
    case "queued": {
      const r = await transitionApplication(db, applicationId, "preparing", { from: "queued" });
      return result(applicationId, r.ok ? r.application.status : row.status, { advanced: r.ok && !r.noop });
    }
    case "preparing":
      return prepareStep(db, row, deps);
    case "prepared":
      return result(applicationId, "prepared", { waiting: "approval" });
    case "applying":
      return applyStep(db, row, deps);
    case "awaiting_code": {
      if (inflight.has(applicationId)) return result(applicationId, "awaiting_code", { waiting: "code" });
      // The run that was waiting is gone (restart): the page with the code box went with it. The site has not accepted
      // the application without the code, so starting over is safe.
      const r = await transitionApplication(db, applicationId, "applying", { from: "awaiting_code", message: "The page waiting for the code was lost; starting the form again" });
      return result(applicationId, r.ok ? r.application.status : row.status, { advanced: r.ok && !r.noop, ...(r.ok ? {} : { message: r.reason }) });
    }
    case "needs_user": {
      // Parked with questions: resume when they are answered. Parked without any (captcha, blocked site, unsupported form,
      // missing code): nothing the user can type, so only an explicit retryApplication moves it.
      if (row.pendingQuestions.length === 0) return result(applicationId, "needs_user", { waiting: "user", message: row.error ?? undefined });
      const to = row.resumeId && row.approvedAt ? "applying" : "preparing";
      const r = await transitionApplication(db, applicationId, to, { from: "needs_user", message: "The user answered; resuming" });
      if (r.ok) return result(applicationId, r.application.status, { advanced: !r.noop });
      return result(applicationId, "needs_user", { waiting: "user", message: r.reason });
    }
    case "ready_to_finish":
      return result(applicationId, "ready_to_finish", { waiting: "user", message: row.error ?? undefined });
    case "submitted":
    case "failed":
      return result(applicationId, row.status, { waiting: "done" });
  }
}

/** Calls `runApplication` until the application needs something from outside (a click, an answer, a code) or finishes. */
export async function driveApplication(db: Db, applicationId: string, deps: ApplyDeps, opts: { maxSteps?: number } = {}): Promise<StepResult> {
  let last = await runApplication(db, applicationId, deps);
  for (let i = 1; i < (opts.maxSteps ?? 8) && last.advanced && !last.waiting && !last.retry && last.status !== "missing" && !isTerminal(last.status); i++) {
    last = await runApplication(db, applicationId, deps);
  }
  return last;
}

/** How long a run may leave an application untouched before it counts as lost: apply.run's 20-minute lease, plus a margin. */
export const STALE_RUN_MS = 25 * 60_000;

const COMPANY_BUSY = "company busy";

/** A browser step of this process is on this application right now (Cancel is refused while one is). */
export const applicationInFlight = (applicationId: string): boolean => inflight.has(applicationId);

/**
 * How recently a run must have written something (the row, or a run event) to count as still on the employer's page.
 * A fill writes events as it goes, so a live run is never this quiet; a crashed one is. Cancel reads it.
 */
export const RUN_FRESH_MS = 2 * 60_000;

/** The last sign of a run for this application: its row's own update, or its newest run event, whichever is later. */
export async function runLastSeen(db: Db, applicationId: string): Promise<Date | null> {
  const [row] = await db.select({ updatedAt: applications.updatedAt }).from(applications).where(eq(applications.id, applicationId)).limit(1);
  const [event] = await db.select({ ts: runEvents.ts }).from(runEvents).where(eq(runEvents.applicationId, applicationId)).orderBy(desc(runEvents.ts)).limit(1);
  const seen = [row?.updatedAt, event?.ts].filter((d): d is Date => !!d);
  return seen.length ? new Date(Math.max(...seen.map((d) => d.getTime()))) : null;
}

/**
 * The queue has given up on this run (its retries are used up), so nobody is going to move the row: left in `applying` it
 * waits out `STALE_RUN_MS` while Cancel is refused. Moving it to `failed` now says what happened, and the person can
 * retry or cancel at once. A row whose submit click may have gone through is not touched: the runner reports that one
 * itself, and only the person may settle it.
 */
export async function failAbandonedRun(db: Db, applicationId: string, cause: unknown, opts: { now?: Date } = {}): Promise<boolean> {
  const row = await loadApplication(db, applicationId);
  if (!row || (row.status !== "applying" && row.status !== "awaiting_code")) return false;
  if (submitMayHaveHappened(row)) return false;
  // Nothing went wrong, it is only another person's turn at this company: `staleRuns` picks it up again.
  if (cause instanceof Error && cause.message === COMPANY_BUSY) return false;
  const message = `The apply run stopped before it finished: ${cause instanceof Error ? cause.message : String(cause)}`;
  const res = await transitionApplication(db, applicationId, "failed", { from: row.status, now: opts.now, error: message, message: `Failed: ${message}` });
  return res.ok && !res.noop;
}

/** `status` says which queue job picks it up: `prepare.application` for preparing, `apply.run` for the rest. */
export type StaleRun = { applicationId: string; status: "preparing" | "applying" | "awaiting_code" };

/**
 * Applications a lost run left behind: a deploy or crash in the middle of one, or a queue job that ran out of retries.
 * Nothing touched them for STALE_RUN_MS and no run of this process has them. The caller queues them again
 * (`prepare.application` for preparing, `apply.run` for the rest), and `runApplication` carries on from where they are;
 * it never clicks submit again when an earlier run may have (see applyStepInner).
 *
 * The same for work whose queue job was lost before any run began: an application still `queued`, and a prepared one the
 * person approved with Apply that was never taken to the form. `prepare.application` carries both on. A batch approves
 * its own, and while Nori is paused both wait for the person. A finished dry run looks the same (back to prepared, still
 * approved, attempts 0) but nothing was lost: it is left alone, so it never runs again, or for real, by itself.
 */
export async function staleRuns(db: Db, opts: { now?: Date; olderThanMs?: number; limit?: number } = {}): Promise<StaleRun[]> {
  const cutoff = new Date((opts.now ?? new Date()).getTime() - (opts.olderThanMs ?? STALE_RUN_MS));
  const rows = await db.select({ applicationId: applications.id, status: applications.status }).from(applications)
    .leftJoin(profiles, eq(profiles.userId, applications.userId))
    .where(and(lt(applications.updatedAt, cutoff), or(
      inArray(applications.status, ["preparing", "applying", "awaiting_code"]),
      and(
        sql`coalesce(${profiles.preferences} ->> 'noriPaused', 'false') <> 'true'`,
        or(eq(applications.status, "queued"), and(eq(applications.status, "prepared"), isNotNull(applications.approvedAt), eq(applications.attempts, 0),
          sql`coalesce(${applications.receipt} ->> 'dryRun', 'false') <> 'true'`)),
      ),
    )))
    .orderBy(asc(applications.updatedAt)).limit(opts.limit ?? 50);
  return rows.filter((r) => !inflight.has(r.applicationId))
    .map((r) => ({ applicationId: r.applicationId, status: r.status === "applying" || r.status === "awaiting_code" ? r.status : "preparing" }));
}

// ---------------------------------------------------------------------------------------------------------------------
// preparing
// ---------------------------------------------------------------------------------------------------------------------

/** The run-log step of an open check; its `data.state` is open, closed or unknown. */
export const STILL_OPEN_STEP = "still_open";

/**
 * Before an application is spent (prepared, or sent): is the job still open? A closed job closes the application
 * (`failed`, with the reason); an open one is not asked about again for `OPEN_CHECK_FRESH_MS`; a check that could not
 * tell (network trouble) lets the application go on. Null when the application goes on.
 */
async function closedJobStop(db: Db, row: ApplicationRow, deps: ApplyDeps, from: "preparing" | "applying"): Promise<StepResult | null> {
  if (!deps.stillOpen) return null;
  const [last] = await db.select({ ts: runEvents.ts }).from(runEvents)
    .where(and(eq(runEvents.applicationId, row.id), eq(runEvents.step, STILL_OPEN_STEP), sql`${runEvents.data}->>'state' = 'open'`))
    .orderBy(desc(runEvents.ts)).limit(1);
  if (last && Date.now() - last.ts.getTime() < OPEN_CHECK_FRESH_MS) return null;
  const check = await deps.stillOpen(db, row.jobId).catch((err): StillOpen => ({ state: "unknown", why: err instanceof Error ? err.message : String(err) }));
  const said = check.state === "open" ? "The job is still open" : check.state === "closed" ? "The job is closed" : "Could not tell whether the job is still open; going on";
  await logEvent(db, row.id, STILL_OPEN_STEP, `${said} (${check.why})`, { level: check.state === "open" ? "info" : "warn", data: { state: check.state, status: check.status ?? null, before: from === "preparing" ? "prepare" : "submit" } });
  if (check.state !== "closed") return null;
  const r = await transitionApplication(db, row.id, "failed", { from, error: JOB_CLOSED_REASON, message: JOB_CLOSED_REASON, data: { jobClosed: true } });
  return result(row.id, r.ok ? r.application.status : row.status, { advanced: r.ok && !r.noop, waiting: "done", message: JOB_CLOSED_REASON });
}

async function prepareStep(db: Db, row: ApplicationRow, deps: ApplyDeps): Promise<StepResult> {
  const id = row.id;
  const closed = await closedJobStop(db, row, deps, "preparing");
  if (closed) return closed;
  let outcome;
  try {
    outcome = await deps.preparer.prepare(id);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await logEvent(db, id, "prepare_error", `Preparing failed, will retry: ${message}`, { level: "warn" });
    return result(id, "preparing", { retry: true, message });
  }
  if (outcome.outcome === "needs_user") {
    const r = await transitionApplication(db, id, "needs_user", { from: "preparing", error: outcome.reason, pendingQuestions: outcome.pending ?? [], message: outcome.reason });
    return result(id, r.ok ? r.application.status : row.status, { advanced: r.ok && !r.noop, waiting: "user" });
  }
  if (outcome.outcome === "failed") {
    const r = await transitionApplication(db, id, "failed", { from: "preparing", error: outcome.error, message: outcome.error });
    return result(id, r.ok ? r.application.status : row.status, { advanced: r.ok && !r.noop, waiting: "done" });
  }
  const r = await transitionApplication(db, id, "prepared", { from: "preparing", message: "Resume and answers are ready" });
  if (r.ok) return result(id, "prepared", { advanced: !r.noop, waiting: "approval" });
  const failed = await transitionApplication(db, id, "failed", { from: "preparing", error: `Preparation ended without a usable resume: ${r.reason}` });
  return result(id, failed.ok ? failed.application.status : row.status, { advanced: failed.ok && !failed.noop, waiting: "done", message: r.reason });
}

// ---------------------------------------------------------------------------------------------------------------------
// applying
// ---------------------------------------------------------------------------------------------------------------------

type BrowserOutcome = { fill: FillResult; submit?: SubmitResult; screenshotPath?: string; driverName: string; fallback?: boolean; ownChrome?: boolean };

/** The receipt as it is now with `patch` on top, for a move that sets the receipt: what was prepared stays. */
async function receiptWith(db: Db, applicationId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
  const row = await loadApplication(db, applicationId);
  return { ...(row?.receipt ?? {}), ...patch };
}

/**
 * The browser try that just broke will be tried again, so it counts as an attempt now. Only a move into applying used to
 * count, and the queue's own retries never make one, so the limit was never reached.
 */
async function countRetry(db: Db, row: ApplicationRow): Promise<void> {
  await db.update(applications).set({ attempts: row.attempts + 1, updatedAt: new Date() })
    .where(and(eq(applications.id, row.id), eq(applications.status, "applying")));
}

/** A Finish session's page: every application in it runs on this one page, and walls are handed to the person. */
type Session = { page: Page; handle: RunHandle; handoff: (applicationId: string, kind: "captcha" | "account") => Promise<boolean> };

async function applyStep(db: Db, row: ApplicationRow, deps: ApplyDeps, session?: Session): Promise<StepResult> {
  const id = row.id;
  if (inflight.has(id)) return result(id, "applying", { waiting: "concurrent" });
  inflight.add(id);
  try {
    return await applyStepInner(db, row, deps, session);
  } finally {
    inflight.delete(id);
  }
}

async function applyStepInner(db: Db, row: ApplicationRow, deps: ApplyDeps, session?: Session): Promise<StepResult> {
  const id = row.id;
  const done = (to: ApplicationStatus, r: Awaited<ReturnType<typeof transitionApplication>>, extra: Partial<StepResult> = {}) =>
    result(id, r.ok ? r.application.status : to, { advanced: r.ok && !r.noop, waiting: WAITING_AFTER[to], ...extra, ...(r.ok ? {} : { message: r.reason }) });

  // A worker that died after clicking submit left the marker in the receipt: never click again on its own.
  if (submitMayHaveHappened(row)) {
    const reason = "Submit was already clicked on an earlier run, so Nori will not send it again. Check the employer's site or your email.";
    return done("needs_user", await transitionApplication(db, id, "needs_user", { from: "applying", error: reason, message: reason }));
  }

  const closed = await closedJobStop(db, row, deps, "applying");
  if (closed) return closed;

  let inputs: ApplyInputs;
  try {
    inputs = await (deps.loadInputs ?? loadApplyInputs)(db, id);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return done("failed", await transitionApplication(db, id, "failed", { from: "applying", error: `Cannot apply: ${message}`, message: `Cannot apply: ${message}` }));
  }

  const drivers = deps.drivers ?? DRIVERS;
  // A posting kept on the company's own careers site has no ATS in its address: the job's stored ATS picks the driver,
  // which follows the page's Apply step (an Ashby job on a company page, as a Greenhouse one is followed today).
  const driver = driverForPosting(inputs.applyUrl, inputs.atsType, drivers);
  // Every way to send ends here (a click, a batch, autopilot, Finish, Retry, a run queued before the switch went off): what
  // the person sends never reaches a browser of ours.
  if (personSends(inputs)) return done("ready_to_finish", await parkForChrome(db, id));
  const managed = driver && isManagedForm(driver.name);
  const eligible = !session && (!driver || managed || driver.name === "careers-site");
  const useStagehand = eligible && !deps.unknownForm && stagehandEnabled(inputs.applyUrl);
  const fallback = useStagehand
    ? stagehandFallback(db, inputs.companyKey ?? inputs.companyName, managed ? driver.name : inputs.atsType ?? driver?.name, {
      secrets: deps.stagehandSecrets, applicant: { userId: row.userId, jobId: row.jobId },
    })
    : eligible ? deps.unknownForm : undefined;
  // Real submission only when ALLOW_REAL_SUBMIT is exactly "true" (checked again by the driver before the click).
  const dryRun = process.env.ALLOW_REAL_SUBMIT !== "true";
  const driverName = driver?.name ?? "unknown";
  const now = deps.now ?? (() => new Date());

  // Driver events arrive synchronously; write them in order and wait for them before moving on.
  let events: Promise<unknown> = Promise.resolve();
  const flush = () => events;
  const onEvent: DriverContext["onEvent"] = (step, message, data, level?: EventLevel) => {
    events = events.then(async () => {
      await logEvent(db, id, step, message, { level: level ?? "info", data: data ?? null });
    }).catch(() => {});
  };

  // The click is the one step that cannot be undone: it is stored, and the write confirmed, before the driver clicks.
  // A code that went missing, or a captcha that held the form, on an earlier run says nothing about this click, so their
  // marks go.
  let clickedAt: Date | undefined;
  const holder = `run:${crypto.randomUUID()}`;
  const recordSubmitClick = async () => {
    await flush();
    const again = clickedAt !== undefined;
    clickedAt = now();
    const marked = await db.transaction(async (tx) => {
      // The one gate (press.ts). A later press of this run is its own form, held for a code or a check.
      if (!await takePress(tx, id, { holder, now: clickedAt!, again })) return false;
      const stored = await tx.update(applications)
        .set({ receipt: sql`coalesce(${applications.receipt}, '{}'::jsonb) || '{"submitClicked":true,"awaitingCode":false,"codeMissing":false,"captchaHeld":false}'::jsonb`, updatedAt: new Date() })
        .where(and(eq(applications.id, id), eq(applications.status, "applying"),
          inputs.evidenceVersion === undefined ? undefined : sql`
            ${applications.approvedAt} is not null and ${applications.resumeId} = ${row.resumeId}
            and exists (select 1 from users u where u.id = ${applications.userId} and u.evidence_version = ${inputs.evidenceVersion})`))
        .returning({ id: applications.id });
      if (!stored.length) tx.rollback();
      return true;
    }).catch(() => false);
    if (!marked) throw new Error("Could not record the submit click, so submit was not clicked");
  };

  let activePage: Page;
  const portal = driver?.name ?? (inputs.atsType === "oracle" ? "oracle" : "careers-site");
  const account = !session && !dryRun && (driverName === "workday" || useStagehand) && deps.verification && process.env.VAULT_MASTER_KEY ? {
    tenantAccount: tenantAccount(db, row.userId, portal, inputs.companyName),
    waitForVerification: deps.verification,
  } : {};
  const preserved = new Set<string>();
  const corrections = new Map<string, FillResult["fields"][number]>();
  const strategies: Record<string, WidgetStrategy> = {};
  let controlling = false;
  const control = async (kind: LiveHandoff["kind"]) => {
    controlling = true;
    await flush();
    try {
      const root = ctx.formRoot ?? activePage;
      const before = kind === "account" || ctx.tenantAccount ? null : await snapshot(root).catch(() => null);
      const edits = kind === "manual" || before ? await trackEdits(root) : null;
      const original = activePage.url?.();
      const passed = kind === "manual"
        ? await handOffToPerson(db, activePage, id, kind, { ...deps, inputs: deps.inputs! })
        : session ? await session.handoff(id, kind)
        : await handOffToPerson(db, activePage, id, kind, { ...deps, inputs: deps.inputs!, handoffTimeoutMs: deps.handoffNowMs });
      if (!passed) return false;
      if (kind === "manual" && new URL(original).origin !== new URL(activePage.url()).origin) return false;
      const touched = new Set<string>();
      const choices = await edits?.(await discoverFields(root), touched).catch(() => undefined);
      for (const key of touched) preserved.add(key);
      if (before) {
        const after = await snapshot(root).catch(() => null);
        for (const key of touched) if (!after?.has(key)) corrections.delete(key);
        if (after) await learnChanges(db, row.userId, before, after, preserved, strategies, corrections, choices);
      }
      return true;
    } finally {
      controlling = false;
    }
  };
  // Held only while another browser is free, so one person's bot check never keeps everybody else's applications waiting.
  const holdForPerson = async (kind: "captcha" | "account") => {
    const { active, size, waiting } = deps.pool.stats();
    return kind === "captcha" && active < size && !waiting ? control(kind) : false;
  };
  const canHold = !session && !fallback && !managed && !!driver && !!deps.handoffNowMs && !!deps.inputs;
  const ctx: DriverContext = {
    uploadChecks: new Map(),
    preserved,
    ...(driverName === "workday" ? account : {}),
    applicationId: id,
    applyUrl: inputs.applyUrl,
    jobTitle: inputs.jobTitle,
    companyName: inputs.companyName,
    profile: inputs.profile,
    resumePdfPath: inputs.resumePdfPath,
    answers: inputs.answers,
    dryRun,
    onEvent,
    recordSubmitClick,
    ...(inputs.strategyHints ? { strategyHints: inputs.strategyHints } : {}),
    ...(session ? { handoff: control } : canHold ? { handoff: holdForPerson } : {}),
    ...(deps.codes || deps.verification ? {
      waitForCode: async (hint: string) => {
        await flush();
        const timeoutMs = verificationBudget(activePage, deps.codeTimeoutMs ?? DEFAULT_CODE_TIMEOUT_MS);
        if (!timeoutMs) return null;
        // The site mails the code on the click, often before the page asks for it. A few seconds more for two machines' clocks.
        const since = new Date((clickedAt ?? now()).getTime() - CODE_CLOCK_SLACK_MS);
        await transitionApplication(db, id, "awaiting_code", { from: "applying", receipt: await receiptWith(db, id, { submitClicked: true, awaitingCode: true }), message: "Waiting for the emailed verification code" });
        let code: string | null = null;
        let found = "Code received";
        if (deps.verification) {
          const got = await deps.verification({ applicationId: id, since, timeoutMs, accept: "code" }).catch(() => null);
          code = got?.type === "code" ? got.code : null;
          if (code) found = codeFoundMessage(got?.source, got?.from);
        } else if (deps.codes) {
          code = await deps.codes.waitForCode(id, { hint, timeoutMs });
        }
        // The message says where the code came from, never the code itself.
        await transitionApplication(db, id, "applying", { from: "awaiting_code", receipt: await receiptWith(db, id, { submitClicked: true, awaitingCode: false }), message: code ? found : "No code arrived" });
        return activePage.isClosed?.() ? null : code;
      },
    } : {}),
  };
  await logEvent(db, id, "apply_start", `Applying through ${driverName}${dryRun ? " (dry run)" : ""}`, { data: { url: inputs.applyUrl, attempt: row.attempts, dryRun } });

  // One application per company at a time, and a cooldown between two.
  const gate = deps.companyGate ?? companyGateFor(db);
  const release = await gate.acquire(inputs.companyKey ?? inputs.companyName, deps.companyWaitMs ?? 120_000);
  if (!release) {
    await logEvent(db, id, "company_busy", "Another application to this company is being sent. Nori tries this one again by itself", { level: "warn" });
    return result(id, "applying", { retry: true, message: COMPANY_BUSY });
  }

  let outcome: BrowserOutcome;
  let artifacts: PoolArtifacts = {};
  try {
    const watched = async (page: Page, handle: RunHandle): Promise<BrowserOutcome> => {
      activePage = page;
      const sink = ctx.tenantAccount || fallback ? undefined : deps.liveFrames;
      let requested = false;
      let skip = false;
      const bus = sink && driver && !managed ? deps.inputs : undefined;
      const off = await bus?.subscribe(id, (input) => {
        if (controlling) return;
        if (input.kind === "take") requested = true;
        if (input.kind === "cancel") skip = true;
      });
      if (bus) ctx.checkpoint = async () => {
        if (skip) return "cancel";
        if (!requested) return;
        requested = false;
        return await control("manual") ? "resume" : "cancel";
      };
      let lastUrl: string | undefined;
      const updateView = async (canControl: boolean) => {
        const url = canControl ? displayUrl(page.url()) : "";
        if (lastUrl === url && canControl) return;
        lastUrl = url;
        await db.update(applications).set({
          receipt: sql`coalesce(${applications.receipt}, '{}'::jsonb) || ${JSON.stringify({ canControl, currentUrl: url })}::jsonb`,
        }).where(and(eq(applications.id, id), eq(applications.status, "applying")));
      };
      const stopLive = sink ? startLiveFrames(page, async (jpeg) => {
        if (controlling || await page.locator?.('input[type=password],input[autocomplete=one-time-code]').count()) return;
        if (bus) await updateView(true);
        await sink({ applicationId: id, userId: row.userId, jpeg });
      }, deps.liveFrameMs ?? 1000, !!bus || !!session) : null;
      try {
        return await onPage(page, handle);
      } catch (err) {
        if (!(err instanceof ControlStopped)) throw err;
        return { driverName, fill: { status: "needs_user", fields: [], files: [], pending: [], formUrl: null, durationMs: 0,
          needsUser: { kind: "other", reason: "You stopped the live view. Review the application before trying again." } } };
      } finally {
        await Promise.all([off?.(), stopLive?.()]);
        if (bus) await updateView(false).catch(() => {});
      }
    };
    const run = session
      ? { value: await watched(session.page, session.handle), artifacts: {} }
      : await runBrowser(deps.pool, useStagehand ? "stagehand" : inputs.atsType ?? driverName, id, watched, {
        timeoutMs: (deps.runTimeoutMs ?? DEFAULT_RUN_TIMEOUT_MS) + (deps.codeTimeoutMs ?? DEFAULT_CODE_TIMEOUT_MS) + (account.tenantAccount ? 180_000 : 0) + (canHold ? deps.handoffNowMs! : 0),
        owner: row.userId, personal: !!account.tenantAccount || useStagehand || !!(deps.inputs && deps.liveFrames && driver && !managed),
      });
    outcome = run.value;
    artifacts = run.artifacts;
    async function onPage(page: Parameters<Parameters<BrowserPool["run"]>[1]>[0], handle: Parameters<Parameters<BrowserPool["run"]>[1]>[1]): Promise<BrowserOutcome> {
      // A posting that led on to one of the systems the person sends (a Greenhouse job with a Lever form).
      const landedOnTheirs = (fill: FillResult) => [page.url?.(), ctx.formRoot?.url?.(), fill.formUrl].some((applyUrl) => personSends({ atsType: inputs.atsType, applyUrl }));
      const recheckUploads = async (fill: FillResult) => await uploadsConfirmed(ctx) ? fill : uploadBlocked(fill);
      const runFallback = async (handler: UnknownFormHandler): Promise<BrowserOutcome> => {
        const fallbackCtx = { ...ctx, ...account };
        const fill = await recheckUploads(managed && useStagehand
          ? await driver.fill(page, { ...fallbackCtx, managedForm: handler })
          : await handler.handle(page, fallbackCtx));
        if (fill.status === "filled" && !fill.pending.length && submitAllowed(ctx) && landedOnTheirs(fill)) return { fill, driverName, ownChrome: true };
        // Only the built-in managed handler can authorize submission, never an injected fallback.
        const submit = useStagehand && fill.status === "filled" && !fill.pending.length && submitAllowed(ctx)
          ? await submitFlow(page, ctx, { name: driverName }) : undefined;
        return { fill, submit, driverName, fallback: true };
      };
      if (fallback && (!driver || managed)) return runFallback(fallback);
      let fill = driver ? await driver.fill(page, ctx) : await defaultUnknownFormHandler.handle(page, ctx);
      if (fallback && driver?.name === "careers-site" && (fill.needsUser?.kind === "unsupported" || (useStagehand && fill.needsUser?.kind === "account"))) {
        return runFallback(fallback);
      }
      // A future AI browser agent may take over an unknown form or fields that failed read-back; unset, nothing changes.
      if (deps.aiFallback && fill.status === "needs_user" && (fill.needsUser?.kind === "unsupported" || (fill.needsUser?.kind === "questions" && fill.pending.length > 0 && !driver))) {
        const helped = await deps.aiFallback.assist(page, { applicationId: id, reason: driver ? "read_back_failed" : "unknown_form", fields: fill.pending.map((p) => ({ label: p.text, reason: "pending" })) }).catch(() => false);
        if (helped) ctx.onEvent("ai_fallback", "The AI browser fallback reported success; re-reading the form");
        if (helped && driver) fill = await driver.fill(page, ctx);
      }
      if (fill.status === "failed" || (fill.needsUser && fill.needsUser.kind !== "questions")) handle.keepArtifacts();
      if (fill.status !== "filled") return { fill: await recheckUploads(fill), driverName } satisfies BrowserOutcome;

      const screenshotPath = await handle.screenshot("filled");
      while (ctx.checkpoint) {
        const state = await ctx.checkpoint();
        if (!state) break;
        if (state === "cancel") throw new ControlStopped();
        const root = ctx.formRoot ?? activePage;
        const fields = await discoverFields(root);
        if (!fields.length) throw new ControlStopped();
        const rest = await fillFields(root, ctx, fields, ctx.strategyHints);
        if (rest.uploadFailed) return { driverName, fill: uploadBlocked(fill) };
        if (rest.pending.length) return { driverName, fill: { ...fill, status: "needs_user", pending: rest.pending,
          ...(rest.pending.some(p => p.type === "file") ? { fields: fill.fields.filter(f => f.kind !== "file"), files: [] } : {}),
          needsUser: { kind: "questions", reason: "A required answer is still missing." } } };
      }
      fill = await recheckUploads(fill);
      if (fill.status !== "filled" || !driver || !submitAllowed(ctx)) return { fill, screenshotPath, driverName } satisfies BrowserOutcome;
      if (landedOnTheirs(fill)) return { fill, screenshotPath, driverName, ownChrome: true } satisfies BrowserOutcome;
      const submit = await driver.submit(page, ctx);
      if (submit.needsUser?.kind === "blocked") {
        fill = { ...fill, fields: handoffFields(fill.fields, preserved, corrections) };
      }
      if (submit.status === "failed") handle.keepArtifacts();
      const after = await handle.screenshot(submit.status === "submitted" ? "submitted" : "after-submit");
      return { fill, submit, screenshotPath: after ?? screenshotPath, driverName } satisfies BrowserOutcome;
    }
  } catch (err) {
    await release();
    await flush();
    artifacts = err instanceof PoolRunError ? err.artifacts : {};
    const message = err instanceof Error ? err.message : String(err);
    const latest = (await loadApplication(db, id)) ?? row;
    const emptyFill: FillResult = { status: "failed", formUrl: null, fields: [], files: [], pending: [], durationMs: 0 };
    const receipt = { ...(latest.receipt ?? {}), ...buildReceipt({ driver: driverName, dryRun, fill: emptyFill, ...artifactPaths(artifacts), now: now() }),
      submitClicked: submitMayHaveHappened(latest) || latest.receipt?.submitClicked === true } as Record<string, unknown>;
    if (receipt.submitClicked) {
      const error = `The run broke after submit was clicked (${message}). The employer may have the application: check before trying again.`;
      return done("failed", await transitionApplication(db, id, "failed", { from: latest.status === "awaiting_code" ? "awaiting_code" : "applying", error, receipt, message: error }));
    }
    if (latest.attempts < MAX_ATTEMPTS && !(err instanceof PoolRunError && err.timedOut && latest.attempts >= 2)) {
      await logEvent(db, id, "apply_retry", `Browser step failed, will retry (attempt ${latest.attempts} of ${MAX_ATTEMPTS}): ${message}`, { level: "warn", data: { ...artifacts } });
      await countRetry(db, latest);
      return result(id, "applying", { retry: true, message });
    }
    return done("failed", await transitionApplication(db, id, "failed", { from: "applying", error: message, receipt, message: `Failed after ${latest.attempts} attempts: ${message}` }));
  }
  await release();
  await flush();

  const { fill, submit } = outcome;
  if (inputs.fingerprint && (Object.keys(strategies).length || Object.keys(fill.strategies ?? {}).length)) {
    await recordStrategies(db, inputs.fingerprint, { ...fill.strategies, ...strategies }, fill.healed === true || Object.keys(strategies).length > 0).catch(() => {});
  }
  const latest = (await loadApplication(db, id)) ?? row;
  // The stored mark wins over what the driver reported: a click that threw half way may still have gone through.
  const clickRecorded = submitMayHaveHappened(latest);
  const prepared = latest.receipt?.prepared;
  const receiptFor = (extra: Partial<Parameters<typeof buildReceipt>[0]> = {}): Record<string, unknown> => ({
    ...(buildReceipt({ driver: driverName, dryRun, fill, submit, screenshotPath: outcome.screenshotPath, ...artifactPaths(artifacts), drafted: keptDrafts((prepared as { drafted?: DraftedAnswer[] } | undefined)?.drafted, inputs.answers), now: now(), ...extra }) as unknown as Record<string, unknown>),
    ...(clickRecorded ? { submitClicked: true } : {}),
    ...(prepared ? { prepared } : {}),
    ...(fill.timings ? { timings: { ...fill.timings, ...(submit ? { submitMs: submit.durationMs } : {}) } } : {}),
  });

  // Filling stopped at a captcha or a sign-in with every answer in hand: one step left, for the person in the live view.
  const finishReason = !outcome.fallback && fill.status === "needs_user" && fill.pending.length === 0 && fill.needsUser ? FINISH_REASON[fill.needsUser.kind] : undefined;
  if (finishReason) {
    return done("ready_to_finish", await transitionApplication(db, id, "ready_to_finish", {
      from: "applying", error: finishReason, receipt: receiptFor(), message: finishReason, data: { kind: fill.needsUser!.kind },
    }));
  }
  // Filling stopped: something is for the person.
  if (fill.status === "needs_user") {
    const reason = fill.needsUser?.reason ?? "Needs your input";
    return done("needs_user", await transitionApplication(db, id, "needs_user", {
      from: "applying", error: reason, pendingQuestions: fill.pending, receipt: receiptFor(), message: reason,
      data: { kind: (fill.needsUser?.kind ?? "other") satisfies NeedsUserKind, pending: fill.pending.map((p) => p.text) },
    }));
  }
  if (fill.status === "failed") {
    const error = fill.error ?? "The form could not be filled";
    return done("failed", await transitionApplication(db, id, "failed", { from: "applying", error, receipt: receiptFor(), message: error }));
  }

  if (outcome.ownChrome) return done("ready_to_finish", await parkForChrome(db, id, receiptFor()));

  // Filled, and not allowed (or not asked) to submit: dry run.
  if (!submit) {
    return done("prepared", await transitionApplication(db, id, "prepared", {
      from: "applying", receipt: receiptFor({ dryRun: true }), message: "Dry run: the form is filled; stopped before submit", data: { dryRun: true },
    }));
  }

  if (submit.status === "submitted") {
    return done("submitted", await transitionApplication(db, id, "submitted", {
      from: "applying", receipt: receiptFor(), message: submit.confirmationText ?? "Submitted", data: { confirmed: Boolean(submit.confirmationText) },
    }));
  }
  // The click met a captcha challenge: the challenge holds the form until it is solved, so nothing was sent yet.
  if (submit.status === "needs_user" && submit.needsUser?.kind === "captcha") {
    const status = outcome.fallback ? "needs_user" : "ready_to_finish";
    const reason = outcome.fallback ? submit.needsUser.reason : FINISH_CAPTCHA_REASON;
    return done(status, await transitionApplication(db, id, status, {
      from: "applying", error: reason, pendingQuestions: [], receipt: { ...receiptFor(), captchaHeld: true }, message: reason, data: { kind: "captcha", afterSubmit: true },
    }));
  }
  if (submit.status === "needs_user") {
    const reason = submit.needsUser?.reason ?? "Needs your input";
    // After the click the site asked for an emailed code and none came: it never took the application, so a retry is safe.
    const codeMissing = submit.submitClicked && submit.needsUser?.kind === "verification_code";
    return done("needs_user", await transitionApplication(db, id, "needs_user", {
      from: "applying", error: reason, pendingQuestions: [], receipt: { ...receiptFor(), ...(codeMissing ? { codeMissing: true } : {}) }, message: reason, data: { kind: submit.needsUser?.kind ?? "other" },
    }));
  }
  // Submit failed. Before the click it is safe to try again; after, it is not.
  const error = submit.error ?? "Submit failed";
  if (submit.submitClicked || clickRecorded) {
    const after = `The run stopped at the submit click (${error}). The employer may have the application: check before trying again.`;
    return done("failed", await transitionApplication(db, id, "failed", { from: "applying", error: after, receipt: receiptFor(), message: after }));
  }
  if (latest.attempts < MAX_ATTEMPTS) {
    await logEvent(db, id, "apply_retry", `Submit failed before the click, will retry: ${error}`, { level: "warn" });
    await countRetry(db, latest);
    return result(id, "applying", { retry: true, message: error });
  }
  return done("failed", await transitionApplication(db, id, "failed", { from: "applying", error, receipt: receiptFor(), message: error }));
}

const artifactPaths = (a: PoolArtifacts): { screenshotPath?: string; tracePath?: string } => ({
  ...(a.screenshotPath ? { screenshotPath: a.screenshotPath } : {}),
  ...(a.tracePath ? { tracePath: a.tracePath } : {}),
});

// ---------------------------------------------------------------------------------------------------------------------
// Finish: the person does the last step in the live view
// ---------------------------------------------------------------------------------------------------------------------

/** Applications one Finish session takes, one after another on one page. */
export const MAX_FINISH_BATCH = 5;
const DEFAULT_HANDOFF_MS = 10 * 60_000;

export type FinishDeps = ApplyDeps & {
  /** Where the person's clicks and keys arrive from (POST /api/applications/:id/live/input). */
  inputs: LiveInputBus;
  /** How long Nori waits for the person at one wall (default 10 minutes). */
  handoffTimeoutMs?: number;
  /** How often Nori looks whether the wall is gone (default 1 s). */
  handoffPollMs?: number;
};

/** Opens (or with null, closes) the hand-off on the receipt, merged in place like the submit click. */
const setHandoff = (db: Db, applicationId: string, handoff: LiveHandoff | null) =>
  db.update(applications)
    .set({ receipt: sql`coalesce(${applications.receipt}, '{}'::jsonb) || jsonb_build_object('handoff', ${JSON.stringify(handoff)}::jsonb)`, updatedAt: new Date() })
    .where(eq(applications.id, applicationId));

const wallCleared = async (page: Page, kind: "captcha" | "account"): Promise<boolean> =>
  kind === "captcha" ? (await detectCaptcha(page)) === null : !(await runScript<boolean>(page, PASSWORD_SCRIPT).catch(() => true));

/**
 * Hands one wall to the person: the receipt says so (the dashboard makes the live view clickable), their inputs are played
 * on the page, and Nori looks every `handoffPollMs` whether the wall is gone (twice in a row, or once after the person
 * says done). Resolves false when they stop, the wait runs out, or the page is gone. Inputs are never logged or stored.
 */
async function handOffToPerson(db: Db, page: Page, applicationId: string, kind: LiveHandoff["kind"], deps: FinishDeps): Promise<boolean> {
  const timeoutMs = deps.handoffTimeoutMs ?? DEFAULT_HANDOFF_MS;
  const pollMs = deps.handoffPollMs ?? 1000;
  const inbox: LiveInput[] = [];
  let wake: (() => void) | null = null;
  const since = (deps.now ?? (() => new Date()))().toISOString();
  const receive = (input: LiveInput) => {
    if (input.kind === "mousemove" && inbox.at(-1)?.kind === "mousemove") inbox.pop();
    inbox.push(input);
    wake?.();
  };
  const cast = openScreencast(page, receive);
  const off = await deps.inputs.subscribe(applicationId, (input) => {
    if (input.kind === "take") return;
    if (input.kind !== "stream") receive(input);
    else if (input.since === since) cast.connect(input.token, input.instance);
  });
  let outcome: "done" | "cancelled" | "timeout" = "timeout";
  try {
    await prepareManagedView(page);
    await setHandoff(db, applicationId, { kind, since });
    await logEvent(db, applicationId, "handoff", kind === "manual" ? "You have control. Hand back to Nori when ready." : kind === "captcha"
      ? "Your turn: solve the captcha in the live view. Nori carries on once it's gone."
      : "Your turn: sign in in the live view. Nori fills the form once you're in. Nori never stores your password.", { data: { kind } });
    const deadline = Date.now() + timeoutMs;
    let lastLook = 0;
    let clearLooks = 0;
    while (Date.now() < deadline && !page.isClosed()) {
      let checkNow = false;
      while (inbox.length) {
        const input = inbox.shift()!;
        if (input.kind === "cancel") outcome = "cancelled";
        else if (input.kind === "done") checkNow = true;
        else await applyLiveInput(page, input).catch(() => {});
      }
      if (outcome === "cancelled") break;
      if (checkNow || Date.now() - lastLook >= pollMs) {
        lastLook = Date.now();
        if (kind === "manual") {
          if (checkNow) { outcome = "done"; break; }
        } else clearLooks = (await wallCleared(page, kind).catch(() => false)) ? clearLooks + 1 : 0;
        if (clearLooks >= 2 || (checkNow && clearLooks >= 1)) { outcome = "done"; break; }
      }
      if (!inbox.length) await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.max(50, pollMs - (Date.now() - lastLook)));
        wake = () => { clearTimeout(timer); resolve(); };
      });
      wake = null;
    }
  } finally {
    await Promise.all([setHandoff(db, applicationId, null), off(), cast.stop()]);
  }
  await logEvent(db, applicationId, "handoff_done", outcome === "done" ? "Thanks, Nori takes it from here"
    : outcome === "cancelled" ? "You stopped the live view" : `Nobody took the step in ${Math.round(timeoutMs / 60_000)} minutes`, { data: { kind, outcome } });
  return outcome === "done";
}

/**
 * A Finish session: consecutive local applications share one fresh context. Managed sessions are isolated per job. Each is
 * filled again from its recipe and answers; at the captcha or sign-in Nori hands the page to the person in the live view,
 * waits until it is done, then submits. A sign-in carries over to the next application in the session; the context, and
 * with it every sign-in, is thrown away at the end. Nothing in the session is traced or kept as a failure screenshot.
 * An application the person did not get past goes back to ready_to_finish.
 */
export async function finishApplications(db: Db, userId: string, applicationIds: string[], deps: FinishDeps): Promise<StepResult[]> {
  let ids = [...new Set(applicationIds)].slice(0, MAX_FINISH_BATCH);
  const rows = await db.select({ id: applications.id, ats: jobs.atsType, applyUrl: jobs.applyUrl }).from(applications)
    .innerJoin(jobs, eq(jobs.id, applications.jobId))
    .where(and(inArray(applications.id, ids), eq(applications.userId, userId), eq(applications.status, "ready_to_finish")));
  // The person sends these from their own Chrome: no browser is opened, and they stay as they are.
  const theirs = ids.filter((id) => rows.some((r) => r.id === id && personSends({ atsType: r.ats, applyUrl: r.applyUrl })));
  ids = ids.filter((id) => !theirs.includes(id));
  const groups: { ats: string; ids: string[] }[] = [];
  for (const id of ids) {
    const ats = rows.find((r) => r.id === id)?.ats ?? "";
    const last = groups.at(-1);
    if (last && browserTier(last.ats) === "local-fly" && browserTier(ats) === "local-fly") last.ids.push(id);
    else groups.push({ ats, ids: [id] });
  }
  const results: StepResult[] = theirs.map((id) => result(id, "ready_to_finish", { waiting: "user", message: OWN_CHROME_REASON }));
  for (const group of groups) results.push(...await finishGroup(db, userId, group.ids, group.ats, deps));
  return results;
}

async function finishGroup(db: Db, userId: string, ids: string[], ats: string, deps: FinishDeps): Promise<StepResult[]> {
  const results: StepResult[] = [];
  const perApp = (deps.runTimeoutMs ?? DEFAULT_RUN_TIMEOUT_MS) + (deps.codeTimeoutMs ?? DEFAULT_CODE_TIMEOUT_MS) + (deps.handoffTimeoutMs ?? DEFAULT_HANDOFF_MS);
  const backToFinish = async (id: string, why: string) => {
    const r = await transitionApplication(db, id, "ready_to_finish", { from: "applying", error: `${why} Press Finish to try again.`, message: why });
    return result(id, r.ok ? r.application.status : "applying", { advanced: r.ok && !r.noop, waiting: "user", message: why });
  };
  let current: string | null = null;
  try {
    await runBrowser(deps.pool, ats, `finish-${userId}`, async (page, handle) => {
      const session: Session = { page, handle, handoff: (id, kind) => handOffToPerson(db, page, id, kind, deps) };
      for (const id of ids) {
        const row = await loadApplication(db, id);
        if (!row || row.userId !== userId || row.status !== "ready_to_finish") {
          results.push(result(id, row?.userId === userId ? row.status : "missing", { message: "not waiting for its last step" }));
          continue;
        }
        const moved = await transitionApplication(db, id, "applying", { from: "ready_to_finish", by: "user", message: "Finish pressed: Nori fills it again and hands you the last step" });
        if (!moved.ok) { results.push(result(id, row.status, { message: moved.reason })); continue; }
        current = id;
        const step = await applyStep(db, moved.application, deps, session);
        current = null;
        // A try that broke is not retried in the background, where nobody could take the step: it waits for Finish.
        results.push(step.retry && step.status === "applying" ? await backToFinish(id, `The run broke (${step.message ?? "unknown error"}).`) : step);
      }
    }, { manualFinish: true, personal: true, owner: userId, timeoutMs: perApp * Math.max(1, ids.length) });
  } catch (err) {
    if (current) results.push(await backToFinish(current, `The live view stopped (${err instanceof Error ? err.message : String(err)}).`));
    else if (!results.length && browserTier(ats) === "managed-cloud") {
      const message = "Could not open the managed live view. Press Finish to try again.";
      for (const id of ids) {
        await logEvent(db, id, "handoff_unavailable", message, { level: "warn" });
        results.push(result(id, "ready_to_finish", { waiting: "user", message }));
      }
    }
  }
  return results;
}

/** Handler for `apply.finish`: one Finish session for the person's chosen applications. */
export function createFinishHandler(db: Db, deps: FinishDeps): (payload: Payload<"apply.finish">) => Promise<void> {
  return async (payload) => { await finishApplications(db, payload.userId, payload.applicationIds, deps); };
}

// ---------------------------------------------------------------------------------------------------------------------
// Queue handlers
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Handler for `apply.run`: a click or autopilot approves a prepared application (idempotent), then the browser step runs.
 * Throws on a transient failure so the queue retries with backoff. Autopilot's daily cap is checked by whoever enqueues.
 */
export function createApplyHandler(db: Db, deps: ApplyDeps): (payload: Payload<"apply.run">) => Promise<void> {
  return async (payload) => {
    const approved = await approveAndSubmit(db, payload.applicationId);
    if (!approved.ok) await logEvent(db, payload.applicationId, "apply_run", `Not started (${payload.trigger}): ${approved.reason}`, { level: "warn" });
    const last = await driveApplication(db, payload.applicationId, payload.trigger === "click" ? deps : { ...deps, handoffNowMs: undefined });
    if (last.retry) throw new Error(last.message ?? "apply step failed; retrying");
  };
}

/** Handler for `prepare.application`: runs the Preparer and stops at `prepared` (or `needs_user`). */
export function createPrepareHandler(db: Db, deps: ApplyDeps): (payload: Payload<"prepare.application">) => Promise<void> {
  return async (payload) => {
    const last = await driveApplication(db, payload.applicationId, deps);
    if (last.retry) throw new Error(last.message ?? "prepare step failed; retrying");
  };
}

/** The run log line for a code that arrived: where it came from (and who sent it), never the code. */
export function codeFoundMessage(source: "gmail" | "typed" | "email" | undefined, from: string | undefined): string {
  const sender = from?.match(/<([^>]+)>/)?.[1] ?? from?.trim();
  const by = sender ? ` (from ${sender})` : "";
  if (source === "gmail") return `Found the code in your Gmail${by}; entering it`;
  if (source === "typed") return "Using the code you typed";
  return `Code received by email${by}; entering it`;
}
