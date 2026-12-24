import type { JobSpec, StatedWorkplace } from "@norinote/shared";
import { familyRelation, familyYears, seniorityFit, statedYearsMin } from "./alignment.js";
import { checkGates, jobPlace } from "./gates.js";
import { seniorityFromTitle } from "./heuristic-spec.js";
import { directTitleMatch, locationFits, titleMatches, type JobLike, type LaneLike } from "./lanes.js";
import { allowedCountries, normalizeCountry, type MatchProfile } from "./profile.js";
import { adjacentTitles, roleFamilyOf } from "./roles.js";
import { bestRelation, canonicalSkill, skillDisplayName } from "./skills.js";
import { workModeExclusion } from "./work-mode.js";

/**
 * Best Picks: a short list of the person's jobs, narrowed with facts already stored once per job (docs/matching.md,
 * "Best Picks"). Everything here is a cheap comparison: no model call, no detailed score, nothing written. The detailed
 * score is for a job someone opens, and for the matching run that decides what Nori may send.
 */

/** The most jobs on the list. */
export const PICKS_LIMIT = 50;
/** Closely related roles are added only while the person's own roles give fewer than this. */
export const PICKS_TARGET = 20;
/** The most jobs of one employer, so one hospital or agency does not fill the list. */
export const PICKS_PER_COMPANY = 3;

/** Short forms postings use for a whole title. Used to find jobs only: scoring does not read them. */
const SHORT_FORMS: ReadonlyArray<readonly [string, string]> = [
  ["registered nurse", "RN"], ["licensed practical nurse", "LPN"], ["licensed vocational nurse", "LVN"],
  ["certified nursing assistant", "CNA"], ["certified nurse assistant", "CNA"], ["sales development representative", "SDR"],
  ["business development representative", "BDR"], ["customer success manager", "CSM"], ["human resources", "HR"],
];

/** Employers use these words for the same engineering job. */
const AI_WORDS = ["AI", "Machine Learning", "LLM"] as const;
const AI_ROLE = /\b(?:(?:ai|ml|llm|gen ?ai|artificial intelligence|machine learning|generative ai)(?:\s*[/&,]\s*|\s+and\s+|\s+))+(?=(?:research |software |platform |applied )?(?:engineer|developer|intern|researcher)\b)/i;

/**
 * The titles, plus the other names employers give the same job: the usual short form ("Registered Nurse" also as "RN"),
 * and AI, machine learning and LLM engineers for one another.
 */
export function titleVariants(titles: readonly string[]): string[] {
  const out = new Map<string, string>();
  const add = (title: string) => { const key = title.toLowerCase().trim(); if (key && !out.has(key)) out.set(key, title.trim()); };
  for (const title of titles) {
    add(title);
    if (AI_ROLE.test(title)) for (const word of AI_WORDS) add(title.replace(AI_ROLE, `${word} `));
    for (const [phrase, short] of SHORT_FORMS) {
      add(title.replace(new RegExp(`\\b${phrase}\\b`, "i"), short));
      add(title.replace(new RegExp(`\\b${short}\\b`, "i"), phrase));
    }
  }
  return [...out.values()];
}

/** The same lanes with every spelling of their titles (`related`: the titles next to them instead). */
export function pickLanes<L extends LaneLike>(lanes: readonly L[], related = false): L[] {
  return lanes.map((l) => ({ ...l, titles: titleVariants(related ? l.titles.flatMap(adjacentTitles) : l.titles) })).filter((l) => l.titles.length > 0);
}

export type PickKind = "role" | "related";

/** The licence a nursing title names. A nurse is not offered work that needs another one. */
const LICENCES: ReadonlyArray<readonly [string, RegExp]> = [
  ["advanced", /\b(?:nurse practitioners?|n\.?p|pmhnp|fnp|aprn|crna|nurse anesthetists?|nurse midwife|midwife)\b/i],
  ["registered", /\b(?:registered nurses?|r\.?n)\b/i],
  ["practical", /\b(?:licensed (?:practical|vocational) nurses?|lpns?|lvns?)\b/i],
  ["assistant", /\b(?:c\.?n\.?a|nurs(?:ing|e) (?:assistant|aide)s?|home health aide|hha)\b/i],
];
const licencesOf = (title: string) => LICENCES.filter(([, pattern]) => pattern.test(title)).map(([name]) => name);

/** How close two kinds of job must be to count as related (`familyRelation`: 0.9 the same kind, 0.25 another field). */
const RELATED_FAMILY = 0.7;
/** In health care only the same specialty: a receptionist or a lab technician is not a related role for a nurse. */
const RELATED_HEALTH = 0.9;

