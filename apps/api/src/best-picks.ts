import { and, applications, companies, desc, eq, freshJobSql, inArray, isNull, jobs, jobSpecs, profiles, shortlist, sql, type Db } from "@norinote/db";
import {
  PICKS_LIMIT, PICKS_PER_COMPANY, PICKS_TARGET, SPEC_VERSION, engineJobSql, inlineLanesFitSql, judgePick, loadMatchProfile, loadTemporaryLane,
  locationFits, matchingLanes, notDismissedRoleSql, pickKindOf, pickLanes, previewTitleFilter, userSkillSet, type MatchProfile, type PickKind, type PickLabel,
} from "@norinote/match";
import { companyKey, isSkippedCompany, STATED_FACTS_PATTERN, statedWorkplace, type JobSpec } from "@norinote/shared";

/** A job the person skipped before Nori scored it. Its row needs a number, which is never shown as a score. */
export const UNSCORED_DISMISSAL = "Skipped before scoring";
/** Rows waiting for the next matching run after the person's facts changed: their score is out of date. */
const OUT_OF_DATE = new Set(["Refreshing evidence", "Awaiting a fresh match with verified facts", UNSCORED_DISMISSAL]);
/** A detailed score that makes a job a strong match. */
const STRONG_FIT = 0.75;
/** The most jobs found by title, newest first, and the most whose stored facts are read (near home first). */
const MAX_TITLES = 6000;
const MAX_READ = 600;
/** How long one person's list is reused. What they skip, apply to or change shows at once. */
const REUSE_MS = 5 * 60_000;
const REUSE_PEOPLE = 500;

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

/** One role at one employer, with every posting of it that fits. */
export type Pick = { kind: PickKind; label: PickLabel; reasons: string[]; ids: string[]; places: string[] };
/** `employer`: the company by name, since one can have several job boards. */
type Ranked = Pick & { employer: string; closeness: number };
type Computed = { key: string; at: Date; checked: number; ranked: Ranked[] };

const reused = new WeakMap<Db, Map<string, Computed>>();

/** Everything about the person the list depends on: a change makes a new list. */
const keyOf = (p: MatchProfile, engineAts?: readonly string[] | null) => JSON.stringify([
  p.evidenceVersion, p.points.map((x) => x.id), p.lanes.map((l) => [l.titles, l.locations, l.remote]), p.location, p.workAuth, p.remotePreference, p.salaryFloorUsd,
  [...(p.skipCompanies ?? [])], engineAts,
]);

