import { sql, type SQL } from "drizzle-orm";
import { shortlist } from "./schema.js";

/**
 * Two kinds of shortlist rows.
 *
 * A core row comes from the matching run that decides what Nori may send (at most SHORTLIST_SIZE a run). A wide row is an
 * extra scored job kept only so the person sees every suitable job in Best Picks (`flags.wide`, see
 * packages/match/src/picks.ts). Everything that sends, prepares, queues, counts or announces matches reads core rows only.
 */
export const isWideRowSql = (): SQL => sql`(${shortlist.flags} ->> 'wide') IS NOT DISTINCT FROM 'true'`;
export const isCoreRowSql = (): SQL => sql`(${shortlist.flags} ->> 'wide') IS DISTINCT FROM 'true'`;
