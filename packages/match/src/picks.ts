import { eq, profiles, sql, type Db } from "@norinote/db";
import { familyRelation } from "./alignment.js";
import { titleMatches, type LaneLike } from "./lanes.js";
import { adjacentTitles, roleFamilyOf } from "./roles.js";

/**
 * Best Picks: every suitable job Nori scored for a person, best first (docs/matching.md, "Best Picks").
 *
 * The matching run that decides what Nori may send saves at most SHORTLIST_SIZE rows. After it, a wide pass
 * (`saveWidePicks` in shortlist.ts) scores the rest of the last 7 days: jobs whose title is one of the person's roles, and
 * closely related ones when their own roles give few. Same hard rules, same minimum fit. Its rows carry `flags.wide`
 * and are read by the two job lists only (`isCoreRowSql` keeps them out of everything else).
 */

/** Best Picks adds related roles only while the person's own roles give fewer than this. */
export const PICKS_TARGET = 20;
/** The most wide rows kept per person. */
export const WIDE_LIMIT = 300;
/** The most jobs the wide pass scores per run, newest first, and how many at a time. */
export const WIDE_SCAN = 1500;
export const WIDE_CHUNK = 150;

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

// ---- when Nori last looked ----------------------------------------------------------------------------------------------

/** `preferences.matching`: the last time Nori compared this person with jobs, and how many it scored in the last full run. */
export type MatchingRun = { at: string; checked: number };

/** A run for new jobs updates the time at most this often. */
const TOUCH_EVERY_MS = 5 * 60_000;

/** Records a matching run. Without `checked` (a run over new jobs only) the time moves and the count stays. */
export async function recordMatchingRun(db: Db, userId: string, now: Date, checked?: number): Promise<void> {
  const at = now.toISOString();
  const old = sql`${profiles.preferences} -> 'matching'`;
  const value = checked === undefined
    ? sql`jsonb_build_object('checked', coalesce(${old} -> 'checked', '0'::jsonb), 'at', ${at}::text)`
    : sql`jsonb_build_object('checked', ${checked}::int, 'at', ${at}::text)`;
  await db.update(profiles).set({ preferences: sql`jsonb_set(coalesce(${profiles.preferences}, '{}'::jsonb), '{matching}', ${value}, true)` })
    .where(checked === undefined
      ? sql`${profiles.userId} = ${userId} AND coalesce(${old} ->> 'at', '') < ${new Date(now.getTime() - TOUCH_EVERY_MS).toISOString()}`
      : eq(profiles.userId, userId));
}

export function readMatchingRun(preferences: unknown): MatchingRun | null {
  const m = (preferences as { matching?: Partial<MatchingRun> } | null | undefined)?.matching;
  return m && typeof m.at === "string" && !Number.isNaN(Date.parse(m.at)) ? { at: m.at, checked: Number(m.checked) || 0 } : null;
}