/** Finds the person's jobs by title, checks the stored facts of the nearest and newest, and puts the closest first. */
async function rankPicks(db: Db, profile: MatchProfile, now: Date, engineAts?: readonly string[] | null): Promise<Omit<Computed, "key">> {
  const titles = profile.lanes.flatMap((l) => l.titles);
  const person = { profile, skills: userSkillSet(profile.points), now };
  const posted = sql`coalesce(${jobs.postedAt}, ${jobs.firstSeenAt})`;
  const home = { titles: [], locations: profile.location ? [profile.location] : [], remote: false };
  const groups = new Map<string, Ranked>();
  let checked = 0;

  async function add(kind: PickKind) {
    const lanes = pickLanes(profile.lanes, kind === "related");
    if (!lanes.length) return;
    const found = (await db.select({
      id: jobs.id, title: jobs.title, location: jobs.location, remote: jobs.remote, companyId: jobs.companyId, company: companies.name,
      payDisclosed: jobs.payDisclosed, payMaxUsd: jobs.payMaxUsd, at: sql<string>`${posted}::text`,
    }).from(jobs).innerJoin(companies, eq(companies.id, jobs.companyId))
      .where(and(isNull(jobs.closedAt), eq(companies.blocked, false), freshJobSql(now), engineJobSql(engineAts), previewTitleFilter(lanes) ?? inlineLanesFitSql(lanes)))
      .orderBy(desc(posted), jobs.id).limit(MAX_TITLES))
      // The database finds the words; the exact title and place check costs far less here than in SQL.
      .filter((job) => matchingLanes(lanes, job).length > 0 && (kind === "role" || pickKindOf(titles, job.title) === kind) && !(profile.skipCompanies && isSkippedCompany(profile.skipCompanies, job.company)));
    checked += found.length;
    const near = (job: { location: string | null }) => home.locations.length > 0 && locationFits(home, { location: job.location, remote: false });
    const read = [...found.filter(near), ...found.filter((job) => !near(job))].slice(0, MAX_READ);
    if (!read.length) return;
    const ids = read.map((job) => job.id);
    const nameOf = (job: { company: string; companyId: string; title: string }) => `${companyKey(job.company) || job.companyId}|${job.title.trim().toLowerCase()}`;
    const named = new Map<string, string[]>();
    for (const job of read) named.set(nameOf(job), [...(named.get(nameOf(job)) ?? []), job.id]);
    const [specs, scores] = await Promise.all([
      db.select({ id: jobSpecs.jobId, spec: sql<JobSpec>`${jobSpecs.spec} - 'responsibilities' - 'requirementWeights'` }).from(jobSpecs)
        .where(and(inArray(jobSpecs.jobId, ids), eq(jobSpecs.version, SPEC_VERSION))),
      db.select({ id: shortlist.jobId, fit: shortlist.fit, lane: shortlist.lane, status: shortlist.status, reason: shortlist.laneReason }).from(shortlist)
        .where(and(eq(shortlist.userId, profile.userId), inArray(shortlist.jobId, ids))),
    ]);
    const specOf = new Map(specs.map((s) => [s.id, s.spec]));
    // Descriptions are the slowest thing to read, so only where they decide: the workplace the employer states above the
    // text (`withStatedFacts`) for a job that passes for remote, and the text itself for a title the employer repeats.
    const repeated = [...named.values()].filter((g) => g.length > 1).flat();
    const texts = [...new Set([...repeated, ...read.filter((job) => job.remote || specOf.get(job.id)?.location.remote === "remote").map((job) => job.id)])];
    const textOf = new Map(texts.length ? (await db.select({
      id: jobs.id, header: sql<string | null>`(select case when d.top ~ '^(Salary|Workplace): ' then split_part(d.top, E'\\n\\n', 1) end from (select left(${jobs.descriptionText}, 1500) as top) d)`,
      text: repeated.length ? sql<string | null>`case when ${inArray(jobs.id, repeated)} then md5(btrim(regexp_replace(${jobs.descriptionText}, ${STATED_FACTS_PATTERN}, ''))) end` : sql<null>`null`,
    }).from(jobs).where(inArray(jobs.id, texts))).map((t) => [t.id, t]) : []);
    const scoreOf = new Map(scores.filter((s) => !OUT_OF_DATE.has(s.reason ?? "") && s.status !== "dismissed").map((s) => [s.id, s]));
    for (const job of read) {
      // A detailed score Nori already has is better than these checks: it decides the label and the order.
      const score = scoreOf.get(job.id);
      if (score && (score.lane === "hidden" || score.status === "maybe")) continue;
      const text = textOf.get(job.id);
      const workplace = text?.header ? statedWorkplace(`${text.header}\n\n`) : null;
      const verdict = judgePick({ ...job, ageHours: (now.getTime() - Date.parse(job.at)) / 3_600_000, spec: specOf.get(job.id) ?? null, workplace }, kind, person);
      if (!verdict) continue;
      const closeness = score ? score.fit : verdict.closeness;
      const label = score && kind === "role" ? (score.fit >= STRONG_FIT ? "strong" : "good") : verdict.label;
      const employer = companyKey(job.company) || job.companyId;
      // One title at one employer can be several openings: only the same text, salary and workplace lines aside, is the same job.
      const key = `${nameOf(job)}|${text?.text ?? ""}`;
      const group = groups.get(key);
      const places = [...new Set([...(group?.places ?? []), ...(job.location ? [job.location] : [])])];
      if (!group) groups.set(key, { kind, label, reasons: verdict.reasons, ids: [job.id], places, employer, closeness });
      // The posting that fits best speaks for the group.
      else if (closeness > group.closeness) Object.assign(group, { label, reasons: verdict.reasons, ids: [job.id, ...group.ids], places, closeness });
      else Object.assign(group, { ids: [...group.ids, job.id], places });
    }
  }

  await add("role");
  if (groups.size < PICKS_TARGET) await add("related");
  const order = (p: Ranked) => (p.kind === "role" ? 0 : 2) + (p.label === "strong" ? 0 : 1);
  return { at: now, checked, ranked: [...groups.values()].sort((a, b) => order(a) - order(b) || b.closeness - a.closeness) };
}

