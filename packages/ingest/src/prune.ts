import {
  applications, inArray, isCoreRowSql, jobBookmarks, jobSeen, jobs, outcomeEvents, queryRows, retainJobSql, savedJobs, shortlist, sql, type Db, type JobSeenReason,
} from "@norinote/db";
import type { SQL } from "drizzle-orm";
import { BOARD_STALE_MS, seenKeySql, storedReferenceSql, titleKeySql } from "./seen.js";

/** A closed job's row goes after this long. */
export const CLOSED_KEEP_MS = 7 * 24 * 3_600_000;
/** An aged-out job goes only this long after leaving the discovery window, so a page a user just opened still reads. */
export const PRUNE_GRACE_HOURS = 6;
/** Table pages looked at per batch (about 20 jobs a page). */
export const PRUNE_PAGES = 100;

/** Tables whose rows are a person's: a job one of them points to is never deleted (all of them would cascade). */
const PERSONAL = { applications, saved_jobs: savedJobs, job_bookmarks: jobBookmarks, shortlist, outcome_events: outcomeEvents };
/** Tables that hold only what Nori derived from the job, and the repost link, which is set to null. */
const DERIVED = ["job_specs", "job_embeddings", "jobs"];

/**
 * No user refers to the job: not applied to, added by link, saved, on a shortlist (any status) or in anyone's outcomes.
 * An extra Best Picks row nobody acted on is not a reference: it goes with the job.
 */
export function unreferencedSql(): SQL {
  return sql.join(Object.values(PERSONAL).map((t) => sql`NOT EXISTS (SELECT 1 FROM ${t} WHERE ${t.jobId} = ${jobs.id}${t === shortlist ? sql` AND (${shortlist.status} <> 'new' OR ${isCoreRowSql()})` : sql``})`), sql` AND `);
}

/**
 * Stop unless every table that points to `jobs` is one this file knows. A table added later would otherwise lose people's
 * rows silently: its foreign key cascades, and nothing here would look at it.
 */
export async function assertKnownReferences(db: Db): Promise<void> {
  const rows = await queryRows<{ t: string }>(db, sql`
    SELECT DISTINCT c.relname AS t FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
    WHERE k.contype = 'f' AND k.confrelid = 'public.jobs'::regclass`);
  const unknown = rows.map((r) => r.t).filter((t) => !(t in PERSONAL) && !DERIVED.includes(t));
  if (unknown.length) throw new Error(`jobs are not deleted: ${unknown.join(", ")} refers to them and prune.ts does not know it`);
}

const at = (ms: number) => sql`${new Date(ms).toISOString()}::timestamptz`;

/** Why a job needs no row any more, or null when it stays (a user's reference is checked apart). Needs `companies` joined. */
function reasonSql(now: Date, graceHours: number): SQL {
  const asOf = new Date(now.getTime() - graceHours * 3_600_000);
  return sql`CASE
    WHEN ${jobs.closedAt} < ${at(now.getTime() - CLOSED_KEEP_MS)} THEN 'closed'
    WHEN coalesce((${retainJobSql(asOf)}), false) THEN NULL
    WHEN NOT ${jobs.us} THEN 'foreign'
    WHEN ${jobs.postedAt} IS NULL THEN 'undated'
    ELSE 'old' END`;
}

export type PruneCounts = Partial<Record<JobSeenReason, number>>;

/** Read only: how many rows a full run would delete, by reason, how many stay, and how many stay because a user refers to them. */
export async function countPrunable(db: Db, now: Date): Promise<{ delete: PruneCounts; keep: number; keptForUsers: number; records: number }> {
  const rows = await queryRows<{ why: JobSeenReason | null; free: boolean; n: number; recorded: number }>(db, sql`
    SELECT why, free, count(*)::int AS n, (count(*) FILTER (WHERE live))::int AS recorded FROM (
      SELECT ${reasonSql(now, PRUNE_GRACE_HOURS)} AS why, (${unreferencedSql()}) AS free, companies.last_success_at >= ${at(now.getTime() - BOARD_STALE_MS)} AS live
      FROM ${jobs} JOIN companies ON companies.id = ${jobs.companyId}) x GROUP BY 1, 2`);
  const out = { delete: {} as PruneCounts, keep: 0, keptForUsers: 0, records: 0 };
  for (const r of rows) {
    if (r.why === null) out.keep += Number(r.n);
    else if (!r.free) out.keptForUsers += Number(r.n);
    else { out.delete[r.why] = Number(r.n); out.records += Number(r.recorded); }
  }
  return out;
}

type Doomed = { id: string; why: JobSeenReason };

/**
 * Delete jobs and file what is left of them in job_seen. Call in a transaction that has locked the rows FOR UPDATE:
 * a user's row pointing to a job needs a lock on it, so none can appear any more, and this statement looks again for ones
 * that appeared before the lock. Boards not read for a month get no records (see BOARD_STALE_MS).
 */
