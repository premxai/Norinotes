import { and, applications, inArray, isNull, queryRows, sql, type Db } from "@norinote/db";
import type { ApplicationStatus } from "@norinote/shared";
import { titleKeySql } from "./seen.js";

/** Active, unsubmitted application statuses that should auto-close when their job posting disappears from the ATS board. */
export const AUTO_CLOSE_STATUSES: readonly ApplicationStatus[] = [
  "queued",
  "preparing",
  "prepared",
  "needs_user",
  "ready_to_finish",
];

export const CLOSED_ROLE_ERROR = "Posting closed on ATS board";
export const CLOSED_GHOST_REPOSTS = 3;
export const CLOSED_GHOST_WINDOW_DAYS = 60;

export type ClosedRoleItem = {
  id: string;
  companyId: string;
  companyName: string;
  atsType: string;
  title: string;
  location: string | null;
  applyUrl: string;
  firstSeenAt: string;
  closedAt: string;
  repostCount: number;
  isGhost: boolean;
};

const mark = (key: string) => sql`(${applications.receipt}->>${sql.raw(`'${key}'`)} is not distinct from 'true')`;

/**
 * Auto-closes unsubmitted applications pointing to newly closed job postings so users and workers
 * never waste effort on dead roles. Never touches submitted or in-flight applications, nor one whose Submit was pressed:
 * the employer may have it, and only the person can say (submitMayHaveHappened in @norinote/apply).
 */
export async function autoCloseDeadApplications(
  db: Db,
  closedJobIds: readonly string[],
  now: Date = new Date(),
): Promise<number> {
  if (closedJobIds.length === 0) return 0;
  const rows = await db
    .update(applications)
    .set({
      status: "failed",
      error: CLOSED_ROLE_ERROR,
      updatedAt: now,
    })
    .where(
      and(
        inArray(applications.jobId, [...closedJobIds]),
        inArray(applications.status, [...AUTO_CLOSE_STATUSES]),
        isNull(applications.submittedAt),
        sql`not ((${mark("submitClicked")} and (${mark("codePressed")} or not (${mark("awaitingCode")} or ${mark("codeMissing")} or ${mark("captchaHeld")})))
          or (${applications.receipt}->>'chromeClickedAt' is not null and not ${mark("awaitingCode")}))`,
      ),
    )
    .returning({ id: applications.id });
  return rows.length;
}

/**
 * Closed-roles-since-date feed: returns jobs marked closed on or after `since`, enriched with
 * rolling 60-day repost counts (with the storage limits on, closed jobs older than a week are gone from this feed) so downstream consumers and ghost-job detectors can track dead/churning roles.
 */
export async function listClosedRolesSince(
  db: Db,
  since: Date,
  limit = 100,
): Promise<ClosedRoleItem[]> {
  const capped = Math.max(1, Math.min(500, Math.floor(limit)));
  const norm = (col: string) => sql.raw(`trim(regexp_replace(lower(${col}), '[^a-z0-9]+', ' ', 'g'))`);
  const rows = await queryRows<{
    id: string;
    company_id: string;
    company_name: string;
    ats_type: string;
    title: string;
    location: string | null;
    apply_url: string;
    first_seen_at: Date | string;
    closed_at: Date | string;
    repost_count: number;
  }>(db, sql`
    SELECT
      j.id,
      j.company_id,
      c.name AS company_name,
      j.ats_type,
      j.title,
      j.location,
      j.apply_url,
      j.first_seen_at,
      j.closed_at,
      (
        SELECT count(o.id)::int
        FROM jobs o
        WHERE o.company_id = j.company_id
          AND o.external_id <> j.external_id
          AND ${norm("o.title")} = ${norm("j.title")}
          AND o.first_seen_at <= j.first_seen_at
          AND o.first_seen_at >= j.first_seen_at - make_interval(days => ${CLOSED_GHOST_WINDOW_DAYS})
      ) + (
        SELECT count(*)::int
        FROM job_seen s
        WHERE s.company_id = j.company_id
          AND s.title_key = ${titleKeySql(sql.raw("j.title"))}
          AND s.gone_at IS NOT NULL
          AND s.known_at <= j.first_seen_at
          AND s.known_at >= j.first_seen_at - make_interval(days => ${CLOSED_GHOST_WINDOW_DAYS})
      ) AS repost_count
    FROM jobs j
    JOIN companies c ON c.id = j.company_id
    WHERE j.closed_at IS NOT NULL
      AND j.closed_at >= ${since.toISOString()}::timestamptz
    ORDER BY j.closed_at DESC
    LIMIT ${capped}
  `);

  return rows.map((r) => {
    const repostCount = Number(r.repost_count ?? 0);
    return {
      id: r.id,
      companyId: r.company_id,
      companyName: r.company_name,
      atsType: r.ats_type,
      title: r.title,
      location: r.location,
      applyUrl: r.apply_url,
      firstSeenAt: new Date(r.first_seen_at).toISOString(),
      closedAt: new Date(r.closed_at).toISOString(),
      repostCount,
      isGhost: repostCount >= CLOSED_GHOST_REPOSTS,
    };
  });
}
