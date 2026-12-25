/**
 * Facts an employer states in its job system's own fields (salary, workplace) rather than in the description. They are kept
 * as a short header above the description, so cards, lists and the AI reading all see them:
 *
 *   Salary: $150,000 - $180,000 per year
 *   Workplace: Hybrid
 *   (blank line, then the description)
 *
 * Nothing here is estimated: a fact the employer left out has no line.
 */

export type StatedWorkplace = "remote" | "hybrid" | "onsite";

/** One salary range as stated, in whole currency units. `period` is null when the employer's data does not name one. */
export type StatedPay = {
  min: number;
  max: number;
  currency: string;
  period: "year" | "month" | "week" | "day" | "hour" | null;
  /** What the range is for, when a job has several ("New York"). */
  label?: string | null;
};

const WORKPLACE_NAMES: Record<StatedWorkplace, string> = { remote: "Remote", hybrid: "Hybrid", onsite: "On-site" };

/** The header, for JavaScript and Postgres alike (`regexp_replace(text, pattern, '')` leaves the employer's description). */
export const STATED_FACTS_PATTERN = String.raw`^(Salary: [^\n]+\n)?(Workplace: (Remote|Hybrid|On-site)\n)?\n`;
/** The salary line on its own, for JavaScript and Postgres alike. */
export const STATED_SALARY_PATTERN = String.raw`^Salary: [^\n]*[0-9][^\n]*`;

const HEADER = new RegExp(STATED_FACTS_PATTERN);
const SYMBOLS: Record<string, string> = { USD: "$", EUR: "€", GBP: "£" };

function money(n: number, currency: string): string {
  const digits = n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
  return SYMBOLS[currency] ? `${SYMBOLS[currency]}${digits}` : `${currency} ${digits}`;
}

function payRange(p: StatedPay, labelled: boolean): string {
  const amounts = p.min === p.max ? money(p.min, p.currency) : `${money(p.min, p.currency)} - ${money(p.max, p.currency)}`;
  const label = labelled ? (p.label ?? "").replace(/[\s;]+/g, " ").replace(/[:.\s]+$/, "").trim().slice(0, 60) : "";
  return `${amounts}${p.period ? ` per ${p.period}` : ""}${label ? ` (${label})` : ""}`;
}

/** The description with the employer's stated facts above it. US dollar ranges come first. A job without a description gets no header. */
export function withStatedFacts(description: string, facts: { pay?: readonly StatedPay[]; workplace?: StatedWorkplace | null }): string {
  if (!description.trim()) return description;
  // "$30 - $35 per year" is an hourly rate entered under the wrong period: repeating it would misinform.
  const pay = (facts.pay ?? []).filter((p) => p.period !== "year" || p.max >= 1000).sort((a, b) => Number(b.currency === "USD") - Number(a.currency === "USD"));
  const ranges = [...new Set(pay.map((p) => payRange(p, pay.length > 1)))];
  const lines = [
    ...(ranges.length ? [`Salary: ${ranges.join("; ")}`] : []),
    ...(facts.workplace ? [`Workplace: ${WORKPLACE_NAMES[facts.workplace]}`] : []),
  ];
  return lines.length ? `${lines.join("\n")}\n\n${description.trimStart()}` : description;
}

/** The employer's description without the header. */
export const withoutStatedFacts = (text: string): string => text.replace(HEADER, "");

/** The workplace the header states, or null. */
export function statedWorkplace(text: string | null | undefined): StatedWorkplace | null {
  const name = text ? HEADER.exec(text)?.[3] : undefined;
  return (Object.keys(WORKPLACE_NAMES) as StatedWorkplace[]).find((k) => WORKPLACE_NAMES[k] === name) ?? null;
}

export type PayLike = {
  min: number | null;
  max: number | null;
  currency: string;
  period: "year" | "month" | "hour";
};

/** Converts a USD pay range to annualized USD { min, max, midpoint }, or null if non-USD / missing. */
export function annualizePay(pay: PayLike | null | undefined): { min: number; max: number; midpoint: number } | null {
  if (!pay || pay.currency.toUpperCase() !== "USD") return null;
  const lo = pay.min ?? pay.max;
  const hi = pay.max ?? pay.min;
  if (lo == null || hi == null || !Number.isFinite(lo) || !Number.isFinite(hi) || lo <= 0 || hi <= 0) return null;
  const mult = pay.period === "hour" ? 2080 : pay.period === "month" ? 12 : 1;
  const min = Math.round(Math.min(lo, hi) * mult);
  const max = Math.round(Math.max(lo, hi) * mult);
  // Sanity bounds for annual USD compensation ($15k – $2M)
  if (min < 15_000 || max > 2_000_000) return null;
  return { min, max, midpoint: Math.round((min + max) / 2) };
}

/**
 * The yearly USD span of the stated ranges, for the salary floor: lowest minimum to highest maximum. Null unless every
 * range is in US dollars with a period that can be compared by year, so a range left out never decides against a job.
 */
export function statedAnnualUsd(pay: readonly StatedPay[] | undefined): { min: number; max: number } | null {
  if (!pay?.length) return null;
  const years = pay.map((p) => p.period === "year" || p.period === "month" || p.period === "hour" ? annualizePay({ ...p, period: p.period }) : null);
  if (years.some((y) => !y)) return null;
  return { min: Math.min(...years.map((y) => y!.min)), max: Math.max(...years.map((y) => y!.max)) };
}
