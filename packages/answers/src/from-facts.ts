/**
 * Whether what a model wrote or picked rests on the person's own career facts. Every sentence and every pick names a
 * quote; the quote finds the one fact it came from, and only that fact can carry it. Pure, no I/O.
 */
import type { CareerPoint } from "@norinote/shared";
import { findTerms, mentionsSkill } from "@norinote/tailor/terms";
import { pointLine } from "./draft.js";
import { basisLine, headerOf, saysPhrase, stem, usedIn } from "./experience.js";
import type { General } from "./kinds.js";
import type { SlotField } from "./slots.js";
import { contentTokens, distinctiveTokens, isNo, isYes } from "./text.js";

/**
 * Tokens of an answer the facts must contain: numbers, acronyms, names (see distinctiveTokens), and every skill or tool
 * the alias table knows, in any case and by any of its names ("kafka", "k8s").
 */
export function ungroundedTokens(answer: string, corpus: string): string[] {
  const hay = corpus.toLowerCase().replace(/,/g, "");
  const terms = findTerms(answer).map((t) => ({ as: t.as.toLowerCase(), grounded: mentionsSkill(corpus, t.as) }));
  const out = terms.filter((t) => !t.grounded).map((t) => t.as);
  for (const t of distinctiveTokens(answer)) {
    const word = (t.startsWith("#") ? t.slice(1) : t).toLowerCase();
    // A grounded alias ("k8s" for Kubernetes) is not new because its spelling differs.
    if (out.includes(word) || terms.some((x) => x.grounded && (x.as === word || (/^\d/.test(word) && x.as.includes(word))))) continue;
    if (!hay.includes(word)) out.push(word);
  }
  return out;
}

const norm = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, " ").trim();
const root = (w: string) => stem(w).slice(0, 6);
const roots = (s: string) => new Set(contentTokens(s).map(root));

/** The fact a quote was copied from, or null when it is no quote. */
export function quotedFact(quote: string | null | undefined, points: readonly CareerPoint[]): CareerPoint | null {
  const q = norm(quote ?? "");
  if (q.length < 8 || q.split(" ").length < 2) return null;
  return points.find((p) => norm(p.text).includes(q)) ?? points.find((p) => norm(pointLine(p)).includes(q) || norm(`${p.title} ${p.org ?? ""} ${p.text}`).includes(q)) ?? null;
}

const quoteBasis = (p: CareerPoint, quote: string) => basisLine(p, norm(p.text).includes(norm(quote)) ? quote.trim().replace(/^[-"“\s]+|["”\s]+$/g, "") : p.text);

/** Words that make more of a fact than it says, unless it says them. */
const CLAIMS = /\b(led|leads?|leading|manag\w+|own(ed|ing|s)?|architect\w*|found(ed|er|ing)|head(ed)?|direct(ed|ing)|mentor\w*|design\w*|invent\w*|pioneer\w*|spearhead\w*|expert\w*|award\w*|first|sole(ly)?|single-handedly|largest|best|top|senior|principal|success\w*|significant\w*|dramatic\w*|improv\w+|increas\w+|reduc\w+|sav(ed|ing)|grew|doubled|tripled|proficien\w+|speciali[sz]\w*|extensive\w*|deep\w*|strong\w*|proven|always|every|years?|scal(ed|able|ing)|reliab\w+|critical|complex|several|many|numerous|various|multiple|cross-functional|collaborat\w+|passion\w*|key|major|full)\b/gi;

