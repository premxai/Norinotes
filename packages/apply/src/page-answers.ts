/**
 * The open questions of a form as the person's own Chrome shows it: a form nobody could read beforehand, or one with a question that
 * only came up on the page. Answered once like a prepared form (docs/one-click.md), and kept on the application, so its page
 * shows exactly what went out.
 */
import { fieldAnswerKey, LEAVE_BLANK, planForm, type PlanField } from "@norinote/answers";
import { applications, eq, evidenceState, type Db } from "@norinote/db";
import type { PendingQuestion } from "@norinote/shared";
import { isAiTrap, unsafeControl } from "@norinote/shared/autofill";
import type { DraftedAnswer } from "./receipt.js";
import { answerNotes, keptDrafts, preparedQuestions, type AnswerNote, type PreparedQuestion } from "./review.js";
import { loadApplication, logEvent, saveAnswers } from "./store.js";

export type PageQuestion = Pick<PendingQuestion, "text" | "type" | "options">;

/** The page asks again when its answer got lost on the way: the same questions are not written twice at the same time. */
const writing = new Map<string, Promise<Record<string, string>>>();

/** `noDrafts`: the person wants to read what Nori writes before it goes out. The answers, by `field:<question>`. */
export function answerFromPage(db: Db, applicationId: string, asked: readonly PageQuestion[], opts: { noDrafts?: boolean } = {}): Promise<Record<string, string>> {
  const key = JSON.stringify([applicationId, asked.map((q) => q.text)]);
  const same = writing.get(key);
  if (same) return same;
  const run = answer(db, applicationId, asked, opts).finally(() => writing.delete(key));
  writing.set(key, run);
  return run;
}

async function answer(db: Db, applicationId: string, asked: readonly PageQuestion[], opts: { noDrafts?: boolean }): Promise<Record<string, string>> {
  const row = await loadApplication(db, applicationId);
  if (!row) return {};
  const fields: PlanField[] = [...new Map(asked.map((q) => [q.text, q])).values()]
    .filter((q) => q.type !== "file" && !unsafeControl.test(q.text) && !isAiTrap(q.text, ...q.options))
    .map((q) => ({ key: q.text, label: q.text, type: q.type, options: q.options, required: true }));
  if (!fields.length) return {};
  const { version } = await evidenceState(db, row.userId);
  const plan = await planForm(db, { userId: row.userId, jobId: row.jobId, explicit: row.answers, fields, ownDataOnly: opts.noDrafts });
  // What a person says about themselves for the statistics is never sent by itself here.
  const ready = plan.entries.filter((e) => e.status === "ready" && !!e.value && e.value !== LEAVE_BLANK && e.source !== "eeo");
  const answers = Object.fromEntries(ready.map((e) => [fieldAnswerKey(e.key), e.value!]));

  await db.transaction(async (tx) => {
    // A career fact that changed meanwhile: nothing written from the old ones is kept.
    await evidenceState(tx, row.userId, version);
    const fresh = Object.fromEntries(Object.entries(answers).filter(([id]) => row.answers[id] === undefined));
    if (Object.keys(fresh).length) await saveAnswers(tx, applicationId, fresh, { learn: false });
    const latest = await loadApplication(tx, applicationId);
    if (!latest) return;
    const before = (latest.receipt?.prepared ?? {}) as { questions?: PreparedQuestion[]; drafted?: DraftedAnswer[]; notes?: Record<string, AnswerNote> };
    const questions = preparedQuestions(fields, plan), here = new Set(questions.map((q) => q.id));
    const kept = keptDrafts(before.drafted, latest.answers);
    const drafted = ready.filter((e) => e.group === "drafted" && !kept.some((d) => d.key === e.key)).map((e) => ({ key: e.key, label: e.label, value: e.value! }));
    const prepared = {
      ...before,
      questions: [...(before.questions ?? []).filter((q) => !here.has(q.id)), ...questions],
      drafted: [...kept, ...drafted],
      notes: { ...before.notes, ...answerNotes(plan, before.notes) },
    };
    await tx.update(applications).set({ receipt: { ...(latest.receipt ?? {}), prepared }, updatedAt: new Date() }).where(eq(applications.id, applicationId));
    await logEvent(tx, applicationId, "page_questions", `The form asked ${fields.length} more: ${ready.length} answered`, { data: { asked: fields.length, answered: ready.length, usage: plan.usage } });
  });
  return answers;
}
