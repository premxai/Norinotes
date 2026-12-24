import { mentionsSkill, findTerms } from "./text.js";
import { openingWord, verbLemma } from "./phrases.js";

/**
 * What a rewrite says that its source does not. Names and numbers are checked elsewhere (validate.ts); this looks at the
 * ordinary words, where a model quietly invents: "to monitor transit issues", "resulting in no adjustments", "keeping the
 * platform performant". A rewrite may reorder, shorten and use another form of the person's words. It may not bring in a
 * word that says something new.
 */

/** Words that carry grammar, not a claim. */
const PLAIN = new Set(("a an the and or but nor of for to in on at by with from into onto over under per via as is are was were be been being am " +
  "it its this that these those their there they them he she his her who whom whose which what where when while also both each every any all " +
  "not no more most less than then so such only same other another about across through throughout within without between among during " +
  "before after until since up down out off again further very can could may might will would shall should do does did done has have had having " +
  "using used use uses include includes included including plus total around one").split(" "));

/** Verbs that say the same thing: one may stand for another, and none raises what the person did. */
const SAME_ACTION = [
  ["build", "create", "develop", "engineer", "implement", "deliver"],
  ["cut", "reduce", "lower", "decrease"],
  ["increase", "raise", "grow", "lift"],
  ["move", "migrate"], ["fix", "resolve"], ["use", "apply"], ["start", "begin"], ["finish", "complete"],
].map((g) => new Set(g.map(verbLemma)));

const SAME_TIME: Record<string, string> = { daily: "day", weekly: "week", monthly: "month", yearly: "year", annual: "year", annually: "year", quarterly: "quarter", nightly: "night", hourly: "hour" };

const base = (w: string): string => { const t = SAME_TIME[w] ?? w; return verbLemma(t); };

const wordsOf = (text: string): string[] => (text.toLowerCase().match(/\p{L}[\p{L}']*/gu) ?? []).map((w) => w.replace(/'s?$/, ""));

/** "operate" and "operations", "analyse" and "analysis": the same root, long enough not to be chance. */
function sameRoot(a: string, b: string): boolean {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n >= 5 && n >= 0.6 * Math.max(a.length, b.length);
}

/** Phrases that tie a result to the work. They claim a cause, so the source must make the same kind of claim. */
const CAUSE = /\b(?:result(?:ed|ing|s) in|lead(?:ing|s)? to|led to|thereby|thus|enabl(?:ed|ing|es)|ensur(?:ed|ing|es)|driving|contribut(?:ed|ing) to|which (?:increas|reduc|improv|cut|rais|sav)\w*|so that|in order to)\b/i;

/** Words in `text` that neither the source nor `allowed` (wording the evidence already justified) contains. */
export function addedWords(text: string, source: string, allowed: readonly string[] = []): string[] {
  const from = `${source}\n${allowed.join("\n")}`;
  const have = [...new Set(wordsOf(from).map(base))];
  const known = new Set(have);
  // A skill in another spelling ("PostgreSQL" for "Postgres") is the same claim, and the tool check covers the rest.
  let rest = text;
  for (const t of findTerms(text)) if (mentionsSkill(from, t.as)) rest = rest.split(t.as).join(" ");
  const out: string[] = [];
  const opener = openingWord(text);
  for (const m of rest.matchAll(/\p{L}[\p{L}']*/gu)) {
    const raw = m[0].replace(/'s?$/, "");
    const w = raw.toLowerCase();
    // Names (a capital inside the sentence) belong to the proper-noun check.
    if (w.length < 3 || PLAIN.has(w) || (/^\p{Lu}/u.test(raw) && w !== opener)) continue;
    const b = base(w);
    if (known.has(b) || SAME_ACTION.some((g) => g.has(b) && have.some((h) => g.has(h))) || have.some((h) => sameRoot(h, b))) continue;
    out.push(w);
  }
  return [...new Set(out)];
}

/** Every word that carries meaning, in its base form, with how often it comes. */
function contentWords(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const w of wordsOf(text)) if (w.length >= 3 && !PLAIN.has(w)) out.set(base(w), (out.get(base(w)) ?? 0) + 1);
  return out;
}

/** A word a rewrite says twice where the person said it once: "Own ownership of a $6.2M yearly budget". */
export function echoedWord(text: string, original: string): string | null {
  const had = [...contentWords(original)].flatMap(([w, n]) => Array.from({ length: n }, () => w));
  const alike = (a: string, b: string) => a === b || sameRoot(a, b) || (a.length >= 3 && b.startsWith(a) && b.endsWith("ship"));
  const now = [...contentWords(text)].flatMap(([w, n]) => Array.from({ length: n }, () => w));
  for (const w of new Set(now)) {
    const n = now.filter((x) => alike(w, x)).length;
    if (n > 1 && n > had.filter((x) => alike(w, x)).length) return w;
  }
  return null;
}

/** The person's own details a rewrite leaves out ("critically ill"), when it leaves out more than one word in seven. */
export function lostDetails(text: string, original: string): string[] {
  const kept = [...contentWords(text).keys()];
  const had = [...contentWords(original).keys()];
  const lost = had.filter((w) => !kept.includes(w) && !kept.some((k) => sameRoot(k, w)) && !SAME_ACTION.some((g) => g.has(w) && kept.some((k) => g.has(k))));
  return lost.length > Math.max(1, had.length / 7) ? lost : [];
}

/** A cause the text claims ("resulting in...") that the source does not. */
export function addedCause(text: string, source: string): string | null {
  const m = CAUSE.exec(text);
  return m && !CAUSE.test(source) ? m[0] : null;
}

const HELPER = /\b(?:help|assist|support|aid|contribut|participat|collaborat|work(?:ed|ing|s)? with)\w*/i;

/** True when the person said they helped with something and the rewrite says they did it. */
export function raisesHelp(text: string, original: string): boolean {
  return /^\W*(?:help|assist|support|aid|contribut|participat|collaborat)/i.test(original) && !HELPER.test(text);
}
