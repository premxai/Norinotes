/**
 * Looks every few minutes for trouble no single failed job shows: collection stopped or far behind, work waiting too
 * long, many jobs failing, the database not answering. Read-only. It cannot report the worker's own death: an outside
 * monitor on GET /api/health/worker does that (docs/alerts.md).
 */
import { inArray, companies, queryRows, sql, type Db } from "@norinote/db";
import { collectionStalled, COLLECTION_STALLED_MINUTES } from "@norinote/ingest";
import { JOBS, type JobName } from "@norinote/queue";
import { safeReason } from "@norinote/shared";
import type { Logger } from "./log.js";

export type Problem = { key: string; text: string };

/** How long ready work may wait before it counts as stuck, in minutes. Somebody is waiting for most of it. */
const DEFAULT_WAIT_MINUTES = 15;
const WAIT_MINUTES: Partial<Record<JobName, number>> = {
  [JOBS.matchNewJobs]: 30,
  // Two or three browser pages, up to 20 minutes each.
  [JOBS.applyRun]: 40,
  // One session at a time, up to 75 minutes.
  [JOBS.applyFinish]: 90,
  [JOBS.ingestPollBoard]: 60,
  // A new kind of search queues thousands of postings at once; a few hours to work through them is normal.
  [JOBS.understandJob]: 180,
};
/** Jobs of one queue out of retries within an hour. Normal is one or two a day. */
const MANY_FAILED = 10;
/** Collection is behind when more than half of the boards in scope should have been read a day ago. */
const BEHIND_HOURS = 24;
const BEHIND_SHARE = 0.5;
const BEHIND_MIN_BOARDS = 100;

export async function findProblems(db: Db, o: { now: Date; engineAts: readonly string[]; pgboss: boolean }): Promise<Problem[]> {
  const out: Problem[] = [];
  const nowIso = o.now.toISOString();

  if (await collectionStalled(db, o.now)) {
    out.push({ key: "collection:stalled", text: `Nori worker: no job board was read in the last ${COLLECTION_STALLED_MINUTES} minutes. Job collection has stopped.` });
  } else {
    const dayAgo = new Date(o.now.getTime() - BEHIND_HOURS * 3_600_000).toISOString();
    const scope = o.engineAts.length ? sql`AND ${inArray(companies.atsType, [...o.engineAts] as never)}` : sql``;
    const [b] = await queryRows<{ active: number; behind: number }>(db, sql`
      SELECT count(*)::int AS active, count(*) FILTER (WHERE next_poll_at < ${dayAgo}::timestamptz)::int AS behind
      FROM companies WHERE blocked = false AND status = 'active' ${scope}`);
    if (b && b.active >= BEHIND_MIN_BOARDS && b.behind / b.active > BEHIND_SHARE) {
      out.push({ key: "collection:behind", text: `Nori worker: job collection is behind. ${b.behind} of ${b.active} boards are more than a day overdue.` });
    }
  }

  // The in-memory queue (no DATABASE_URL) has no table to look at.
  if (!o.pgboss) return out;
  const waiting = await queryRows<{ name: string; n: number; minutes: number }>(db, sql`
    SELECT name, count(*)::int AS n, floor(extract(epoch FROM ${nowIso}::timestamptz - min(start_after)) / 60)::int AS minutes
    FROM pgboss.job WHERE state < 'active' AND start_after <= ${nowIso}::timestamptz GROUP BY name`);
  for (const name of Object.values(JOBS)) {
    const w = waiting.find((x) => x.name === name);
    if (w && w.minutes >= (WAIT_MINUTES[name] ?? DEFAULT_WAIT_MINUTES)) {
      out.push({ key: `waiting:${name}`, text: `Nori worker: ${w.n} ${name} jobs are waiting, the oldest for ${w.minutes} minutes.` });
    }
  }
  // Counted in the table, so jobs lost to a crash or a timeout count too. A job site saying "slow down" (429) is expected.
  const hourAgo = new Date(o.now.getTime() - 3_600_000).toISOString();
  const failed = await queryRows<{ name: string; n: number }>(db, sql`
    SELECT name, count(*)::int AS n FROM pgboss.job
    WHERE state = 'failed' AND completed_on >= ${hourAgo}::timestamptz
      AND coalesce(output->>'name', '') NOT IN ('RateLimitedError', 'HostBackedOffError')
    GROUP BY name`);
  for (const name of Object.values(JOBS)) {
    const f = failed.find((x) => x.name === name);
    if (f && f.n >= MANY_FAILED) out.push({ key: `failing:${name}`, text: `Nori worker: ${f.n} ${name} jobs failed for good in the last hour.` });
  }
  return out;
}

const CHECK_TIMEOUT_MS = 60_000;

/** One check; a database that fails or hangs twice in a row is itself the problem. Never throws. */
export function createWatch(o: {
  find: () => Promise<Problem[]>; log: Logger; onProblem: (key: string, text: string) => void; timeoutMs?: number;
}): () => Promise<void> {
  let failures = 0;
  return async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new DOMException("", "TimeoutError")), o.timeoutMs ?? CHECK_TIMEOUT_MS);
        timer.unref();
      });
      const problems = await Promise.race([o.find(), timeout]);
      failures = 0;
      for (const p of problems) {
        o.log.warn("worker.problem", { key: p.key, text: p.text });
        o.onProblem(p.key, p.text);
      }
    } catch (err) {
      failures++;
      const reason = safeReason(err);
      o.log.warn("worker.watch_failed", { failures, error: reason });
      if (failures >= 2) o.onProblem("database", `Nori worker: the database is not answering (${reason}).`);
    } finally {
      clearTimeout(timer);
    }
  };
}
