/**
 * The answers a person checks before an application goes out: every question of the prepared form, what Nori will put
 * there, and their corrections on the way back. The questions are kept on the receipt (`receipt.prepared.questions`);
 * the answers are read from the application itself, so the list always shows what the form will get.
 */
import { asAsked, EEO_SLOTS, fieldAnswerKey, LEAVE_BLANK, toPending, type FormPlan, type PlanField } from "@norinote/answers";
import type { PendingQuestion } from "@norinote/shared";
import { questionId } from "./form.js";
import type { DraftedAnswer } from "./receipt.js";

/**
 * Why an answer is not changed here. "email": codes and replies have to reach the address Nori reads. "profile": a
 * self-identification choice, read from the profile at the moment of sending. "file": the upload.
 */
export type ReviewLock = "email" | "profile" | "file";
export type PreparedQuestion = PendingQuestion & { locked?: ReviewLock };
export type ReviewAnswer = PreparedQuestion & {
  /** What the form gets. Empty: the box is left blank, unless `locked` is "profile", where the profile decides. */
  value: string;
  noriWrote?: true;
};

/** A menu longer than this (countries are about 250) is not copied onto every application; the answer is typed instead. */
const MAX_OPTIONS = 300;

export function preparedQuestions(fields: readonly PlanField[], plan: Pick<FormPlan, "entries">): PreparedQuestion[] {
  return fields.map((f) => {
    const entry = plan.entries.find((e) => e.key === f.key);
    const q = toPending(f);
    const locked: ReviewLock | undefined = f.type === "file" ? "file" : entry?.slot === "email" ? "email" : entry && EEO_SLOTS.has(entry.slot) ? "profile" : undefined;
    const long = q.options.length > MAX_OPTIONS;
    return { ...q, ...(long ? { type: "text" as const, options: [] } : {}), ...(locked ? { locked } : {}) };
  });
}

type Prepared = { questions?: PreparedQuestion[]; drafted?: DraftedAnswer[] };
const preparedOf = (receipt: Record<string, unknown> | null): Prepared => (receipt?.prepared ?? {}) as Prepared;

/** Drafts the form still gets word for word. One the person rewrote is theirs. */
export const keptDrafts = (drafted: readonly DraftedAnswer[] | undefined, answers: Record<string, string>): DraftedAnswer[] =>
  (drafted ?? []).filter((d) => answers[fieldAnswerKey(d.key)] === d.value);

/** The list to check, or null when the form could not be read ahead of time (then there is nothing to show yet). */
export function reviewAnswers(app: { answers: Record<string, string>; receipt: Record<string, unknown> | null }): ReviewAnswer[] | null {
  const { questions, drafted } = preparedOf(app.receipt);
  if (!questions?.length) return null;
  const wrote = new Set(keptDrafts(drafted, app.answers).map((d) => fieldAnswerKey(d.key)));
  return questions.map((q) => {
    const value = app.answers[q.id] ?? "";
    return { ...q, value: value === LEAVE_BLANK ? "" : value, ...(wrote.has(q.id) ? { noriWrote: true as const } : {}) };
  });
}

/**
 * The optional questions the list shows as left blank, marked so: the form fills an unanswered box from the profile when
 * it can, and what goes out has to be what the person was shown.
 */
export function leftBlank(app: { answers: Record<string, string>; receipt: Record<string, unknown> | null }): Record<string, string> {
  const given = (q: PreparedQuestion) => [q.id, questionId(asAsked(q.text)), asAsked(q.text)].some((k) => (app.answers[k] ?? "").trim() !== "");
  return Object.fromEntries((preparedOf(app.receipt).questions ?? [])
    .filter((q) => !q.required && !q.locked && !given(q)).map((q) => [q.id, LEAVE_BLANK]));
}

/**
 * The person's corrections as they are stored: an emptied answer is kept as "leave this blank", or the profile would fill
 * the box again. A locked answer is dropped. Each is kept under its question's text too, for forms that rename their
 * fields on every load, but only where one question on the form has that text.
 */
export function storedCorrections(receipt: Record<string, unknown> | null, answers: Record<string, string>): Record<string, string> {
  const questions = preparedOf(receipt).questions ?? [];
  const out: Record<string, string> = {};
  for (const [key, given] of Object.entries(answers)) {
    const q = questions.find((x) => x.id === key);
    if (q?.locked) continue;
    const value = q && !given.trim() ? LEAVE_BLANK : given;
    out[key] = value;
    const text = q && asAsked(q.text);
    if (text && !(text in answers) && questions.filter((x) => asAsked(x.text) === text).length === 1) out[text] = value;
  }
  return out;
}
