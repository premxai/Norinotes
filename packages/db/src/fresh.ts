import { sql, type SQL } from "drizzle-orm";
import { companies, jobs } from "./schema.js";

/** Matching, ranking and automatic applications stay on the standard window. */
export const MAX_JOB_AGE_HOURS = 7 * 24;
export const DISCOVERY_AGE_HOURS = 21 * 24;
const HOUR_MS = 3_600_000;

/**
 * What a person may be shown: a US job (`jobs.us`, see `isUsPlace`) posted within `hours`. A job whose feed gives no posted date counts only when it appeared on a later read than the
 * board's first (`companies.first_read_at`), within `hours` of now: everything on a first read was already there, of
 * unknown age. Needs `companies` joined. The leading `coalesce(posted, first seen) >= since` follows from the rest (a dated
 * job is judged by its posted date, an undated one by first seen) and lets an open-job query use jobs_open_recency_idx
 * instead of reading every job.
 */
export function freshJobSql(now: Date, hours: number = MAX_JOB_AGE_HOURS): SQL {
  const since = new Date(now.getTime() - Math.min(hours, MAX_JOB_AGE_HOURS) * HOUR_MS).toISOString();
  return sql`(${jobs.us} AND (${jobs.originalPostedAt} IS NULL OR ${jobs.originalPostedAt} >= ${since}::timestamptz) AND coalesce(${jobs.postedAt}, ${jobs.firstSeenAt}) >= ${since}::timestamptz AND (${jobs.postedAt} >= ${since}::timestamptz OR (${jobs.postedAt} IS NULL AND ${jobs.firstSeenAt} >= ${since}::timestamptz AND ${jobs.firstSeenAt} > ${companies.firstReadAt})))`;
}

/** Only dated listings still present on a recent read get a second and third week in discovery. */
export function discoveryJobSql(now: Date, hours = DISCOVERY_AGE_HOURS): SQL {
  if (hours <= MAX_JOB_AGE_HOURS) return freshJobSql(now, hours);
  const confirmed = new Date(now.getTime() - 24 * HOUR_MS).toISOString();
  // A 304 confirms the previous complete feed without rewriting its rows.
  // Incomplete reads clear the ETag; their board timestamp cannot confirm a job.
  return discoveryWindowSql(now, hours, sql`${jobs.closedAt} IS NULL AND ${jobs.missingReads} = 0
    AND (${jobs.lastSeenAt} >= ${confirmed}::timestamptz OR
      (${companies.etag} IS NOT NULL AND ${companies.lastSuccessAt} >= ${confirmed}::timestamptz))`);
}

/** A temporary absence hides a role but must not destroy the data needed when it returns. */
export function retainJobSql(now: Date): SQL {
  return discoveryWindowSql(now, DISCOVERY_AGE_HOURS, sql`true`);
}

function discoveryWindowSql(now: Date, hours: number, confirmation: SQL): SQL {
  const since = new Date(now.getTime() - Math.min(hours, DISCOVERY_AGE_HOURS) * HOUR_MS).toISOString();
  return sql`(coalesce(${jobs.postedAt}, ${jobs.firstSeenAt}) >= ${since}::timestamptz AND (
    ${freshJobSql(now)} OR (
      ${jobs.us} AND ${jobs.postedAt} IS NOT NULL
      AND (${jobs.originalPostedAt} IS NULL OR ${jobs.originalPostedAt} >= ${since}::timestamptz)
      AND (${confirmation})
    )
  ))`;
}

/**
 * Freshness on a positive board read, for code that decides before a row is written (the collector stores jobs that are
 * not fresh without their description). `firstReadAt` null means this read is the board's first.
 */
export function isFreshJob(job: { postedAt: Date | null; firstSeenAt: Date; firstReadAt: Date | null; us: boolean }, now: Date, hours: number = MAX_JOB_AGE_HOURS): boolean {
  if (!job.us) return false;
  const cap = job.postedAt ? DISCOVERY_AGE_HOURS : MAX_JOB_AGE_HOURS;
  const since = now.getTime() - Math.min(hours, cap) * HOUR_MS;
  if (job.postedAt) return job.postedAt.getTime() >= since;
  return job.firstSeenAt.getTime() >= since && job.firstReadAt !== null && job.firstSeenAt.getTime() > job.firstReadAt.getTime();
}
