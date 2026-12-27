import { and, answerBank, careerPoints, eq, or, profiles, type Db } from "@norinote/db";
import type { PendingQuestion } from "@norinote/shared";
import { loadContext } from "./answers.js";
import { saveAnswer } from "./bank.js";
import { CITIZENSHIP_QUESTION, UNKNOWN_COUNTRY, workCountryIn, factsFrom } from "./defaults.js";
import { isAiTrap } from "./draft.js";
import { STORY_QUESTION } from "./plan.js";
import { aboutThisEmployer, generalQuestion } from "./kinds.js";
import { careerFacts, classifySlot, slotValue, type Slot, type SlotField } from "./slots.js";
import { asAsked, normalizeQuestion } from "./text.js";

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
  // A text about their own work is the answer wherever it is asked. One about this employer only shows how they write.
  if (STORY_QUESTION.test(label.toLowerCase()) && !generalQuestion(label)) {
    const [existing] = await db.select({ id: answerBank.id }).from(answerBank)
      .where(and(eq(answerBank.userId, userId), eq(answerBank.kind, "story"), eq(answerBank.questionText, label))).limit(1);
    if (existing) await db.update(answerBank).set({ answer }).where(eq(answerBank.id, existing.id));
    else await db.insert(answerBank).values({ userId, kind: "story", source: "user", questionText: label, answer });
  } else {
    await saveAnswer(db, userId, label, answer, "user");
  }
  await suggestAchievements(db, userId, answer);
}

type Fact = { read: (p: Profile) => unknown; write: (p: Profile, v: string | number | boolean | Record<string, unknown>) => void };
type Profile = { contact: Record<string, string>; workAuth: Record<string, Record<string, unknown>>; salaryExpectation: Record<string, unknown>; startDate: string | null; location: string | null; preferences: Record<string, unknown> };

const contactFact = (key: string): Fact => ({ read: (p) => p.contact[key], write: (p, v) => { p.contact[key] = String(v); } });
const preference = (key: string): Fact => ({ read: (p) => p.preferences[key], write: (p, v) => { p.preferences[key] = v; } });
const CONTACT_FACTS: Partial<Record<Slot, string>> = { phone: "phone", linkedin: "linkedin", github: "github", website: "website", zip: "zip", address: "address1" };
/** Where people hear about jobs in general. A friend's name or an event belongs to one job only. */
const USUAL_SOURCE = /^(linkedin|indeed|glassdoor|google|job board|company (web)?site|careers? page|internet search|search engine|web search)\b/i;
/** "... relocate to Denver", "... for this position": true for that job, not in general. */
const ONE_PLACE = /\b(to|in|near|at|for|from)\s+(the\s+)?([A-Z]|this|our|that|one of)/;

/**
 * Ask once. When a person answers a question about something Settings holds and has empty (work authorisation, pay, start
 * date, their address ...), the answer goes there too, so the next form does not ask again. Only an empty field is
 * filled, only from the person's own answer, and only when the answer says that fact and nothing narrower: a yes or no is
 * kept when the profile holding it would give this same answer and the opposite would not. Never learned: consents,
 * criminal history, citizenship, equal opportunity answers, and anything true for one company or place only.
 */
