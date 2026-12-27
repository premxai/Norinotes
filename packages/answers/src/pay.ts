/**
 * What a form gets when it asks which pay the person expects: the pay the job itself states, else the figure they saved.
 * What they earn or earned, bonus and equity are other numbers, and theirs to say. Pure, no I/O, no model.
 */
import { statedPay, type JobPay, type Pay } from "@norinote/shared";
import { isNo, isYes } from "./text.js";

type Period = Pay["period"];
type Box = { label: string; type: string; options: readonly string[]; description?: string | null; placeholder?: string | null };
export type PayContext = { job: JobPay | null; saved: Record<string, unknown>; country: string | null };
export type PayAnswer =
  | { value: string; source: "job" | "profile"; basis?: string[] }
  /** Theirs to say, and what is asked for. */
  | { theirs: string }
  /** Nobody named a figure. `digits`: the box takes nothing but one. */
  | { none: true; digits: boolean };

const PER_YEAR: Record<Period, number> = { hour: 2080, month: 12, year: 1 };
const STEP: Record<Period, number> = { hour: 1, month: 100, year: 1000 };

/** What someone earns or earned, whatever else is asked with it. "Current salary expectations" are expectations. */
export const PAY_HISTORY = /\b(current|present|previous|prior|past|last|former|most recent|existing)\b[^?]{0,30}\b(salary|compensation|pay|wages?|ctc)\b(?! (expectation|requirement)s?\b)|\b(salary|pay|compensation) history\b|\b(salary|pay|compensation)\b[^?]{0,20}\b(at|in) your (current|present|last|previous|most recent)\b|\bcurrently (earn\w*|mak\w+|paid)\b|\b(earn|make|paid)\b[^?]{0,20}\b(now|currently|today)\b/;
const EXTRAS = /\b(bonus\w*|equity|stocks?|rsus?|commissions?|options grant)\b/;
const TOTAL = /\btotal (annual |cash |target |direct )*(comp|compensation|rewards?|pay|earnings)\b|\bote\b|\bon[- ]target\b/;

const PERIODS: [Period | "other", RegExp][] = [
  ["hour", /^hour|\bhourly\b|\b(per|an) hour\b|\/ ?(hr|hour)\b/], ["other", /^day|\bdaily\b|\bper day\b|\bday rate\b|^week|\bweekly\b|\bper week\b|\/ ?(day|week)\b/],
  ["month", /^month|\bmonthly\b|\b(per|a) month\b|\/ ?mo(nth)?\b/], ["year", /^year|\b(annual(ly)?|yearly|annum)\b|\b(per|a) year\b|\/ ?(yr|year)\b/],
];
const periodsIn = (text: string) => PERIODS.filter(([, re]) => re.test(text.toLowerCase())).map(([name]) => name);

const DOLLARS = new Set(["USD", "CAD", "AUD", "NZD", "SGD", "HKD"]);
const CODES = /\b(USD|CAD|AUD|NZD|SGD|HKD|EUR|GBP|CHF|SEK|NOK|DKK|PLN|CZK|HUF|RON|INR|JPY|CNY|KRW|BRL|MXN|ILS|AED|ZAR|TRY|PHP)\b/g;
/** The currencies a text names. "$" is any dollar when no other word says which. */
function currenciesIn(text: string): string[] {
  const codes: string[] = text.match(CODES) ?? [];
  const named: [RegExp, string][] = [[/€|\beuros?\b/i, "EUR"], [/£|\bpounds?\b|\bsterling\b/i, "GBP"], [/₹|\brupees?\b|\blpa\b|\blakhs?\b/i, "INR"], [/¥|\byen\b/i, "JPY"], [/CA?\$|\bcanadian dollars?\b/i, "CAD"], [/(?<![A-Z])A\$|\baustralian dollars?\b/i, "AUD"], [/US\$|\bus dollars?\b/i, "USD"]];
  for (const [re, code] of named) if (re.test(text)) codes.push(code);
  if (/\$|\bdollars?\b/i.test(text) && !codes.some((c) => DOLLARS.has(c))) codes.push("$");
  // Lower case "usd" is how some forms write it.
  if (/\busd\b/.test(text)) codes.push("USD");
  return codes;
}
const LOCAL: Record<string, string> = { US: "USD", CA: "CAD", GB: "GBP", AU: "AUD", NZ: "NZD", IN: "INR", CH: "CHF", ...Object.fromEntries("IE DE FR NL ES PT IT AT BE FI GR".split(" ").map((c) => [c, "EUR"])) };

