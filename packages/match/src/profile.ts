import { and, asc, careerPointEmbeddings, careerPoints, eq, lanes, profiles, type Db } from "@norinote/db";
import { companyKey, normalizeCountry, parseWorkAuthMap, readSkipCompanies, type CountryAuth } from "@norinote/shared";
import { canonicalSkills, type SkillMap, DEFAULT_SKILL_MAP } from "./skills.js";
import { normalizeTitle, significantTitleWords, type LaneLike } from "./lanes.js";
import { countryOf, parseLocation } from "./location.js";

// ---- work authorisation ---------------------------------------------------------------------------------------------

/** What the user told us about working in one country (the shared, pinned shape). `null` means they did not say. */
export type { CountryAuth };

export type WorkAuth = {
  /** Keyed by ISO-like country code ("US", "GB", "CA") after normalisation. */
  countries: Record<string, CountryAuth>;
  /** The country the user mostly applies in: the profile location's country, else "US", else the first listed. */
  primary: string | null;
};

export { normalizeCountry };

/**
 * Reads `profiles.work_auth` through the shared parser (per-country form and the legacy flat form), then picks the
 * country the user mostly applies in.
 */
export function parseWorkAuth(raw: Record<string, unknown> | null | undefined, profileLocation?: string | null): WorkAuth {
  const countries = parseWorkAuthMap(raw);
  const located = profileLocation ? Object.keys(countries).find((c) => new RegExp(`\\b${c}\\b`, "i").test(profileLocation)) : undefined;
  const primary = located ?? (countries.US ? "US" : (Object.keys(countries)[0] ?? null));
  return { countries, primary };
}

// ---- where the user can work ------------------------------------------------------------------------------------------

/** The user's home country: their profile location, else the country most of their lane locations are in, else their main work-authorisation country. */
export function homeCountryOf(profile: Pick<MatchProfile, "location" | "lanes" | "workAuth">): string | null {
  const own = countryOf(profile.location);
  if (own) return own;
  const counts = new Map<string, number>();
  for (const l of profile.lanes) for (const loc of l.locations) {
    const c = countryOf(loc);
    if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [c, n] of counts) if (best == null || n > (counts.get(best) ?? 0)) best = c;
  return best ?? profile.workAuth.primary;
}

/**
 * Countries the user can take a job in: the home country, countries they are authorised to work in or are a citizen
 * of, and countries their lane locations name. Empty when nothing is known (then every place is allowed).
 */
const ALLOWED_CACHE = new WeakMap<object, Set<string>>();

export function allowedCountries(profile: Pick<MatchProfile, "location" | "lanes" | "workAuth">): Set<string> {
  const hit = ALLOWED_CACHE.get(profile);
  if (hit) return hit;
  const out = allowedCountriesUncached(profile);
  ALLOWED_CACHE.set(profile, out);
  return out;
}

function allowedCountriesUncached(profile: Pick<MatchProfile, "location" | "lanes" | "workAuth">): Set<string> {
  const out = new Set<string>();
  const home = homeCountryOf(profile);
  if (home) out.add(home);
  for (const [c, a] of Object.entries(profile.workAuth.countries)) if (a.authorized === true || a.citizen === true || a.permanentResident === true) out.add(c);
  for (const l of profile.lanes) for (const loc of l.locations) for (const c of parseLocation(loc).countries) out.add(c);
  return out;
}

// ---- career points ----------------------------------------------------------------------------------------------------

export type EvidencePoint = {
  id: string;
  kind: string;
  title: string;
  org: string | null;
  startDate: string | null;
  endDate: string | null;
  text: string;
  /** Canonical keys. */
  skills: string[];
  scope: Record<string, unknown>;
  metrics: Record<string, unknown>;
  embedding: number[] | null;
};

export type MatchProfile = {
  userId: string;
  location: string | null;
  workAuth: WorkAuth;
  /** Enabled lanes only. */
  lanes: Array<LaneLike & { id: string; name: string; minFit: number }>;
  /** Years of paid experience from role points; null when there are no career points at all. */
  experienceYears: number | null;
  points: EvidencePoint[];
  /** The resume text, searched by words for licences and certifications the career points missed. Null when none. */
  resumeText?: string | null;
  /** Companies the person never wants (keys from `companyKey`); they never reach the shortlist. */
  skipCompanies?: ReadonlySet<string>;
};

