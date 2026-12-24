import type { AtsType } from "@norinote/shared";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Registry priorities: higher polls first. */
/** `boost`: a user is waiting on the company (see `companies.boost_until`); it counts only until that time. */
/** `discovered`: a board discovery verified and promoted (discovery/verify.ts). */
export const PRIORITY = { registry: 100, discovered: 50, seed: 0, empty: -10, boost: 200 } as const;

/** A board that answers "not found" keeps its jobs open this long before they close. */
export const PROBATION_MS = 3 * DAY;
/** A board with no jobs for this long is disabled. */
export const EMPTY_DISABLE_MS = 14 * DAY;
/** Consecutive failed polls that disable a board. */
export const ERROR_STREAK_LIMIT = 5;
/** Disabled and dead boards are looked at again this often. */
export const RECHECK_MS = 7 * DAY;
/** A board on probation is asked again this often, so three days of "not found" really means three days. */
export const PROBATION_RECHECK_MS = 12 * HOUR;
/** A read its host cut short with a refusal is tried again within this time, however quiet the board is. */
export const CUT_SHORT_RETRY_MS = 6 * HOUR;
/** Complete reads that must miss a job before it closes. */
export const MISSING_READS_TO_CLOSE = 2;

/** Lightweight JSON API ATS boards where frequent conditional polling is cheap and fast. */
const FAST_JSON_ATS: ReadonlySet<AtsType> = new Set([
  "greenhouse",
  "ashby",
  "lever",
  "recruitee",
  "pinpoint",
  "teamtailor",
]);

/** The soonest a board of this system is polled again, however busy it is (its feed is heavy or strict). */
const MIN_INTERVAL_MS: Partial<Record<AtsType, number>> = {
  workday: 6 * HOUR,
  oracle: 6 * HOUR,
  icims: 6 * HOUR,
  // Careers sites are the slowest reads: a whole listing crawl with a detail page per job. 6 h keeps one site to at
  // most 4 reads a day however loud the lane demand is.
  "careers-site": 6 * HOUR,
  smartrecruiters: 2 * HOUR,
  workable: 3 * HOUR,
};
const DEFAULT_MIN_INTERVAL_MS = 30 * 60_000;
export const FAST_MIN_INTERVAL_MS = 10 * 60_000;

/** A board whose jobs fit some user's enabled lanes is read at least this often. */
export const LANE_INTERVAL_MS = 3 * HOUR;
/** Fast-lane interval for lightweight JSON ATS boards with active lane demand (45 min). */
export const FAST_LANE_INTERVAL_MS = 45 * 60_000;
/** ...and this often when it posted at least `HOT_MATCHES_7D` lane-matching jobs in the last 7 days. */
export const HOT_INTERVAL_MS = HOUR;
/** First-mover fast-lane interval for hot JSON ATS boards (15 min). */
export const FAST_HOT_INTERVAL_MS = 15 * 60_000;
/** Boosted target-company fast-lane interval (10 min) when a user is actively watching the company. */
export const BOOSTED_INTERVAL_MS = 10 * 60_000;
export const HOT_MATCHES_7D = 3;

export type NextPollInput = {
  atsType: AtsType;
  /** Jobs published (or first seen) in the last 7 days. */
  newJobs7d: number;
  /** Enabled lanes (of any user) that match this company's recent jobs. */
  demand?: number;
  /** Of this company's jobs from the last 7 days, how many match an enabled lane. */
  matching7d?: number;
  /** True when a user explicitly boosted / is watching this company. */
  boosted?: boolean;
};

/**
 * How long until a healthy board is read again.
 * - Baseline: `clamp(24h / (1 + new_jobs_7d / 7), 1h, 48h)`.
 * - Lane demand: 3h (or 45 min on lightweight JSON ATS boards: Greenhouse, Ashby, Lever, Recruitee, Pinpoint, Teamtailor).
 * - Hot lane-matching boards (`HOT_MATCHES_7D` in 7 days): 1h (or 15 min on fast JSON ATS boards for first-mover edge).
 * - Boosted company: 10 min (subject to the system's `MIN_INTERVAL_MS`).
 * Never sooner than the job system allows (`MIN_INTERVAL_MS` / `FAST_MIN_INTERVAL_MS`).
 */
export function pollIntervalMs({ atsType, newJobs7d, demand = 0, matching7d = 0, boosted = false }: NextPollInput): number {
  const isFast = FAST_JSON_ATS.has(atsType);
  const base = Math.min(48 * HOUR, Math.max(HOUR, DAY / (1 + Math.max(0, newJobs7d) / 7)));
  let target = base;
  if (demand > 0) {
    const hot = matching7d >= HOT_MATCHES_7D;
    const laneTarget = isFast
      ? (hot ? FAST_HOT_INTERVAL_MS : FAST_LANE_INTERVAL_MS)
      : (hot ? HOT_INTERVAL_MS : LANE_INTERVAL_MS);
    target = Math.min(target, laneTarget);
  }
  if (boosted) {
    target = Math.min(target, BOOSTED_INTERVAL_MS);
  }
  const floor = MIN_INTERVAL_MS[atsType] ?? (isFast ? FAST_MIN_INTERVAL_MS : DEFAULT_MIN_INTERVAL_MS);
  return Math.round(Math.max(target, floor));
}

/** Wait after the n-th consecutive failure (n >= 1): 30 min, 1 h, 2 h, 4 h, capped at 6 h. */
export function errorRetryMs(errorStreak: number): number {
  return Math.min(6 * HOUR, 30 * 60_000 * 2 ** Math.max(0, errorStreak - 1));
}
