import { ilike } from "drizzle-orm";
import { and, desc, eq, gte, isNotNull, isNull, jobs, ne, type Db } from "@norinote/db";
import { seniorityFromTitle, summarizeSalaryBenchmarks } from "@norinote/match";
import type { JobPay } from "@norinote/shared";

/** Fewer open jobs with a stated pay than this say nothing about the pay of a job. */
export const MIN_SIMILAR_JOBS = 8;
const RECENT_DAYS = 120;

/**
 * The middle pay of open jobs with the same title and level in the same country, or null when too few state theirs. Only
 * for the US: pay is stored in dollars for US jobs, and nothing says which other country a job is in.
 */
export async function similarJobsPay(db: Db, job: { id: string; title: string; country: string | null }, now = new Date()): Promise<{ pay: JobPay; sample: number } | null> {
  // "Senior Backend Engineer, Payments (Remote)" is a backend engineer; the level is compared below.
  const core = job.title.split(/\s[-–—|]\s|[,(|/]/)[0]!.replace(/\b(senior|sr\.?|junior|jr\.?|staff|principal|lead|associate|mid[- ]level|entry[- ]level|i{1,3}|iv|v|[1-5])(?=\s|$)/gi, " ").replace(/\s+/g, " ").trim();
  if (job.country !== "US" || core.length < 6) return null;
  const rows = await db.select({ title: jobs.title, min: jobs.payMinUsd, max: jobs.payMaxUsd }).from(jobs)
    .where(and(ilike(jobs.title, `%${core.replace(/[%_\\]/g, "\\$&")}%`), eq(jobs.us, true), isNull(jobs.closedAt), isNotNull(jobs.payMinUsd), ne(jobs.id, job.id), gte(jobs.firstSeenAt, new Date(now.getTime() - RECENT_DAYS * 86_400_000))))
    .orderBy(desc(jobs.firstSeenAt)).limit(200);
  const level = seniorityFromTitle(job.title);
  const { median, sampleSize } = summarizeSalaryBenchmarks(rows.filter((r) => seniorityFromTitle(r.title) === level).map((r) => ({ min: r.min, max: r.max, currency: "USD", period: "year" as const })));
  if (median === null || sampleSize < MIN_SIMILAR_JOBS) return null;
  const middle = Math.round(median / 1000) * 1000;
  return { pay: { min: middle, max: middle, currency: "USD", period: "year", total: false }, sample: sampleSize };
}
