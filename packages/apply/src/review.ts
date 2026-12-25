/**
 * The answers a person checks before an application goes out: every question of the prepared form, what Nori will put
 * there, and their corrections on the way back. The questions are kept on the receipt (`receipt.prepared.questions`);
 * the answers are read from the application itself, so the list always shows what the form will get.
 */
import { asAsked, EEO_SLOTS, fieldAnswerKey, LEAVE_BLANK, toPending, type FormPlan, type PlanField } from "@norinote/answers";
import type { AnswerGroup, PendingQuestion } from "@norinote/shared";
import { questionId } from "./form.js";
import type { DraftedAnswer } from "./receipt.js";

/**
 * Why an answer is not changed here. "email": codes and replies have to reach the address Nori reads. "profile": a
 * self-identification choice, read from the profile at the moment of sending. "file": the upload.
 */
export type ReviewLock = "email" | "profile" | "file";
export type PreparedQuestion = PendingQuestion & { locked?: ReviewLock };
/**
 * Where an answer comes from, kept with the prepared form by question id (`receipt.prepared.notes`). `value` is the answer
 * it speaks of: another value on the application is one the person changed. Read it through `reviewAnswers`.
 */
export type AnswerNote = { group: AnswerGroup; read?: true; value?: string; basis?: string[]; suggestion?: string; reason?: string };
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

type Prepared = { questions?: PreparedQuestion[]; drafted?: DraftedAnswer[]; notes?: Record<string, AnswerNote> };
const preparedOf = (receipt: Record<string, unknown> | null): Prepared => (receipt?.prepared ?? {}) as Prepared;

/** Drafts the form still gets word for word. One the person rewrote is theirs. */
export const keptDrafts = (drafted: readonly DraftedAnswer[] | undefined, answers: Record<string, string>): DraftedAnswer[] =>
  (drafted ?? []).filter((d) => answers[fieldAnswerKey(d.key)] === d.value);

/**
 * A note for every answered or asked question of the form. An answer an earlier preparation made comes back as an answer
 * on the application: while it is the same text, it keeps saying where it is from.
 */
export function answerNotes(plan: Pick<FormPlan, "entries">, earlier: Record<string, AnswerNote> = {}): Record<string, AnswerNote> {
  return Object.fromEntries(plan.entries.flatMap((e): [string, AnswerNote][] => {
    const id = fieldAnswerKey(e.key);
    // Some forms rename their fields on every load: Nori's own text is known by its words then.
    const same = Object.values(earlier).filter((n) => n.value === e.value), before = earlier[id]?.value === e.value ? earlier[id] : same.find((n) => n.group === "drafted") ?? (/\s\S+\s\S+\s/.test(e.value ?? "") ? same.find((n) => n.read) : undefined);
    // What the person says about themselves is not copied here.
    if (!e.group || EEO_SLOTS.has(e.slot)) return [];
    if (e.source === "answers" && before && before.group !== "ask") return [[id, before]];
    return [[id, { group: e.group, ...(e.value !== undefined ? { value: e.value } : {}), ...(e.basis?.length ? { basis: e.basis } : {}), ...(e.suggestion ? { suggestion: e.suggestion } : {}), ...(e.reason && e.group === "ask" ? { reason: e.reason } : {}) }]];
  }));
}

/** The list to check, or null when the form could not be read ahead of time (then there is nothing to show yet). */
export function reviewAnswers(app: { answers: Record<string, string>; receipt: Record<string, unknown> | null }): ReviewAnswer[] | null {
  const { questions, drafted, notes } = preparedOf(app.receipt);
  if (!questions?.length) return null;
  const wrote = new Set(keptDrafts(drafted, app.answers).map((d) => fieldAnswerKey(d.key)));
  return questions.map((q) => {
    const value = app.answers[q.id] ?? "";
    const note = notes?.[q.id];
    // On the list of drafts and not read: Nori's, whatever the note says. Changed by the person: theirs now.
    const from: Partial<ReviewAnswer> = wrote.has(q.id) && !note?.read ? { group: "drafted", ...(note?.basis ? { basis: note.basis } : {}) } : !note ? {}
      : value && value !== LEAVE_BLANK ? (note.value === value ? { group: note.group, ...(note.basis ? { basis: note.basis } : {}) } : { group: "known" })
      : note.group === "ask" && value === "" ? { group: "ask", ...(note.suggestion ? { suggestion: note.suggestion } : {}), ...(note.reason ? { reason: note.reason } : {}) } : {};
    return { ...q, value: value === LEAVE_BLANK ? "" : value, ...(wrote.has(q.id) ? { noriWrote: true as const } : {}), ...from };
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
 * The receipt after the person read (or approved) the answers as they stand: those become their own for this application,
 * and stay so when the form is prepared again with the same text. `ids`: only these questions; all of them without it.
 */
export function answersRead(app: { answers: Record<string, string>; receipt: Record<string, unknown> | null }, ids?: readonly string[]): Record<string, unknown> | null {
  const prepared = preparedOf(app.receipt), notes: Record<string, AnswerNote> = { ...prepared.notes };
  if (!prepared.questions?.length) return app.receipt;
  for (const { id } of prepared.questions) {
    const value = app.answers[id];
    if ((ids && !ids.includes(id)) || !value || value === LEAVE_BLANK || (!notes[id] && !prepared.drafted?.some((d) => fieldAnswerKey(d.key) === id))) continue;
    notes[id] = { ...notes[id], group: "known", read: true, value };
  }
  return { ...app.receipt, prepared: { ...prepared, notes } };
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