export async function learnProfileFacts(db: Db, userId: string, jobId: string, questions: readonly PendingQuestion[], answers: Record<string, string>, now = new Date()): Promise<Slot[]> {
  const given = questions.flatMap((q) => { const a = (answers[q.id] ?? answers[q.text])?.trim(); return a && !isAiTrap(q.text) ? [{ q, a }] : []; });
  if (!given.length) return [];
  const country = (await loadContext(db, userId, jobId)).job.country;
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(profiles).where(eq(profiles.userId, userId)).for("update");
    if (!row) return [];
    const p = structuredClone({ contact: row.contact ?? {}, workAuth: row.workAuth ?? {}, salaryExpectation: row.salaryExpectation ?? {}, startDate: row.startDate, location: row.location, preferences: row.preferences ?? {} }) as unknown as Profile;
    const learned: Slot[] = [];
    for (const { q, a } of given) {
      const field: SlotField = { key: "asked", label: q.text, type: q.type === "select" ? "select" : q.type, required: true, options: q.options };
      const slot = classifySlot(field);
      const keep = (fact: Fact, v: string | number | boolean | Record<string, unknown> | null) => {
        const has = fact.read(p);
        if (v === null || (has !== undefined && has !== null && has !== "")) return;
        fact.write(p, v);
        learned.push(slot);
      };
      /** The yes or no this answer means: the one whose profile gives exactly this answer. */
      const says = (fact: Fact): boolean | null => {
        const [yes, no] = [true, false].map((v) => {
          const guess = structuredClone(p);
          fact.write(guess, v);
          const r = slotValue(slot, field, factsFrom(guess), careerFacts([]), { jobCountry: country });
          return r.status === "ready" && normalizeQuestion(r.value) === normalizeQuestion(a);
        });
        return yes === no ? null : yes!;
      };
      const contactKey = CONTACT_FACTS[slot];
      if (contactKey) {
        const url = slot === "linkedin" || slot === "github" || slot === "website";
        if (q.options.length === 0 && a.length <= 200 && !/\bcity\b/i.test(q.text) && (!url || /^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(a))) keep(contactFact(contactKey), a);
      } else if (slot === "work_auth" || slot === "sponsorship") {
        const code = workCountryIn(q.text) ?? country;
        if (!code || code === UNKNOWN_COUNTRY || CITIZENSHIP_QUESTION.test(q.text.toLowerCase())) continue;
        const key = slot === "work_auth" ? "authorized" : "needsSponsorship";
        const fact: Fact = { read: (x) => x.workAuth[code]?.[key], write: (x, v) => { x.workAuth[code] = { ...x.workAuth[code], [key]: v }; } };
        // An older profile keeps these flat; leave it as it is.
        if (Object.values(p.workAuth).every((v) => v && typeof v === "object")) keep(fact, says(fact));
      } else if (slot === "relocation") {
        if (!ONE_PLACE.test(q.text)) keep(preference("willingToRelocate"), says(preference("willingToRelocate")));
      } else if (slot === "age") {
        keep(preference("over18"), says(preference("over18")));
      } else if (slot === "hear_about") {
        if (USUAL_SOURCE.test(a) && a.length <= 60) keep(preference("heardAbout"), a);
      } else if (slot === "notice") {
        const m = /^(\d{1,2}) ?weeks?$/i.exec(a);
        keep(preference("noticePeriodWeeks"), m ? Number(m[1]) : null);
      } else if (slot === "start_date") {
        const day = now.toISOString().slice(0, 10);
        keep({ read: (x) => x.startDate, write: (x, v) => { x.startDate = String(v); } }, /^\d{4}-\d\d-\d\d$/.test(a) && a >= day ? a : null);
      } else if (slot === "salary" && q.options.length === 0 && !/\b(bonus|equity|stock|rsus?|commission|current|previous|last|hour(ly)?|month(ly)?)\b/i.test(q.text)) {
        const m = /^(?:USD ?)?\$?\s?(\d{2,3}(?:,?\d{3})|\d{2,3}(?=k))(k)?(?: ?USD)?(?: ?(?:\/|per|a) ?(?:year|yr)| annually)?$/i.exec(a);
        // A bare amount is dollars only for a job in the US.
        const amount = m && (country === "US" || /\$|usd/i.test(a)) ? Number(m[1]!.replace(/,/g, "")) * (m[2] ? 1000 : 1) : null;
        keep({ read: (x) => x.salaryExpectation.amount, write: (x, v) => { x.salaryExpectation = v as Record<string, unknown>; } }, amount ? { amount, currency: "USD", period: "year" } : null);
      }
    }
    if (learned.length) {
      await tx.update(profiles).set({ contact: p.contact, workAuth: p.workAuth, salaryExpectation: p.salaryExpectation, startDate: p.startDate, preferences: p.preferences, updatedAt: now } as Partial<typeof profiles.$inferInsert>)
        .where(eq(profiles.userId, userId));
    }
    return learned;
  });
}

/** Keep a person's answers to an application's questions for next time. Answers are keyed by question id. */
export async function rememberAnswers(db: Db, userId: string, jobId: string, questions: readonly PendingQuestion[], answers: Record<string, string>): Promise<void> {
  await learnProfileFacts(db, userId, jobId, questions, answers);
  const { company } = (await loadContext(db, userId, jobId)).job;
  const names = company.length > 2 ? new RegExp(`(?<![\\p{L}\\p{N}])${company.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu") : null;
  for (const q of questions) {
    const value = answers[q.id]?.trim();
    // "Why us?" and "Have you worked here?" are kept for this employer only, by the name planForm looks for.
    const here = aboutThisEmployer(q.text) || (q.options.length === 0 && !!names?.test(value ?? ""));
    if (value) await saveAnswer(db, userId, here ? `${asAsked(q.text)} [${company}]` : q.text, value, "user");
  }
}
