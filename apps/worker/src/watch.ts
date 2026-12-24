/**
 * Looks every few minutes for trouble no single failed job shows: collection stopped, slow or far behind, work waiting too
 * long, many jobs failing, the database not answering. Read-only. It cannot report the worker's own death: an outside
 * monitor on GET /api/health/worker does that (docs/alerts.md).
 */
import { inArray, companies, queryRows, sql, type Db } from "@norinote/db";
import { collectionStalled, COLLECTION_STALLED_MINUTES } from "@norinote/ingest";
import { JOBS, type JobName } from "@norinote/queue";
import { safeReason } from "@norinote/shared";
import type { Logger } from "./log.js";

export type Problem = {
  key: string;
  text: string;
  /** Told only once this many checks in a row found it. Default 1. */
  checks?: number;
};

/** How long ready work may wait before it counts as stuck, in minutes. Somebody is waiting for most of it. */
const DEFAULT_WAIT_MINUTES = 15;
const WAIT_MINUTES: Partial<Record<JobName, number>> = {
  [JOBS.matchNewJobs]: 30,
  // Two or three browser pages, up to 20 minutes each.
  [JOBS.applyRun]: 40,
  // One session at a time, up to 75 minutes.
  [JOBS.applyFinish]: 90,
  [JOBS.ingestPollBoard]: 60,
  // Thousands of postings can arrive at once, so waiting alone is no problem here: see CATCH_UP_HOURS.
  [JOBS.understandJob]: 180,
};
/** Postings waiting too long are a problem only when, at the speed of the last hour, clearing them takes longer than this. */
const CATCH_UP_HOURS = 12;
/** Jobs of one queue out of retries within an hour. Normal is one or two a day. */
const MANY_FAILED = 10;
/** Collection is behind when more than half of the boards in scope should have been read a day ago. */
const BEHIND_HOURS = 24;
const BEHIND_SHARE = 0.5;
const BEHIND_MIN_BOARDS = 100;
/**
 * Too few boards read successfully in an hour (normal is 1,400 to 2,300). A pause of up to 45 minutes still leaves enough
 * reads in the hour, and after a restart the count of checks starts again, so neither a deploy nor a short pause alerts.
 */
const SLOW_READS_PER_HOUR = 300;
const SLOW_CHECKS = 3;
/**
 * A host refuses us when it has overdue boards and under this share of its boards was read in a day (some Workday hosts
 * do this all the time). Its boards count neither as behind nor as due. When such hosts hold more than REFUSING_MAX_SHARE
 * of all boards, the failure is more likely ours, and every board counts.
 */
const REFUSING_READ_SHARE = 0.1;
const REFUSING_MAX_SHARE = 1 / 3;

type HostBoards = { active: number; due: number; behind: number; read_day: number; read_hour: number };

/** Boards in scope, added up over the hosts that are not refusing us. */
async function countBoards(db: Db, now: Date, engineAts: readonly string[]): Promise<HostBoards> {
  const at = (hours: number) => sql`${new Date(now.getTime() - hours * 3_600_000).toISOString()}::timestamptz`;
  const scope = engineAts.length ? sql`AND ${inArray(companies.atsType, [...engineAts] as never)}` : sql``;
  const hosts = await queryRows<HostBoards>(db, sql`
    SELECT count(*)::int AS active,
      count(*) FILTER (WHERE next_poll_at IS NULL OR next_poll_at <= ${at(0)})::int AS due,
      count(*) FILTER (WHERE next_poll_at < ${at(BEHIND_HOURS)})::int AS behind,
      count(*) FILTER (WHERE last_success_at >= ${at(24)})::int AS read_day,
      count(*) FILTER (WHERE last_success_at >= ${at(1)})::int AS read_hour
    FROM companies WHERE blocked = false AND status = 'active' ${scope} GROUP BY coalesce(host, ats_type)`);
  const sum = (list: HostBoards[], k: keyof HostBoards) => list.reduce((n, h) => n + h[k], 0);
  const answering = hosts.filter((h) => !(h.behind > 0 && h.read_day < h.active * REFUSING_READ_SHARE));
  const counted = sum(hosts, "active") - sum(answering, "active") > sum(hosts, "active") * REFUSING_MAX_SHARE ? hosts : answering;
  return {
    active: sum(counted, "active"), due: sum(counted, "due"), behind: sum(counted, "behind"),
    read_day: sum(hosts, "read_day"), read_hour: sum(hosts, "read_hour"),
  };
}

export async function findProblems(db: Db, o: { now: Date; engineAts: readonly string[]; pgboss: boolean }): Promise<Problem[]> {
  const out: Problem[] = [];
  const nowIso = o.now.toISOString();

  if (await collectionStalled(db, o.now)) {
    out.push({ key: "collection:stalled", text: `Nori worker: no job board was read in the last ${COLLECTION_STALLED_MINUTES} minutes. Job collection has stopped.` });
  } else {
    const b = await countBoards(db, o.now, o.engineAts);
    if (b.active >= BEHIND_MIN_BOARDS && b.behind / b.active > BEHIND_SHARE) {
      out.push({ key: "collection:behind", text: `Nori worker: job collection is behind. ${b.behind} of ${b.active} boards are more than a day overdue.` });
    }
    // With fewer boards due than that, few reads only mean collection has caught up.
    if (b.read_hour < SLOW_READS_PER_HOUR && b.due >= SLOW_READS_PER_HOUR) {
      out.push({ key: "collection:slow", checks: SLOW_CHECKS, text: `Nori worker: job collection is slow. Only ${b.read_hour} boards were read in the last hour, and ${b.due} are due.` });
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
      if (name === JOBS.understandJob && w.n <= CATCH_UP_HOURS * await doneLastHour(db, name, o.now)) continue;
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

async function doneLastHour(db: Db, name: JobName, now: Date): Promise<number> {
  const [row] = await queryRows<{ n: number }>(db, sql`SELECT count(*)::int AS n FROM pgboss.job
    WHERE name = ${name} AND state = 'completed' AND completed_on >= ${new Date(now.getTime() - 3_600_000).toISOString()}::timestamptz`);
  return row?.n ?? 0;
}

const CHECK_TIMEOUT_MS = 60_000;

/** One check; a database that fails or hangs twice in a row is itself the problem. Never throws. */
export function createWatch(o: {
  find: () => Promise<Problem[]>; log: Logger; onProblem: (key: string, text: string) => void; timeoutMs?: number;
}): () => Promise<void> {
  let failures = 0;
  let inARow = new Map<string, number>();
  return async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new DOMException("", "TimeoutError")), o.timeoutMs ?? CHECK_TIMEOUT_MS);
        timer.unref();
      });
      const problems = await Promise.race([o.find(), timeout]);
      failures = 0;
      inARow = new Map(problems.map((p) => [p.key, (inARow.get(p.key) ?? 0) + 1]));
      for (const p of problems) {
        if (inARow.get(p.key)! < (p.checks ?? 1)) continue;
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
