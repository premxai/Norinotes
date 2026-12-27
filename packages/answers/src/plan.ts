import { evidenceState } from "@norinote/db";
/**
 * The answer plan for one application form, built before the click. Cheapest source first, and never an invented answer:
 *
 *   1. what the person already answered for this application (`applications.answers`);
 *   2. a profile slot, decided deterministically (or from the form recipe cache), valued from the profile;
 *   3. the answer bank: the same question by normalised text, then by meaning (one embedding call for the form);
 *   4. "Do you have experience with X?" and "How many years of X?": by code, from the dated career facts (experience.ts);
 *   5. at most ONE batched small-model call for the rest: classify the label to a slot, choose options by meaning from
 *      the offered list, write short answers. A pick or a text counts only when the fact it quotes carries it
 *      (from-facts.ts); otherwise the person is asked and sees it as a suggestion;
 *   6. at most ONE large-model call for the form's required texts, and one more for those a check threw out; then a plain
 *      text code builds from the facts, and only then the person. About the person's own work ("What did you build?",
 *      "Tell us about yourself"): sentences that each quote a career fact. Why this employer: three parts (what the role
 *      needs, from the posting; one or two real examples, quoting the career points; why this team, from the posting).
 *
 * Every entry says which group it is in: known (the profile or their own answer), from the résumé, drafted, or to ask,
 * with the facts it rests on or a suggestion and one reason. Nothing is ever answered "no" because a résumé is silent.
 *
 * Legal slots (work authorisation, sponsorship, criminal history, relocation, start date, age, consent) only ever come from
 * the profile. Pay expected is the job's own (pay.ts). EEO: the profile's choice, else the form's "decline to self-identify" option.
 */
import { nearCopyOf, RECENT_DRAFT_DAYS, type EarlierDraft } from "./similarity.js";
export * from "./similarity.js";
import { voiceExamples, VOICE_RULE } from "./voice.js";
import { z } from "zod";
import { complete, embed, type Usage } from "@norinote/ai";
import { and, applications, companies, eq, gte, jobs, ne, type Db } from "@norinote/db";
import type { AnswerGroup, CareerPoint, PendingQuestion } from "@norinote/shared";
import { fitAnswer, loadContext, pickBankAnswer } from "./answers.js";
import { DEFAULT_MATCH_THRESHOLD, findSimilar, loadBank, markUsed, saveAnswer, type BankRow } from "./bank.js";
import { candidatePrefix, isAiTrap, NEVER_DRAFT, PROSE } from "./draft.js";
import { countryCode, countryDisplay } from "./defaults.js";
import { onlyTheirs, asksAboutAnotherPerson, asksForNoAi, asksJobCountry, careerFacts, classifySlot, isServiceTransition, EEO_SLOTS, LEGAL_SLOTS, livesInAnswer, SLOTS, slotValue, STANDING_SLOTS, type Slot, type SlotContext, type SlotField } from "./slots.js";
import { answerExperience, basisLine, degreeShown, parseExperience, plainYes, rangeForNumber, readRanges, sameAsk, usedIn, type ExperienceAsk } from "./experience.js";
import { SELF_RATING, choiceProblem, claimsMore, factBehind, generalDraft, jobOf, plainAnswers, plainSentence, quotedFact, sentenceProblem, shortTextProblem, ungroundedTokens } from "./from-facts.js";
import { similarJobsPay } from "./market-pay.js";
import { payAnswer } from "./pay.js";
import { aboutThisEmployer, aboutThisJob, generalQuestion, onlyTheirsToSay, openQuestion, type General } from "./kinds.js";
import { findTerms } from "@norinote/tailor/terms";
import { contentTokens, isNo, isYes, matchOption, MULTI_SEPARATOR, normalizeQuestion, NUMBERS_ONLY } from "./text.js";
export { ungroundedTokens } from "./from-facts.js";

export type PlanField = SlotField & {
  /** Slot remembered for this label by the form recipe cache. Skips classification. */
  slotHint?: Slot | null;
};

export type PlanSource = "answers" | "profile" | "eeo" | "decline" | "job" | "bank" | "resume" | "model" | "large";

export type { AnswerGroup };

export type PlanEntry = {
  key: string;
  label: string;
  type: SlotField["type"];
  required: boolean;
  slot: Slot;
  status: "ready" | "pending" | "skip";
  value?: string;
  source?: PlanSource;
  /** Not set for a question that is left out. */
  group?: AnswerGroup;
  /** The career facts an answer from the résumé or a text of Nori's rests on, one line each. */
  basis?: string[];
  /** For a question to ask: what Nori would say, for the person to take or change. Never sent on its own. */
  suggestion?: string;
  reason?: string;
};

export type PlanUsage = { smallCalls: number; largeCalls: number; embedCalls: number; costMicros: number };

export type FormPlan = {
  entries: PlanEntry[];
  /** `field:<key>` to the value the form receives. A file field holds "@resume". */
  answers: Record<string, string>;
  /** Required questions nobody could answer. Ids are `field:<key>`, so the person's answer lands where the filler looks. */
  pending: PendingQuestion[];
  /** Label (normalised) to slot, for the recipe cache. Only classifications, never values. */
  learned: Record<string, Slot>;
  usage: PlanUsage;
  timings: Record<string, number>;
  /** The form asks for answers without AI: nothing in it was written by one. */
  noAi?: true;
};

export type PlanFormInput = {
  userId: string;
  jobId: string;
  fields: PlanField[];
  /** Answers already on the application (the person's, or an earlier plan's). Keyed `field:<key>`, question id or text. */
  explicit?: Record<string, string>;
  /** Cosine similarity for a bank match. Default 0.82. */
  threshold?: number;
  /** No model calls at all (tests, an exhausted budget): what would go to a model becomes pending. */
  noModel?: boolean;
  /** Today, for counting years. */
  now?: Date;
  /**
   * Only the person's own data: their answers, profile slots, what code counts from their career facts, and bank answers
   * they typed or saved. No model calls and no model drafts from the bank. For answers nobody reviews before they are sent (questions raised at the click).
   */
  ownDataOnly?: boolean;
};

export const fieldAnswerKey = (key: string): string => `field:${key}`;

/** The stored answer of a question the person emptied before sending: the form gets nothing there, not even a profile value. */
export const LEAVE_BLANK = "@blank";

/** Same slug as @norinote/apply's questionId: lower case, dashes, at most 80 characters. */
export function questionSlug(label: string): string {
  const slug = label.toLowerCase().replace(/\*/g, "").replace(/\s+/g, " ").trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return (slug || "question").slice(0, 80).replace(/-+$/g, "");
}

const CHOICE_TYPES = new Set<SlotField["type"]>(["select", "multiselect", "radio", "checkbox", "boolean"]);
/** Words a question about the right to work, or help with it, uses. */
const AUTH_WORDS = /authori[sz]|eligib|legal|permit|right to work|sponsor|visa|citizen|immigration|green card|permanent resident/;

const isChoice = (f: SlotField) => f.options.length > 0 || CHOICE_TYPES.has(f.type);
const isMulti = (f: SlotField) => f.type === "multiselect" || (f.type === "checkbox" && f.options.length > 1);
/** Free text that asks for prose, not a short fact. */
export const isLongText = (f: SlotField): boolean =>
  !isChoice(f) && f.type !== "file" && (f.type === "textarea" || PROSE.test(f.label.toLowerCase()));

/** In a one-line box: a question that wants a sentence, not a list or the name of a box ("Which tools ...?", "Team"). */
const ASKS_FOR_WORDS = /^(what|how|why|describe|tell|explain|share|talk|walk)\b/i;

/** Profile slots that are read from the career facts, not from what the person typed in Settings. */
/** A bare yes or a bare number: no sentence. */
const BARE = /^(yes|\d+(\.\d+)?)$/i;
const CAREER_SLOTS = new Set<Slot>(["current_company", "current_title", "school", "degree", "discipline", "history"]);