const DIGITS = /\bnumbers?\b|numeric|digits|\bamount only\b|[$€£]|\b(usd|eur|gbp|cad)\b/;
const THOUSANDS = /\bin [$€£]?k\b|\([$€£]?k\)|\bin thousands\b|\bin [$€£]?1,?000s\b/;

/** One figure: itself. A range: two thirds of the way up, rounded, and never outside it. In the period asked for. */
export function payFigure(p: Pick<Pay, "min" | "max" | "period">, period: Period = p.period): number {
  const k = PER_YEAR[p.period] / PER_YEAR[period], lo = p.min * k, hi = p.max * k;
  const n = Math.round((lo + ((hi - lo) * 2) / 3) / STEP[period]) * STEP[period];
  return Math.round(Math.min(hi, Math.max(lo, n)));
}

const say = (n: number, currency: string, period: Period) => `${n.toLocaleString("en-US")} ${currency} per ${period}`;
const sayPay = (p: JobPay) => (p.min === p.max ? say(p.min, p.currency, p.period) : `${p.min.toLocaleString("en-US")} to ${say(p.max, p.currency, p.period)}`);

/** The figure in Settings. Null when there is none. */
function savedPay(s: Record<string, unknown>): JobPay | null {
  const num = (v: unknown) => { const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/[^\d.]/g, "")) : NaN; return Number.isFinite(n) && n > 0 ? n : null; };
  const amount = num(s.amount) ?? num(s.target) ?? num(s.max) ?? num(s.min);
  const period = typeof s.period === "string" && s.period.trim() ? periodsIn(s.period)[0] : "year";
  if (amount === null || !period || period === "other") return null;
  return { min: amount, max: amount, period, currency: typeof s.currency === "string" && s.currency.trim() ? s.currency.trim().toUpperCase() : "USD", total: false };
}

/** The amounts in a text: "$120,000 - $140,000", "120-140k", "€70.000". */
function amountsIn(text: string): number[] {
  const found = [...text.toLowerCase().replace(/,/g, "").replace(/\.(?=\d{3}(?!\d))/g, "").matchAll(/(\d+(?:\.\d+)?)\s*(k\b)?/g)].map((m) => ({ n: Number(m[1]), k: !!m[2] }));
  const k = found.some((x) => x.k);
  return found.map((x) => (x.k || (k && x.n < 1000) ? x.n * 1000 : x.n));
}

/** The choice of ranges that holds the pay; the narrowest when several do. Null when none does, or their unit is not plain. */
function rangeOption(options: readonly string[], pay: JobPay, asked: Period | undefined, thousands: boolean): string | null {
  const read = options.flatMap((option) => {
    const [a, b] = amountsIn(option), o = option.toLowerCase();
    if (a === undefined) return [];
    if (b !== undefined) return [{ option, lo: a, hi: b, open: false }];
    if (/\+|above|over|more|higher|at least|minimum|from|>|≥/.test(o)) return [{ option, lo: a, hi: Infinity, open: false }];
    if (/under|below|less|up to|<|≤|maximum/.test(o)) return [{ option, lo: 0, hi: a, open: !/up to|≤|maximum/.test(o) }];
    return [{ option, lo: a, hi: a, open: false }];
  });
  if (!read.length) return null;
  const top = Math.max(...read.map((r) => (Number.isFinite(r.hi) ? r.hi : r.lo)));
  const said = periodsIn(options.join(" ; "));
  if (said.length > 1 || said[0] === "other") return null;
  const unit = (said[0] as Period | undefined) ?? asked ?? (top >= 15_000 || thousands ? "year" : pay.period !== "year" && (pay.period === "hour" ? top <= 500 : top > 500) ? pay.period : undefined);
  if (!unit) return null;
  // "100-120" for a yearly salary is in thousands.
  const scale = thousands || (unit === "year" && top < 1000) ? 1000 : 1, n = payFigure(pay, unit);
  return read.filter((r) => n >= r.lo * scale && (r.open ? n < r.hi * scale : n <= r.hi * scale))
    .sort((x, y) => (x.hi - x.lo === y.hi - y.lo ? y.lo - x.lo : x.hi - x.lo - (y.hi - y.lo)))[0]?.option ?? null;
}

/** "Does this range work for you?" */
const SUITS = /\b(aligns?|aligned|work for you|works for you|acceptable|accept|comfortable|within|in line|meets?|match(es)?|fits?|ok(ay)?|suits?)\b/;
/** The question names what the job pays, not an example of how to write it. */
const LESS = /\b(below|less|lower|under|cut|reduc\w+)\b/;
const NAMES_PAY = /\b(range|budget|band|pays?|offer\w*)\b/;

