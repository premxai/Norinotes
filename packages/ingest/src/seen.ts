import { and, eq, isNull, jobSeen, queryRows, sql, type Db, type JobSeenReason } from "@norinote/db";
import type { SQL } from "drizzle-orm";

/*
 * The "already seen" record (job_seen): what is left of a posting that has no row in `jobs`. Nori keeps rows only for jobs
 * it may show, so a posting that is too old, not in the US, closed or over a storage limit is remembered here instead.
 */

const DAY_MS = 24 * 3_600_000;
/** A record goes this long after its posting left the board; the same posting after that is a new one. */
export const SEEN_GONE_MS = 30 * DAY_MS;
/** ...but not before repost counts can no longer use it (`GHOST_WINDOW_DAYS`). */
const REPOST_WINDOW_MS = 60 * DAY_MS;
/**
 * The records of a board nobody could read for this long go too. Its next read counts as its first, so its undated
 * postings are of unknown age again and none of them looks new.
 */
export const BOARD_STALE_MS = 30 * DAY_MS;

export type SeenRow = { knownAt: Date; goneAt: Date | null; reason: JobSeenReason };
export type Remembered = { reference: string; title: string; knownAt: Date; reason: JobSeenReason };

const list = (values: readonly string[]): SQL => sql`jsonb_array_elements_text(${JSON.stringify(values)}::jsonb)`;
/** The hash a posting is filed under. `ref` is the job system's own id. */
export const seenKeySql = (ref: SQL): SQL => sql`hashtextextended(${ref}, 0)`;
/** A stored `jobs.external_id` as the job system's own id: some are stored with a prefix naming the employer. */
export const storedReferenceSql = (id: SQL): SQL => sql`regexp_replace(${id}, '^[a-z]{2}:[0-9a-f-]{36}:', '')`;
/** The title hash. The same folding as the repost counts (ghost.ts, closed-feed.ts). */
export const titleKeySql = (title: SQL): SQL => sql`hashtextextended(trim(regexp_replace(lower(${title}), '[^a-z0-9]+', ' ', 'g')), 0)`;

/** What is remembered of these postings of a board. A record that has outlived its 30 days does not count. */
export async function loadSeen(db: Db, companyId: string, references: readonly string[], now: Date): Promise<Map<string, SeenRow>> {
  if (!references.length) return new Map();
  const rows = await queryRows<{ ref: string; known_at: string | Date; gone_at: string | Date | null; reason: JobSeenReason }>(db, sql`
    SELECT r.ref, s.known_at, s.gone_at, s.reason FROM ${list(references)} AS r(ref)
    JOIN ${jobSeen} s ON s.company_id = ${companyId}::uuid AND s.key = ${seenKeySql(sql`r.ref`)}
    WHERE s.gone_at IS NULL OR s.gone_at >= ${new Date(now.getTime() - SEEN_GONE_MS).toISOString()}::timestamptz`);
  return new Map(rows.map((r) => [r.ref, { knownAt: new Date(r.known_at), goneAt: r.gone_at ? new Date(r.gone_at) : null, reason: r.reason }]));
}

/** File postings that are on the board now and get no row. A posting already on file is only marked present again. */
export async function remember(db: Db, companyId: string, rows: readonly Remembered[], now: Date): Promise<void> {
  if (!rows.length) return;
  const expired = new Date(now.getTime() - SEEN_GONE_MS).toISOString();
  const data = JSON.stringify(rows.map((r) => ({ r: r.reference, t: r.title, k: r.knownAt.toISOString(), w: r.reason })));
  await db.execute(sql`
    INSERT INTO ${jobSeen} (company_id, key, known_at, reason, title_key)
    SELECT DISTINCT ON (2) ${companyId}::uuid, ${seenKeySql(sql`x.r`)}, x.k, x.w, ${titleKeySql(sql`x.t`)}
    FROM jsonb_to_recordset(${data}::jsonb) AS x(r text, t text, k timestamptz, w text)
    ON CONFLICT (company_id, key) DO UPDATE SET gone_at = NULL, repost_key = NULL, title_key = excluded.title_key,
      reason = excluded.reason,
      known_at = CASE WHEN ${jobSeen}.gone_at < ${expired}::timestamptz THEN excluded.known_at ELSE least(${jobSeen}.known_at, excluded.known_at) END
    WHERE ${jobSeen}.gone_at IS NOT NULL`);
}

/** These postings have a row in `jobs` now. */
export async function forgetSeen(db: Db, companyId: string, references: readonly string[]): Promise<void> {
  if (!references.length) return;
  await db.execute(sql`DELETE FROM ${jobSeen} WHERE company_id = ${companyId}::uuid AND key IN (SELECT ${seenKeySql(sql`r.ref`)} FROM ${list(references)} AS r(ref))`);
}

/** After a complete read: the remembered postings it did not list have left the board. With no list, all of them have. */
export async function markSeenGone(db: Db, companyId: string, listed: readonly string[], now: Date): Promise<void> {
  await db.update(jobSeen).set({ goneAt: now }).where(and(eq(jobSeen.companyId, companyId), isNull(jobSeen.goneAt),
    listed.length ? sql`${jobSeen.key} NOT IN (SELECT ${seenKeySql(sql`r.ref`)} FROM ${list(listed)} AS r(ref))` : undefined));
}

/** Drop the records that have done their work. Returns how many went (at most `limit` of each kind). */
export async function purgeSeen(db: Db, now: Date, limit = 50_000): Promise<number> {
  const at = (ms: number) => new Date(now.getTime() - ms).toISOString();
  const gone = await queryRows<{ n: number }>(db, sql`
    WITH d AS (DELETE FROM ${jobSeen} WHERE ctid = ANY(ARRAY(SELECT ctid FROM ${jobSeen}
      WHERE gone_at < ${at(SEEN_GONE_MS)}::timestamptz AND known_at < ${at(REPOST_WINDOW_MS)}::timestamptz LIMIT ${limit})) RETURNING 1)
    SELECT count(*)::int AS n FROM d`);
  const unread = await queryRows<{ n: number }>(db, sql`
    WITH d AS (DELETE FROM ${jobSeen} WHERE ctid = ANY(ARRAY(SELECT s.ctid FROM ${jobSeen} s JOIN companies c ON c.id = s.company_id
      WHERE c.last_success_at < ${at(BOARD_STALE_MS)}::timestamptz LIMIT ${limit})) RETURNING 1)
    SELECT count(*)::int AS n FROM d`);
  return Number(gone[0]?.n ?? 0) + Number(unread[0]?.n ?? 0);
}
