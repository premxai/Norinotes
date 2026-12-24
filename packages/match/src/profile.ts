import { skillPeriod, type SkillPeriod } from "@norinote/shared";
import { and, asc, approvedEvidence, evidenceState, eq, lanes, profiles, type Db } from "@norinote/db";
import { companyKey, readMatchingPreferences, normalizeCountry, parseWorkAuthMap, readSkipCompanies, type CountryAuth } from "@norinote/shared";
import { canonicalSkills, type SkillMap, DEFAULT_SKILL_MAP } from "./skills.js";
import type { LaneLike } from "./lanes.js";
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
  revision?: number;
  claimId?: string | null;
  source?: string;
  periods?: Record<string, SkillPeriod>;
  quote?: string | null;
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
  evidenceVersion?: number;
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
  /** Explicit profile restriction, independent of what the lanes allow. */
  remotePreference?: "only" | "no";
  salaryFloorUsd?: number | null;
  rejectionCooldownDays?: number;
  /** Explicit exclusions and active employers, normalized with companyKey. */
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
  const state = await evidenceState(db, userId);
  const pointRows = await approvedEvidence(db, userId);
  const points: EvidencePoint[] = pointRows.map(({ p, embedding }) => ({
    id: p.id, kind: p.kind, title: p.title, org: p.org, startDate: p.startDate, endDate: p.endDate, text: p.text,
    revision: p.revision, claimId: p.claimId ?? p.id, source: p.source, quote: p.sourceQuote,
    periods: Object.fromEntries(p.skills.flatMap((name) => {
      const period = skillPeriod(p, name);
      return period ? [[canonicalSkills([name], skills)[0]!, period]] : [];
    })),
    skills: canonicalSkills(p.skills, skills), scope: p.scope, metrics: p.metrics, embedding: embedding ?? null,
  }));
  const remote = profile?.preferences.remote;
  const skipCompanies = new Set(readSkipCompanies(profile?.preferences).map(companyKey));
  for (const { p } of pointRows) {
    if (p.kind === "role" && p.endDate === null && companyKey(p.org)) skipCompanies.add(companyKey(p.org));
  }
  return {
    ...readMatchingPreferences(profile?.preferences ?? {}),
    userId,
    remotePreference: remote === "only" || remote === "no" ? remote : undefined,
    location: profile?.location ?? null,
    workAuth: parseWorkAuth(profile?.workAuth, profile?.location),
    lanes: laneRows.map((l) => ({ id: l.id, name: l.name, titles: l.titles, locations: l.locations, remote: l.remote, minFit: l.minFit, enabled: true })),
    experienceYears: experienceYearsOf(points, now),
    evidenceVersion: state.version,
    // A replacement restarts refinement, but raw text can still contradict a carried-over correction.
    resumeText: state.corrected || pointRows.some(({ supports }) => supports.some((p) => p.source === "resume" && p.revision > 1))
      ? null : profile?.resumeText ?? null,
    skipCompanies,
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