/** `YYYY` or `YYYY-MM` to a fractional year. `end` of null means "now". */
export function dateToYear(d: string | null, now: Date): number | null {
  if (d == null || d === "") return null;
  const m = /^(\d{4})(?:-(\d{1,2}))?/.exec(d.trim());
  if (!m) return /present|current|now/i.test(d) ? now.getUTCFullYear() + now.getUTCMonth() / 12 : null;
  return Number(m[1]) + (m[2] ? (Number(m[2]) - 1) / 12 : 0);
}

/** `[start, end]` in fractional years, or null when the point has no usable start. A missing end means still going. */
export function pointInterval(p: Pick<EvidencePoint, "startDate" | "endDate">, now: Date): [number, number] | null {
  const nowYear = now.getUTCFullYear() + now.getUTCMonth() / 12;
  const start = dateToYear(p.startDate, now);
  const rawEnd = dateToYear(p.endDate, now);
  if (start == null && rawEnd == null) return null;
  const s = start ?? (rawEnd as number);
  // A year-only end date means the end of that year.
  const e = rawEnd == null ? nowYear : (p.endDate && /^\d{4}$/.test(p.endDate.trim()) ? rawEnd + 1 : rawEnd + 1 / 12);
  return [s, Math.min(Math.max(e, s), nowYear)];
}

/** Total length of the union of intervals, in years. Overlapping jobs are counted once. */
export function unionYears(intervals: Array<[number, number]>): number {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  let total = 0;
  let curStart = NaN;
  let curEnd = NaN;
  for (const [s, e] of sorted) {
    if (Number.isNaN(curStart)) { curStart = s; curEnd = e; continue; }
    if (s <= curEnd) curEnd = Math.max(curEnd, e);
    else { total += curEnd - curStart; curStart = s; curEnd = e; }
  }
  if (!Number.isNaN(curStart)) total += curEnd - curStart;
  return total;
}

export function experienceYearsOf(points: readonly EvidencePoint[], now: Date): number | null {
  if (points.length === 0) return null;
  const roles = points.filter((p) => p.kind === "role").map((p) => pointInterval(p, now)).filter((i): i is [number, number] => i !== null);
  return Math.round(unionYears(roles) * 10) / 10;
}

/** Loads one user's profile facts the matcher needs: work authorisation, enabled lanes, career points with embeddings. */
export async function loadMatchProfile(db: Db, userId: string, now: Date, skills: SkillMap = DEFAULT_SKILL_MAP): Promise<MatchProfile> {
  const [profile] = await db.select().from(profiles).where(eq(profiles.userId, userId));
  const laneRows = await db.select().from(lanes).where(and(eq(lanes.userId, userId), eq(lanes.enabled, true))).orderBy(asc(lanes.createdAt));
  const pointRows = await db
    .select({ p: careerPoints, embedding: careerPointEmbeddings.embedding })
    .from(careerPoints)
    .leftJoin(careerPointEmbeddings, eq(careerPointEmbeddings.careerPointId, careerPoints.id))
    .where(eq(careerPoints.userId, userId));
  const points: EvidencePoint[] = pointRows.map(({ p, embedding }) => ({
    id: p.id, kind: p.kind, title: p.title, org: p.org, startDate: p.startDate, endDate: p.endDate, text: p.text,
    skills: canonicalSkills(p.skills, skills), scope: p.scope, metrics: p.metrics, embedding: embedding ?? null,
  }));
  return {
    userId,
    location: profile?.location ?? null,
    workAuth: parseWorkAuth(profile?.workAuth, profile?.location),
    lanes: laneRows.map((l) => ({ id: l.id, name: l.name, titles: l.titles, locations: l.locations, remote: l.remote, minFit: l.minFit, enabled: true })),
    experienceYears: experienceYearsOf(points, now),
    resumeText: profile?.resumeText ?? null,
    skipCompanies: new Set(readSkipCompanies(profile?.preferences).map(companyKey)),
    points,
  };
}

// ---- profile embedding ------------------------------------------------------------------------------------------------