export const toPending = (f: SlotField): PendingQuestion => ({
  id: fieldAnswerKey(f.key), text: f.type === "number" ? f.label + NUMBERS_ONLY : f.label, required: f.required, options: f.options,
  type: f.type === "textarea" ? "textarea" : f.type === "file" ? "file" : isMulti(f) ? "multiselect"
    : f.options.length > 0 ? "select" : f.type === "checkbox" || f.type === "boolean" ? "boolean" : "text",
});

/** What the person's own data says: their career points, name and location. The only ground for a claim about them. */
function factsCorpus(points: CareerPoint[], facts: { fullName: string; location: string }): string {
  return [
    facts.fullName, facts.location,
    ...points.map((p) => [p.title, p.org ?? "", p.text, p.skills.join(" "), JSON.stringify(p.metrics), JSON.stringify(p.scope), p.startDate ?? "", p.endDate ?? ""].join(" ")),
  ].join("\n");
}

/** A sentence that says something about the candidate: first person, or a year count ("5 years of Go"). */
const CANDIDATE_CLAIM = /\b(i|i'm|i've|i'd|i'll|me|my|mine|myself)\b|\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|several|many)\s*(\+|-?\s*plus)?\s*(years?|yrs?)\b/i;
export const isCandidateClaim = (sentence: string): boolean => CANDIDATE_CLAIM.test(sentence.replace(/[’`]/g, "'"));

// ---- the batched small-model call -------------------------------------------------------------------------------------

const SMALL_SLOTS = SLOTS.filter((s) => !["resume", "resume_text", "eeo_signature", "history"].includes(s) && !STANDING_SLOTS.has(s)) as [Slot, ...Slot[]];

const SmallReply = z.object({
  fields: z.array(z.object({
    key: z.string(),
    slot: z.enum(SMALL_SLOTS),
    decision: z.enum(["answer", "unsure"]),
    /** Choice fields: the chosen option(s), copied exactly from the list. */
    options: z.array(z.string()),
    /** Text fields: the answer. */
    text: z.string().nullable(),
    /** Which fact supports it (a career point, the profile location ...). */
    evidence: z.string().nullable(),
  })),
});

const SMALL_SYSTEM = `You prepare answers for a job application form on behalf of the candidate. You get the candidate's facts and a list of form fields that no rule could answer.

For every field return one entry with the same key:
- slot: what the field asks, from the allowed list. Use "custom" when it is none of them. Classify carefully: work authorisation, visa sponsorship, criminal history, salary, relocation, start date, age and consent questions MUST get their slot even if you cannot answer them.
- decision "answer" only when the candidate's facts directly establish the answer. Otherwise "unsure". Never guess, never invent an employer, title, skill, number, date, school or outcome. For the legal slots above always reply "unsure": those are answered from the profile, not by you.
- options: for a field with options, the chosen option text copied exactly from its list (several only when the field allows several). Empty for text fields.
- text: for a text field, a short answer in the first person (at most 25 words), plain and specific. Null for choice fields.
- evidence: 4 to 20 words in a row copied exactly, letter for letter, from one line of the facts. Null when unsure.
- When you are unsure about a choice but one option looks likely from the facts, still put it in options with decision "unsure": the candidate sees it as a suggestion. Never do that for the legal slots, and never suggest a "no".
Equal-opportunity questions (gender, race, veteran, disability, orientation) are not yours: give the slot and reply "unsure".
Questions about the candidate's past dealings with this company (worked or interviewed here before, applied before, relatives or friends here, referrals) and about agreements or restrictions they are bound by: always "unsure", whatever the resume shows.
A resume leaves things out: never answer "no", "none" or "never" because the facts do not mention something. How good the candidate is at something, and what they want or prefer, is theirs to say: "unsure".`;

type SmallItem = { key: string; label: string; type: string; required: boolean; options: string[] };

// ---- the large-model call: story and motivation drafts ---------------------------------------------------------------

/**
 * Story and motivation questions (why this company or role, a project you are proud of, anything else, a cover note) are
 * drafted. Factual ones (years with a skill, legal, money, dates, EEO) are not, unless they ask about the person's own work
 * (`generalQuestion`, `openQuestion`). What is neither is drafted when `openQuestion` says a career can answer it.
 */
const FACTUAL_QUESTION = /\b(years?|how (many|much|long)|have you (ever )?(used|worked|held|been|had)|do you (have|hold|know|use)|experience (with|in|using)|proficien|familiar|fluent|certif|licen[cs]|degree|gpa|visa|sponsor|citizen|authori[sz]|salary|compensation|pay|rate|start|notice|availab|relocat|commut|location|located|based|criminal|convict|background check|gender|race|ethnic|veteran|disabilit|orientation|pronoun|referr|refer|relative|worked (here|at|for) .{0,20}before|interviewed|non-?compete|agreement|clearance)\b/;
export const STORY_QUESTION = /\b(why|what (excites|interests|motivates|draws|attracts|appeals)|interested (in|you)|(your|you're|you are) interest(ed)?|sparked|excited about|passionate about|proud|accomplish|achievement|a (project|time|challenge|problem)|tell us about (yourself|you|a)|about yourself|walk us through|anything else|additional information|else (we|you)|cover (note|letter)|introduce yourself)\b/;

export type QuestionKind = "story" | "factual" | "other";

/** Story or motivation, factual, or other. */
export function questionKind(label: string): QuestionKind {
  const l = label.toLowerCase().replace(/[’`]/g, "'");
  if (FACTUAL_QUESTION.test(l) || findTerms(label).length > 0) return "factual";
  return STORY_QUESTION.test(l) ? "story" : "other";
}

/** The person's drafts on their other applications in the last RECENT_DRAFT_DAYS (`receipt.prepared.drafted`). */
async function earlierDrafts(db: Db, userId: string, jobId: string, now = new Date()): Promise<EarlierDraft[]> {
  const since = new Date(now.getTime() - RECENT_DRAFT_DAYS * 86_400_000);
  const rows = await db.select({ receipt: applications.receipt, company: companies.name }).from(applications)
    .innerJoin(jobs, eq(jobs.id, applications.jobId)).innerJoin(companies, eq(companies.id, jobs.companyId))
    .where(and(eq(applications.userId, userId), ne(applications.jobId, jobId), gte(applications.updatedAt, since)));
  return rows.flatMap((r) => {
    const drafted = (r.receipt as { prepared?: { drafted?: { value?: unknown }[] } } | null)?.prepared?.drafted ?? [];
    return drafted.flatMap((d) => (typeof d.value === "string" ? [{ value: d.value, company: r.company }] : []));
  });
}

/** Finds the name of any other employer the person has an application with. Null when there is none. */
async function otherEmployers(db: Db, userId: string, company: string): Promise<RegExp | null> {
  const rows = await db.selectDistinct({ name: companies.name }).from(applications)
    .innerJoin(jobs, eq(jobs.id, applications.jobId)).innerJoin(companies, eq(companies.id, jobs.companyId)).where(eq(applications.userId, userId));
  const names = rows.map((r) => r.name.trim()).filter((x) => x.length > 2 && normalizeQuestion(x) !== normalizeQuestion(company));
  return names.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}])`, "u") : null;
}

/** At most this many drafts per form, so one large call stays within the budget for a form Nori has not seen. */
export const MAX_DRAFTS_PER_FORM = 8;

const Sentence = z.object({ text: z.string(), support: z.string() });
const LargeReply = z.object({
  answers: z.array(z.object({
    key: z.string(),
    answerable: z.boolean(),
    /** What the role needs, in the posting's words. Support: a posting line. */
    need: Sentence,
    /** One or two real examples from the career points. Support: a career point line. */
    examples: z.array(Sentence),
    /** Why this team or product, from the posting. Support: a posting line. */
    tie: Sentence,
  })),
});

const LARGE_SYSTEM = `You draft the candidate's answers to the written questions of one job application.

