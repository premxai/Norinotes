/**
 * Storage limits: how many jobs Nori keeps, how many with their description and how many with matching data (spec and
 * embedding). Age decides first (`pruneJobs`); a limit is the safety net for when more fits the window than the database
 * should hold. A job a user refers to is never touched, whatever the limit.
 */
import { eq, inArray, jobEmbeddings, jobSeen, jobSpecs, jobStorage, jobs, lanes, queryRows, sql, type Db } from "@norinote/db";
import { deleteJobs, pruneJobs, purgeSeen, unreferencedSql, type PruneCounts } from "@norinote/ingest";
import type { SQL } from "drizzle-orm";
import { laneFitsSql, previewTitleFilter } from "./lanes.js";

export type JobLimits = { jobs: number; descriptions: number; matching: number };
export const DEFAULT_JOB_LIMITS: JobLimits = { jobs: 750_000, descriptions: 150_000, matching: 50_000 };
/** Part of a limit at which a warning is logged, and under which jobs a limit had dropped may come back. */
export const LIMIT_WARN_AT = 0.8;
const BATCH = 500;
/** A job stored this recently is left alone: it may be on its way to being read and matched. */
const SETTLE_MS = 3_600_000;

const recencySql = sql`coalesce(${jobs.originalPostedAt}, ${jobs.postedAt}, ${jobs.firstSeenAt})`;

/** The job suits an enabled role of somebody. `quick` is a cheap title test every such job passes, so most stop there. */
async function suitsSql(db: Db): Promise<SQL> {
  const rows = await db.select({ titles: lanes.titles, locations: lanes.locations, remote: lanes.remote }).from(lanes).where(eq(lanes.enabled, true));
  if (!rows.length) return sql`false`;
  const quick = previewTitleFilter(rows);
  const fits = sql`EXISTS (SELECT 1 FROM ${lanes} WHERE ${lanes.enabled} AND ${laneFitsSql()})`;
  return quick ? sql`(CASE WHEN ${quick} THEN ${fits} ELSE false END)` : fits;
}

const WITH_MATCHING = sql`(SELECT ${jobSpecs.jobId} AS job_id FROM ${jobSpecs} UNION SELECT ${jobEmbeddings.jobId} FROM ${jobEmbeddings})`;

export async function countStorage(db: Db): Promise<JobLimits> {
  const [r] = await queryRows<Record<keyof JobLimits, number>>(db, sql`SELECT (SELECT count(*) FROM ${jobs})::int AS jobs,
    (SELECT count(*) FROM ${jobs} WHERE ${jobs.descriptionText} <> '')::int AS descriptions, (SELECT count(*) FROM ${WITH_MATCHING} m)::int AS matching`);
  return { jobs: Number(r!.jobs), descriptions: Number(r!.descriptions), matching: Number(r!.matching) };
}

type Picked = { id: string; suits: boolean; at: string };

/** The `excess` jobs that lose `what` first: ones that suit nobody's roles, oldest first, then the oldest of the rest. */
async function pick(db: Db, what: SQL, suits: SQL, excess: number): Promise<Picked[]> {
  return queryRows<Picked>(db, sql`SELECT ${jobs.id} AS id, ${suits} AS suits, (${recencySql})::text AS at FROM ${jobs}
    WHERE ${what} AND ${unreferencedSql()} ORDER BY 2, ${recencySql}, ${jobs.id} LIMIT ${excess}`);
}

const newest = (rows: readonly Picked[]): Date | null => rows.reduce<Date | null>((max, r) => {
  const d = new Date(r.at);
  return !max || d > max ? d : max;
}, null);

export type LimitsResult = {
  before: JobLimits;
  after: JobLimits;
  /** Deleted for age, by reason; then for the job limit (`repeat`, `limit`). */
  deleted: PruneCounts;
  descriptionsDropped: number;
  matchingDropped: number;
  /** Seen records that had done their work. */
  forgotten: number;
  /** Limits that are at least 80% used, with the share: one warning each. */
  near: Partial<Record<keyof JobLimits, number>>;
};