/** Why one sentence about the person is not carried by the fact it quotes, or null when it is. */
export function sentenceProblem(text: string, quote: string, p: CareerPoint, now = new Date()): string | null {
  const own = `${quote}\n${headerOf(p)} ${p.startDate ?? ""} ${p.endDate ?? ""}`;
  const extra = ungroundedTokens(text, own);
  if (extra.length) return extra[0]!;
  const have = roots(own);
  const claim = (text.match(CLAIMS) ?? []).find((w) => !have.has(root(w.toLowerCase())) && !own.toLowerCase().includes(w.toLowerCase()));
  if (claim) return claim;
  const over = p.endDate !== null && p.endDate <= now.toISOString().slice(0, 7);
  if (over && /\b(currently|now|today|presently|current)\b|^(i am|i'm|i work|i lead|i run)\b/i.test(text)) return "said as if it were still so";
  if (!over && p.kind === "education" && /\b(earned|graduated|completed|hold|holds|have an?|received|finished)\b/i.test(text)) return "said as if it were finished";
  const words = contentTokens(text).filter((w) => w.length > 3);
  const covered = words.filter((w) => have.has(root(w))).length;
  return words.length >= 3 && covered / words.length < 0.6 ? "too many words of its own" : null;
}

export type Sentence = { text: string; support: string };
export type GeneralDraft = { text: string; basis: string[]; /** Set when the text is only a start: why the person finishes it. */ incomplete?: string } | { problem: string };

const NOTHING = "Your résumé does not say enough to answer this for you";

/**
 * The text of a general answer: the sentences their facts carry, without the ones they do not. It has to speak of what
 * was asked (the tool, the last job, the situation); else it is offered as a start and the person finishes it.
 */
export function generalDraft(sentences: readonly Sentence[], points: readonly CareerPoint[], ask: General, maxWords: number, now = new Date()): GeneralDraft {
  const roles = points.filter((p) => p.kind === "role");
  const latest = [...roles].sort((a, b) => (b.endDate ?? "9999").localeCompare(a.endDate ?? "9999") || (b.startDate ?? "").localeCompare(a.startDate ?? ""))[0];
  const kept: { s: Sentence; p: CareerPoint }[] = [];
  let count = 0;
  for (const s of sentences) {
    const text = s.text.trim(), p = quotedFact(s.support, points);
    if (!text || !p || sentenceProblem(text, s.support, p, now)) continue;
    if (ask.latest && p !== latest && !(latest?.org && p.org === latest.org)) continue;
    if (kept.some((k) => norm(k.s.support) === norm(s.support))) continue;
    const words = text.split(/\s+/).length;
    if (count + words > maxWords) continue;
    count += words;
    kept.push({ s: { text, support: s.support }, p });
  }
  if (!kept.length) return { problem: NOTHING };
  const text = kept.map((k) => k.s.text).join(" ");
  const basis = [...new Set(kept.map((k) => quoteBasis(k.p, k.s.support)))];
  const said = `${kept.map((k) => `${k.s.support} ${headerOf(k.p)}`).join(" ")}`, have = roots(said);
  const terms = ask.terms.filter((t) => !mentionsSkill(text, t) && !kept.some((k) => saysPhrase(k.p.title, t)));
  if (terms.length) return { problem: `Your résumé does not say what you did with ${terms.join(" or ")}` };
  const missing = ask.about.filter((w) => !have.has(root(w)));
  if (ask.beyond) return { text, basis, incomplete: "This also asks for something your résumé does not say. Nori wrote a start for you to finish" };
  if (missing.length > ask.about.length * 0.4) return { text, basis, incomplete: `Your résumé does not mention ${missing.slice(0, 3).join(", ")}. Nori wrote a start for you to finish` };
  return { text, basis };
}

// ---- picks -------------------------------------------------------------------------------------------------------------

/** How good someone is, is theirs to say. */
export const SELF_RATING = /\b(rate|rating|proficien\w*|(skill|expertise|experience|comfort|knowledge|seniority) level|level of|how (comfortable|confident|strong|fluent|skilled|good|well|familiar)|comfortable|confident|fluen\w+|expert\w*|strong(est)?)\b/i;
const SCALE = /^\W*(\d+\W*)?(beginner|novice|basic|elementary|intermediate|advanced|expert|proficient|fluent|native|conversational|none|low|medium|high|poor|fair|good|excellent|junior|mid|senior)\b/i;
/** What they did, as opposed to what they want, may or can do. */
const ABOUT_PAST = /\b(experience|background|you have|you've|have you|did you|do you have|(current|last|recent|previous) (role|job|title|position|industry|function|team))\b/i;
const ABOUT_WISH = /\b(would|could|can you|will|willing|prefer\w*|like to|interest\w*|want|looking|open to|availab\w*|comfortable|agree|plan|able to|favou?rite|enjoy)\b/i;
const NEGATIVE = /\b(no|not|none|never|neither|nor|without|only|n't|haven't|don't|didn't|yet|n\/a|unfamiliar|other)\b/i;
const QUESTION_WORDS = new Set("experience experienced have has do did you your been ever any work worked working professional professionally previously currently job role best describe describes following which most largest type kind using used use with prior direct hands".split(" ").map(root));

/**
 * Why a model's pick is not used, or null when the quoted fact carries it: every word of a yes has to be in that fact, and
 * an option has to be carried by it when no other option is carried by any fact. "No" is never picked: a résumé leaves
 * things out.
 */
export function choiceProblem(f: Pick<SlotField, "label" | "options">, picked: readonly string[], multi: boolean, quote: string | null | undefined, points: readonly CareerPoint[]): { reason: string } | { basis: string[] } {
  const label = f.label.replace(/[’`]/g, "'");
  if (multi) return { reason: "Your résumé may not show all of them, so check the list" };
  const option = picked[0]!;
  if (SELF_RATING.test(label) || f.options.filter((o) => SCALE.test(o)).length >= 2) return { reason: "How good you are at it is yours to say" };
  if (!ABOUT_PAST.test(label) || ABOUT_WISH.test(label)) return { reason: "Only you can answer this" };
  if (NEGATIVE.test(option.replace(/[’`]/g, "'")) || isNo(option)) return { reason: "Your résumé does not show this, but it may leave it out" };
  if (/\d/.test(option)) return { reason: "Only you know the exact number" };
  const p = quotedFact(quote, points);
  if (!p || !["role", "project", "achievement"].includes(p.kind)) return { reason: "Your résumé does not show this clearly" };
  // The words the pick rests on: a yes says all the question asks.
  const yes = isYes(option);
  const claim = yes ? `${label} ${option.replace(/^\W*(yes|true)\b/i, "")}` : option;
  const own = `${quote} ${headerOf(p)}`;
  const share = (text: string, fact: string) => {
    const words = contentTokens(text.replace(/\bI\b|\bI've\b/g, " ")).map(root).filter((w) => !QUESTION_WORDS.has(w));
    const have = roots(fact);
    return words.length ? words.filter((w) => have.has(w)).length / words.length : 0;
  };
  for (const t of findTerms(claim)) if (usedIn(p, { key: t.key, name: t.as, known: true }) === null) return { reason: `Your résumé does not show ${t.as}` };
  if (share(claim, own) < (yes ? 1 : 0.75)) return { reason: "Your résumé does not show this clearly" };
  const rival = yes ? undefined : f.options.find((o) => o !== option && !NEGATIVE.test(o) && points.some((x) => share(o, `${x.text} ${headerOf(x)} ${x.skills.join(" ")}`) >= 0.75));
  if (rival) return { reason: `Your résumé fits both "${option}" and "${rival}"` };
  return { basis: [quoteBasis(p, quote!)] };
}

/** The fact a saved text of Nori's most likely rests on, to show with it. */
export function factBehind(text: string, points: readonly CareerPoint[]): string[] {
  const words = contentTokens(text).map(root);
  const best = points.map((p) => { const have = roots(`${p.text} ${headerOf(p)}`); return { p, n: words.filter((w) => have.has(w)).length }; }).sort((a, b) => b.n - a.n)[0];
  return best && words.length && best.n / words.length >= 0.4 ? [basisLine(best.p, best.p.text)] : [];
}