A question with kind "motive" ("why this company", "anything else", a short cover note) has exactly three parts:
1. need: one full sentence on what the role needs, in the posting's own words, starting with "The role" or "This role". Do not use "I", "me" or "my" here, nor "we", "our" or "us": the candidate does not work there.
2. examples: one or two sentences, each ONE real example from one of the candidate's facts, in the first person, with the fact's own verbs and their actual titles, employers, tools and numbers. Nothing the fact does not say; a job that has ended in the past tense. Pick the facts that best match what the role needs.
3. tie: one sentence that states one thing the posting says about this team, product or mission, close to its wording. It is about the employer only: nothing about the candidate, no "experience", no "aligns with", no "which matches", no opinion of the employer. Do not use "I", "me", "my", "we", "our" or "us" here.

A question with kind "own_work" ("what did you build", "tell us about yourself", "your experience with X") is about the candidate only:
- examples: two to four sentences in the first person that answer the question, best fact first. One when box is "one line". need and tie: empty text and empty support. Do not mention this employer, this role or the posting.
- Each sentence stays with ONE fact and close to its wording, with the fact's own verb ("helped migrate" stays "helped migrate") and nothing about why or to what end unless the fact says it. A job that has ended is told in the past tense, whatever tense the fact uses. The quote covers every part of the sentence: its own quote, with the title, employer and dates of that same fact. Name an employer once, in plain speech ("At Acme, where I have been a data analyst since 2022, I built ..." for a job still held, "At Acme, where I was a data analyst from 2019 to 2022, I built ..." for one that ended), never dates in brackets or as 2022-03. Do not add how it felt, why it mattered, what was learned or how good the candidate is.
- "Tell us about yourself": the current or latest job first, then an earlier job or a result, then the degree if there is one.
- "What are your strengths", "how do you approach X", "your leadership": show it with facts that are examples of it, never with a claim about how good the candidate is.
- "latest_job" true: only facts of the current or latest job. "about": every sentence is about that.
- When the question also asks for something the facts do not say, still write the part they do say; the candidate adds the rest.