/** One pass: delete by age, then bring the three counts under their limits. Stops between batches on `signal`. */
export async function enforceJobLimits(db: Db, opts: { now?: Date; limits?: JobLimits; signal?: AbortSignal } = {}): Promise<LimitsResult> {
  const now = opts.now ?? new Date();
  const limits = opts.limits ?? DEFAULT_JOB_LIMITS;
  const { signal } = opts;
  const pruned = await pruneJobs(db, { now, signal });
  const forgotten = signal?.aborted ? 0 : await purgeSeen(db, now);
  const before = await countStorage(db);
  const deleted: PruneCounts = { ...pruned.byReason };
  let suits: SQL | undefined;
  const fit = async () => (suits ??= await suitsSql(db));

  if (before.jobs > limits.jobs && !signal?.aborted) {
    const settled = sql`${jobs.firstSeenAt} < ${new Date(now.getTime() - SETTLE_MS).toISOString()}::timestamptz`;
    // Repeats first: the same company, title and place again. The one a user refers to stays, then one that was read, then the newest.
    const repeats = await queryRows<{ id: string }>(db, sql`
      SELECT id FROM (
        SELECT ${jobs.id} AS id, ${recencySql} AS at, (${settled} AND ${unreferencedSql()}) AS free, row_number() OVER (PARTITION BY ${jobs.companyId}, ${jobs.dedupeKey}
          ORDER BY (${unreferencedSql()}), EXISTS (SELECT 1 FROM ${jobSpecs} WHERE ${jobSpecs.jobId} = ${jobs.id}) DESC, ${recencySql} DESC, ${jobs.id}) AS nth
        FROM ${jobs} WHERE ${jobs.closedAt} IS NULL) x
      WHERE nth > 1 AND free ORDER BY at LIMIT ${before.jobs - limits.jobs}`);
    const a = await deleteJobs(db, repeats.map((r) => ({ id: r.id, why: "repeat" })), now, { signal });
    const left = before.jobs - (a.repeat ?? 0) - limits.jobs;
    // Then the oldest that suit nobody. Jobs that suit somebody stay even over the limit: the warning says so.
    const old = left > 0 && !signal?.aborted ? await queryRows<{ id: string }>(db, sql`SELECT ${jobs.id} AS id FROM ${jobs}
      WHERE ${settled} AND ${unreferencedSql()} AND NOT ${await fit()} ORDER BY ${recencySql}, ${jobs.id} LIMIT ${left}`) : [];
    const b = await deleteJobs(db, old.map((r) => ({ id: r.id, why: "limit" })), now, { signal });
    Object.assign(deleted, a, b);
  } else if (before.jobs < limits.jobs * LIMIT_WARN_AT) {
    // Room again: postings a limit had dropped may be stored at their next read, if they are still fresh.
    await db.update(jobSeen).set({ reason: "old" }).where(inArray(jobSeen.reason, ["limit", "repeat"]));
  }

  const [floors] = await db.select().from(jobStorage).limit(1);
  const later = (a: Date | null | undefined, b: Date | null) => (a && b ? (a > b ? a : b) : a ?? b ?? null);
  let textFloor = floors?.textFloor ?? null;
  let matchingFloor = floors?.matchingFloor ?? null;
  let matchingFloorSuited = floors?.matchingFloorSuited ?? null;

  let descriptionsDropped = 0;
  const texts = signal?.aborted ? 0 : (await countStorage(db)).descriptions - limits.descriptions;
  if (texts > 0) {
    const rows = await pick(db, sql`${jobs.descriptionText} <> ''`, await fit(), texts);
    // Before the texts go, so a poll in between does not put them back.
    textFloor = later(textFloor, newest(rows));
    await saveStorage(db, { textFloor });
    for (let i = 0; i < rows.length && !signal?.aborted; i += BATCH) {
      descriptionsDropped += (await db.update(jobs).set({ descriptionText: "" })
        .where(sql`${inArray(jobs.id, rows.slice(i, i + BATCH).map((r) => r.id))} AND ${unreferencedSql()}`).returning({ id: jobs.id })).length;
    }
  }

  let matchingDropped = 0;
  const read = signal?.aborted ? 0 : (await countStorage(db)).matching - limits.matching;
  if (read > 0) {
    const rows = await pick(db, sql`${jobs.id} IN (SELECT job_id FROM ${WITH_MATCHING} m)`, await fit(), read);
    matchingFloor = later(matchingFloor, newest(rows.filter((r) => !r.suits)));
    matchingFloorSuited = later(matchingFloorSuited, newest(rows.filter((r) => r.suits)));
    await saveStorage(db, { matchingFloor, matchingFloorSuited });
    for (let i = 0; i < rows.length && !signal?.aborted; i += BATCH) {
      const ids = rows.slice(i, i + BATCH).map((r) => r.id);
      await db.transaction(async (tx) => {
        const free = (await tx.select({ id: jobs.id }).from(jobs).where(sql`${inArray(jobs.id, ids)} AND ${unreferencedSql()}`)
          .for("no key update", { skipLocked: true })).map((r) => r.id);
        if (!free.length) return;
        await tx.delete(jobSpecs).where(inArray(jobSpecs.jobId, free));
        await tx.delete(jobEmbeddings).where(inArray(jobEmbeddings.jobId, free));
        matchingDropped += free.length;
      });
    }
  }

  const after = await countStorage(db);
  await saveStorage(db, { ...after, checkedAt: now });
  const near: LimitsResult["near"] = {};
  for (const k of ["jobs", "descriptions", "matching"] as const) {
    const share = Math.max(before[k], after[k]) / limits[k];
    if (share >= LIMIT_WARN_AT) near[k] = Math.round(share * 100) / 100;
  }
  return { before, after, deleted, descriptionsDropped, matchingDropped, forgotten, near };
}

async function saveStorage(db: Db, set: Partial<typeof jobStorage.$inferInsert>): Promise<void> {
  await db.insert(jobStorage).values({ id: 1, ...set }).onConflictDoUpdate({ target: jobStorage.id, set });
}

/**
 * Of these jobs, the ones the model may read. Once the matching limit has dropped a job's data, reading the job again would
 * pay for the same answer and push another one out, so jobs up to the date the limit reached are left alone.
 */
export async function withinMatchingLimit(db: Db, jobIds: readonly string[]): Promise<string[]> {
  const [f] = jobIds.length ? await db.select().from(jobStorage).limit(1) : [];
  if (!f?.matchingFloor && !f?.matchingFloorSuited) return [...jobIds];
  const since = (d: Date | null) => sql`${recencySql} > ${(d ?? new Date(0)).toISOString()}::timestamptz`;
  const suits = await suitsSql(db);
  const ok = new Set<string>();
  for (let i = 0; i < jobIds.length; i += 1000) {
    const rows = await db.select({ id: jobs.id }).from(jobs)
      .where(sql`${inArray(jobs.id, jobIds.slice(i, i + 1000))} AND (NOT (${unreferencedSql()}) OR CASE WHEN ${suits} THEN ${since(f.matchingFloorSuited)} ELSE ${since(f.matchingFloor)} END)`);
    for (const r of rows) ok.add(r.id);
  }
  return jobIds.filter((id) => ok.has(id));
}
