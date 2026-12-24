import { and, applications, companies, desc, eq, freshJobSql, inArray, isNull, jobs, profiles, shortlist, sql, type Db } from "@norinote/db";
import {
  PICKS_TARGET, closenessOf, engineJobSql, loadMatchProfile, loadTemporaryLane, notDismissedRoleSql, pickKindOf, previewMatches, readMatchingRun, type PickKind, type ShortlistRow,
} from "@norinote/match";
import { companyKey, isSkippedCompany, readSkipCompanies } from "@norinote/shared";
import type { SQL } from "drizzle-orm";

/** A job the person skipped before Nori scored it. Its row needs a number, which is never shown as a score. */
export const UNSCORED_DISMISSAL = "Skipped before scoring";
/** Rows waiting for the next matching run after the person's facts changed: their score is out of date. */
const OUT_OF_DATE = ["Refreshing evidence", "Awaiting a fresh match with verified facts", UNSCORED_DISMISSAL];
/** The most scored rows one list reads. */
const MAX_ROWS = 1000;

/** Where the person's roles come from: their own choice, the latest role on their résumé, or nowhere yet. */
export type RolesFrom = "chosen" | "resume" | "none";
export type SearchLane = { titles: string[]; locations: string[]; remote: boolean };

/** The roles and places Nori searches for this person. Without a role of their own, their latest role stands in. */
export async function searchLanesOf(db: Db, userId: string, now: Date): Promise<{ from: RolesFrom; lanes: SearchLane[] }> {
  const { lanes } = await loadMatchProfile(db, userId, now);
  if (lanes.length) return { from: "chosen", lanes };
  const temporary = await loadTemporaryLane(db, userId, now);
  return temporary ? { from: "resume", lanes: [temporary] } : { from: "none", lanes: [] };
}

/** One role at one employer: every posting of it that passed, best first. */
export type Pick = { kind: PickKind; ids: string[]; fit: number };
export type BestPicks = {
  picks: Pick[];
  /** The place each posting names. */
  places: Map<string, string | null>;
  /** Scores that are not stored yet (a new person, before the first matching run). */
  unsaved: Map<string, ShortlistRow>;
};

/**
 * The person's Best Picks: open jobs of the last 7 days that passed the hard rules and reached their minimum fit, best
 * first. Every one has a score; nothing is added to fill the page. While their own roles give fewer than `PICKS_TARGET`,
 * closely related roles that reached the same bar follow, marked `related`. A job in another field is left out even when it
 * scored well.
 */
