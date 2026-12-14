/**
 * Pipeline analytics: rejection patterns, advance rate per ATS, ghost/repost exposure,
 * and salary-gap analysis against the user's target compensation.
 */

export type PatternRow = {
  system: string;
  roleFamily: string;
  seniority: string;
  fit: number | null;
  outcomes: readonly { kind: "reply" | "interview" | "rejection" | "offer" }[];
  ghostReposts?: number;
  closedAt?: Date | null;
  /** Annualized USD pay range of the job, when disclosed. */
  payMin?: number | null;
  payMax?: number | null;
};

export type AtsAdvanceRow = {
  ats: string;
  sent: number;
  replies: number;
  interviews: number;
  rejections: number;
  ghosted: number;
  replyRate: number | null;
  advanceRate: number | null;
  rejectionRate: number | null;
};

export type RejectionPattern = {
  dimension: "role_family" | "seniority" | "ats" | "fit_band";
  label: string;
  rejections: number;
  sent: number;
  rejectionRate: number;
};

export type GhostExposure = {
  totalSent: number;
  repostedGhost: number;
  silentlyClosed: number;
  wastedTotal: number;
  wastedPct: number | null;
};

export type SalaryGapSummary = {
  targetAnnualUsd: number | null;
  totalJobs: number;
  disclosed: number;
  undisclosed: number;
  disclosedPct: number | null;
  belowTarget: number;
  inRange: number;
  aboveTarget: number;
  medianMidpoint: number | null;
  /** Percentage difference: (medianMidpoint - target) / target, e.g. -12 means posted roles are 12% below target. */
  gapPct: number | null;
};

export type PipelinePatternsReport = {
  totalSent: number;
  byAts: AtsAdvanceRow[];
  rejectionPatterns: RejectionPattern[];
  ghostExposure: GhostExposure;
  salaryGap: SalaryGapSummary;
};

const round3 = (n: number) => Math.round(n * 1000) / 1000;

function fitBandLabel(fit: number | null): string {
  if (fit == null) return "Unscored";
  if (fit >= 0.85) return "85%+";
  if (fit >= 0.75) return "75–84%";
  if (fit >= 0.65) return "65–74%";
  return "<65%";
}

function medianOf(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

/**
 * Computes ATS advance rates, recurring rejection patterns, ghost/repost exposure,
 * and salary-gap analysis from submitted application rows.
 */
export function buildPipelinePatterns(
  rows: readonly PatternRow[],
  targetAnnualUsd: number | null = null,
): PipelinePatternsReport {
  const totalSent = rows.length;

  // 1. Advance rate per ATS
  const atsMap = new Map<string, { sent: number; replies: number; interviews: number; rejections: number; ghosted: number }>();
  // 2. Rejection pattern buckets
  const rejBuckets = new Map<string, { dimension: RejectionPattern["dimension"]; label: string; rejections: number; sent: number }>();
  const bumpBucket = (dimension: RejectionPattern["dimension"], label: string, rejected: boolean) => {
    if (!label) return;
    const key = `${dimension}:${label}`;
    const cur = rejBuckets.get(key) ?? { dimension, label, rejections: 0, sent: 0 };
    cur.sent++;
    if (rejected) cur.rejections++;
    rejBuckets.set(key, cur);
  };

  // 3. Ghost exposure
  let repostedGhost = 0;
  let silentlyClosed = 0;
  let wastedTotal = 0;

  // 4. Salary gap
  let disclosed = 0;
  let belowTarget = 0;
  let inRange = 0;
  let aboveTarget = 0;
  const midpoints: number[] = [];

  for (const r of rows) {
    const kinds = new Set(r.outcomes.map((o) => o.kind));
    const interviewed = kinds.has("interview") || kinds.has("offer");
    const replied = interviewed || kinds.has("reply");
    const rejected = kinds.has("rejection") && !interviewed;
    const noResponse = !replied && !kinds.has("rejection");

    const atsKey = (r.system || "other").toLowerCase();
    const ats = atsMap.get(atsKey) ?? { sent: 0, replies: 0, interviews: 0, rejections: 0, ghosted: 0 };
    ats.sent++;
    if (replied) ats.replies++;
    if (interviewed) ats.interviews++;
    if (kinds.has("rejection")) ats.rejections++;
    if (noResponse && r.closedAt != null) ats.ghosted++;
    atsMap.set(atsKey, ats);

    bumpBucket("role_family", r.roleFamily || "Other", rejected);
    bumpBucket("seniority", r.seniority || "Unknown", rejected);
    bumpBucket("ats", atsKey, rejected);
    bumpBucket("fit_band", fitBandLabel(r.fit), rejected);

    const isGhostRole = (r.ghostReposts ?? 0) >= 3;
    const isSilentClose = noResponse && r.closedAt != null;
    if (isGhostRole) repostedGhost++;
    if (isSilentClose) silentlyClosed++;
    if (isGhostRole || isSilentClose) wastedTotal++;

    const lo = r.payMin ?? r.payMax ?? null;
    const hi = r.payMax ?? r.payMin ?? null;
    if (lo != null && hi != null && lo > 0 && hi > 0) {
      disclosed++;
      const mid = Math.round((lo + hi) / 2);
      midpoints.push(mid);
      if (targetAnnualUsd != null && targetAnnualUsd > 0) {
        if (hi < targetAnnualUsd) belowTarget++;
        else if (lo > targetAnnualUsd) aboveTarget++;
        else inRange++;
      }
    }
  }

  const byAts: AtsAdvanceRow[] = [...atsMap.entries()]
    .map(([ats, v]) => ({
      ats,
      sent: v.sent,
      replies: v.replies,
      interviews: v.interviews,
      rejections: v.rejections,
      ghosted: v.ghosted,
      replyRate: v.sent >= 3 ? round3(v.replies / v.sent) : null,
      advanceRate: v.sent >= 3 ? round3(v.interviews / v.sent) : null,
      rejectionRate: v.sent >= 3 ? round3(v.rejections / v.sent) : null,
    }))
    .sort((a, b) => b.sent - a.sent || a.ats.localeCompare(b.ats));

  const rejectionPatterns: RejectionPattern[] = [...rejBuckets.values()]
    .filter((b) => b.rejections >= 2)
    .map((b) => ({
      ...b,
      rejectionRate: round3(b.rejections / b.sent),
    }))
    .sort((a, b) => b.rejectionRate - a.rejectionRate || b.rejections - a.rejections)
    .slice(0, 6);

  const medianMidpoint = medianOf(midpoints);
  const gapPct =
    medianMidpoint != null && targetAnnualUsd != null && targetAnnualUsd > 0
      ? Math.round(((medianMidpoint - targetAnnualUsd) / targetAnnualUsd) * 100)
      : null;

  return {
    totalSent,
    byAts,
    rejectionPatterns,
    ghostExposure: {
      totalSent,
      repostedGhost,
      silentlyClosed,
      wastedTotal,
      wastedPct: totalSent > 0 ? Math.round((wastedTotal / totalSent) * 100) : null,
    },
    salaryGap: {
      targetAnnualUsd,
      totalJobs: totalSent,
      disclosed,
      undisclosed: totalSent - disclosed,
      disclosedPct: totalSent > 0 ? Math.round((disclosed / totalSent) * 100) : null,
      belowTarget,
      inRange,
      aboveTarget,
      medianMidpoint,
      gapPct,
    },
  };
}
