/** The pay a job listing states about itself, read from its own words only. Nothing is estimated. */
import { STATED_SALARY_PATTERN } from "./stated-facts.js";

export type Pay = { min: number; max: number; currency: "USD" | "EUR" | "GBP" | "CAD"; period: "year" | "month" | "hour" };

const MONEY = String.raw`(?:(?:US|CA)?\$|USD\s?|CAD\s?|€|EUR\s?|£|GBP\s?)\s?\d[\d,]*(?:\.\d+)?\s?[kK]?`;
/** A stated range ("$150,000 - $200,000", "$60–$80 per hour", "USD 120K to 150K") or one amount with a period. */
const RANGE = new RegExp(String.raw`(${MONEY})\s*(?:-|–|—|to)\s*((?:(?:US|CA)?\$|USD\s?|CAD\s?|€|EUR\s?|£|GBP\s?)?\s?\d[\d,]*(?:\.\d+)?\s?[kK]?)([^\n.;]{0,40})`, "i");
const SINGLE = new RegExp(String.raw`(${MONEY})\s*(?:/|per\s+|an\s+|a\s+)(hour|hr|year|yr|annum|month|mo)\b`, "i");

/**
 * A Postgres regex that finds the salary line above a description (see `withStatedFacts`), else the first pay-looking stretch
 * of it, for list queries (see `parsePay`).
 */
export const PAY_SQL_PATTERN = String.raw`(${STATED_SALARY_PATTERN}|(?:\$|USD|CAD|€|£|GBP|EUR)\s?[0-9][0-9,.]*\s?[kK]?\s*(?:-|–|—|to|/|per)(?:[^.\n]|\.[0-9]){0,60})`;

const STATED_SALARY = new RegExp(STATED_SALARY_PATTERN);
/** A salary line with one amount and no period ("Salary: $135,000"). */
const LONE_SALARY = new RegExp(String.raw`^Salary: (${MONEY})(?= \(|;|$)`, "i");

function amount(raw: string): number | null {
  const k = /k\s*$/i.test(raw.trim());
  // "€70.000" is seventy thousand.
  const n = Number.parseFloat(raw.replace(/\.(?=\d{3}(?!\d))/g, "").replace(/[^\d.]/g, ""));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(k ? n * 1000 : n);
}

function currencyOf(raw: string): Pay["currency"] {
  if (/€|EUR/i.test(raw)) return "EUR";
  if (/£|GBP/i.test(raw)) return "GBP";
  if (/CA\$|CAD/i.test(raw)) return "CAD";
  return "USD";
}

function periodOf(after: string, min: number): Pay["period"] | null {
  // Pay by the week or day has no place on a card; it must not pass for hourly or yearly pay.
  if (/^\s*(?:USD|CAD|EUR|GBP)?\s*(?:\/|per\s|an?\s)?\s*(?:day|daily|week|weekly|wk)\b/i.test(after)) return null;
  if (/\b(hour|hr|hourly)\b/i.test(after)) return "hour";
  if (/\b(month|mo|monthly)\b/i.test(after)) return "month";
  if (/\b(year|yr|annual|annually|annum|salary)\b/i.test(after)) return "year";
  return min < 500 ? "hour" : "year";
}

/** "The salary for this role is $135,000." */
const PROSE_SALARY = new RegExp(String.raw`\b(?:salary|base pay)(?: for this (?:role|position|job))?(?: is|:) (${MONEY})(?![\d,.]*\d)(?!\s*(?:[-–—/]|to\b|per\b|an?\b|\w* ?(?:bonus|stipend)))`, "i");

/** The pay range the text states, or null. "$150K - $200K" → { min: 150000, max: 200000, currency: "USD", period: "year" }. */
export const parsePay = (text: string | null | undefined): Pay | null => findPay(text)?.pay ?? null;

export type JobPay = Omit<Pay, "currency"> & { currency: string; total: boolean };
const DOLLARS: Record<string, string> = { CA: "CAD", AU: "AUD", NZ: "NZD", SG: "SGD", HK: "HKD" };
const TOTAL_PAY = /\bOTE\b|\bon[- ]target\b|\btotal (?:target |annual |cash |direct )*(?:comp\w*|cash|earnings|rewards?|pay)\b/i;
const PAY_KIND = new RegExp(`${TOTAL_PAY.source}|\\bbase\\b`, "gi");

