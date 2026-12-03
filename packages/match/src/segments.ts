/**
 * Conversion segments (Layer 3 of the flywheel, PRE-70; docs/outcomes.md): how submitted applications convert to
 * responses and interviews, grouped by the boarding source, the role family and the emphasis the fit-tuned render loop
 * kept (`fitLoop`'s kept-emphasis rounds are recorded in the resume's tailoring report).
 *
 * The stats themselves are the same ones docs/outcomes.md already defines (`statsOf`): settled denominator (an outcome,
 * or 30 days of silence), counts only under 5, "no reply yet" never stored - always derived on read. This module adds
 * the grouping by emphasis, the time window, and - in posterior.ts - the shrinkage that turns the same counts into an
 * estimate the flywheel can act on. Future emphasis dimensions (kept vs measured vs nothing) may grow; the keys are
 * stable: `kept`, `measured` (the loop ran and kept nothing), `off` (no loop).
 */
import { applications, eq, inArray, resumes, sql, type Db } from "@norinote/db";
import { CHUNK, loadOutcomeHistory, resolveApplication, statsOf, type OutcomeHistoryRow, type OutcomeStats } from "./outcomes.js";

export type EmphasisGroup = "kept" | "measured" | "off";
export const EMPHASIS_GROUPS: readonly EmphasisGroup[] = ["kept", "measured", "off"];

/** The fit loop's kept emphasis for submitted applications, off the tailoring reports: `kept` when the loop's second
 * look actually scored higher and the added lines stayed on the resume, `measured` when it ran and kept nothing, `off`
 * when there was no loop (no scorer, the loop disabled, or no resume at all). An application's latest resume wins. */
export async function emphasisOfApplications(db: Db, applicationIds: readonly string[]): Promise<Map<string, EmphasisGroup>> {
  const out = new Map<string, EmphasisGroup>(applicationIds.map((id) => [id, "off" as const]));
  for (let i = 0; i < applicationIds.length; i += CHUNK) {
    const slice = applicationIds.slice(i, i + CHUNK);
    if (slice.length === 0) continue;
    const rows = await db.select({
      applicationId: applications.id,
      loop: sql<{ rounds?: unknown[]; stopReason?: string; added?: string[] } | null>`${resumes.atsChecks} -> 'tailoring' -> 'renderLoop'`,
    }).from(applications).innerJoin(resumes, eq(resumes.id, applications.resumeId)).where(inArray(applications.id, [...slice]));
    for (const r of rows) {
      const added = r.loop?.added ?? [];
      out.set(r.applicationId, r.loop == null ? "off" : added.length > 0 ? "kept" : "measured");
    }
  }
  return out;
}

export type ConversionReport = {
  /** The window the cohort was cut to, in days; null = all time. */
  windowDays: number | null;
  overall: OutcomeStats;
  bySource: OutcomeStats[];
  byRoleFamily: OutcomeStats[];
  byEmphasis: (OutcomeStats & { group: EmphasisGroup })[];
  minSample: number;
  noResponseDays: number;
};

const WINDOWS = new Set([7, 30, 90, 365]);

/**
 * The signed-in user's own conversion stats over submitted applications. `days` cuts the cohort by submission time
 * (rates still settle on their own: an application from the window can settle after it). Emphasis groups that never
 * happened are still listed, at zero, so a dashboard does not have to merge sets.
 */
export async function conversionSegments(db: Db, userId: string, opts: { now: Date; days?: number }): Promise<ConversionReport> {
  const days = opts.days == null || opts.days === 0 ? null : opts.days;
  if (days != null && !WINDOWS.has(days)) throw new Error(`days: one of ${[...WINDOWS].join(", ")} or 0 for all time`);
  const since = days == null ? undefined : new Date(opts.now.getTime() - days * 86_400_000);
  const history = await loadOutcomeHistory(db, { userId, since });
  const emphasis = await emphasisOfApplications(db, history.map((h) => h.applicationId));

  const rows = history.map((h) => ({ row: h as OutcomeHistoryRow, r: resolveApplication(h, opts.now) }));
  const group = (by: (h: OutcomeHistoryRow) => string) => {
    const buckets = new Map<string, Array<{ row: OutcomeHistoryRow; r: ReturnType<typeof resolveApplication> }>>();
    for (const x of rows) buckets.set(by(x.row), [...(buckets.get(by(x.row)) ?? []), x]);
    return [...buckets].map(([k, g]) => ({ stats: statsOf(k, g), rows: g })).sort((a, b) => b.stats.applications - a.stats.applications || a.stats.key.localeCompare(b.stats.key));
  };

  return {
    windowDays: days,
    overall: statsOf("all", rows),
    bySource: group((h) => h.system).map((g) => g.stats),
    byRoleFamily: group((h) => h.roleFamily).map((g) => g.stats),
    byEmphasis: EMPHASIS_GROUPS.map((group_) => {
      const inGroup = rows.filter((x) => (emphasis.get(x.row.applicationId) ?? "off") === group_);
      return { group: group_, ...statsOf(group_, inGroup) };
    }),
    minSample: 5,
    noResponseDays: 30,
  };
}
