import { and, asc, eq, sql } from "drizzle-orm";
import type { Db } from "./client.js";
import { careerPoints, careerPointEmbeddings, users, verifiedFact } from "./schema.js";

type Point = typeof careerPoints.$inferSelect;

export async function evidenceState(db: Db, userId: string, expected?: number) {
  const query = db.select({ version: users.evidenceVersion, corrected: users.resumeCorrected })
    .from(users).where(eq(users.id, userId));
  const [state] = await (expected === undefined ? query : query.for("update"));
  if (!state || (expected !== undefined && state.version !== expected)) throw new Error("Career evidence changed. Refresh and try again.");
  return state;
}

/** Identity excludes provenance, never actor, employer, environment, dates or units. */
export function claimKey(p: Pick<Point, "kind" | "title" | "org" | "text" | "skills" | "startDate" | "endDate" | "scope" | "metrics" | "periods">) {
  return JSON.stringify([p.kind, p.title, p.org, p.text.trim().replace(/\s+/g, " "),
    [...p.skills].sort(), p.startDate, p.endDate, p.scope, p.metrics, p.periods]);
}

function available(p: Point): Point | null {
  const missing = new Set(p.disputed);
  if (missing.has("removed") || missing.has("title") || missing.has("org")) return null;
  const hideText = missing.has("text");
  const hideDates = missing.has("startDate") || missing.has("endDate") || p.source === "github";
  return {
    ...p,
    ...(hideText ? { text: "", sourceQuote: null, scope: {}, metrics: {} } : {}),
    ...(missing.has("skills") ? { skills: [] } : {}),
    ...(hideDates ? { startDate: null, endDate: null } : {}),
  };
}

export type Support = Pick<Point, "id" | "revision" | "source" | "sourceRef" | "sourceVersion" | "sourceQuote">;
type Evidence = { p: Point; embedding: number[] | null; supports: Support[] };

/**
 * The employer a result reads with. A result copies its job's employer when the resume is read, so after the owner
 * corrects the job, a result that still has the job's earlier name takes the corrected one. It is read, not written: an
 * update would count as the owner correcting the result. A result given any other employer keeps it.
 */
const currentOrg = sql<string | null>`case when ${careerPoints.kind} = 'achievement' and ${careerPoints.org} is not null then (
  select work.org from career_edges link
  join career_points work on work.id = link.to_point_id and work.user_id = link.user_id
  where link.user_id = ${careerPoints.userId} and link.from_point_id = ${careerPoints.id} and link.relation = 'part_of'
    and work.review_status = 'verified' and 'org' = any(work.corrected)
    and work.org is not null and work.org <> ${careerPoints.org}
    and exists (select 1 from evidence_revisions old where old.user_id = work.user_id and old.point_id = work.id
      and lower(old.snapshot ->> 'org') = lower(${careerPoints.org}))
  limit 1) end`;

/** One owner, one SQL snapshot. Never union fields across supports or return a stale vector. */
export async function approvedEvidence(db: Db, userId: string): Promise<Evidence[]> {
  const stored = await db.select({ p: careerPoints, org: currentOrg, embedding: careerPointEmbeddings.embedding })
    .from(careerPoints).leftJoin(careerPointEmbeddings, and(
      eq(careerPointEmbeddings.userId, careerPoints.userId),
      eq(careerPointEmbeddings.careerPointId, careerPoints.id),
      eq(careerPointEmbeddings.revision, careerPoints.revision)))
    .where(and(verifiedFact, eq(careerPoints.userId, userId)))
    .orderBy(asc(careerPoints.createdAt), asc(careerPoints.id));
  const claims = new Map<string, Evidence>();
  for (const { p: point, org, embedding } of stored) {
    const row = { p: org ? { ...point, org } : point, embedding };
    const p = available(row.p);
    if (!p) continue;
    const key = JSON.stringify([claimKey(row.p), claimKey(p)]);
    const { id, revision, source, sourceRef, sourceVersion, sourceQuote } = p;
    const support = { id, revision, source, sourceRef, sourceVersion, sourceQuote };
    const existing = claims.get(key);
    if (existing) existing.supports.push(support);
    else claims.set(key, { p, embedding: p.disputed.length ? null : row.embedding, supports: [support] });
  }
  return [...claims.values()];
}