/**
 * The stated pay, with what must not get lost when it is used as an answer: `total` when the listing calls it on-target or
 * total pay (so it is no base salary), and the currency by its code. A bare "$" is the dollar of the job's own country, or
 * US dollars when that is not known.
 */
export function statedPay(text: string | null | undefined, country: string | null = null): JobPay | null {
  const found = findPay(text);
  if (!found) return null;
  const { pay, text: whole, at, words } = found;
  const before = whole.slice(Math.max(0, at - 80), at).split("\n").at(-1)!, after = whole.slice(at + words.length, at + words.length + 40).split("\n")[0]!;
  // "Base salary: $120,000 - $150,000, OTE $200,000": the word nearest to the amounts says what they are.
  const kind = /^\W*(?:per year|annually)?\W*(OTE|on[- ]target|base)\b(?![^.;\n]{0,20}\d)/i.exec(after)?.[1] ?? before.match(PAY_KIND)?.at(-1) ?? after.match(PAY_KIND)?.[0] ?? "";
  const code = /^\W*(USD|CAD|AUD|NZD|SGD|HKD)\b/.exec(after)?.[1];
  const currency = pay.currency !== "USD" || /US/i.test(words) ? pay.currency : code ?? DOLLARS[country ?? ""] ?? "USD";
  return { ...pay, currency, total: TOTAL_PAY.test(kind) };
}

type Found = { pay: Pay; text: string; at: number; words: string };

function findPay(text: string | null | undefined): Found | null {
  if (!text) return null;
  const stated = STATED_SALARY.exec(text)?.[0];
  if (stated) text = stated;
  const found = (m: RegExpExecArray, words: string, pay: Pay | null): Found | null => (pay ? { pay, text: m.input, at: m.index + m[0].indexOf(words), words } : null);
  const r = RANGE.exec(text);
  if (r) {
    const words = r[0].slice(0, r[0].length - (r[3] ?? "").length);
    const min = amount(r[1]!);
    let max = amount(r[2]!);
    // "$120 - 150K": the k on the second amount covers both.
    if (min !== null && max !== null && /k\s*$/i.test(r[2]!.trim()) && !/k\s*$/i.test(r[1]!.trim()) && min < 1000) {
      return found(r, words, sane({ min: min * 1000, max, currency: currencyOf(r[1]!), period: periodOf(r[3] ?? "", min * 1000) }, !!stated));
    }
    if (min !== null && max !== null) {
      if (max < min) max = min;
      return found(r, words, sane({ min, max, currency: currencyOf(r[1]!), period: periodOf(r[3] ?? "", min) }, !!stated));
    }
  }
  const lone = stated ? LONE_SALARY.exec(stated) : null;
  if (lone) {
    const v = amount(lone[1]!);
    if (v !== null) return found(lone, lone[1]!, sane({ min: v, max: v, currency: currencyOf(lone[1]!), period: periodOf("", v) }, true));
  }
  const s = SINGLE.exec(text);
  if (s) {
    const v = amount(s[1]!);
    if (v !== null) return found(s, s[1]!, sane({ min: v, max: v, currency: currencyOf(s[1]!), period: periodOf(s[2]!, v) }, !!stated));
  }
  const p = stated ? null : PROSE_SALARY.exec(text), v = p ? amount(p[1]!) : null;
  // Without a period only a yearly amount is plain.
  return p && v !== null && v >= 15_000 ? found(p, p[1]!, sane({ min: v, max: v, currency: currencyOf(p[1]!), period: "year" }, false)) : null;
}

/** Drops numbers no listing means as pay (a "$5" perk, a "$2B" valuation read as a range). */
function sane({ period, ...pay }: Omit<Pay, "period"> & { period: Pay["period"] | null }, stated: boolean): Pay | null {
  if (!period) return null;
  const p = { ...pay, period };
  const [lo, hi] = p.period === "hour" ? [7, 1000] : p.period === "month" ? [500, 100_000] : [15_000, 2_000_000];
  if (p.min < lo || p.max > hi || (!stated && p.max > p.min * 4)) return null;
  return p;
}