async function computed(db: Db, userId: string, now: Date, engineAts?: readonly string[] | null) {
  const profile = await loadMatchProfile(db, userId, now);
  let from: RolesFrom = "chosen";
  if (!profile.lanes.length) {
    const temporary = await loadTemporaryLane(db, userId, now);
    from = temporary ? "resume" : "none";
    if (temporary) profile.lanes = [temporary];
  }
  const roles = [...new Set(profile.lanes.flatMap((l) => l.titles))];
  if (!roles.length) return { from, roles, list: { key: "", at: now, checked: 0, ranked: [] } satisfies Computed };
  const people = reused.get(db) ?? new Map<string, Computed>();
  reused.set(db, people);
  const key = keyOf(profile, engineAts);
  let list = people.get(userId);
  const age = list ? now.getTime() - list.at.getTime() : 0;
  if (!list || list.key !== key || age < 0 || age >= REUSE_MS) {
    list = { key, ...await rankPicks(db, profile, now, engineAts) };
    people.delete(userId);
    people.set(userId, list);
    if (people.size > REUSE_PEOPLE) people.delete(people.keys().next().value!);
  }
  return { from, roles, list };
}

/**
 * The person's Best Picks: at most `PICKS_LIMIT` open jobs of the last 7 days in their own roles, closest first. Hard rules
 * and level narrow them, stored facts order them (`judgePick`). Closely related roles, marked `related`, follow only while
 * their own roles give fewer than `PICKS_TARGET`. Nothing is added to fill the page, and nothing is written.
 */
export async function bestPicks(db: Db, userId: string, now: Date, engineAts?: readonly string[] | null) {
  const { from, roles, list } = await computed(db, userId, now, engineAts);
  const ids = list.ranked.flatMap((p) => p.ids);
  // The list may be a few minutes old: what closed, was skipped or was applied to since then leaves it now.
  const open = new Set(ids.length ? (await db.select({ id: jobs.id }).from(jobs)
    .leftJoin(applications, and(eq(applications.jobId, jobs.id), eq(applications.userId, userId)))
    .leftJoin(shortlist, and(eq(shortlist.jobId, jobs.id), eq(shortlist.userId, userId)))
    .where(and(inArray(jobs.id, ids), isNull(jobs.closedAt), isNull(applications.id), sql`${shortlist.status} is distinct from 'dismissed'`, notDismissedRoleSql(userId, { matchDescription: true })))).map((r) => r.id) : []);
  const perCompany = new Map<string, number>();
  const picks: Pick[] = [];
  let own = 0;
  for (const { employer, closeness: _closeness, ...pick } of list.ranked) {
    if (picks.length >= PICKS_LIMIT) break;
    if (pick.kind === "related" && (own >= PICKS_TARGET || picks.length >= PICKS_TARGET)) break;
    const left = pick.ids.filter((id) => open.has(id));
    const taken = perCompany.get(employer) ?? 0;
    if (!left.length || taken >= PICKS_PER_COMPANY) continue;
    perCompany.set(employer, taken + 1);
    if (pick.kind === "role") own++;
    picks.push({ ...pick, ids: left });
  }
  return { picks, from, roles, checked: list.checked, at: list.at };
}

/** What Best Picks says about itself: how many, out of how many jobs checked, and when. */
export async function picksStatus(db: Db, userId: string, now: Date, engineAts?: readonly string[] | null) {
  const { picks, from, roles, checked, at } = await bestPicks(db, userId, now, engineAts);
  const count = (test: (p: Pick) => boolean) => picks.filter(test).length;
  return {
    total: picks.length, strong: count((p) => p.label === "strong"), related: count((p) => p.kind === "related"),
    checked, lookedAt: roles.length ? at.toISOString() : null, rolesFrom: from, roles,
  };
}

// ---- the person's search, as All Jobs opens ------------------------------------------------------------------------------

/** How a list of places says "remote jobs". */
export const REMOTE_PLACE = "Remote";
/** "Remote", "Remote (US)", "Remote, USA". */
export const isRemotePlace = (place: string) => /^(?:fully )?remote\b/i.test(place.trim());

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
    : unique([...lanes.flatMap((l) => l.locations).filter((place) => !isRemotePlace(place)), ...(remote !== "no" && lanes.some((l) => l.remote || l.locations.some(isRemotePlace)) ? [REMOTE_PLACE] : [])]);
  return { from, roles: unique(lanes.flatMap((l) => l.titles)), places };
}
