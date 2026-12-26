/**
 * The application state machine, as pure functions: which moves are legal, what blocks them, what a move changes.
 * Nothing here touches the database or a browser. `store.ts` applies these moves with an optimistic update and logs a
 * run event for each one.
 *
 *   queued -> preparing -> prepared -> applying -> awaiting_code -> submitted | needs_user | ready_to_finish | failed
 *
 * Also legal: awaiting_code -> applying (the code arrived, or the waiting page was lost), needs_user -> applying (the
 * person answered), applying -> prepared (a dry run filled the form and stopped before submit), failed -> queued (the
 * person asked to retry), ready_to_finish -> applying (the person pressed Finish: Nori fills the form again and hands
 * the captcha or sign-in to them in the live view), and ready_to_finish | needs_user | failed -> submitted: the person says it reached
 * the employer after all ("Marked as sent by you"). ready_to_finish -> needs_user: the form in the person's own Chrome asked something new,
 * refused, or gave no clear answer to Submit (sending.ts).
 *
 * An application whose submit click may have gone through is the one case the worker cannot resolve: someone has to say
 * whether the employer has it. `clearSubmitClick` (store.ts) is the other answer, "it didn't go through": it closes the
 * record of the press (press.ts) so Retry may send it again.
 */
import type { ApplicationStatus } from "@norinote/shared";
import { TERMINAL_APPLICATION_STATUSES } from "@norinote/shared";

/** Real attempts at the browser step before an application is parked as failed. */
export const MAX_ATTEMPTS = 3;

export const TRANSITIONS: Readonly<Record<ApplicationStatus, readonly ApplicationStatus[]>> = {
  // queued, prepared and failed go to needs_user only when the person pressed Submit in a form that was still open (sending.ts).
  queued: ["preparing", "needs_user", "failed"],
  preparing: ["prepared", "needs_user", "failed"],
  prepared: ["applying", "needs_user", "failed"],
  applying: ["awaiting_code", "submitted", "needs_user", "ready_to_finish", "failed", "prepared"],
  awaiting_code: ["applying", "submitted", "needs_user", "failed"],
  needs_user: ["preparing", "applying", "failed", "submitted"],
  ready_to_finish: ["applying", "needs_user", "failed", "submitted"],
  submitted: [],
  failed: ["queued", "needs_user", "submitted"],
};

/** The part of an application row the state machine looks at. */
export type AppSnapshot = {
  status: ApplicationStatus;
  resumeId: string | null;
  answers: Record<string, string>;
  pendingQuestions: unknown[];
  receipt: Record<string, unknown> | null;
  error: string | null;
  attempts: number;
  approvedAt: Date | null;
  /** The record of a press of Submit (press.ts). */
  pressOpenAt: Date | null;
};

export type TransitionOptions = {
  now?: Date;
  /** Who asks. Moves out of `failed` are only for the person. Default "system". */
  by?: "system" | "user";
  /** Reason for `needs_user` / `failed`; stored in `error`. Cleared on moves forward. */
  error?: string | null;
  receipt?: Record<string, unknown> | null;
  pendingQuestions?: unknown[];
  resumeId?: string | null;
};

export type TransitionCheck = { ok: true } | { ok: false; reason: string };

export const isTerminal = (status: ApplicationStatus): boolean => TERMINAL_APPLICATION_STATUSES.includes(status);

