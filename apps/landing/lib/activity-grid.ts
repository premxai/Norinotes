/* The Overview's calendar: one square for each day, a column for each week, Sunday at the top. */

export const WEEKS = 34;
export type Square = { date: Date; week: number; day: number; sent: number; /** 0 is none, 4 the most. */ level: 0 | 1 | 2 | 3 | 4; when: "past" | "today" | "later" };

const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const add = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const sunday = (d: Date) => add(d, -d.getDay());

/** Days to ask the API for, so the first one is a Sunday. */
export const daysToAsk = (today: Date) => (WEEKS - 1) * 7 + today.getDay() + 1;

/**
 * It starts at the week they first sent something and then fills to the right, so a new person sees room to grow and not
 * months of nothing; after 34 weeks it moves along.
 */
export function squares(days: { date: string; sent: number }[], today: Date): Square[] {
  const sent = new Map(days.map((d) => [d.date, d.sent]));
  const firstSent = days.find((d) => d.sent > 0)?.date;
  const oldest = add(sunday(today), -7 * (WEEKS - 1));
  const from = firstSent ? sunday(new Date(`${firstSent}T12:00`)) : sunday(today);
  const start = from < oldest ? oldest : from;
  const most = Math.max(4, ...sent.values());
  const now = key(today);
  return Array.from({ length: WEEKS * 7 }, (_, i) => {
    const date = add(start, i), k = key(date), n = sent.get(k) ?? 0;
    return { date, week: Math.floor(i / 7), day: i % 7, sent: n, level: Math.ceil((n / most) * 4) as Square["level"], when: k === now ? "today" : k < now ? "past" : "later" };
  });
}

/** Sent this week, and whether that is more than in any week before it. */
export function thisWeek(all: Square[]): { sent: number; best: boolean } {
  const today = all.find((s) => s.when === "today");
  const weeks = Array.from({ length: WEEKS }, () => 0);
  for (const s of all) weeks[s.week]! += s.sent;
  const sent = today ? weeks[today.week]! : 0;
  const before = weeks.slice(0, today?.week ?? 0);
  return { sent, best: before.some((n) => n > 0) && sent > Math.max(...before) };
}