/** How close a related job is to the person's roles, 0 to 1 (`familyRelation`). Same kind of work first. */
export const closenessOf = (titles: readonly string[], jobTitle: string): number => {
  const job = roleFamilyOf(jobTitle);
  return Math.max(0, ...titles.map((t) => familyRelation(roleFamilyOf(t), job) ?? 0));
};

/**
 * Is this job one of the person's roles, closely related to one, or neither? By title only. Related: a neighbouring title
 * (`adjacentTitles`) or the same kind of work under another name.
 */
export function pickKindOf(titles: readonly string[], jobTitle: string): PickKind | null {
  if (titleVariants(titles).some((t) => titleMatches(t, jobTitle))) return "role";
  const needed = licencesOf(jobTitle);
  const held = titles.flatMap(licencesOf);
  if (needed.length && held.length && !needed.some((l) => held.includes(l))) return null;
  if (titleVariants(titles.flatMap(adjacentTitles)).some((t) => titleMatches(t, jobTitle))) return "related";
  return closenessOf(titles, jobTitle) >= (roleFamilyOf(jobTitle).family === "healthcare" ? RELATED_HEALTH : RELATED_FAMILY) ? "related" : null;
}

// ---- one job against one person ------------------------------------------------------------------------------------------

export type PickLabel = "strong" | "good";
/** Why a job is on the list, in words. `closeness` (0 to 1) orders the list and is never shown. */
export type PickVerdict = { label: PickLabel; closeness: number; reasons: string[] };

/** What the checks read about a job. `spec` is null while Nori has not read the posting; `workplace` is what the employer states in its own field. */
export type PickJob = JobLike & { payDisclosed?: boolean; payMaxUsd?: number | null; ageHours: number; spec: JobSpec | null; workplace?: StatedWorkplace | null };
/** What the checks read about a person. `skills`: canonical names from their career points (`userSkillSet`). */
export type PickPerson = { profile: MatchProfile; skills: ReadonlySet<string>; now: Date };

/** Every posting asks for these; sharing them says nothing about a match, so they are neither counted nor named. */
const GENERIC_SKILL = /^(?:(?:strong |excellent |effective |verbal |written |oral )*(?:communication|interpersonal|organi[sz]ation(?:al)?|leadership|teamwork|collaboration|problem[- ]solving|analytical|critical thinking|time management|attention to detail|customer service|multitasking|multi-tasking|adaptability|presentation)(?: skills?)?|english|microsoft (?:office|word|outlook)|ms office|word|outlook|driver'?s licen[cs]e|computer skills|nursing|accounting|software engineering|software development|engineering|programming|coding)$/i;

/** The names one listed skill goes by: "Basic Life Support (BLS)" is also "Basic Life Support" and "BLS". */
function skillNames(name: string): string[] {
  const inside = name.match(/\(([^)]+)\)/)?.[1];
  return [...new Set([name, name.replace(/\s*\([^)]*\)\s*/g, " "), inside ?? ""].map((n) => n.trim()).filter(Boolean))];
}

const NOT_READ: JobSpec = {
  pay: null, mustHaves: [], niceToHaves: [], skills: [], seniority: "unknown", roleFamily: "", yearsMin: null,
  location: { remote: "unknown", countries: [], cities: [] }, citizenshipRequired: false, citizenshipScope: "citizen",
  clearanceRequired: false, sponsorship: "unknown", responsibilities: [],
};

const listed = (names: string[]) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const wholeYears = (years: number) => `${years} year${years === 1 ? "" : "s"}`;

/** The person's own place this job is in: one they chose, or their home when they chose none. */
function placeOf(profile: MatchProfile, job: PickJob): string | null {
  const chosen = profile.lanes.flatMap((l) => l.locations);
  const places = chosen.length ? chosen : profile.location ? [profile.location] : [];
  return places.find((place) => inPlace(place, job)) ?? null;
}

const inPlace = (place: string, job: PickJob) => locationFits({ titles: [], locations: [place], remote: false }, { location: job.location, remote: false });

/** The US state in "Dallas, TX", when the job is in it too. */
function stateOf(profile: MatchProfile, job: PickJob): string | null {
  const state = profile.location?.match(/,\s*([A-Z]{2})\b/)?.[1];
  return state && inPlace(state, job) ? state : null;
}

/** The title itself names this role, not only a team or a project after it. */
const namesRole = (titles: readonly string[], jobTitle: string) => titleVariants(titles).some((t) => directTitleMatch(t, jobTitle));

/**
 * Does this job belong on the person's short list, and why? Null when a hard rule excludes it (work authorization,
 * citizenship, clearance, pay floor, years, place, work mode), when it is above their level, or when nothing they have done
 * connects to it. A fact the posting or the profile does not state never excludes a job: it only adds no reason.
 */