export async function bestPicks(db: Db, userId: string, now: Date, engineAts?: readonly string[] | null): Promise<BestPicks> {
  const empty: BestPicks = { picks: [], places: new Map(), unsaved: new Map() };
  const { lanes } = await searchLanesOf(db, userId, now);
  if (!lanes.length) return empty;
  const titles = lanes.flatMap((l) => l.titles);
  const [profile] = await db.select({ preferences: profiles.preferences }).from(profiles).where(eq(profiles.userId, userId)).limit(1);
  const skip = new Set(readSkipCompanies(profile?.preferences).map(companyKey));
  const open = and(isNull(jobs.closedAt), eq(companies.blocked, false), freshJobSql(now), engineJobSql(engineAts), isNull(applications.id),
    notDismissedRoleSql(userId, { matchDescription: true }));
  const read = (where: SQL | undefined) => db.select({
    id: jobs.id, title: jobs.title, location: jobs.location, companyId: jobs.companyId, company: companies.name, fit: shortlist.fit,
  }).from(jobs).innerJoin(companies, eq(companies.id, jobs.companyId))
    .leftJoin(shortlist, and(eq(shortlist.jobId, jobs.id), eq(shortlist.userId, userId)))
    .leftJoin(applications, and(eq(applications.jobId, jobs.id), eq(applications.userId, userId)))
    .where(and(open, where))
    .orderBy(desc(shortlist.fit), desc(sql`coalesce(${jobs.postedAt}, ${jobs.firstSeenAt})`), jobs.id).limit(MAX_ROWS);

  let rows = await read(and(eq(shortlist.status, "new"), inArray(shortlist.lane, ["auto", "review"]),
    sql`coalesce(${shortlist.laneReason}, '') NOT IN (${sql.join(OUT_OF_DATE.map((r) => sql`${r}`), sql`, `)})`));
  let unsaved = empty.unsaved;
  if (!rows.length) {
    // Before the first matching run: score a few now, with the same rules, and save nothing.
    unsaved = new Map((await previewMatches(db, userId, now, engineJobSql(engineAts))).map((m) => [m.jobId, m]));
    if (!unsaved.size) return empty;
    rows = (await read(and(isNull(shortlist.id), inArray(jobs.id, [...unsaved.keys()])))).map((r) => ({ ...r, fit: unsaved.get(r.id)!.fit }))
      .sort((a, b) => b.fit - a.fit);
  }

  const groups = new Map<string, Pick & { closeness: number }>();
  const places: BestPicks["places"] = new Map();
  for (const row of rows) {
    if (isSkippedCompany(skip, row.company)) continue;
    const kind = pickKindOf(titles, row.title);
    if (!kind) continue;
    places.set(row.id, row.location);
    const key = `${row.companyId}|${row.title.trim().toLowerCase()}`;
    const group = groups.get(key);
    if (group) group.ids.push(row.id);
    else groups.set(key, { kind, ids: [row.id], fit: row.fit ?? 0, closeness: kind === "related" ? closenessOf(titles, row.title) : 1 });
  }
  const all = [...groups.values()];
  const own = all.filter((p) => p.kind === "role");
  // The same kind of work under another name before a neighbouring field; each already best first.
  const related = all.filter((p) => p.kind === "related").sort((a, b) => Number(b.closeness >= 0.9) - Number(a.closeness >= 0.9) || b.fit - a.fit);
  return { picks: [...own, ...related.slice(0, Math.max(0, PICKS_TARGET - own.length))], places, unsaved };
}

/** What Best Picks says about itself: how many, how many of them are related roles, and when Nori last looked. */
export async function picksStatus(db: Db, userId: string, now: Date, engineAts?: readonly string[] | null) {
  const [{ from, lanes }, { picks }, [profile]] = await Promise.all([
    searchLanesOf(db, userId, now), bestPicks(db, userId, now, engineAts),
    db.select({ preferences: profiles.preferences }).from(profiles).where(eq(profiles.userId, userId)).limit(1),
  ]);
  const run = readMatchingRun(profile?.preferences);
  const related = picks.filter((p) => p.kind === "related").length;
  return { total: picks.length, own: picks.length - related, related, lookedAt: run?.at ?? null, checked: run?.checked ?? null, rolesFrom: from, roles: [...new Set(lanes.flatMap((l) => l.titles))] };
}

// ---- the person's search, as All Jobs opens ------------------------------------------------------------------------------

/** How a list of places says "remote jobs". */
export const REMOTE_PLACE = "Remote";

export type SearchPreferences = {
  from: RolesFrom;
  roles: string[];
  /** Empty: anywhere. */
  places: string[];
};

const unique = (values: readonly string[]) => [...new Map(values.map((v) => v.trim()).filter(Boolean).map((v) => [v.toLowerCase(), v])).values()];

/** The roles and places All Jobs opens on. A role without places means anywhere; "remote only" and "no remote" are kept. */
export async function searchPreferences(db: Db, userId: string, now: Date): Promise<SearchPreferences> {
  const [{ from, lanes }, [profile]] = await Promise.all([
    searchLanesOf(db, userId, now), db.select({ preferences: profiles.preferences }).from(profiles).where(eq(profiles.userId, userId)).limit(1),
  ]);
  const remote = profile?.preferences.remote;
  const places = remote === "only" ? [REMOTE_PLACE]
    : lanes.some((l) => !l.locations.length) ? []
    : unique([...lanes.flatMap((l) => l.locations), ...(remote !== "no" && lanes.some((l) => l.remote) ? [REMOTE_PLACE] : [])]);
  return { from, roles: unique(lanes.flatMap((l) => l.titles)), places };
}