Rules:
- Never invent or stretch anything: no employer, title, skill, tool, number, date, school, outcome or story detail that the facts do not state; no claim about the company that the posting does not state.
- For each sentence give "support": a verbatim quote (at least 4 words, letter for letter, one unbroken passage from one fact, never pieces joined with "...") copied from the facts (examples) or from the posting (need and tie). Quote first, then write the sentence from that quote alone.
- A question about a specific situation ("a time when a metric surprised you") is answerable only if a fact describes that situation.
- If nothing in the candidate's facts fits the role well, or the posting says nothing about the team or product, return answerable false.
- "use_terms": names the posting uses for what the candidate has worked with. When a fact is about one of them, choose that fact and write the name exactly as listed. Never put one in a sentence whose quote does not have it.
- Answers on one form use different facts where the facts allow it, and do not start the same way.
- "rejected" on a question: an earlier answer to it that a check threw out, with the reason. Write it anew so that the reason is gone: other facts, or a sentence closer to its quote. With "do_not_repeat", choose other facts and other wording than that text.
- Write as the candidate would say it: short, direct sentences, first person, no sales talk. At most 100 words per answer. No filler ("passionate", "leverage", "excited to"), no flattery, no mention of AI.
Reply as JSON: {"answers": [{"key", "answerable", "need": {"text", "support"}, "examples": [{"text", "support"}], "tie": {"text", "support"}}]} with one entry per question.`;

/**
 * Why a three-part draft cannot be used, or null when it can. The need and the tie are about the role and the team: they
 * quote the posting and say nothing about the candidate. Each example is about the candidate: it quotes their facts and
 * every number, name and tool in it is in that quote. At least one example must share a term or two content words with
 * the posting, or nothing in the person's career fits well enough.
 */
export function draftProblem(d: z.infer<typeof LargeReply>["answers"][number], facts: string, posting: string, question: string, points?: readonly CareerPoint[], company = ""): string | null {
  // The employer may be called by its name, or by the initials of it.
  const asked = `${question} ${company} ${company.split(/\s+/).filter((w) => /^\p{Lu}/u.test(w)).map((w) => w[0]).join("")}`;
  const norm = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const examples = d.examples.filter((x) => x.text.trim());
  if (!d.answerable || !d.need.text.trim() || !d.tie.text.trim() || examples.length === 0 || examples.length > 2) return "Your profile does not support an honest answer to this question";
  for (const part of [d.need, d.tie]) {
    if (isCandidateClaim(part.text) || !norm(posting).includes(norm(part.support)) || unsupportedSentences([part], "", asked, posting).length) {
      return `A drafted answer said things the posting does not (${part.text.slice(0, 80)})`;
    }
  }
  // "… aligns with experience delivering systems at scale" is a claim about the candidate without an "I".
  const claimed = [d.need, d.tie].find((x) => /\b(align|match|fit|resonat|connect|pair)\w*\b.{0,30}\b(experience|background|skills?|work|career)\b/i.test(x.text));
  if (claimed) return `A drafted answer said things the posting does not (${claimed.text.slice(0, 80)})`;
  // What the employer is praised for has to be in the line quoted, and nearly all else that is said of it.
  const praised = [d.need, d.tie].find((x) => /\b(we|our|ours|us)\b/.test(x.text) || claimsMore(x.text, x.support, asked));
  if (praised) return `A drafted answer said things the posting does not (${praised.text.slice(0, 80)})`;
  // With the facts themselves, an example may also use the title, employer and dates of the one fact it quotes.
  const bad = points ? examples.filter((x) => { const p = quotedFact(x.support, points); return !p || sentenceProblem(x.text, x.support, p, new Date(), jobOf(p, points)) !== null; }).map((x) => x.text) : unsupportedSentences(examples, facts, "");
  if (bad.length) return `A drafted answer said things your profile does not (${bad[0]!.slice(0, 80)})`;
  const postingTerms = new Set(findTerms(posting).map((t) => t.key));
  const postingWords = new Set(contentTokens(posting).filter((w) => w.length > 3));
  const fits = examples.some((x) => findTerms(x.support).some((t) => postingTerms.has(t.key))
    || contentTokens(x.support).filter((w) => w.length > 3 && postingWords.has(w)).length >= 2);
  if (!fits) return "Nothing in your career points fits this role well enough to answer for you";
  return null;
}

/** Questions the plain text below answers: what draws them, what they bring, a cover note. */
const PLAIN_MOTIVE = /\b(why|interest\w*|excit\w*|motivat\w*|attract\w*|appeal\w*|draws?|drawn|bring|contribut\w*|fit|stand out|sets? you|cover (letter|note)|anything else|additional information|else (you|we)|next (role|job|position|step|opportunity|challenge)|introduce)\b/i;

/**
 * A short answer to "why this job" without a model, for when its drafts failed: which of the posting's terms the person has
 * worked with, and one or two of their facts that fit it best. No claim about the employer or a feeling. Several, best first.
 */
function plainMotive(points: readonly CareerPoint[], posting: string, useTerms: readonly string[], now: Date): { text: string; basis: string[] }[] {
  const words = new Set(contentTokens(posting).filter((w) => w.length > 3)), keys = new Set(findTerms(posting).map((t) => t.key));
  const fitting = points.map((p) => ({ p, terms: findTerms(p.text).filter((t) => keys.has(t.key)).length, words: contentTokens(p.text).filter((w) => w.length > 3 && words.has(w)).length }))
    .filter((x) => x.terms > 0 || x.words >= 2).sort((a, b) => b.terms * 3 + b.words - (a.terms * 3 + a.words))
    .flatMap(({ p }) => { const s = plainSentence(p, points, now); return s ? [{ p, s }] : []; });
  const named = useTerms.slice(0, 3), n = named.length;
  const opening = n ? `The posting mentions ${n > 1 ? `${named.slice(0, -1).join(", ")} and ${named[n - 1]}` : named[0]}, and I have worked with ${n > 2 ? "all of them" : n > 1 ? "both" : "it"}. ` : "";
  return [[0, 1], [0, 2], [1, 2], [0], [1]].map((pick) => pick.map((i) => fitting[i]).filter((x) => x !== undefined)).filter((xs, i) => xs.length === (i < 3 ? 2 : 1)).map((xs) => ({
    // The employer is named once.
    text: opening + xs.map((x, i) => (i > 0 && x.p.org && x.p.org === xs[0]!.p.org ? plainSentence(x.p, points, now, false) ?? x.s : x.s).text).join(" "),
    basis: xs.map((x) => basisLine(x.p, x.s.support)),
  }));
}

const addUsage = (u: PlanUsage, x: Usage) => { u.costMicros += x.costMicros; };

/**
 * The words a question must use before a model (or a recipe it taught) may file it under a topic the profile answers. A
 * "Yes, I would relocate" is not the answer to "Do you live in one of the regions we cannot hire in?".
 */
const FILED_WORDS: Partial<Record<Slot, RegExp>> = {
  work_auth: AUTH_WORDS, sponsorship: AUTH_WORDS,
  relocation: /relocat|\bmov(e|ing)\b/,
  criminal: /convict|crim|felon|misdemean|offen[cs]e|arrest|background/,
  age: /\bage\b|years old|\b18\b|eighteen|\bminor\b/,
  start_date: /start|begin|\bjoin|availab/,
  salary: /salar|compensation|\bpay\b|\brates?\b|remunerat|wage|\bote\b|earn|\$|\busd\b/,
  consent: /consent|agree|acknowledg|accept|confirm|certif|attest|authori[sz]|permission|understand|privacy|terms|polic/,
};
/** The career fact a profile value was read from. */
function careerBasis(points: readonly CareerPoint[], slot: Slot, value: string): string[] {
  const edu = slot === "school" || slot === "degree" || slot === "discipline";
  const of = points.filter((p) => p.kind === (edu ? "education" : "role"));
  const hit = of.find((p) => p.title === value || p.org === value) ?? of.find((p) => p.title.includes(value)) ?? (of.length === 1 ? of[0] : undefined);
  return hit ? [basisLine(hit)] : [];
}

const filedRight = (slot: Slot, label: string) => FILED_WORDS[slot]?.test(label.toLowerCase()) ?? true;

/** A yes or no about where the person lives ("one of these states?", "within 50 miles?"): theirs, never a model's reading of an address. */
const asksWhereTheyLive = (f: PlanField) => isChoice(f) && /\b(do|are|is) (you|your)\b[^.?]{0,50}\b(resid(e|es|ing|ence)|liv(e|ing)|located|based|local)\b/i.test(f.label);

const FOLLOW_UP = /^if (?:you )?(?:(?:have )?(?:answered|selected|chose|checked|said|responded) )?["“”'’]*(yes|no|not|so)\b/i;

/**
 * "N/A" for a required box that only matters after the other answer to the question it follows. The question must be the
 * one just before it (or the sponsorship one it names), and Nori must have answered that one itself.
 */
export function notApplicable(f: PlanField, fields: readonly PlanField[], entries: ReadonlyMap<string, Pick<PlanEntry, "status" | "value" | "slot">>): string | null {
  const m = FOLLOW_UP.exec(f.label.trim());
  if (!m || !f.required || isChoice(f) || f.type === "file") return null;
  const bySponsor = /sponsor/i.test(f.label) ? fields.filter((x) => entries.get(x.key)?.slot === "sponsorship") : [];
  const asked = bySponsor.length === 1 ? bySponsor[0] : bySponsor.length ? undefined : fields[fields.findIndex((x) => x.key === f.key) - 1];
  const said = asked && isChoice(asked) ? entries.get(asked.key) : undefined;
  if (said?.status !== "ready" || !said.value) return null;
  const wantsYes = /^(yes|so)$/i.test(m[1]!);
  return (wantsYes ? isNo(said.value) : isYes(said.value)) ? "N/A" : null;
}

/** The person's own earlier answer to the same question about experience, as this box takes it. Null when it does not fit. */
function savedExperience(f: PlanField, ask: ExperienceAsk, answer: string): string | null {
  if (ask.kind === "years" && f.options.length && readRanges(f.options)) {
    const exact = f.options.find((o) => normalizeQuestion(o) === normalizeQuestion(answer));
    // Only a plain number of years: "10-15", "6 months" and "less than 5" are not one.
    const n = /^\W*(?:about |around |approximately )?(\d{1,2}(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)?\W*$/i.exec(answer)?.[1];
    return exact ?? (n ? rangeForNumber(f.options, Number(n)) : null);
  }
  const fitted = fitAnswer(toPending(f), answer);
  // "Yes" is not "Yes, 5+ years".
  return fitted && isChoice(f) && isYes(fitted) && f.options.includes(fitted) && fitted !== plainYes(f) && normalizeQuestion(fitted) !== normalizeQuestion(answer) ? null : fitted;
}

/** Build the answer plan for one form. See the file comment for the order of sources. */
export async function planForm(db: Db, input: PlanFormInput): Promise<FormPlan> {
  const t0 = Date.now();
  const timings: Record<string, number> = {};
  const usage: PlanUsage = { smallCalls: 0, largeCalls: 0, embedCalls: 0, costMicros: 0 };
  const ctx = await loadContext(db, input.userId, input.jobId);
  const points = await ctx.points();
  const career = careerFacts(points);
  const explicit = input.explicit ?? {};
  const about: SlotContext = { jobCountry: ctx.job.country, company: ctx.job.company, jobLocation: ctx.job.location, pay: ctx.job.pay, employers: points.filter((p) => p.kind === "role").map((p) => p.org ?? "").filter(Boolean) };
  const threshold = input.threshold ?? DEFAULT_MATCH_THRESHOLD;
  // An employer that asks for no AI gets no words from one.
  const noAi = input.fields.some((f) => asksForNoAi(f.label, f.description));
  const noModel = input.noModel || input.ownDataOnly || noAi;
  const now = input.now ?? new Date();
  // Whatever a question says of this employer by name, a résumé does not answer it ("worked with Initech" is a past dealing).
  const dealings = (label: string) => ctx.job.company.trim().length > 2 && ` ${normalizeQuestion(label)} `.includes(` ${normalizeQuestion(ctx.job.company)} `);
  const entries = new Map<string, PlanEntry>();
  const learned: Record<string, Slot> = {};
  const fields = input.fields;

  const set = (f: PlanField, slot: Slot, e: Omit<PlanEntry, "key" | "label" | "type" | "required" | "slot">) =>
    entries.set(f.key, { key: f.key, label: f.label, type: f.type, required: f.required, slot, ...e, ...(e.status === "skip" ? {} : { group: e.status === "pending" ? "ask" : groupOf(f, slot, e) }) });
  const groupOf = (f: PlanField, slot: Slot, e: Pick<PlanEntry, "source" | "group" | "value">): AnswerGroup =>
    e.group ?? (e.source === "profile" && CAREER_SLOTS.has(slot) ? "resume"
      // In a text box only a bare yes or a bare number is not a sentence of Nori's, whoever wrote it.
      : e.source === "resume" || e.source === "model" ? ((isChoice(f) && f.options.includes(e.value ?? "")) || (e.source === "resume" && BARE.test(e.value ?? "")) ? "resume" : "drafted")
        : e.source === "large" ? "drafted" : "known");
  const unresolved = (f: PlanField, slot: Slot, reason: string, help: { suggestion?: string; basis?: string[] } = {}) =>
    set(f, slot, f.required ? { status: "pending", reason, ...(help.suggestion ? { suggestion: help.suggestion } : {}), ...(help.basis?.length ? { basis: help.basis } : {}) } : { status: "skip", reason });

  // The name they said they like to be called, in an earlier answer: their profile only knows the first name.
  const called = fields.some((f) => classifySlot(f) === "preferred_name")
    ? (await loadBank(db, input.userId)).find((r) => r.source === "user" && r.answer.length <= 40 && classifySlot({ key: "", label: r.questionText, type: "text", options: [], required: true }) === "preferred_name")?.answer : undefined;

  let similar: ReturnType<typeof similarJobsPay> | undefined;
  const valueOf = async (slot: Slot, f: PlanField): Promise<ReturnType<typeof slotValue>> => {
    const v = slotValue(slot, f, ctx.facts, career, about);
    if (v.status !== "pending" || !v.figure) return v;
    // The form insists on a number that neither the posting nor the person named: what similar open jobs pay.
    const market = await (similar ??= similarJobsPay(db, { id: input.jobId, title: ctx.job.title, country: ctx.job.country }, now));
    const pay = market && payAnswer(f, { job: market.pay, saved: {}, country: ctx.job.country });
    return pay && "value" in pay ? { status: "ready", value: pay.value, source: "job", basis: [`The middle pay of ${market.sample} similar open jobs`] } : v;
  };

  // 1 + 2: explicit answers and profile slots.
  const custom: PlanField[] = [];
  const slotOf = new Map<string, Slot>();
  for (const f of fields) {
    // Stable keys and label rules first; the recipe's remembered slot only for what they cannot place.
    const own = classifySlot(f);
    const jobCountry = own === "custom" && f.type !== "file" && asksJobCountry(f.label);
    const personal = (own === "custom" && (isServiceTransition(f.label) || asksAboutAnotherPerson(f) || asksWhereTheyLive(f) || onlyTheirs(f))) || jobCountry;
    const slot = !personal && own === "custom" && f.slotHint && f.slotHint !== "custom" && filedRight(f.slotHint, f.label) ? f.slotHint : own;
    slotOf.set(f.key, slot);
    const stored = [fieldAnswerKey(f.key), questionSlug(f.label), f.label, f.key].map((k) => explicit[k]).find((v) => v !== undefined && v.trim() !== "");
    if (stored === LEAVE_BLANK && !f.required) { set(f, slot, { status: "skip", reason: "You left this one blank" }); continue; }
    // "140,000 USD per year", kept for the question in general, does not go in a box for a number.
    const given = stored === LEAVE_BLANK || (f.type === "number" && slot === "salary" && explicit[fieldAnswerKey(f.key)] === undefined && /[a-z]/i.test(stored ?? "")) ? undefined : stored;
    if (given !== undefined && !EEO_SLOTS.has(slot)) {
      const fitted = f.type === "file" ? given : isChoice(f) && f.options.length ? fitAnswer(toPending(f), given) : given.trim();
      if (fitted) { set(f, slot, { status: "ready", value: fitted, source: "answers" }); continue; }
    }
    if (jobCountry) {
      // Where the job is, from its posting, when it is in one country only.
      const code = isAiTrap(f.label, f.description, f.placeholder) ? null : ctx.job.onlyCountry;
      const name = code && countryDisplay(code);
      const hits = f.options.filter((o) => countryCode(o) === code);
      const value = !name ? null : f.options.length === 0 ? name : hits.length === 1 ? hits[0]! : null;
      if (value) { set(f, slot, { status: "ready", value, source: "job" }); continue; }
    }
    const lives = own === "custom" && !isAiTrap(f.label, f.description, f.placeholder) && !asksForNoAi(f.label, f.description) ? livesInAnswer(f, ctx.facts) : null;
    if (lives) { set(f, slot, { status: "ready", value: lives, source: "profile" }); continue; }
    if (personal) { unresolved(f, slot, "Only you can answer this"); continue; }
    if (asksForNoAi(f.label, f.description)) { unresolved(f, slot, "The employer asks you not to use AI, and Nori is one, so only you should answer this"); continue; }
    // "I understand that my employment is at will", "I authorize you to contact my references": theirs to agree to, and no model's.
    if (own === "custom" && isChoice(f) && /^i (understand|acknowledge|agree|authori[sz]e|consent|accept|certify|confirm)\b/i.test(f.label.trim())) { unresolved(f, own, "Only you can agree to this"); continue; }
    // Before any rule, bank or model: a question with instructions aimed at AI tools is the person's alone.
    if (isAiTrap(f.label, f.description, f.placeholder)) { unresolved(f, slot, "This question has instructions aimed at AI tools, so only you should answer it"); continue; }
    if (slot === "preferred_name" && called) { set(f, slot, { status: "ready", value: called, source: "bank" }); continue; }
    if (slot !== "custom") {
      // A cover note typed on the form is Nori's to write, for this job each time.
      if (slot === "cover_letter" && f.type !== "file" && f.required) { custom.push(f); continue; }
      const v = await valueOf(slot, f);
      if (v.status === "ready") set(f, slot, { status: "ready", value: v.value, source: v.source, ...(CAREER_SLOTS.has(slot) ? { basis: careerBasis(points, slot, v.value) } : v.basis ? { basis: v.basis } : {}) });
      else if (STANDING_SLOTS.has(slot)) custom.push(f);
      // A form that insists on a self-identification answer and offers no way to decline: the person's own choice for it.
      else if (EEO_SLOTS.has(slot) && v.status === "pending" && given !== undefined && fitAnswer(toPending(f), given)) set(f, slot, { status: "ready", value: fitAnswer(toPending(f), given)!, source: "answers" });
      else set(f, slot, { status: v.status, reason: v.reason });
      continue;
    }
    if (f.type === "file") { unresolved(f, slot, "The form asks for a file Nori does not have"); continue; }
    // Where the job is, is not where the person lives.
    if ((NEVER_DRAFT.test(f.label.toLowerCase()) && !/\b(clearance|certification|licensed|driver'?s licen[cs]e)\b/i.test(f.label)) || /\b(country|location|office|city|state)\b.{0,30}\bapplying\b/i.test(f.label)) { unresolved(f, slot, "Only you can answer this"); continue; }
    custom.push(f);
  }
  timings.deterministicMs = Date.now() - t0;

  // 3: the answer bank, exact text and then meaning.
  const t1 = Date.now();
  let rest = custom;
  const asks = new Map<string, ExperienceAsk>(), general = new Map<string, General>();
  for (const f of rest) {
    const ask = isMulti(f) ? null : parseExperience(f.label);
    const own = isChoice(f) ? null : generalQuestion(f.label);
    // "Do you have experience with X? Please describe." wants a text about X, not a yes.
    if (own && !dealings(f.label) && (ask?.kind !== "years")) general.set(f.key, own);
    else if (ask) asks.set(f.key, ask);
  }
  if (rest.length) {
    const bank = (await loadBank(db, input.userId)).filter((r) => (!input.ownDataOnly && !noAi) || r.source !== "model");
    if (bank.length) {
      const used: string[] = [];
      const byText = new Map<string, BankRow[]>();
      for (const r of bank) byText.set(normalizeQuestion(r.questionText), [...(byText.get(normalizeQuestion(r.questionText)) ?? []), r]);
      const bankAsks = bank.filter((r) => r.source !== "model").flatMap((row) => { const ask = parseExperience(row.questionText); return ask ? [{ row, ask }] : []; });
      const take = (f: PlanField, hit: { row: BankRow; answer: string }) => {
        const nori = hit.row.source === "model";
        set(f, "custom", { status: "ready", value: hit.answer, source: "bank", ...(nori ? { group: "drafted" as const, basis: factBehind(hit.answer, points) } : {}) });
        used.push(hit.row.id);
      };
      /** An answer about one employer is only good there, and one about one job nowhere else. */
      const onlyHere = (f: PlanField) => aboutThisEmployer(f.label) && !["onsite", "notice"].includes(slotOf.get(f.key)!);
      // A text that names an employer they applied to was written for that one ("I would love to join Acme").
      const others = bank.some((r) => r.source !== "default") ? await otherEmployers(db, input.userId, ctx.job.company) : null;
      const fits = (f: PlanField, r: BankRow) => (r.source !== "model" || !general.has(f.key)) && (isChoice(f) || !others?.test(r.answer));
      const left: PlanField[] = [];
      for (const f of rest) {
        const ask = asks.get(f.key);
        const same = ask && bankAsks.filter((x) => sameAsk(x.ask, ask)).map((x) => ({ row: x.row, answer: savedExperience(f, ask, x.row.answer) })).find((x): x is { row: BankRow; answer: string } => x.answer !== null);
        if (same) { take(f, same); continue; }
        const keyed = normalizeQuestion(`${f.label} [${ctx.job.company}]`);
        const keys = aboutThisJob(f.label) ? [] : onlyHere(f) ? [keyed] : [normalizeQuestion(f.label), keyed];
        const rows = ask ? [] : keys.flatMap((k) => byText.get(k) ?? []).filter((r) => fits(f, r));
        const hit = pickBankAnswer(toPending(f), rows.map((row) => ({ row, similarity: 1, exact: true })), threshold);
        if (hit) take(f, hit); else left.push(f);
      }
      rest = left;
      const byMeaning = rest.filter((f) => !asks.has(f.key) && !onlyHere(f));
      if (byMeaning.length && !noModel) {
        let vectors: number[][] = [];
        try { vectors = await embed(byMeaning.map((f) => f.label), { userId: input.userId, db }); usage.embedCalls++; } catch { vectors = []; }
        for (const [i, f] of byMeaning.entries()) {
          const vec = vectors[i];
          const similar = (vec ? await findSimilar(db, input.userId, vec) : []).filter((r) => !aboutThisEmployer(r.questionText) && !parseExperience(r.questionText) && fits(f, r));
          const hit = pickBankAnswer(toPending(f), similar.map((s) => ({ row: s, similarity: s.similarity })), threshold);
          if (hit) take(f, hit);
        }
        rest = rest.filter((f) => entries.get(f.key)?.status !== "ready");
      }
      await markUsed(db, used);
    }
  }
  for (const f of rest.filter(isChoice)) {
    const degree = degreeShown(f.label, points, now), yes = plainYes(f);
    if (degree && yes) set(f, "custom", { status: "ready", value: yes, source: "resume", basis: [basisLine(degree)] });
  }
  rest = rest.filter((f) => entries.get(f.key)?.status !== "ready");
  // 4: experience with something and years of it, by code from the dated facts.
  for (const f of rest.filter((x) => asks.has(x.key))) {
    if (dealings(f.label)) { unresolved(f, "custom", "Only you can answer this"); continue; }
    const ask = asks.get(f.key)!;
    const told = ask.total && !ask.extra.length ? ctx.facts.preferences.yearsExperience : undefined;
    if (typeof told === "number") {
      const value = f.options.length ? rangeForNumber(f.options, told) : f.type === "boolean" ? null : String(told);
      if (value) { set(f, "custom", { status: "ready", value, source: "profile" }); continue; }
    }
    const a = answerExperience(ask, f, points, now);
    // An employer that wants no AI gets no sentence of Nori's.
    const mayAnswer = !(noAi && !isChoice(f) && !BARE.test(a.value ?? ""));
    if (a.value !== undefined && mayAnswer) set(f, "custom", { status: "ready", value: a.value, source: "resume", basis: a.basis });
    // An optional box nobody can fill stays empty; a required one is asked, with what the dates say.
    else unresolved(f, "custom", a.reason ?? "Check what Nori read from your résumé", { suggestion: a.value ?? a.suggestion, basis: a.basis });
  }
  // "If you answered No above, which countries ...?" after a Yes: the form insists on words, and "N/A" is the true answer.
  const sayNotApplicable = () => {
    for (const f of fields.filter((x) => (entries.get(x.key)?.status ?? "pending") === "pending")) {
      const value = notApplicable({ ...f, required: true }, fields, entries);
      // One the form can do without stays empty, and no model writes in it.
      if (value) set(f, "custom", f.required ? { status: "ready", value, source: "profile" } : { status: "skip", reason: "only for the other answer" });
    }
  };
  sayNotApplicable();
  rest = rest.filter((f) => !entries.has(f.key));
  timings.bankMs = Date.now() - t1;

  // Claims about the candidate are grounded in their own facts only; the posting may support what is said about the
  // company or the role (long answers), and a short answer may name its title and company.
  const facts = factsCorpus(points, ctx.facts);
  const posting = [ctx.job.title, ctx.job.company, ctx.job.description].join("\n");
  // What Nori may write for a question: about their own work, about them and this job, or nothing (null).
  const kindOf = (f: PlanField): General | "motive" | null => {
    if (slotOf.get(f.key) === "cover_letter") return "motive";
    const own = general.get(f.key);
    if (own) return own;
    const kind = questionKind(f.label), open = kind === "story" ? "motive" : openQuestion(f.label);
    return open === "motive" ? (kind === "factual" ? null : open) : dealings(f.label) ? null : open;
  };
  const isLong = (f: PlanField) => isLongText(f) || (f.required && !isChoice(f) && !STANDING_SLOTS.has(slotOf.get(f.key)!)
    && (general.has(f.key) || slotOf.get(f.key) === "cover_letter" || (f.type === "text" && ASKS_FOR_WORDS.test(f.label.trim()) && questionKind(f.label) !== "factual" && kindOf(f) !== null)));
  const long = rest.filter(isLong);
  // Optional prose is left blank: a wrong essay costs more than an empty optional box.
  for (const f of long.filter((x) => !x.required)) set(f, "custom", { status: "skip", reason: "optional free text" });
  const longRequired = long.filter((f) => f.required);
  const short = rest.filter((f) => !isLong(f) && !STANDING_SLOTS.has(slotOf.get(f.key)!));
  for (const f of rest.filter((x) => !isLong(x) && STANDING_SLOTS.has(slotOf.get(x.key)!))) unresolved(f, slotOf.get(f.key)!, "Only you can answer this");
  const saves: Promise<unknown>[] = [];
  const remember = (f: PlanField, value: string) => {
    if (isChoice(f)) return;
    const specific = new RegExp(`\\b${ctx.job.company.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(`${value} ${f.label}`);
    saves.push(saveAnswer(db, input.userId, specific ? `${f.label} [${ctx.job.company}]` : f.label, value, "model", ctx.version).catch(() => null));
  };

  // 5: one small-model call for the short unknowns.
  const t2 = Date.now();
  if (short.length) {
    if (noModel || points.length === 0) {
      for (const f of short) unresolved(f, "custom", "No rule or saved answer covers this question");
    } else {
      const items: SmallItem[] = short.map((f) => ({ key: f.key, label: f.label.slice(0, 400), type: isMulti(f) ? "multiselect" : isChoice(f) ? "choice" : "text", required: f.required, options: f.options.slice(0, 60) }));
      let reply: z.infer<typeof SmallReply> | null = null;
      try {
        const res = await complete({
          tier: "small", system: SMALL_SYSTEM, prefix: candidateFacts(points, ctx.facts), schema: SmallReply, schemaName: "form_fields", strict: true,
          input: JSON.stringify({ job: { title: ctx.job.title, company: ctx.job.company }, allowedSlots: SMALL_SLOTS, fields: items }),
          userId: input.userId, db, maxOutputTokens: 1600,
        });
        usage.smallCalls++;
        addUsage(usage, res.usage);
        reply = res.output;
      } catch {
        reply = null;
      }
      const byKey = new Map((reply?.fields ?? []).map((r) => [r.key, r]));
      for (const f of short) {
        const r = byKey.get(f.key);
        if (!r) { unresolved(f, "custom", "No rule or saved answer covers this question"); continue; }
        const slot = r.slot as Slot;
        if (slot !== "custom") {
          // Classified as a profile, legal or EEO slot: the value still comes from the profile, never from the model.
          // Work authorisation is a yes or no only for a question that asks about it, not for one a model filed there
          // ("Do you live in the US and can you work remotely?").
          if (!filedRight(slot, f.label)) { unresolved(f, "custom", "Only you can answer this"); continue; }
          learned[normalizeQuestion(f.label)] = slot;
          const v = await valueOf(slot, f);
          if (v.status === "ready") { set(f, slot, { status: "ready", value: v.value, source: v.source, ...(CAREER_SLOTS.has(slot) ? { basis: careerBasis(points, slot, v.value) } : v.basis ? { basis: v.basis } : {}) }); continue; }
          if (LEGAL_SLOTS.has(slot) || EEO_SLOTS.has(slot)) { set(f, slot, { status: v.status, reason: v.reason }); continue; }
        } else {
          learned[normalizeQuestion(f.label)] = "custom";
        }
        if (onlyTheirsToSay(f.label)) { unresolved(f, slot, "Only you can answer this"); continue; }
        const picked = [...new Set(r.options.map((o) => matchOption(o, f.options)).filter((o): o is string => o !== null))];
        // A "no" is not put in their mouth either, nor a number: numbers are counted by code or not said.
        const never = (!isMulti(f) && SELF_RATING.test(f.label)) || picked.some((o) => isNo(o) || /^\W*(none|never)\b/i.test(o)) || (picked.some((o) => /\d/.test(o)) && /\bhow (many|much|long)\b|\byears?\b|\bmonths?\b/i.test(f.label));
        // Of a list, the ones a fact of theirs names.
        const named = isMulti(f) && !never ? picked.flatMap((o) => { const term = findTerms(o)[0], p = term && points.find((x) => usedIn(x, { key: term.key, name: o, known: true }) !== null); return p ? [{ o, p }] : []; }) : [];
        const suggestion = named.length ? named.map((x) => x.o).join(MULTI_SEPARATOR) : !never && !isMulti(f) && picked.length === 1 && quotedFact(r.evidence, points) ? picked[0] : undefined;
        // Shown with its fact, so the person can judge it. A "yes" must hold as an answer would: one tap would send it.
        const behind = suggestion && !named.length ? quotedFact(r.evidence, points) : null;
        const help = named.length ? { suggestion, basis: [...new Set(named.map((x) => basisLine(x.p)))].slice(0, 3) } : behind && !(picked.some(isYes) && "reason" in choiceProblem(f, picked, isMulti(f), r.evidence, points)) ? { suggestion, basis: [basisLine(behind, r.evidence ?? "")] } : {};
        if (r.decision !== "answer") { unresolved(f, slot, "Nori is not sure how you would answer this", help); continue; }
        if (isChoice(f) && f.options.length) {
          if (!picked.length || (!isMulti(f) && picked.length > 1)) { unresolved(f, slot, "No offered option fits what Nori knows"); continue; }
          // A choice is the model's word alone: only the one fact it quotes can carry it.
          const found = choiceProblem(f, picked, isMulti(f), r.evidence, points);
          if ("reason" in found) { unresolved(f, slot, found.reason, help); continue; }
          set(f, slot, { status: "ready", value: picked[0]!, source: "model", basis: found.basis });
          continue;
        }
        const text = (r.text ?? "").trim();
        // A choice whose options could not be read has no words to answer in.
        const bad = isChoice(f) ? "Only you can answer this" : aboutThisEmployer(f.label) || dealings(f.label) ? "Only you can answer this" : text ? shortTextProblem(f.label, text, r.evidence, points, now) : "Your résumé does not show this clearly";
        if (bad) { unresolved(f, slot, bad); continue; }
        if (text.split(/\s+/).length > 40) { unresolved(f, slot, "The drafted answer was too long"); continue; }
        set(f, slot, { status: "ready", value: text, source: "model", basis: [basisLine(quotedFact(r.evidence, points)!, r.evidence ?? "")] });
        remember(f, text);
      }
    }
  }
  timings.smallMs = Date.now() - t2;

  // 6: the required texts, about the person's own work or why this employer. One large-model call, one more for what the
  // checks threw out, then a plain text built from the facts by code, and only then the person.
  const t3 = Date.now();
  const drafts: { f: PlanField; kind: General | "motive" }[] = [];
  for (const f of longRequired) {
    const kind = kindOf(f);
    const unshown = kind !== null && kind !== "motive" ? kind.terms.find((t) => !points.some((p) => p.kind !== "certification" && usedIn(p, { key: t.toLowerCase(), name: t, known: true }) !== null)) : undefined;
    if (kind === null || onlyTheirsToSay(f.label)) unresolved(f, "custom", "Only you can answer this");
    else if (unshown) unresolved(f, "custom", `Your résumé does not show ${unshown}`);
    else if (noModel || points.length === 0 || drafts.length >= MAX_DRAFTS_PER_FORM) unresolved(f, "custom", "This question needs a written answer from you");
    else drafts.push({ f, kind });
  }
  if (drafts.length) {
    const voice = await voiceExamples(db, input.userId);
    // The posting's own names for what the person has worked with.
    const shared = findTerms(posting).filter((t) => points.some((p) => ["role", "project", "achievement"].includes(p.kind) && usedIn(p, { key: t.key, name: t.as, known: true }) !== null)).map((t) => t.as);
    const useTerms = [...new Map(shared.map((t) => [t.toLowerCase(), t])).values()].slice(0, 12);
    const write = async (list: { f: PlanField; kind: General | "motive"; again?: { problem: string; text: string; avoid?: string } }[]) => {
      try {
        const res = await complete({
          tier: "large", system: LARGE_SYSTEM + (voice.length ? VOICE_RULE : ""), prefix: candidatePrefix(points), schema: LargeReply, schemaName: "long_answers", strict: true, temperature: 0.2,
          input: JSON.stringify({
            job: { title: ctx.job.title, company: ctx.job.company, mustHaves: ctx.job.spec?.mustHaves.slice(0, 8) ?? [], posting: ctx.job.description.slice(0, 2500) },
            use_terms: useTerms,
            voice,
            questions: list.map(({ f, kind, again }) => ({
              key: f.key, question: f.label.slice(0, 800), kind: kind === "motive" ? kind : "own_work",
              ...(kind === "motive" ? {} : { box: f.type === "textarea" ? "textarea" : "one line", latest_job: kind.latest, about: [...kind.terms, ...kind.about] }),
              ...(again ? { rejected: { answer: again.text.slice(0, 900), reason: again.problem, ...(again.avoid ? { do_not_repeat: again.avoid.slice(0, 900) } : {}) } } : {}),
            })),
          }),
          userId: input.userId, db, maxOutputTokens: 450 * list.length + 200,
        });
        usage.largeCalls++;
        addUsage(usage, res.usage);
        return new Map(res.output.answers.map((r) => [r.key, r]));
      } catch {
        return null;
      }
    };
    // Drafts on this form count too: two questions must not get the same answer.
    const onForm: EarlierDraft[] = voice.map((value) => ({ value, company: "" }));
    const earlier = await earlierDrafts(db, input.userId, input.jobId);
    type Tried = { text: string; basis: string[]; problem?: string; /** True as it stands, if nothing better comes. */ usable?: true; avoid?: string };
    const none: Tried = { text: "", basis: [], problem: "Your profile does not support an honest answer to this question" };
    // The same true text about their work may go to every employer that asks; on one form it may stand once.
    const copied = (t: Tried, kind: General | "motive"): Tried => {
      const copy = nearCopyOf(t.text, ctx.job.company, kind === "motive" ? [...earlier, ...onForm] : onForm);
      return copy ? { ...t, usable: undefined, avoid: copy.value, problem: kind === "motive" ? "Nori's draft was too close to one it wrote for another application" : "Nori's draft was too close to another answer on this form" } : t;
    };
    const judge = (f: PlanField, kind: General | "motive", d: z.infer<typeof LargeReply>["answers"][number] | undefined): Tried => {
      if (!d) return none;
      const text = [d.need, ...d.examples, d.tie].map((x) => x.text.trim()).filter(Boolean).join(" ");
      if (kind !== "motive") {
        const made = generalDraft(d.examples, points, kind, f.type === "textarea" ? 110 : 40, now);
        if ("problem" in made) return { text: "", basis: [], problem: made.problem };
        const problem = made.incomplete ?? (d.answerable ? undefined : "Your résumé may not answer this fully. Nori wrote a start for you to finish");
        return copied({ text: made.text, basis: made.basis, ...(problem ? { problem } : {}), ...(made.usable && d.answerable ? { usable: true } : {}) }, kind);
      }
      const problem = draftProblem(d, facts, posting, f.label, points, ctx.job.company) ?? (text.split(/\s+/).length > 130 ? "The draft was too long" : null);
      // What failed a check is not shown to the person as a suggestion.
      if (problem) return { text: "", basis: [], problem };
      return copied({ text, basis: d.examples.flatMap((x) => { const p = quotedFact(x.support, points); return p ? [basisLine(p, x.support)] : []; }) }, kind);
    };
    const accept = (f: PlanField, t: Tried) => {
      onForm.push({ value: t.text, company: ctx.job.company });
      // Not saved to the answer bank: most of it comes from this posting, so the answer is true for this job only.
      set(f, "custom", { status: "ready", value: t.text, source: "large", basis: t.basis });
    };
    const first = await write(drafts);
    const failed: { f: PlanField; kind: General | "motive"; tries: Tried[]; again?: { problem: string; text: string; avoid?: string } }[] = [];
    for (const { f, kind } of drafts) {
      const d = first?.get(f.key), t = judge(f, kind, d);
      if (t.problem === undefined) { accept(f, t); continue; }
      const said = d ? [d.need, ...d.examples, d.tie].map((x) => x.text.trim()).filter(Boolean).join(" ") : "";
      // "The facts do not answer this" is not asked twice.
      failed.push({ f, kind, tries: [t], ...(first && (!d || d.answerable) ? { again: { problem: t.problem, text: said, ...(t.avoid ? { avoid: t.avoid } : {}) } } : {}) });
    }
    const redo = failed.filter((x) => x.again);
    const second = redo.length ? await write(redo) : null;
    for (const { f, kind, tries, again } of failed) {
      const t = again && second ? judge(f, kind, second.get(f.key)) : null;
      if (t && t.problem === undefined) { accept(f, t); continue; }
      const all = t ? [t, ...tries] : tries;
      const good = all.find((x) => x.usable && copied(x, kind).problem === x.problem);
      if (good) { accept(f, good); continue; }
      const plain = (kind === "motive"
        ? (PLAIN_MOTIVE.test(f.label) || slotOf.get(f.key) === "cover_letter" ? plainMotive(points, posting, useTerms, now) : [])
        : plainAnswers(points, kind, f.type === "textarea" ? 110 : 40, now)).find((x) => copied(x, kind) === x);
      if (plain) { accept(f, plain); continue; }
      const start = all.find((x) => x.text);
      unresolved(f, "custom", (start ?? all[0]!).problem!, start ? { suggestion: start.text, basis: start.basis } : {});
    }
  }
  // Again, for a follow-up to a question the model answered.
  sayNotApplicable();
  timings.largeMs = Date.now() - t3;
  await Promise.all(saves);

  const ordered = fields.map((f) => entries.get(f.key)!).filter(Boolean);
  const answers: Record<string, string> = {};
  for (const e of ordered) if (e.status === "ready" && e.value !== undefined) answers[fieldAnswerKey(e.key)] = e.value;
  for (const f of fields) {
    const s = slotOf.get(f.key);
    if (s && s !== "custom" && !learned[normalizeQuestion(f.label)]) learned[normalizeQuestion(f.label)] = s;
  }
  const pending = ordered.filter((e) => e.status === "pending").map((e): PendingQuestion => ({ ...toPending(fields.find((f) => f.key === e.key)!), group: "ask", ...(e.suggestion ? { suggestion: e.suggestion } : {}), ...(e.reason ? { reason: e.reason } : {}), ...(e.basis?.length ? { basis: e.basis } : {}) }));
  timings.totalMs = Date.now() - t0;
  await evidenceState(db, input.userId, ctx.version);
  return { entries: ordered, answers, pending, learned, usage, timings, ...(noAi ? { noAi } : {}) };
}