export function canTransition(from: ApplicationStatus, to: ApplicationStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

const questionKey = (q: unknown): string[] => {
  if (!q || typeof q !== "object") return [];
  const o = q as { id?: unknown; text?: unknown };
  return [typeof o.id === "string" ? o.id : "", typeof o.text === "string" ? o.text : ""].filter(Boolean);
};

/** Required pending questions that still have no answer (looked up by id, then by text). */
export function unansweredQuestions(app: Pick<AppSnapshot, "pendingQuestions" | "answers">): unknown[] {
  return app.pendingQuestions.filter((q) => {
    if ((q as { required?: unknown }).required === false) return false;
    return !questionKey(q).some((k) => (app.answers[k] ?? "").trim() !== "");
  });
}

/**
 * Submit was pressed, by Nori or by the person, and the person has not said that it was not sent. Then the employer may have it, whatever has
 * become of the application or its receipt since, and nothing in Nori sends it again. Ask it before any move that sends, prepares again, stops
 * or clears an application. The record itself is press.ts.
 */
export function submitMayHaveHappened(app: { pressOpenAt: Date | string | null }): boolean {
  return app.pressOpenAt !== null;
}

/** Pressed, and the page that is open now asks for an emailed code nobody has entered: it holds the form, so it can still be cancelled. */
export function waitsForCode(app: Pick<AppSnapshot, "status" | "receipt">): boolean {
  return ["ready_to_finish", "applying", "awaiting_code"].includes(app.status) && app.receipt?.awaitingCode === true && app.receipt.codePressed !== true;
}

/** By the receipt, and without the person's own press outside the sending line: after that one they may still have the form filled again themselves. */
export function submitMarked(app: Pick<AppSnapshot, "receipt">): boolean {
  return app.receipt?.submitClicked === true && (app.receipt.codePressed === true || (app.receipt.awaitingCode !== true && app.receipt.codeMissing !== true && app.receipt.captchaHeld !== true));
}

/** Submit was pressed and nobody knows what became of it: the person's to say. Not so when the site refused it, until they press again. */
export function outcomeUnknown(app: Pick<AppSnapshot, "status" | "receipt" | "pressOpenAt">): boolean {
  const refused = (app.receipt?.needsUser as { kind?: unknown } | undefined)?.kind === "blocked" && app.receipt?.pressedAfterRefusal !== true;
  return app.status !== "submitted" && submitMayHaveHappened(app) && !refused && !waitsForCode(app);
}

/** Legal move? Returns the reason when not. */
export function checkTransition(app: AppSnapshot, to: ApplicationStatus, opts: TransitionOptions = {}): TransitionCheck {
  const from = app.status;
  const no = (reason: string): TransitionCheck => ({ ok: false, reason });
  if (from === to) return no(`already ${to}`);
  if (!canTransition(from, to)) return no(`cannot go from ${from} to ${to}`);

  switch (to) {
    case "prepared":
      if (from === "preparing" && !app.resumeId) return no("no resume has been prepared");
      if (from === "applying" && !(opts.receipt ?? app.receipt)?.dryRun) return no("only a dry run returns to prepared");
      return { ok: true };
    case "applying":
      if (!app.approvedAt) return no("not approved: a prepared application needs the user's click (or autopilot)");
      if (from === "ready_to_finish" && opts.by !== "user") return no("only the person's Finish resumes an application waiting for its last step");
      if (from === "needs_user") {
        const open = unansweredQuestions(app);
        if (open.length) return no(`${open.length} required question(s) still unanswered`);
      }
      // The person's own answers (or Retry) start a fresh set of attempts; only the worker's own resumes are bounded.
      if (from !== "awaiting_code" && from !== "ready_to_finish" && !(from === "needs_user" && opts.by === "user") && app.attempts >= MAX_ATTEMPTS) return no(`attempt limit of ${MAX_ATTEMPTS} reached`);
      // From awaiting_code the run that pressed goes on; one that comes after it parks (runner.ts).
      if (from !== "awaiting_code" && submitMayHaveHappened(app)) return no("submit was already clicked; sending it again could create a duplicate");
      return { ok: true };
    case "submitted":
      // A parked application moves here on the person's own word only: Nori never decides the employer has it.
      if ((from === "needs_user" || from === "failed" || from === "ready_to_finish") && opts.by !== "user") return no("only the user can mark an application as sent");
      return { ok: true };
    case "queued":
      if (opts.by !== "user") return no("only the user can retry a failed application");
      if (submitMayHaveHappened(app)) return no("submit was already clicked; check the employer's site before retrying");
      return { ok: true };
    case "preparing":
      if (from === "needs_user") {
        const open = unansweredQuestions(app);
        if (open.length) return no(`${open.length} required question(s) still unanswered`);
        if (submitMayHaveHappened(app)) return no("submit was already clicked; say whether it reached the employer first");
      }
      return { ok: true };
    case "needs_user":
      if ((from === "queued" || from === "prepared" || from === "failed") && !submitMayHaveHappened(app)) return no("only a press of Submit brings it here");
      return { ok: true };
    case "failed":
      // A run that is on the page reports its own end. Anywhere else the person has to say first what became of the press.
      if (from !== "applying" && from !== "awaiting_code" && outcomeUnknown(app)) return no("submit was already clicked; say whether it reached the employer first");
      return { ok: true };
    default:
      return { ok: true };
  }
}

/** Columns a legal move changes. Pure; the caller applies it. */
export function transitionPatch(app: AppSnapshot, to: ApplicationStatus, opts: TransitionOptions = {}): Partial<{
  status: ApplicationStatus; error: string | null; receipt: Record<string, unknown> | null; pendingQuestions: unknown[];
  resumeId: string | null; attempts: number; preparedAt: Date | null; approvedAt: Date | null; submittedAt: Date | null; updatedAt: Date;
}> {
  const now = opts.now ?? new Date();
  const patch: ReturnType<typeof transitionPatch> = { status: to, updatedAt: now };
  if (opts.receipt !== undefined) patch.receipt = opts.receipt;
  if (opts.pendingQuestions !== undefined) patch.pendingQuestions = opts.pendingQuestions;
  if (opts.resumeId !== undefined) patch.resumeId = opts.resumeId;
  switch (to) {
    case "queued":
      patch.error = null;
      patch.attempts = 0;
      patch.pendingQuestions = [];
      // A retried application waits for the person's OK again (or its batch's turn): the old approval is not reused.
      patch.approvedAt = null;
      break;
    case "preparing":
      patch.error = null;
      if (app.status === "needs_user") patch.pendingQuestions = [];
      break;
    case "prepared":
      patch.error = null;
      if (app.status === "preparing") patch.preparedAt = now;
      // A dry run returns here; the next click starts a fresh set of attempts.
      if (app.status === "applying") patch.attempts = 0;
      break;
    case "applying":
      patch.error = null;
      if ((app.status === "needs_user" || app.status === "ready_to_finish") && opts.by === "user") patch.attempts = 1;
      else if (app.status !== "awaiting_code") patch.attempts = app.attempts + 1;
      if (app.status === "needs_user") patch.pendingQuestions = [];
      break;
    case "awaiting_code":
      patch.error = null;
      break;
    case "submitted":
      patch.error = null;
      patch.pendingQuestions = [];
      patch.submittedAt = now;
      break;
    case "ready_to_finish":
      patch.error = opts.error ?? app.error ?? "One step left: send it from your own Chrome";
      patch.pendingQuestions = [];
      break;
    case "needs_user":
    case "failed":
      patch.error = opts.error ?? app.error ?? (to === "failed" ? "Failed" : "Needs your input");
      break;
  }
  return patch;
}
