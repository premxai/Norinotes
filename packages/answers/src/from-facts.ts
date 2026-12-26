/**
 * Whether what a model wrote or picked rests on the person's own career facts. Every sentence and every pick names a
 * quote; the quote finds the one fact it came from, and only that fact can carry it. Pure, no I/O.
 */
import type { CareerPoint } from "@norinote/shared";
import { findTerms, mentionsSkill } from "@norinote/tailor/terms";
import { pointLine } from "./draft.js";
import { basisLine, doings, finishedDegree, headerOf, sayIt, saysPhrase, stem, usedIn } from "./experience.js";
import type { General } from "./kinds.js";
import type { SlotField } from "./slots.js";
import { contentTokens, distinctiveTokens, isNo, isYes } from "./text.js";

/**
 * Tokens of an answer the facts must contain: numbers, acronyms, names (see distinctiveTokens), and every skill or tool
 * the alias table knows, in any case and by any of its names ("kafka", "k8s").
 */
export function ungroundedTokens(answer: string, corpus: string): string[] {
  // "2021-03" is a date: it holds no 3 and no 20.
  const hay = corpus.toLowerCase().replace(/,/g, "").replace(/\b(\d{4})-\d{2}\b/g, "$1");
  const holds = (word: string) => (/^\d/.test(word) ? new RegExp(`(?<![\\d.])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\d|\\.\\d)`).test(hay) || corpus.toLowerCase().includes(` ${word} `) : hay.includes(word));
  const terms = findTerms(answer).map((t) => ({ as: t.as.toLowerCase(), grounded: mentionsSkill(corpus, t.as) }));
  const out = terms.filter((t) => !t.grounded).map((t) => t.as);
  for (const t of distinctiveTokens(answer)) {
    const word = (t.startsWith("#") ? t.slice(1) : t).toLowerCase();
    // A grounded alias ("k8s" for Kubernetes) is not new because its spelling differs.
    if (out.includes(word) || terms.some((x) => x.grounded && (x.as === word || (/^\d/.test(word) && x.as.includes(word))))) continue;
    if (!holds(word)) out.push(word);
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

/** The fact's own words say someone else did it, or that it was help, a trial or a look. */
const SOFT = /\b(help(?:ed|ing)?|assist\w*|support(?:ed|ing)?|contribut\w*|shadow\w*|participat\w*|evaluat\w*|consider\w*|explor\w*|pilot\w*|trial\w*|prototyp\w*|proposed|observed|attended|joined|under|never|not|without|alongside|member of|part of|one of|who|whose|mentored by|reported to|worked with|co)\b/gi;
/** Said after the quote ends, and still about it: shared, or it came to nothing. */
const AND_THEN = /\b(together with|alongside|jointly|as part of|never|not|cancell?ed|abandoned|shelved|scrapped|prototype|proof of concept|trial)\b/gi;
/** Someone else did it: "led by the platform team". */
const BY_OTHERS = /\b\w+(?:ed|t|en) by (?!\W*[\d$~<>]|about|over|around|nearly|more|up to|half|a (?:third|quarter|half)|\w+ing\b)/i;
const PAST: Record<string, string> = { led: "lead", ran: "run", built: "build", wrote: "write", grew: "grow", made: "make", won: "win", taught: "teach", drove: "drive", kept: "keep", took: "take", began: "begin", gave: "give", brought: "bring", sold: "sell", held: "hold", oversaw: "oversee", rebuilt: "rebuild", spoke: "speak", chose: "choose", found: "find", cut: "cut", set: "set", shown: "show" };
/** One root for all forms of a verb: "led", "lead" and "leading". */
const verbRoot = (w: string) => root(PAST[w] ?? w.replace(/^(\w{3})s$/, "$1").replace(/(bb|dd|gg|mm|nn|pp|tt)(ed|ing)$/, (_, d: string) => d[0]!));
const verbRoots = (s: string) => new Set((s.toLowerCase().match(/[a-z]+/g) ?? []).map(verbRoot));
/** Verbs that only say where or when, and claim nothing. */
const NEUTRAL = new Set(["be", "been", "am", "was", "were", "have", "had", "has", "did", "do", "worked", "work", "called", "named", "based", "used", "use", "serve", "served", "started", "spent", "joined", "earned", "hold", "held", "completed", "received", "studied", "graduated", "currently", "also", "then", "later", "personally", "first", "previously"]);
const COUNT_WORDS = /\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|dozens?|hundreds?|thousands?|millions?|billions?|couple)\b/gi;

/** The whole sentence of the fact a quote sits in: a quote can be cut so that it says more ("[assisted the lead who] designed ..."). */
function sentenceOf(quote: string, p: CareerPoint): string {
  const q = norm(quote);
  return p.text.split(/(?<=[.;!?])\s+|\n+/).find((s) => norm(s).includes(q)) ?? quote;
}

/** What a sentence does to the fact's verbs: a new one ("built" for "tested"), or a help or a trial left out. Null when nothing. */
function verbProblem(text: string, quote: string, p: CareerPoint): string | null {
  const whole = sentenceOf(quote, p), at = norm(whole).indexOf(norm(quote));
  const upTo = at > 0 ? norm(whole).slice(0, at + norm(quote).length) : quote;
  const said = verbRoots(text);
  const has = (w: string) => w.toLowerCase().split(" ").every((x) => said.has(verbRoot(x)));
  const left = (upTo.match(SOFT) ?? []).find((w) => !has(w)) ?? (whole.match(AND_THEN) ?? []).find((w) => !has(w)) ?? (BY_OTHERS.test(whole) && !/\bby\b/i.test(text) ? "by" : undefined);
  if (left) return `leaves out "${left.toLowerCase()}"`;
  const own = verbRoots(`${quote} ${p.title}`);
  // "I built" needs a line that starts with it: in "the company grew" or "the team that built", someone else did.
  const mineIn = new Set(doings(whole).map((part) => /^\W*(?:(?:I|also|then|later|co|\w+ly)\b\W*)*([a-z]+)/i.exec(part)?.[1]?.toLowerCase()).filter((w): w is string => !!w).map(verbRoot));
  const mine = [...text.matchAll(/\bI(?:'ve)? (?:(?:also|then|later|have|co|first|\w+ly)[ -])*([a-z]+)/g)].map((m) => m[1]!);
  const borrowed = mine.find((w) => !NEUTRAL.has(w) && !mineIn.has(verbRoot(w)));
  if (borrowed) return borrowed;
  const others = (text.toLowerCase().match(/\b[a-z]+\b/g) ?? []).filter((w) => /[a-z]{3}ed$/.test(w) || (w in PAST && !["cut", "set", "found", "made", "kept"].includes(w)));
  return [...mine, ...others].find((w) => !NEUTRAL.has(w) && !own.has(verbRoot(w))) ?? null;
}

/** The one job a result at the same employer belongs to: its title and dates may be told with it. */
export function jobOf(p: CareerPoint, points: readonly CareerPoint[]): CareerPoint | null {
  const jobs = p.kind === "achievement" && p.org ? points.filter((x) => x.kind === "role" && norm(x.org ?? "") === norm(p.org!)) : [];
  return jobs.length === 1 ? jobs[0]! : null;
}

const MONTHS = "January February March April May June July August September October November December".split(" ");

/** Why one sentence about the person is not carried by the fact it quotes, or null when it is. */
export function sentenceProblem(text: string, quote: string, p: CareerPoint, now = new Date(), job: CareerPoint | null = null): string | null {
  const own = [`${quote}\n${headerOf(p)}`, ...[p, ...(job ? [job] : [])].map((x) => `${job === x ? headerOf(x) : ""} ${[x.startDate, x.endDate].map((d) => `${d ?? ""} ${MONTHS[Number(d?.split("-")[1]) - 1] ?? ""}`).join(" ")}`)].join(" ");
  const ownVerbs = verbRoots(own);
  const extra = ungroundedTokens(text, own);
  if (extra.length) return extra[0]!;
  const have = roots(own);
  const claim = (text.match(CLAIMS) ?? []).find((w) => !have.has(root(w.toLowerCase())) && !ownVerbs.has(verbRoot(w.toLowerCase())) && !own.toLowerCase().includes(w.toLowerCase()));
  if (claim) return claim;
  const count = (text.match(COUNT_WORDS) ?? []).find((w) => !own.toLowerCase().includes(w.toLowerCase()));
  if (count) return count;
  const verb = p.kind === "education" ? null : verbProblem(text, quote, p);
  if (verb) return verb;
  const denies = /\b(not|never|no|without|cannot)\b|n't\b/i.exec(text)?.[0];
  if (denies && !/\b(not|never|no|without|cannot)\b|n't\b/i.test(quote)) return denies;
  if (swapped(text, quote)) return "numbers of other things";
  const ends = job ? job.endDate : p.endDate, over = p.kind === "education" ? finishedDegree(p, now) : ends !== null && ends <= now.toISOString().slice(0, 7);
  // "I maintain", "I have been ... since": still so. Every verb after an "I" is in the past when the job is.
  const still = over ? [...text.matchAll(/\bI(?:'m| am| have been|'ve been)\b|\b(?:have|has) been\b|\bsince (?:\w+ )?\d{4}|\bI (?:(?:also|\w+ly) )*([a-z]+)/g)].find((m) => !m[1] || !(/ed$/.test(m[1]) || m[1] in PAST || /^(was|had|did|went|put|spent|left|got|co|earned|hold|have)$/.test(m[1]))) : undefined;
  if (still) return "said as if it were still so";
  if (over && /\b(currently|now|today|presently|current)\b|\bI(?:'m| am| (?:also )?(?:work|lead|run|build|manage|own|design|write|teach|make|sell|develop|oversee|keep|drive))\b/i.test(text) && p.kind !== "education") return "said as if it were still so";
  if (!over && p.kind === "education" && /\b(earned|graduated|completed|hold|holds|have an?|received|finished|graduates?|alum\w*)\b/i.test(text)) return "said as if it were finished";
  const words = contentTokens(text).filter((w) => w.length > 3);
  // A word the fact does not have is a claim it does not make ("with zero downtime", "for hospitals").
  return words.find((w) => !have.has(root(w)) && !ownVerbs.has(verbRoot(w)) && !JOINING.has(w)) ?? null;
}
/** A line about the employer that says more than the posting line it quotes. */
export function claimsMore(text: string, support: string, allowed: string): boolean {
  const own = `${support} ${allowed}`, have = roots(own), verbs = verbRoots(own);
  const isNew = (w: string) => !have.has(root(w)) && !verbs.has(verbRoot(w));
  const words = contentTokens(text).filter((w) => w.length > 3 && !JOINING.has(w) && !/^(need|needs|role|someone|person|team|company|asks?|looking|focus\w*)$/.test(w));
  return (text.toLowerCase().match(CLAIMS) ?? []).some(isNew) || words.filter(isNew).length > words.length * 0.34;
}
/** Words that only hold a sentence together. */
const JOINING = new Set("where while when which that this these those with from into also then later earlier before after since until during through there here work worked working works role roles position currently previously most recently recent called named titled known used using including based serve served hold holds held have having been being were earned degree graduated completed studied received finished company employer team part they their them both each about around over under between across within only just such well same more than time year years month months background professional career experience spent joined started personally responsible involved included".split(" "));

/** "Cut latency by 60% and costs by 10%" told as costs by 60%: each number stays with the words next to it. */
function swapped(text: string, quote: string): boolean {
  const near = (s: string) => { const t = s.toLowerCase().match(/[a-z]+|\d[\d.,]*\d|\d/g) ?? []; return t.flatMap((w, i) => (/^\d/.test(w) ? [{ n: w, words: new Set([...t.slice(Math.max(0, i - 3), i), ...t.slice(i + 1, i + 4)].filter((x) => x.length > 3).map(root)) }] : [])); };
  const said = near(text), own = near(quote);
  if (new Set(own.map((x) => x.n)).size < 2) return false;
  return said.some((x) => {
    const home = own.filter((o) => o.n === x.n), others = own.filter((o) => o.n !== x.n);
    if (!home.length || !x.words.size) return false;
    const share = (o: { words: Set<string> }) => [...x.words].filter((w) => o.words.has(w)).length;
    return Math.max(...others.map(share)) > Math.max(...home.map(share));
  });
}

export type Sentence = { text: string; support: string };
export type GeneralDraft = { text: string; basis: string[]; /** Set when the text is only a start: why the person finishes it. */ incomplete?: string; /** It still answers what was asked; only its best sentence was lost. */ usable?: true } | { problem: string };

/** "Led a team of five" speaks of leadership. */
const speaksOfLeading = (asked: string, fact: string): boolean => /^(leader|manage)/.test(asked) && /\b(led|leads?|leading|managed|manages|headed|mentored)\b/i.test(fact);
/** Done to them, not by them: "Promoted to lead", "Supervised by the head nurse". */
const DONE_TO_THEM = /^\w+ by\b|^(promoted|selected|awarded|recogni[sz]ed|based|hired|chosen|assigned|tasked|nominated|elected|appointed|ranked|named|recruited|certified|exposed|invited|involved|experienced|skilled|motivated|dedicated|focused|licensed|trained in|required|expected|entrusted|seconded|transferred|related|detailed)\b/i;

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
    // "Since 2023-03" is how a date is stored, not how a person says it.
    const text = s.text.trim().replace(/\b((?:19|20)\d\d)-(?:0\d|1[0-2])\b/g, "$1"), p = quotedFact(s.support, points);
    if (!text || !p || sentenceProblem(text, s.support, p, now, jobOf(p, points))) continue;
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
  // The best fact comes first. Without it, what is left is a start, not the answer.
  const first = sentences.find((s) => s.text.trim());
  const lost = first && norm(kept[0]!.s.support) !== norm(first.support);
  const terms = ask.terms.filter((t) => !mentionsSkill(text, t) && !contentTokens(t).map(root).every((w) => roots(text).has(w)) && !kept.some((k) => saysPhrase(k.p.title, t)));
  if (terms.length) return { problem: `Your résumé does not say what you did with ${terms.join(" or ")}` };
  const missing = ask.about.filter((w) => !have.has(root(w)) && !speaksOfLeading(w, said));
  if (ask.beyond) return { text, basis, incomplete: "This also asks for something your résumé does not say. Nori wrote a start for you to finish" };
  if (ask.intro && latest && !kept.some((k) => k.p === latest || jobOf(k.p, points) === latest)) return { text, basis, incomplete: "Nori's text leaves out your latest job. Finish it in your own words" };
  if (missing.length > ask.about.length * 0.4 && !(ask.any && missing.length < ask.about.length)) return { text, basis, incomplete: `Your résumé does not mention ${missing.slice(0, 3).join(", ")}. Nori wrote a start for you to finish` };
  if (lost && !ask.latest) return { text, basis, incomplete: "Nori could not back up its best sentence, so this is only a start for you to finish", usable: true };
  return { text, basis };
}

/**
 * What a fact says, as the person would say it, without a model: "At Acme, where I work as a data analyst, I built ...".
 * Only for a line that starts with what they did; the same checks as for a model's sentence.
 */
export function plainSentence(p: CareerPoint, points: readonly CareerPoint[], now = new Date(), where = true): Sentence | null {
  const line = p.text.split(/(?<=[.;!?])\s+|\n+/)[0]!.trim().replace(/[.;]$/, ""), said = sayIt(line);
  if (!["role", "project", "achievement"].includes(p.kind) || !said.startsWith("I ") || DONE_TO_THEM.test(line) || line.split(/\s+/).length > 45) return null;
  const job = p.kind === "role" ? p : jobOf(p, points);
  const title = job?.title.trim() ?? "", over = job?.endDate && job.endDate <= now.toISOString().slice(0, 7);
  const intro = where && job?.org && title && !/[,;|(]/.test(title) ? `At ${job.org}, where I ${over ? "worked" : "work"} as ${/^[aeio]/i.test(title) ? "an" : "a"} ${title}, ` : "";
  const ok = (text: string) => sentenceProblem(text, line, p, now, jobOf(p, points)) === null;
  const text = [`${intro}${said}`, said].find(ok);
  return text ? { text, support: line } : null;
}

/** Plain texts that answer a general question, best first: from the facts that name what it is about, then the latest. */
export function plainAnswers(points: readonly CareerPoint[], ask: General, maxWords: number, now = new Date()): { text: string; basis: string[] }[] {
  const score = (p: CareerPoint) => { const have = roots(`${p.text} ${headerOf(p)}`); return ask.about.filter((w) => have.has(root(w)) || speaksOfLeading(w, p.text)).length + ask.terms.filter((t) => mentionsSkill(`${p.text} ${p.title}`, t)).length; };
  const ranked = points.map((p) => ({ p, n: score(p) })).sort((a, b) => b.n - a.n || (b.p.endDate ?? "9999").localeCompare(a.p.endDate ?? "9999") || (b.p.startDate ?? "").localeCompare(a.p.startDate ?? ""));
  const asked = ask.about.length + ask.terms.length > 0, orgs = new Set<string>();
  const sentences = ranked.filter((x) => x.n > 0 || !asked).flatMap(({ p }) => {
    const s = plainSentence(p, points, now, !orgs.has(p.org ?? ""));
    if (s && p.org) orgs.add(p.org);
    return s ? [s] : [];
  });
  return [[0, 1], [0], [1, 2], [1]].flatMap((pick) => {
    const made = generalDraft(pick.flatMap((i) => sentences[i] ?? []), points, ask, maxWords, now);
    return "problem" in made || made.incomplete ? [] : [made];
  });
}

// ---- picks -------------------------------------------------------------------------------------------------------------

/** How good someone is, is theirs to say. */
export const SELF_RATING = /\b(rate|rating|proficien\w*|(skill|expertise|experience|comfort|knowledge|seniority) level|level of|how (comfortable|confident|strong|fluent|skilled|good|well|familiar)|comfortable|confident|fluen\w+|expert\w*|strong(est)?)\b/i;
const SCALE = /^\W*(\d+\W*)?(beginner|novice|basic|elementary|intermediate|advanced|expert|proficient|fluent|native|conversational|none|low|medium|high|poor|fair|good|excellent|junior|mid|senior)\b/i;
/** What they did, as opposed to what they want, may or can do. */
const ABOUT_PAST = /\b(experience|background|you have|you've|have you|did you|do you have|(current|last|recent|previous) (role|job|title|position|industry|function|team))\b/i;
const ABOUT_WISH = /\b(would|could|can you|will|willing|prefer\w*|like to|interest\w*|want|looking|open to|availab\w*|comfortable|agree|plan|able to|favou?rite|enjoy)\b/i;
const NEGATIVE = /\b(no|not|none|never|neither|nor|without|only|n't|haven't|don't|didn't|yet|n\/a|unfamiliar|other)\b/i;
/** A level or a title is not told by one word of a job's name: a product manager may manage nobody. */
const LEVEL = /^\W*(individual contributor|ic|manager|director|executive|vp|lead|team lead|supervisor|associate|staff|partner|owner|c-level)\b/i;
/** "Have you managed a team?": the thing done. "Have you worked with ..." names none. */
const HAVE_YOU = /\bhave you (?:(?:ever|personally|previously|successfully|directly|recently|also) )*([a-z]+)\b([^?]*)/i;
const DONE = new Set(["worked", "used", "had", "been", "done", "held", "got", "any", "a", "the"]);

const BEFORE_PLACE = /\b(for|of|in|on|to|with|within|by|at|from|across|using|through|over|under|during|and|or|that|which|who|as|into|while|when|after|before)\b|[,;:.(]/i;
/** The thing a verb is done to: "a team" in "led a team of five". */
const objectOf = (rest: string): string[] => contentTokens(rest.split(BEFORE_PLACE).find((x) => x.trim()) ?? "").filter((w) => !/^\d/.test(w)).map(stem);

/**
 * The person did this, and to the same thing: in the fact the verb starts a part of the sentence ("Trained and deployed a
 * model"), its object is the one asked about, and the rest of what is asked is in that same part. "Managed calendars for 12
 * people" is not managing people, and "led the wiki cleanup for the team" is not leading a team.
 */
function did(verb: string, asked: string | null, quote: string, p: CareerPoint): boolean {
  const whole = sentenceOf(quote, p), q = norm(quote);
  if ((whole.match(SOFT) ?? []).length || (whole.match(AND_THEN) ?? []).length || BY_OTHERS.test(whole) || /\bno longer\b/i.test(whole)) return false;
  const parts = doings(whole);
  return parts.some((part, i) => {
    const m = /^\W*(?:(?:I|also|then|\w+ly) )*([A-Za-z]+)\b(.*)$/s.exec(part), first = m?.[1]?.toLowerCase();
    if (!first || /(er|or)s?$/.test(first) || verbRoot(first) !== verbRoot(verb.toLowerCase()) || !q.includes(first)) return false;
    if (asked === null) return true;
    // "Trained and deployed a model": the thing stands with the last verb.
    const rest = m![2]!.trim() || (parts[i + 1] ?? "").replace(/^\W*\w+/, "");
    const wants = objectOf(asked), has = objectOf(rest);
    if (wants.length && (!has.length || has.at(-1) !== wants.at(-1))) return false;
    const all = new Set(contentTokens(rest).map(stem));
    return contentTokens(asked).map(stem).filter((w) => !QUESTION_WORDS.has(w.slice(0, 6))).every((w) => all.has(w));
  });
}

/** "Trained and deployed models to production": each thing asked. */
const didAll = (asked: string, quote: string, p: CareerPoint): boolean => doings(asked).every((part, i, all) => {
  const m = /^\W*([A-Za-z]+)\b(.*)$/s.exec(part);
  return !!m && did(m[1]!, m[2]!.trim() || i === all.length - 1 ? m[2]! : null, quote, p);
});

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
  // "Your current role" is one that has not ended.
  if (/\b(current|currently|present)\b/i.test(label) && p.endDate) return { reason: "Your résumé does not show this clearly" };
  if (f.options.filter((o) => LEVEL.test(o)).length >= 2) return { reason: "Only you can answer this" };
  // The words the pick rests on: a yes says all the question asks.
  const yes = isYes(option);
  const claim = yes ? `${label} ${option.replace(/^\W*(yes|true)\b/i, "")}` : option;
  const own = yes ? quote! : `${quote} ${headerOf(p)}`;
  const share = (text: string, fact: string) => {
    const words = contentTokens(text.replace(/\bI\b|\bI've\b/g, " ")).map(root).filter((w) => !QUESTION_WORDS.has(w));
    const have = roots(fact);
    return words.length ? words.filter((w) => have.has(w)).length / words.length : 0;
  };
  if (yes) {
    const [, verb, thing] = HAVE_YOU.exec(label) ?? [];
    if (!verb || DONE.has(verb.toLowerCase()) || !didAll(`${verb}${thing ?? ""}`, quote!, p) || !/^\W*(yes|true)\W*$/i.test(option)) return { reason: "Your résumé does not show this clearly" };
  } else {
    // "I manage a team", "Deployed it to production": a thing done, and done to that.
    const says = /^\W*(?:I(?:'ve| have)? (?:also )?([a-z]+)|([a-z]+ed|led|built|ran|wrote|taught|sold))\b(.*)$/i.exec(option.replace(/[’`]/g, "'"));
    const verb = says?.[1] ?? says?.[2];
    if (verb && !DONE.has(verb.toLowerCase()) && !didAll(`${verb}${says![3]!.replace(/\b(it|them|one)\b/gi, " ")}`, quote!, p)) return { reason: "Your résumé does not show this clearly" };
    // What the question is about has to be in the quote too: production, and with Kubernetes.
    const topics = findTerms(label), line = `${sentenceOf(quote!, p)} ${p.title}`;
    if (topics.some((t) => !mentionsSkill(line, t.as))) return { reason: `Your résumé does not show ${topics.find((t) => !mentionsSkill(line, t.as))!.as} there` };
    // A title is read off the title.
    if (/\b(title|position|role)\b/i.test(label) && !verb && !contentTokens(option).map(root).some((w) => roots(p.title).has(w))) return { reason: "Your résumé does not show this clearly" };
    if ( (sentenceOf(quote!, p).match(SOFT) ?? []).length) return { reason: "Your résumé does not show this clearly" };
  }
  for (const t of findTerms(claim)) if (usedIn(p, { key: t.key, name: t.as, known: true }) === null) return { reason: `Your résumé does not show ${t.as}` };
  if (!yes && share(claim, own) < 0.75) return { reason: "Your résumé does not show this clearly" };
  const rival = yes ? undefined : f.options.find((o) => o !== option && !NEGATIVE.test(o) && points.some((x) => share(o, `${x.text} ${headerOf(x)} ${x.skills.join(" ")}`) >= 0.75));
  if (rival) return { reason: `Your résumé fits both "${option}" and "${rival}"` };
  return { basis: [quoteBasis(p, quote!)] };
}

/**
 * Why a short text a model wrote is not used, or null. The same rules as for a pick, and it is never a bare yes, no or
 * number: those say something about the person the quote need not.
 */
export function shortTextProblem(label: string, text: string, quote: string | null | undefined, points: readonly CareerPoint[], now = new Date()): string | null {
  const l = label.replace(/[’`]/g, "'"), p = quotedFact(quote, points);
  if (SELF_RATING.test(l)) return "How good you are at it is yours to say";
  if (/^\W*(yes|no|n\/?a|none|never|not)\b|^\W*[\d.,%$+-]+\W*$/i.test(text) || /\bhow (many|much|long|often)\b|\byears\b/i.test(l) || !ABOUT_PAST.test(l) || ABOUT_WISH.test(l)) return "Only you can answer this";
  if (!p || !["role", "project", "achievement"].includes(p.kind) || (/\b(current|currently|present)\b/i.test(l) && p.endDate)) return "Your résumé does not show this clearly";
  const verb = HAVE_YOU.exec(l)?.[1]?.toLowerCase();
  if (verb && !DONE.has(verb) && !did(verb, null, quote!, p)) return "Your résumé does not show this clearly";
  // A yes or no question is not answered by a piece of a fact, nor any question by a fact that shares no word with it.
  const have = roots(`${quote} ${headerOf(p)}`);
  if (/^\W*(do|does|did|are|is|was|were|can|could|will|would)\b/i.test(l) || (!verb && !contentTokens(l).map(root).some((w) => !QUESTION_WORDS.has(w) && have.has(w)))) return "Only you can answer this";
  const bad = sentenceProblem(text, quote!, p, now, jobOf(p, points));
  return bad ? `A drafted answer mentioned facts not in your profile (${bad})` : null;
}

/** The fact a saved text of Nori's most likely rests on, to show with it. */
export function factBehind(text: string, points: readonly CareerPoint[]): string[] {
  const words = contentTokens(text).map(root);
  const best = points.map((p) => { const have = roots(`${p.text} ${headerOf(p)}`); return { p, n: words.filter((w) => have.has(w)).length }; }).sort((a, b) => b.n - a.n)[0];
  return best && words.length && best.n / words.length >= 0.4 ? [basisLine(best.p, best.p.text)] : [];
}