export function payAnswer(f: Box, ctx: PayContext): PayAnswer {
  const clean = (s: string | null | undefined) => (s ?? "").replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();
  const text = clean(f.label), label = text.toLowerCase(), help = `${clean(f.description)} ${clean(f.placeholder)}`;
  if (PAY_HISTORY.test(label)) return { theirs: "salary history" };
  const base = /\bbase\b/.test(label), total = TOTAL.test(label) && !base;
  if (EXTRAS.test(label) && !base) return { theirs: "answer about bonus or equity" };

  const inQuestion = `${text}. ${help}`;
  const told = NAMES_PAY.test(inQuestion.toLowerCase()) && !/\be\.? ?g\b|\bexample\b|\bformat\b/i.test(inQuestion) ? statedPay(inQuestion, ctx.country) : null;
  const job = ctx.job ?? told;
  // On-target pay is no base salary, nor the other way round.
  const pay = job && job.total === total ? job : total ? null : savedPay(ctx.saved);
  if (total && !pay) return { theirs: "total pay you expect" };
  const source = job && pay === job ? "job" : "profile";
  const basis = source === "job" ? { basis: [`The posting: ${sayPay(job!)}`] } : {};

  const yes = f.options.filter(isYes);
  const yesNo = f.type !== "number" && (f.options.length ? yes.length > 0 && f.options.some(isNo) : f.type === "boolean" || f.type === "checkbox");
  const digits = f.type === "number" || DIGITS.test(label) || THOUSANDS.test(label);
  // "Base + bonus" in a box for one number is their sum.
  if (digits && /\bbase\b.{0,12}(\+|&|\/|\band\b|\bplus\b) ?(\w+ )?(bonus|commission|equity|total)/.test(label)) return { theirs: "answer about bonus or equity" };
  const open = f.options.filter((o) => /\bnegotiable\b|\bflexible\b/i.test(o));
  if (!pay && yesNo) return { theirs: "answer about this pay" };
  if (!pay) return open.length === 1 ? { value: open[0]!, source: "profile" } : { none: true, digits: digits || f.options.length > 0 };

  const wants = currenciesIn(`${inQuestion} ${f.options.join(" ")}`);
  if (wants.length && !wants.includes(pay.currency) && !(wants.includes("$") && DOLLARS.has(pay.currency))) return { theirs: `pay expectation in ${wants[0] === "$" ? "dollars" : wants[0]}` };
  // A bare figure is read in the money of the job's country.
  const local = LOCAL[ctx.country ?? ""];
  if (source === "profile" && !wants.length && (digits || f.options.length) && local && local !== pay.currency) return { theirs: `pay expectation in ${local}` };

  const either = /\bsalary ?(or|\/)\b.{0,20}\b(hourly|daily|wage)/.test(label);
  const periods = either ? [] : [periodsIn(label), periodsIn(help)].find((p) => p.length) ?? [];
  const period = periods.length === 0 || periods.includes(pay.period) ? pay.period : periods.find((p): p is Period => p !== "other");
  if (!period) return { theirs: "daily or weekly pay expectation" };

  if (yesNo) {
    const named = amountsIn(label), n = payFigure(pay);
    const suits = SUITS.test(label) && !LESS.test(label) && source === "job" && (told ? told.currency === pay.currency && payFigure(pay, told.period) >= told.min && payFigure(pay, told.period) <= told.max : !named.some((x) => x >= 7) || (named.length > 1 && n >= Math.min(...named) && n <= Math.max(...named)));
    const value = f.options.length ? (yes.length === 1 ? yes[0]! : null) : "Yes";
    return suits && value ? { value, source, ...basis } : { theirs: "answer about this pay" };
  }
  if (f.options.length) {
    // "Salary: 80-100, 100-120" next to yearly pay is in thousands a year.
    const asked = periods.length ? period : pay.period === "year" && /\b(salary|annual)\b/.test(label) ? "year" : undefined;
    const option = rangeOption(f.options, pay, asked, THOUSANDS.test(label)) ?? (open.length === 1 ? open[0]! : null);
    return option ? { value: option, source, ...basis } : { theirs: "pay range among these" };
  }
  const n = payFigure(pay, period);
  if (digits) return { value: String(THOUSANDS.test(label) ? Math.round(n / 1000) : n), source, ...basis };
  // Asked for both, the figure is only one of them.
  return { value: `${base && (EXTRAS.test(label) || TOTAL.test(label)) ? "Base salary: " : ""}${say(n, pay.currency, period)}`, source, ...basis };
}
