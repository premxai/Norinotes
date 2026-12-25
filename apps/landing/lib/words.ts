import type { Job, JobPay } from "./api";

/* How the dashboard says dates, pay and counts: one way, everywhere. American English, as the rest of the site. */

const DAY = 86_400_000;
const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
/** Whole calendar days between then and now: 0 is today. */
export const daysSince = (iso: string, now = Date.now()) => Math.round((midnight(now) - midnight(Date.parse(iso))) / DAY);

/** "Today", "Yesterday", "3 days ago", then "Nov 2" (with the year when it is another one). */
export function ago(iso: string | null | undefined, now = Date.now()): string | null {
  if (!iso || Number.isNaN(Date.parse(iso))) return null;
  const n = daysSince(iso, now);
  if (n <= 0) return "Today";
  if (n === 1) return "Yesterday";
  return n < 14 ? `${n} days ago` : day(iso, now);
}
export function day(iso: string, now = Date.now()): string {
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
}
/** After "Sent": "today", "yesterday", "on Monday", "on Nov 2". */
export function on(iso: string, now = Date.now()): string {
  const n = daysSince(iso, now);
  if (n <= 0) return "today";
  if (n === 1) return "yesterday";
  return n < 7 ? `on ${new Date(iso).toLocaleDateString("en-US", { weekday: "long" })}` : `on ${day(iso, now)}`;
}
export const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
/** "Today at 4:05 PM", "Nov 2 at 4:05 PM". */
export const moment = (iso: string) => `${daysSince(iso) <= 0 ? "Today" : daysSince(iso) === 1 ? "Yesterday" : day(iso)} at ${clock(iso)}`;

export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** "a", "a and b", "a, b and c". */
export const listed = (items: readonly string[]) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

const SIGN = { USD: "$", EUR: "€", GBP: "£", CAD: "CA$" } as const;
const PER = { year: "a year", month: "a month", hour: "an hour" } as const;
const range = (pay: JobPay, show: (n: number) => string) => {
  const { min, max } = pay;
  if (min !== null && max !== null) return min === max ? show(min) : `${show(min)} to ${show(max)}`;
  return min !== null ? `From ${show(min)}` : max !== null ? `Up to ${show(max)}` : null;
};
/** For a card: "$118k to $142k". Null when the listing does not say. */
export function shortPay(pay: Job["pay"]): string | null {
  if (!pay) return null;
  const s = SIGN[pay.currency];
  const text = range(pay, (n) => (pay.period === "year" && n >= 1000 ? `${s}${+(n / 1000).toFixed(n % 1000 ? 1 : 0)}k` : `${s}${n.toLocaleString("en-US")}`));
  return text && (pay.period === "year" ? text : `${text} ${PER[pay.period]}`);
}
/** For the open job: "$118,000 to $142,000 a year". */
export function fullPay(pay: Job["pay"]): string | null {
  if (!pay) return null;
  const text = range(pay, (n) => `${SIGN[pay.currency]}${n.toLocaleString("en-US")}`);
  return text && `${text} ${PER[pay.period]}`;
}

export const TYPES = { full_time: "Full time", part_time: "Part time", contract: "Contract", internship: "Internship", temporary: "Temporary" } as const;
export const WORKPLACES = { remote: "Remote", hybrid: "Hybrid", onsite: "In the office" } as const;