/** Unit-length mean of vectors; null when there are none. */
export function meanVector(vectors: readonly number[][]): number[] | null {
  const first = vectors[0];
  if (!first) return null;
  const sum = new Array<number>(first.length).fill(0);
  for (const v of vectors) for (let i = 0; i < sum.length; i++) sum[i]! += v[i] ?? 0;
  const norm = Math.hypot(...sum);
  return norm === 0 ? null : sum.map((x) => x / norm);
}

// ---- the rank-stage profile vector (the recent-weighted second vector) ------------------------------------------------

/** Recency decay of the rank-stage vector: a point's weight halves every this many years. Sharper than graph's profile vector (4). */
export const RECENT_HALF_LIFE_YEARS = 2;
/** What an undated point counts as in the rank-stage vector: newer than ancient, well behind a current role. */
export const RECENT_UNDATED_WEIGHT = 0.25;
/** Floor for very old points, so nothing quite counts as nothing. */
export const RECENT_MIN_RECENCY = 0.05;
/** At full lane-title overlap a point's weight gains this multiplier on top of its recency; 0 turns the lane tilt off. */
export const RECENT_LANE_BOOST = 1.5;

/**
 * Recency part of the rank-stage weight: halves every `halfLifeYears` since the point's end (ongoing points have none),
 * floored so a long-ago point never weighs nothing. Undated points sit at `RECENT_UNDATED_WEIGHT`.
 */
export function recentRecency(p: Pick<EvidencePoint, "startDate" | "endDate">, now: Date, halfLifeYears = RECENT_HALF_LIFE_YEARS): number {
  const nowYear = now.getUTCFullYear() + now.getUTCMonth() / 12;
  const end = p.endDate ? dateToYear(p.endDate, now) : (p.startDate ? nowYear : null);
  if (end == null) return RECENT_UNDATED_WEIGHT;
  const yearsAgo = Math.max(0, nowYear - end);
  return Math.max(RECENT_MIN_RECENCY, 0.5 ** (yearsAgo / halfLifeYears));
}

/**
 * Lane tilt of the rank-stage vector: how much of a lane title's significant words the point's own words cover, as a
 * multiplier between 1 (no overlap) and 1 + RECENT_LANE_BOOST. A point's words are its title words plus the words of its
 * canonical skills.
 */
export function laneRelevance(
  p: Pick<EvidencePoint, "title" | "skills">,
  lanes: ReadonlyArray<Pick<LaneLike, "titles">>,
  skills: SkillMap = DEFAULT_SKILL_MAP,
  boost: number = RECENT_LANE_BOOST,
): number {
  if (lanes.length === 0) return 1;
  const words = new Set<string>(significantTitleWords(p.title));
  for (const s of canonicalSkills(p.skills, skills)) for (const w of normalizeTitle(s).split(" ")) if (w) words.add(w);
  let best = 0;
  for (const lane of lanes) for (const t of lane.titles) {
    const laneWords = significantTitleWords(t);
    if (laneWords.length === 0) continue;
    best = Math.max(best, laneWords.filter((w) => words.has(w)).length / laneWords.length);
  }
  return 1 + boost * Math.min(1, best);
}

/**
 * The vector the shortlist ranks with (the two-vector pattern): a weighted mean of the career-point embeddings where the
 * weight is recency (steep decay) times lane relevance, so it tracks what the person does now and what their enabled
 * lanes name — not their career average, which graph's `profileEmbedding` keeps for the detailed fit and its similarity.
 * Null when no point has an embedding or every weight is zero.
 */
export function recentProfileVector(
  points: readonly EvidencePoint[],
  lanes: ReadonlyArray<Pick<LaneLike, "titles">>,
  now: Date,
  skills: SkillMap = DEFAULT_SKILL_MAP,
): number[] | null {
  const weighted = points
    .filter((p) => p.embedding != null)
    .map((p) => ({ w: recentRecency(p, now) * laneRelevance(p, lanes, skills), v: p.embedding! }));
  if (weighted.length === 0) return null;
  const total = weighted.reduce((s, x) => s + x.w, 0);
  if (!(total > 0)) return null;
  const dims = weighted[0]!.v.length;
  const mean = new Array<number>(dims).fill(0);
  for (const { w, v } of weighted) for (let i = 0; i < dims; i++) mean[i]! += (v[i] ?? 0) * (w / total);
  const norm = Math.hypot(...mean);
  if (norm === 0) return null;
  return mean.map((x) => x / norm);
}