export function judgePick(posting: PickJob, kind: PickKind, person: PickPerson): PickVerdict | null {
  const { profile, now } = person;
  // The workplace the employer states wins over the feed's flag and over what the reading made of the text.
  const stated = posting.workplace;
  const job = stated ? { ...posting, remote: stated === "remote" } : posting;
  const read = job.spec ?? NOT_READ;
  const spec = stated ? { ...read, location: { ...read.location, remote: stated } } : read;
  if (!checkGates(spec, profile, job, { now }).ok) return null;
  // "Tirana" alone does not say its country; the stored facts do.
  const countries = spec.location.countries.map(normalizeCountry);
  const allowed = allowedCountries(profile);
  if (countries.length && allowed.size && !jobPlace(spec, job).countries.length && !countries.some((c) => allowed.has(c))) return null;
  if (workModeExclusion(profile, job, job.spec || stated ? spec.location.remote : undefined)) return null;

  // Level: the posting's stated years, or its title, against the years in this kind of work.
  const years = familyYears(profile.points, job.title, now) ?? profile.experienceYears ?? null;
  const level = seniorityFit(job.title, spec, years);
  const asked = statedYearsMin(spec);
  const titled = !!seniorityFromTitle(job.title);
  // Without years or a level in the title, the stored level is only a reading of the text: it moves a job down, never out.
  if (level.direction === "above" && level.score < 0.7 && (titled || asked)) return null;
  const levelStated = titled || !!asked || spec.seniority !== "unknown";

  // Skills: a required one counts double. A close relative counts in part and is never named as a reason.
  const have = [...person.skills];
  const shared: { key: string; name: string; required: boolean }[] = [];
  let total = 0;
  let covered = 0;
  for (const skill of spec.skills) {
    if (GENERIC_SKILL.test(skill.name.trim())) continue;
    const keys = skillNames(skill.name).map((n) => canonicalSkill(n));
    const weight = skill.required ? 1 : 0.5;
    const at = keys.findIndex((k) => person.skills.has(k));
    const exact = keys[at];
    total += weight;
    covered += weight * (exact ? 1 : Math.max(0, ...keys.map((k) => bestRelation(k, have))));
    if (!exact || shared.some((s) => s.key === exact)) continue;
    // A skill without a name of its own on our list keeps the posting's spelling ("BLS", "GAAP").
    const known = skillDisplayName(exact);
    shared.push({ key: exact, name: known === exact ? skillNames(skill.name)[at]! : known, required: skill.required });
  }
  const coverage = total ? covered / total : null;
  shared.sort((a, b) => Number(b.required) - Number(a.required));

  const pastRole = profile.points.find((p) => p.kind === "role" && namesRole([p.title], job.title));
  const direct = namesRole(profile.lanes.flatMap((l) => l.titles), job.title);
  const place = placeOf(profile, job);
  const state = place ? null : stateOf(profile, job);
  const remote = job.remote && (profile.remotePreference === "only" || profile.lanes.some((l) => l.remote));

  // Something they have done must connect to the job. Someone who has only chosen a role so far has nothing to compare yet.
  const known = profile.points.length > 0;
  if (kind === "related" ? shared.length < 2 || coverage! < 0.4 : known && !pastRole && coverage !== null && coverage < 0.15) return null;

  const reasons = [
    shared.length ? `You have ${listed(shared.slice(0, 3).map((s) => s.name))}` : null,
    pastRole ? `Like your work as ${pastRole.title}` : null,
    years == null || !levelStated || level.direction ? null
      : asked && years >= asked ? `Asks for ${wholeYears(asked)}, you have about ${wholeYears(Math.floor(years))}` : "Your level",
    place ? `Fits your place: ${place}` : state ? `In your state: ${state}` : remote ? "Remote" : null,
  ].filter((r) => r !== null);

  const closeness = 0.4 * (coverage ?? 0.35) + 0.15 * level.score + 0.1 * (pastRole ? 1 : 0) + 0.1 * (direct ? 1 : 0)
    + 0.15 * (place ? 1 : remote || state ? 0.7 : 0) + 0.1 * Math.max(0, 1 - job.ageHours / 168);
  // Postings list many skills: three shared ones covering a third, or two covering half, is a close match.
  const strong = kind === "role" && direct && !!job.spec && !level.direction && years != null
    && ((shared.length >= 3 && coverage! >= 0.3) || (shared.length >= 2 && coverage! >= 0.5));
  // Two or three reasons are enough to read; a role they only asked for says so.
  // The past role gives way first: the job's title already says it.
  if (reasons.length > 3 && pastRole) reasons.splice(1, 1);
  return { label: strong ? "strong" : "good", closeness, reasons: reasons.length ? reasons.slice(0, 3) : [kind === "role" ? "A role you chose" : "Close to a role you chose"] };
}