/** The candidate facts the small model sees: where they live and their career points. No contact details. */
function candidateFacts(points: CareerPoint[], facts: { location: string; country: string; preferences: Record<string, unknown> }, today = new Date()): string {
  const ym = (d: string | null | undefined) => { const m = /^(\d{4})(?:-(\d{2}))?/.exec(d ?? ""); return m ? Number(m[1]) + (Number(m[2] ?? "1") - 1) / 12 : null; };
  const now = today.getUTCFullYear() + today.getUTCMonth() / 12;
  const years = points.filter((p) => p.kind === "role").map((p) => {
    const a = ym(p.startDate), b = p.endDate ? ym(p.endDate) : now;
    return a !== null && b !== null ? `- ${p.title}${p.org ? ` at ${p.org}` : ""}: ${Math.max(0, b - a).toFixed(1)} years` : null;
  }).filter(Boolean);
  const lines = [`Today: ${today.toISOString().slice(0, 10)}`, `Location: ${facts.location || "unknown"}${facts.country ? ` (${facts.country})` : ""}`];
  if (years.length) lines.push("Years per role (computed):", ...(years as string[]));
  return `${lines.join("\n")}\n${candidatePrefix(points)}`;
}

/**
 * The grounding check for a long answer: every sentence names its supporting quote. A sentence about the candidate
 * (`isCandidateClaim`) must quote the person's facts, and every number, name and tool in it must be in that quote; the
 * question cannot lend it a term. Any other sentence (about the company or the role) may quote the facts or the posting,
 * and may also use the question's terms. Most of a sentence's content words must come from its quote. A story detail the
 * facts do not contain fails the whole answer.
 */
export function unsupportedSentences(sentences: { text: string; support: string }[], facts: string, question: string, posting = ""): string[] {
  const norm = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const own = norm(facts);
  const job = norm(posting);
  const bad: string[] = [];
  for (const s of sentences) {
    const quote = norm(s.support);
    const claim = isCandidateClaim(s.text);
    const found = own.includes(quote) || (!claim && job.includes(quote));
    if (quote.split(" ").length < 3 || !found) { bad.push(s.text); continue; }
    const allowed = claim ? s.support : `${s.support} ${question}`;
    if (ungroundedTokens(s.text, allowed).length) { bad.push(s.text); continue; }
    const words = contentTokens(s.text).filter((w) => w.length > 3 && !contentTokens(question).includes(w));
    const have = new Set(contentTokens(allowed).map((w) => w.slice(0, 5)));
    const covered = words.filter((w) => have.has(w.slice(0, 5))).length;
    if (words.length >= 4 && covered / words.length < 0.5) bad.push(s.text);
  }
  return bad;
}
