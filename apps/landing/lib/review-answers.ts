import type { ReviewAnswer } from "./api";

/** What the person typed over Nori's answers, by question id. */
export type Edits = Record<string, string>;

export const answerNow = (q: ReviewAnswer, edits: Edits): string => edits[q.id] ?? q.value;

/** Only what differs from what is stored: opening a question and closing it again changes nothing. */
export function corrections(questions: readonly ReviewAnswer[], edits: Edits): Edits {
  return Object.fromEntries(questions.flatMap((q) => {
    const now = edits[q.id];
    return now !== undefined && !q.locked && now.trim() !== q.value.trim() ? [[q.id, now.trim()]] : [];
  }));
}

/** Required questions the person has emptied: the employer's form would refuse them. */
export const emptied = (questions: readonly ReviewAnswer[], edits: Edits): ReviewAnswer[] =>
  questions.filter((q) => q.required && !q.locked && !answerNow(q, edits).trim());

/** Several choices are kept as one answer, "A; B". */
export const chosen = (value: string): string[] => value.split(/\s*;\s*/).filter(Boolean);

export function toggled(value: string, options: readonly string[], option: string): string {
  const now = new Set(chosen(value));
  if (!now.delete(option)) now.add(option);
  return options.filter((o) => now.has(o)).join("; ");
}

/** What a question shows when it is not being changed. */
export function shownAnswer(q: ReviewAnswer, edits: Edits): string | null {
  const value = answerNow(q, edits);
  if (q.locked === "file") return value === "@resume" ? "Your tailored resume" : value ? "A file" : null;
  return value.trim() || (q.locked === "profile" ? "Your self-identification choice, if you saved one" : null);
}
