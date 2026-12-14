export type TriageVerdict = "apply" | "stretch" | "skip";

export type TriageInput = {
  /** Fit score 0..1 when available; null/undefined when running before full fit eval. */
  fit?: number | null;
  /** Group from decision.ts when available ("strong" | "worth_a_shot" | "stretch"). */
  group?: "strong" | "worth_a_shot" | "stretch" | null;
  /** Pre-computed top reason or gap line, if any. */
  topReason?: string | null;
  /** ISO date string of when the job was posted or first seen. */
  postedAt?: string | null;
  /** Non-null if the posting is known closed. */
  closedAt?: string | null;
  /** Number of times this role was reposted in the rolling window. */
  ghostReposts?: number | null;
  /** Hard gate blockers (e.g. sponsorship, clearance, location mismatch, seniority gap >= 2). */
  hardBlockers?: readonly string[];
  /** Whether the job matched one of the user's target lanes. */
  laneMatched?: boolean;
  /** Whether a central must-have requirement is missing. */
  missingMustHave?: string | null;
  /** Reference timestamp for age calculation (defaults to now). */
  now?: Date;
};

export type TriageResult = {
  verdict: TriageVerdict;
  label: "Apply" | "Stretch" | "Skip";
  /** Single crisp 1-line reason suitable for a job card. */
  reason: string;
  /** All contributing reasons in priority order. */
  reasons: string[];
};

export const TRIAGE_STALE_DAYS = 45;
export const TRIAGE_FRESH_DAYS = 7;
export const TRIAGE_GHOST_REPOSTS = 3;
export const TRIAGE_SKIP_FIT = 0.55;
export const TRIAGE_APPLY_FIT = 0.75;

function ageDaysOf(iso: string | null | undefined, now: Date): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.floor((now.getTime() - ms) / 86_400_000));
}

/**
 * Cheap, deterministic triage verdict (Apply / Stretch / Skip) with 1-line reasons.
 * Runs in <1ms with zero LLM calls so users and workers can triage jobs before full fit/tailor spend.
 */
export function triageJob(input: TriageInput): TriageResult {
  const now = input.now ?? new Date();
  const ageDays = ageDaysOf(input.postedAt, now);
  const reasons: string[] = [];

  // 1. Hard Skip checks (zero-cost disqualifiers)
  if (input.closedAt) {
    return { verdict: "skip", label: "Skip", reason: "Posting is closed", reasons: ["Posting is closed"] };
  }
  if (input.hardBlockers && input.hardBlockers.length > 0) {
    const list = [...input.hardBlockers];
    return { verdict: "skip", label: "Skip", reason: list[0]!, reasons: list };
  }
  if ((input.ghostReposts ?? 0) >= TRIAGE_GHOST_REPOSTS) {
    const r = `Reposted ${input.ghostReposts}× — likely ghost listing`;
    return { verdict: "skip", label: "Skip", reason: r, reasons: [r] };
  }
  if (ageDays != null && ageDays > TRIAGE_STALE_DAYS) {
    const r = `Posted ${ageDays}d ago — likely filled`;
    return { verdict: "skip", label: "Skip", reason: r, reasons: [r] };
  }
  if (input.fit != null && input.fit < TRIAGE_SKIP_FIT) {
    const pct = Math.round(input.fit * 100);
    const r = input.missingMustHave
      ? `Low match (${pct}%) — missing ${input.missingMustHave}`
      : `Low match (${pct}%)`;
    return { verdict: "skip", label: "Skip", reason: r, reasons: [r] };
  }

  // 2. Apply checks (high-signal roles worth tailoring/applying to)
  const freshTag = ageDays != null && ageDays <= TRIAGE_FRESH_DAYS
    ? (ageDays === 0 ? "Posted today" : `Posted ${ageDays}d ago`)
    : null;

  if (input.group === "strong" || (input.fit != null && input.fit >= TRIAGE_APPLY_FIT && !input.missingMustHave)) {
    const pct = input.fit != null ? `${Math.round(input.fit * 100)}% fit` : "Strong match";
    if (freshTag) reasons.push(`${pct} · ${freshTag}`);
    else reasons.push(pct);
    if (input.topReason && !input.topReason.startsWith("Gap:")) reasons.push(input.topReason);
    return { verdict: "apply", label: "Apply", reason: reasons[0]!, reasons };
  }

  // Pre-eval cheap Apply: no full fit score yet, but matches target lane and is fresh with no blockers
  if (input.fit == null && input.laneMatched && (ageDays == null || ageDays <= 14)) {
    const r = freshTag ? `Matches target lane · ${freshTag}` : "Matches target lane";
    return { verdict: "apply", label: "Apply", reason: r, reasons: [r] };
  }

  // 3. Stretch (borderline fit, missing a must-have, or aging posting)
  if (input.missingMustHave) reasons.push(`Missing must-have: ${input.missingMustHave}`);
  if (input.fit != null) {
    const pct = Math.round(input.fit * 100);
    reasons.push(freshTag ? `${pct}% fit · ${freshTag}` : `${pct}% fit — borderline match`);
  } else if (ageDays != null && ageDays > 14) {
    reasons.push(`Posted ${ageDays}d ago — check if still active`);
  } else if (input.topReason) {
    reasons.push(input.topReason);
  } else {
    reasons.push("Borderline match — review requirements");
  }

  return { verdict: "stretch", label: "Stretch", reason: reasons[0]!, reasons };
}
