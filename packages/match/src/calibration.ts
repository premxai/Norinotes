/**
 * Calibration map for the fit scale: raw detailed-fit score -> P(strong candidate), one Platt sigmoid per coarse
 * function family (PRE-61). `calibrateFit` turns the raw score the requirement decomposition produces into the
 * probability the lane floor, the widening floor and the decision bands read. Monotone by construction: the slope is
 * fitted non-negative, and the sigmoid is strictly increasing.
 *
 * Fitted by scripts/eval/calibration-fit.mts from scripts/eval/results/calibration-scores.json
 * (318 labelled pairs over 106 synthetic postings, built by scripts/eval/calibration-build.mts
 * and scored through the real pipeline by scripts/eval/calibration-score.mts). Regenerate after refitting;
 * held-out 5-fold log loss per pool is printed by the fit script and recorded in docs/eval/calibration-run1.md.
 */

export type PlattCoefficients = { a: number; b: number };

/** One map per coarse family pool, plus the global fallback for anything unpoolable. Fitted 2026-12-03. */
export const CALIBRATION: Record<string, PlattCoefficients> = {
  "software": { a: 6.341, b: -3.686 }, // n=159
  "sales": { a: 10.906, b: -7.421 }, // n=60
  "product_gtm": { a: 7.021, b: -4.836 }, // n=96
};

export const CALIBRATION_GLOBAL: PlattCoefficients = { a: 6.513, b: -4.142 };

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** Pool key of a spec role family. Keep in step with the fit script's `poolOf`. */
export function calibrationPool(roleFamily: string | null | undefined): string {
  const f = (roleFamily ?? "").toLowerCase();
  if (/(software|embedded|backend|frontend|full.?stack|mobile|infrastructure|devops|site reliability|\bsre\b|machine learning|data science|data engineer|systems? engineering|computer engineer|\bai\b|\bml\b|data_ml|security|quality)/.test(f)) return "software";
  if (/(sales|account executive|business development)/.test(f)) return "sales";
  if (/(product|marketing|design|brand|content)/.test(f)) return "product_gtm";
  return "operations_other";
}

/** Calibrated probability that a raw fit score belongs to a strong candidate, for the job's function family. */
export function calibrateFit(fit: number, roleFamily: string | null | undefined): number {
  const pool = calibrationPool(roleFamily);
  const c = CALIBRATION[pool] ?? CALIBRATION_GLOBAL;
  return clamp01(1 / (1 + Math.exp(-(c.a * clamp01(fit) + c.b))));
}

// ---- Empirical score calibration report --------------------------------------------------------------------------------

export type CalibrationRow = {
  fit: number | null;
  outcomes: readonly { kind: "reply" | "interview" | "rejection" | "offer" }[];
};

export type CalibrationBand = {
  id: "85+" | "75-84" | "65-74" | "<65";
  label: string;
  min: number;
  max: number;
  sent: number;
  replies: number;
  interviews: number;
  offers: number;
  replyRate: number | null;
  interviewRate: number | null;
};

export type CalibrationReport = {
  totalScored: number;
  minSample: number;
  bands: CalibrationBand[];
  /** High-band (>=75%) vs low-band (<75%) interview rate lift (percentage points), or null if insufficient sample. */
  liftPoints: number | null;
  /** Whether higher fit scores predict better real outcomes. */
  verdict: "predictive" | "flat" | "inverted" | "insufficient";
  summary: string;
};

const BAND_DEFS: Array<{ id: CalibrationBand["id"]; label: string; min: number; max: number }> = [
  { id: "85+", label: "85%+", min: 0.85, max: 1.01 },
  { id: "75-84", label: "75–84%", min: 0.75, max: 0.85 },
  { id: "65-74", label: "65–74%", min: 0.65, max: 0.75 },
  { id: "<65", label: "<65%", min: 0, max: 0.65 },
];

export const CALIBRATION_MIN_SAMPLE = 10;

/**
 * Empirical calibration report: groups submitted applications by fit score band and measures
 * whether higher fit scores actually produce higher reply and interview rates.
 */
export function buildCalibrationReport(rows: readonly CalibrationRow[]): CalibrationReport {
  const scored = rows.filter((r): r is CalibrationRow & { fit: number } => r.fit != null && Number.isFinite(r.fit));
  const bands: CalibrationBand[] = BAND_DEFS.map((def) => {
    const inBand = scored.filter((r) => r.fit >= def.min && r.fit < def.max);
    const sent = inBand.length;
    let replies = 0;
    let interviews = 0;
    let offers = 0;
    for (const r of inBand) {
      const kinds = new Set(r.outcomes.map((o) => o.kind));
      if (kinds.has("offer")) offers++;
      if (kinds.has("interview") || kinds.has("offer")) interviews++;
      if (kinds.has("reply") || kinds.has("interview") || kinds.has("offer")) replies++;
    }
    return {
      ...def,
      sent,
      replies,
      interviews,
      offers,
      replyRate: sent >= 3 ? Math.round((replies / sent) * 1000) / 1000 : null,
      interviewRate: sent >= 3 ? Math.round((interviews / sent) * 1000) / 1000 : null,
    };
  });

  if (scored.length < CALIBRATION_MIN_SAMPLE) {
    return {
      totalScored: scored.length,
      minSample: CALIBRATION_MIN_SAMPLE,
      bands,
      liftPoints: null,
      verdict: "insufficient",
      summary: `Need ${CALIBRATION_MIN_SAMPLE - scored.length} more scored applications (${scored.length}/${CALIBRATION_MIN_SAMPLE}) to measure whether fit scores predict replies.`,
    };
  }

  const high = bands.filter((b) => b.min >= 0.75);
  const low = bands.filter((b) => b.max <= 0.75);
  const highSent = high.reduce((s, b) => s + b.sent, 0);
  const lowSent = low.reduce((s, b) => s + b.sent, 0);

  if (highSent < 3 || lowSent < 3) {
    return {
      totalScored: scored.length,
      minSample: CALIBRATION_MIN_SAMPLE,
      bands,
      liftPoints: null,
      verdict: "insufficient",
      summary: `Applications are concentrated in one band (${highSent} high-fit, ${lowSent} lower-fit) — need at least 3 in each to compare lift.`,
    };
  }

  const highRate = high.reduce((s, b) => s + b.replies, 0) / highSent;
  const lowRate = low.reduce((s, b) => s + b.replies, 0) / lowSent;
  const liftPoints = Math.round((highRate - lowRate) * 100);

  if (liftPoints >= 5) {
    return {
      totalScored: scored.length,
      minSample: CALIBRATION_MIN_SAMPLE,
      bands,
      liftPoints,
      verdict: "predictive",
      summary: `Higher fit scores (75%+) convert +${liftPoints} pts better on replies than <75% matches.`,
    };
  }
  if (liftPoints <= -5) {
    return {
      totalScored: scored.length,
      minSample: CALIBRATION_MIN_SAMPLE,
      bands,
      liftPoints,
      verdict: "inverted",
      summary: `Lower-fit applications are currently outperforming 75%+ matches by ${Math.abs(liftPoints)} pts — review your target lanes.`,
    };
  }
  return {
    totalScored: scored.length,
    minSample: CALIBRATION_MIN_SAMPLE,
    bands,
    liftPoints,
    verdict: "flat",
    summary: `Reply rates are similar across fit bands (${liftPoints >= 0 ? "+" : ""}${liftPoints} pts) — keep logging outcomes to sharpen calibration.`,
  };
}
