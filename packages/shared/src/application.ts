import { z } from "zod";

/**
 * queued -> preparing -> prepared -> applying -> awaiting_code -> submitted | needs_user | ready_to_finish | failed
 * (awaiting_code returns to applying when the code arrives; needs_user returns to applying once the user answers;
 * ready_to_finish returns to applying when the person presses Finish to solve a captcha or sign in in the live view.)
 */
export const APPLICATION_STATUSES = ["queued", "preparing", "prepared", "applying", "awaiting_code", "submitted", "needs_user", "ready_to_finish", "failed"] as const;
export const ApplicationStatus = z.enum(APPLICATION_STATUSES);
export type ApplicationStatus = z.infer<typeof ApplicationStatus>;

/** Statuses an application never leaves on its own. */
export const TERMINAL_APPLICATION_STATUSES: readonly ApplicationStatus[] = ["submitted", "failed"];

/** A question the form asked that the answer bank could not answer. */
/**
 * Where an answer comes from.
 * - known: the person's own (profile, an answer they gave before, or one they changed or read on this application).
 * - resume: a yes or no, a number, a name or a chosen option that rests on a fact of their career.
 * - drafted: any sentence Nori wrote, long or short, by a model or by code. In doubt, this one: it is what an application
 *   waits for the person to read.
 * - ask: theirs to give.
 */
export const AnswerGroup = z.enum(["known", "resume", "drafted", "ask"]);
export type AnswerGroup = z.infer<typeof AnswerGroup>;

export const PendingQuestion = z.object({
  id: z.string(),
  text: z.string(),
  type: z.enum(["text", "textarea", "select", "multiselect", "boolean", "file"]),
  options: z.array(z.string()),
  required: z.boolean(),
  /** What Nori would say, for the person to take or change. Never sent on its own. */
  suggestion: z.string().optional(),
  /** Why Nori asks, in one plain sentence. */
  reason: z.string().optional(),
  group: AnswerGroup.optional(),
  /** The career facts the suggestion (or, on a prepared answer, the answer) rests on, one line each. */
  basis: z.array(z.string()).optional(),
});
export type PendingQuestion = z.infer<typeof PendingQuestion>;

export const Application = z.object({
  id: z.string(),
  jobId: z.string(),
  status: ApplicationStatus,
  resumeId: z.string().nullable(),
  /** Question id (or text) to the answer that will be entered. */
  answers: z.record(z.string(), z.string()),
  answersBeforeGraphReview: z.record(z.string(), z.string()).optional(),
  pendingQuestions: z.array(PendingQuestion),
  /** Proof of submission: confirmation text, screenshot path, final URL. */
  receipt: z.record(z.string(), z.unknown()).nullable(),
  error: z.string().nullable(),
  attempts: z.number().int(),
  preparedAt: z.string().nullable(),
  approvedAt: z.string().nullable(),
  submittedAt: z.string().nullable(),
});
export type Application = z.infer<typeof Application>;

export const RUN_EVENT_LEVELS = ["info", "warn", "error"] as const;
export const RunEvent = z.object({
  applicationId: z.string(),
  ts: z.string(),
  step: z.string(),
  level: z.enum(RUN_EVENT_LEVELS),
  message: z.string(),
  data: z.record(z.string(), z.unknown()).nullable(),
});
export type RunEvent = z.infer<typeof RunEvent>;

export const ANSWER_SOURCES = ["default", "user", "model"] as const;
/** An entry in the answer bank. */
export const Answer = z.object({
  id: z.string(),
  questionText: z.string(),
  answer: z.string(),
  source: z.enum(ANSWER_SOURCES),
  lastUsedAt: z.string().nullable(),
});
export type Answer = z.infer<typeof Answer>;
