import { queryRows, sql, type Db } from "@norinote/db";

/** Boards are read every few minutes around the clock, so this long without a single one means collection stopped. */
export const COLLECTION_STALLED_MINUTES = 30;

/**
 * Has collection stopped? True when no board of any host was read lately. It is also the outside sign that the worker is
 * dead or stuck, since only the worker reads boards. A board that refuses us (429) does not count as read, but the
 * other hosts still do. A database where no board was ever read is not stalled.
 */
export async function collectionStalled(db: Db, now: Date): Promise<boolean> {
  const since = new Date(now.getTime() - COLLECTION_STALLED_MINUTES * 60_000).toISOString();
  const [row] = await queryRows<{ stalled: boolean | null }>(db, sql`SELECT max(last_polled_at) < ${since}::timestamptz AS stalled FROM companies WHERE last_polled_at IS NOT NULL`);
  return row?.stalled === true;
}
