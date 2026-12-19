import { and, answerBank, careerPoints, eq, or, type Db } from "@norinote/db";
import { saveAnswer } from "./bank.js";
import { isAiTrap } from "./draft.js";
import { STORY_QUESTION } from "./plan.js";

// Conservative edits only: no generative paraphrase can introduce a claim.
export function polish(answer: string) {
  return answer.trim().replace(/[ \t]+/g, " ").replace(/ +([,.;!?])/g, "$1")
    .replace(/\bi\b/g, "I").replace(/\bin order to\b/gi, "to")
    .replace(/(^|[.!?]\s+)([a-z])/g, (s) => s.toUpperCase());
}

export async function suggestAchievements(db: Db, userId: string, answer: string) {
  for (const text of answer.trim().split(/(?<=[.!?])\s+|\n+/).slice(0, 20)) {
    if (!/\b(reduced|cut|grew|increased|saved|delivered|improved|scaled|led|built|launched|managed|raised|shipped|achieved|boosted|decreased)\b/i.test(text)
      || !/\d/.test(text) || /\b(would|could|plan to|want to|hope to|will|goal)\b/i.test(text)) continue;
    const [known] = await db.select({ id: careerPoints.id }).from(careerPoints)
      .where(and(eq(careerPoints.userId, userId), or(eq(careerPoints.text, text), eq(careerPoints.sourceQuote, text)))).limit(1);
    if (!known) await db.insert(careerPoints).values({
      userId, kind: "achievement", title: text.slice(0, 100), text, sourceQuote: text,
      source: "user", reviewStatus: "pending_review", sourceRef: "Application answer",
    });
  }
}

export async function rememberCorrection(db: Db, userId: string, label: string, answer: string) {
  if (!label.trim() || !answer.trim() || isAiTrap(label, answer)) return;
  if (STORY_QUESTION.test(label.toLowerCase())) {
    const [existing] = await db.select({ id: answerBank.id }).from(answerBank)
      .where(and(eq(answerBank.userId, userId), eq(answerBank.kind, "story"), eq(answerBank.questionText, label))).limit(1);
    if (existing) await db.update(answerBank).set({ answer }).where(eq(answerBank.id, existing.id));
    else await db.insert(answerBank).values({ userId, kind: "story", source: "user", questionText: label, answer });
  } else {
    await saveAnswer(db, userId, label, answer, "user");
  }
  await suggestAchievements(db, userId, answer);
}