async function deleteLocked(db: Db, rows: readonly Doomed[], now: Date): Promise<PruneCounts> {
  if (!rows.length) return {};
  const done = await queryRows<{ why: JobSeenReason; n: number }>(db, sql`
    WITH doomed AS (SELECT * FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS d(id uuid, why text)),
    gone AS (
      DELETE FROM ${jobs} WHERE ${jobs.id} IN (SELECT id FROM doomed) AND ${unreferencedSql()}
      RETURNING id, company_id, external_id, title, dedupe_key, posted_at, original_posted_at, first_seen_at, closed_at
    ),
    filed AS (
      INSERT INTO ${jobSeen} (company_id, key, known_at, gone_at, reason, title_key, repost_key)
      SELECT DISTINCT ON (1, 2) g.company_id, ${seenKeySql(storedReferenceSql(sql`g.external_id`))}, least(g.original_posted_at, g.posted_at, g.first_seen_at),
        g.closed_at, d.why, ${titleKeySql(sql`g.title`)}, CASE WHEN g.closed_at IS NOT NULL THEN hashtextextended(g.dedupe_key, 0) END
      FROM gone g JOIN doomed d ON d.id = g.id JOIN companies c ON c.id = g.company_id
      WHERE c.last_success_at >= ${at(now.getTime() - BOARD_STALE_MS)}
      ON CONFLICT (company_id, key) DO UPDATE SET known_at = least(${jobSeen}.known_at, excluded.known_at), gone_at = excluded.gone_at,
        reason = excluded.reason, title_key = excluded.title_key, repost_key = excluded.repost_key
    )
    SELECT d.why, count(*)::int AS n FROM gone g JOIN doomed d ON d.id = g.id GROUP BY 1`);
  return Object.fromEntries(done.map((r) => [r.why, Number(r.n)]));
}

const add = (into: PruneCounts, from: PruneCounts) => { for (const [k, n] of Object.entries(from)) into[k as JobSeenReason] = (into[k as JobSeenReason] ?? 0) + n; };

/** Delete these jobs (a storage limit chose them) in small transactions. Jobs a user refers to or a poll is writing are left. */
export async function deleteJobs(db: Db, rows: readonly Doomed[], now: Date, opts: { batch?: number; signal?: AbortSignal } = {}): Promise<PruneCounts> {
  await assertKnownReferences(db);
  const batch = opts.batch ?? 500;
  const out: PruneCounts = {};
  for (let i = 0; i < rows.length && !opts.signal?.aborted; i += batch) {
    const part = rows.slice(i, i + batch);
    add(out, await db.transaction(async (tx) => {
      const locked = new Set((await tx.select({ id: jobs.id }).from(jobs).where(inArray(jobs.id, part.map((r) => r.id)))
        .for("update", { skipLocked: true })).map((r) => r.id));
      return deleteLocked(tx as unknown as Db, part.filter((r) => locked.has(r.id)), now);
    }));
  }
  return out;
}

export type PruneOptions = {
  now?: Date;
  /** Table pages per batch, each batch one short transaction. */
  pages?: number;
  /** Wait between batches, so polls and people get through. */
  pauseMs?: number;
  /** Stops between batches; what is done stays done and the next run carries on. */
  signal?: AbortSignal;
  onBatch?: (progress: { page: number; pages: number; deleted: number; ms: number }) => void;
};
export type PruneResult = { deleted: number; byReason: PruneCounts; batches: number; finished: boolean };

/**
 * Delete the rows of jobs Nori may not show any more (`reasonSql`), one walk over the table, a few pages at a time. Each
 * batch is one short transaction that locks only the rows it deletes and skips rows a poll is writing. Safe to stop and
 * start again: a new walk finds only what is left.
 */
export async function pruneJobs(db: Db, opts: PruneOptions = {}): Promise<PruneResult> {
  const now = opts.now ?? new Date();
  const step = Math.max(1, Math.floor(opts.pages ?? PRUNE_PAGES));
  await assertKnownReferences(db);
  const [size] = await queryRows<{ pages: number }>(db, sql`SELECT (pg_relation_size('public.jobs') / current_setting('block_size')::int)::int AS pages`);
  const pages = Number(size?.pages ?? 0);
  const out: PruneResult = { deleted: 0, byReason: {}, batches: 0, finished: false };
  const why = reasonSql(now, PRUNE_GRACE_HOURS);
  for (let page = 0; page < pages; page += step) {
    if (opts.signal?.aborted) return out;
    const started = Date.now();
    const done = await db.transaction(async (tx) => {
      const rows = await queryRows<Doomed>(tx as unknown as Db, sql`
        SELECT ${jobs.id} AS id, ${why} AS why FROM ${jobs} JOIN companies ON companies.id = ${jobs.companyId}
        WHERE ${jobs}.ctid >= ${`(${page},0)`}::tid AND ${jobs}.ctid < ${`(${page + step},0)`}::tid
          AND (${why}) IS NOT NULL AND ${unreferencedSql()}
        FOR UPDATE OF ${jobs} SKIP LOCKED`);
      return deleteLocked(tx as unknown as Db, rows, now);
    });
    add(out.byReason, done);
    out.deleted = Object.values(out.byReason).reduce((a, b) => a + b, 0);
    out.batches++;
    opts.onBatch?.({ page: Math.min(pages, page + step), pages, deleted: out.deleted, ms: Date.now() - started });
    if (opts.pauseMs) await new Promise((r) => setTimeout(r, opts.pauseMs));
  }
  out.finished = true;
  return out;
}
