import { and, applications, companies, desc, eq, discoveryJobSql, freshJobSql, gte, inArray, isNotNull, isNull, jobBookmarks, jobs, jobSpecs, lanes, ne, or, profiles, queryRows, savedJobs, shortlist, sql, type Db } from "@norinote/db";
import {
  engineJobSql, inlineLanesFitSql, inlinePlacesFitSql, laneFitsSql, loadTemporaryLane, locationFits, previewTitleFilter, titleMatches, titleVariants,
  needsUsCitizenshipOrClearance, notDismissedRoleSql, previewMatches, type PickKind,
} from "@norinote/match";
import { companyKey, isSkippedCompany, readSkipCompanies } from "@norinote/shared";
import type { SQL } from "drizzle-orm";
import { bestPicks, REMOTE_PLACE, searchPreferences, UNSCORED_DISMISSAL, type Pick } from "./best-picks.js";
import { PAY_SQL_PATTERN } from "./listing-facts.js";
import { companyLogoDomain, toJob, toMatch, type JobRow, type LogoUrl } from "./serialize.js";

const LIST_DESCRIPTION_CHARS = 1200;
/** The most rows one list request reads while it filters and groups. */
const MAX_SCAN = 2400;

export type JobListParams = {
  /**
   * `saved`: the user's bookmarked jobs, newest saved first; `applied`: jobs with an application of theirs, newest
   * application first. Both whatever the job's age or lane fit, open or closed.
   */
  view: "discover" | "best" | "new" | "today" | "saved" | "applied";
  sort: "best" | "new";
  lanes: boolean;
  /** Posted within this many hours, up to 21 days in discovery, 7 elsewhere. */
  maxAgeHours: number;
  clearance: "hide" | "show";
  limit: number;
  q?: string;
  minScore?: number;
  status: "open" | "all";
  group: boolean;
  /** Location contains this text (case-insensitive). */
  location?: string;
  /** Remote jobs only. */
  remote?: boolean;
  onsite?: boolean;
  ats?: JobRow["atsType"];
  /** The engine scope: only these systems' jobs with a form Nori can fill. Saved and Applied keep everything. */
  engineAts?: readonly string[] | null;
  /** All Jobs: only these roles, or the person's own (`mine`). Titles are compared as the person's roles are. */
  roles?: "mine" | string[];
  /** All Jobs: only these places ("Remote" is one), or the person's own (`mine`). */
  places?: "mine" | string[];
};

/** All Jobs narrowed to roles and places: the SQL that finds them, and the exact check on what it lets through. */
async function searchFilter(db: Db, userId: string, p: JobListParams, now: Date) {
  if (p.view !== "new" || (!p.roles?.length && !p.places?.length)) return null;
  const mine = p.roles === "mine" || p.places === "mine" ? await searchPreferences(db, userId, now) : null;
  const titles = titleVariants((p.roles === "mine" ? mine?.roles : p.roles) ?? []);
  const named = (p.places === "mine" ? mine?.places : p.places) ?? [];
  const remote = named.some((place) => place.toLowerCase() === REMOTE_PLACE.toLowerCase());
  const locations = named.filter((place) => place.toLowerCase() !== REMOTE_PLACE.toLowerCase());
  const lane = { titles, locations, remote };
  const remoteOnly = remote && !locations.length;
  return {
    where: and(
      titles.length ? and(previewTitleFilter([lane]), inlineLanesFitSql([{ ...lane, locations: [] }])) : undefined,
      remoteOnly ? eq(jobs.remote, true) : locations.length ? inlinePlacesFitSql([lane]) : undefined,
    ),
    fits: (job: { title: string; location: string | null; remote: boolean }) =>
      (!titles.length || titles.some((t) => titleMatches(t, job.title))) && (remoteOnly ? job.remote : locationFits(lane, job)),
  };
}

/**
 * The jobs this user added by pasting a link (`since`: only links added since then). Read first and listed by id: as a
 * condition beside the freshness window ("fresh OR added by link") Postgres cannot use the recency index and reads every
 * open job.
 */
async function linkedJobIds(db: Db, userId: string, since?: Date): Promise<string[]> {
  const rows = await db.select({ id: savedJobs.jobId }).from(savedJobs)
    .where(and(eq(savedJobs.userId, userId), since ? gte(savedJobs.createdAt, since) : undefined));
  return rows.map((row) => row.id);
}

const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

/** The words of a search, without the punctuation around them ("Austin, TX" is `austin` and `tx`); at most 8. */
export function searchWords(q: string): string[] {
  const words = q.toLowerCase().split(/[\s,;|/]+/).map((w) => w.replace(/^[^\p{L}\p{N}.]+|[^\p{L}\p{N}+#]+$/gu, "")).filter(Boolean);
  return [...new Set(words)].slice(0, 8);
}

/**
 * Every word is somewhere in the title, company or place, in any order ("designer austin"). A word of one or two letters
 * must start a word there: "ai" is not in "retail". "remote" also finds jobs marked remote.
 */
function wordsSql(words: readonly string[]): SQL | undefined {
  return and(...words.map((word) => {
    const has = (column: SQL | typeof jobs.title | typeof jobs.location | typeof companies.name) => word.length <= 2
      ? sql`${column} ~* ${`\\m${word.replace(/[^\p{L}\p{N}]/gu, "\\$&")}`}`
      : sql`${column} ilike ${likePattern(word)}`;
    return or(has(jobs.title), has(companies.name), has(jobs.location), word === "remote" ? eq(jobs.remote, true) : undefined);
  }));
}

const STATES: Record<string, string> = Object.fromEntries((
  "alabama:al,alaska:ak,arizona:az,arkansas:ar,california:ca,colorado:co,connecticut:ct,delaware:de,florida:fl,georgia:ga,hawaii:hi,idaho:id,illinois:il,indiana:in,iowa:ia,kansas:ks,kentucky:ky,louisiana:la,maine:me,maryland:md,massachusetts:ma,michigan:mi,minnesota:mn,mississippi:ms,missouri:mo,montana:mt,nebraska:ne,nevada:nv,new hampshire:nh,new jersey:nj,new mexico:nm,new york:ny,north carolina:nc,north dakota:nd,ohio:oh,oklahoma:ok,oregon:or,pennsylvania:pa,rhode island:ri,south carolina:sc,south dakota:sd,tennessee:tn,texas:tx,utah:ut,vermont:vt,virginia:va,washington:wa,west virginia:wv,wisconsin:wi,wyoming:wy"
).split(",").map((pair) => pair.split(":") as [string, string]));

/** The place contains this text; a state is found by its name or its code ("Texas" and "TX"), and "CA" is not in "Chicago". */
function placeSql(place: string): SQL | undefined {
  const name = place.trim().toLowerCase();
  const isCode = Object.values(STATES).includes(name);
  const code = isCode ? name : STATES[name];
  const full = isCode ? Object.keys(STATES).find((state) => STATES[state] === name)! : place;
  // The code in capitals, as listings write it: "in" and "or" are also words.
  return or(sql`${jobs.location} ilike ${likePattern(full)}`, code ? sql`${jobs.location} ~ ${`\\m${code.toUpperCase()}\\M`}` : undefined);
}

/** The posting names this as a skill. The text index narrows the specs; the skill names decide. */
const skillSql = (skill: string) => sql`${jobs.id} IN (SELECT ${jobSpecs.jobId} FROM ${jobSpecs}
  WHERE to_tsvector('simple', ${jobSpecs.spec}) @@ plainto_tsquery('simple', ${skill})
    AND EXISTS (SELECT 1 FROM jsonb_path_query(${jobSpecs.spec}, '$.skills[*].name') AS s(name) WHERE lower(s.name #>> '{}') = ${skill.toLowerCase()}))`;

/** For a search that found nothing: each word is close to one in the title or company ("enginer"). Short words must be right. */
const closeness = (word: string) => sql`greatest(word_similarity(${word}, ${jobs.title}), word_similarity(${word}, ${companies.name}), word_similarity(${word}, coalesce(${jobs.location}, '')))`;
const closeWordsSql = (words: readonly string[]) => and(...words.map((word) => word.length < 5 ? wordsSql([word]) : sql`${closeness(word)} >= 0.4`));

/** Does one of the user's enabled lanes fit this job? */
const laneExists = (userId: string) => sql`EXISTS (SELECT 1 FROM ${lanes} WHERE ${lanes.userId} = ${userId} AND ${lanes.enabled} AND ${laneFitsSql()})`;

/**
 * What "fits the user's lanes" means for this user: their enabled lanes, else a temporary lane from their latest role and
 * location (so a new user's Best match is not the whole index), else nothing to filter by.
 */
async function laneCondition(db: Db, userId: string, now: Date): Promise<SQL | undefined> {
  if (await hasEnabledLanes(db, userId)) return laneExists(userId);
  const temporary = await loadTemporaryLane(db, userId, now);
  return temporary ? inlineLanesFitSql([temporary]) : undefined;
}

export async function hasEnabledLanes(db: Db, userId: string): Promise<boolean> {
  const [row] = await db.select({ id: lanes.id }).from(lanes).where(and(eq(lanes.userId, userId), eq(lanes.enabled, true))).limit(1);
  return !!row;
}

const columns = (description: SQL<string> | typeof jobs.descriptionText) => ({
  id: jobs.id, companyId: jobs.companyId, atsType: jobs.atsType, externalId: jobs.externalId, title: jobs.title, location: jobs.location,
  remote: jobs.remote, descriptionText: description, applyUrl: jobs.applyUrl, postedAt: jobs.postedAt, firstSeenAt: jobs.firstSeenAt,
  payMinUsd: jobs.payMinUsd, payMaxUsd: jobs.payMaxUsd, payDisclosed: jobs.payDisclosed, originalPostedAt: jobs.originalPostedAt, repostOfJobId: jobs.repostOfJobId,
  lastSeenAt: jobs.lastSeenAt, closedAt: jobs.closedAt, dedupeKey: jobs.dedupeKey, companyName: companies.name,
  logoDomain: companyLogoDomain, savedAt: jobBookmarks.createdAt, lane: shortlist.lane, laneReason: shortlist.laneReason, flags: shortlist.flags, fit: shortlist.fit, fitMap: shortlist.fitMap, reasons: shortlist.reasons, matchAt: shortlist.createdAt, appStatus: applications.status,
});

export type JobListItem = {
  job: ReturnType<typeof toJob>;
  match: (ReturnType<typeof toMatch> & { lane?: string | null; laneReason?: string | null; flags?: unknown }) | null;
  applicationStatus: string | null;
  /** The user saved this job (the Save button). */
  saved: boolean;
  /** Best Picks: one of the person's own roles, or a closely related one (shown with a label). */
  pick?: PickKind;
  /** Nothing matched the search as typed: this job is a near spelling. */
  closeMatch?: true;
  locations?: number;
  locationNames?: string[];
};

/**
 * The jobs list for one user: open jobs from the shared index (one indexed scan, newest or best-fit first), joined with the
 * user's shortlist fit and application state. Filters that SQL cannot express (the US-citizenship / clearance detector) and
 * grouping by company and title run on pages of rows until `limit` results are found. Outside Picks, jobs the user added by link always
 * belong, whatever their age or lane fit (in New today: links added in the last 24 hours). A search that finds nothing is
 * tried once more with near spellings, closest first, marked `closeMatch`.
 */
export async function listJobs(db: Db, userId: string, p: JobListParams, now: Date, logo: LogoUrl = () => null): Promise<JobListItem[]> {
  const words = p.q ? searchWords(p.q) : [];
  const found = await findJobs(db, userId, p, now, logo, p.q ? or(wordsSql(words), skillSql(p.q)) : undefined);
  if (found.length || p.view === "discover" || !words.some((word) => word.length >= 5)) return found;
  const closest = sql`${sql.join(words.map(closeness), sql` + `)} desc`;
  return (await findJobs(db, userId, p, now, logo, closeWordsSql(words), closest)).map((item) => ({ ...item, closeMatch: true as const }));
}

async function findJobs(db: Db, userId: string, p: JobListParams, now: Date, logo: LogoUrl, search: SQL | undefined, closest?: SQL): Promise<JobListItem[]> {
  const discovery = p.view === "discover";
  const today = p.view === "today";
  const bookmarks = p.view === "saved";
  const applied = p.view === "applied";
  const ownList = bookmarks || applied;
  const linked = ownList || discovery ? [] : await linkedJobIds(db, userId, today ? new Date(now.getTime() - 24 * 3_600_000) : undefined);
  const conds: (SQL | undefined)[] = [eq(companies.blocked, false)];
  // Saved: every bookmarked job, open or closed, whatever its age (job.closedAt says when one closed).
  if (bookmarks) conds.push(isNotNull(jobBookmarks.createdAt));
  else if (applied) conds.push(isNotNull(applications.id));
  else if (discovery) conds.push(freshJobSql(now, p.maxAgeHours), isNull(jobs.closedAt));
  if (p.status === "open" && !ownList && !discovery) conds.push(isNull(jobs.closedAt));
  const scope = engineJobSql(p.engineAts);
  if (scope && (p.view === "best" || discovery)) conds.push(scope);
  if (p.location) conds.push(placeSql(p.location));
  if (p.remote) conds.push(eq(jobs.remote, true));
  if (p.onsite) conds.push(eq(jobs.remote, false));
  if (p.ats) conds.push(eq(jobs.atsType, p.ats));
  if (search) conds.push(search);
  // Best Picks: the picks are chosen first, then the page's filters narrow them. A role posted in several cities is found
  // by any of them, and opens the posting that fits the filters.
  const picksById = new Map<string, Pick & { rank: number; names: string[] }>();
  let unsaved: Awaited<ReturnType<typeof bestPicks>>["unsaved"] = new Map();
  if (discovery) {
    const best = await bestPicks(db, userId, now, p.engineAts);
    unsaved = best.unsaved;
    const chosen = best.picks.filter((pick) => pick.fit >= (p.minScore ?? 0));
    if (!chosen.length) return [];
    const passing = new Set((await db.select({ id: jobs.id }).from(jobs).innerJoin(companies, eq(companies.id, jobs.companyId))
      .where(and(...conds, inArray(jobs.id, chosen.flatMap((pick) => pick.ids))))).map((r) => r.id));
    chosen.forEach((pick, rank) => {
      const names = [...new Set(pick.ids.flatMap((id) => best.places.get(id) ?? []))];
      for (const id of pick.ids.filter((i) => passing.has(i)).slice(0, p.group ? 1 : undefined)) picksById.set(id, { ...pick, rank, names });
    });
    if (!picksById.size) return [];
    conds.push(inArray(jobs.id, [...picksById.keys()]));
  }
  const minScore = discovery ? undefined : p.minScore;
  const picks = p.view === "best" && p.lanes;
  const personalized = !ownList && (p.view === "best" || !!minScore);
  const skip = new Set<string>();
  if (personalized) {
    const [profile] = await db.select({ preferences: profiles.preferences }).from(profiles).where(eq(profiles.userId, userId));
    const remote = profile?.preferences.remote;
    if (remote === "only" || remote === "no") conds.push(eq(jobs.remote, remote === "only"));
    conds.push(notDismissedRoleSql(userId));
    for (const name of readSkipCompanies(profile?.preferences)) skip.add(companyKey(name));
  }
  const stored: (SQL | undefined)[] = [];
  /** What a job must be to be listed without the user having added it by link. */
  const freshOnly: (SQL | undefined)[] = [];
  if (!ownList && !discovery) {
    // Only All Jobs goes past the 7 days of Picks, matching and automatic applications.
    freshOnly.push(p.view === "new" ? discoveryJobSql(now, p.maxAgeHours) : freshJobSql(now, today ? Math.min(24, p.maxAgeHours) : p.maxAgeHours));
    if (p.view !== "best") freshOnly.push(scope);
  }
  const chosen = await searchFilter(db, userId, p, now);
  if (chosen) freshOnly.push(chosen.where);
  if (p.view === "best" || (!ownList && minScore)) stored.push(or(isNull(shortlist.status), and(ne(shortlist.status, "dismissed"), ne(shortlist.lane, "hidden"))));
  if (picks) {
    // Keep the indexed shortlist query separate: OR-ing in lane matches scans the whole fresh index.
    stored.push(isNotNull(shortlist.id), eq(shortlist.status, "new"));
  } else if (p.lanes && !ownList && !discovery) {
    const fits = await laneCondition(db, userId, now);
    if (fits) freshOnly.push(fits);
  }
  if (minScore) stored.push(sql`${shortlist.fit} >= ${minScore}`);

  // Keep the indexed Picks order where dismissed rows are already excluded.
  const sortFit = p.view === "best" ? shortlist.fit
    : sql`case when ${shortlist.laneReason} = ${UNSCORED_DISMISSAL} then null else ${shortlist.fit} end`;
  const newest = [desc(sql`coalesce(${jobs.postedAt}, ${jobs.firstSeenAt})`), jobs.id];
  const order = closest
    ? [closest, ...newest]
    : bookmarks
    ? [desc(jobBookmarks.createdAt), jobs.id]
    : applied
    ? [desc(applications.createdAt), jobs.id]
    : p.sort === "best"
    ? [sql`${sortFit} desc nulls last`, ...newest]
    : newest;

  const needFullText = p.clearance === "hide";
  const select = columns(needFullText ? jobs.descriptionText : sql<string>`left(${jobs.descriptionText}, ${LIST_DESCRIPTION_CHARS})`);
  const pageSize = needFullText || p.group ? Math.min(300, Math.max(60, p.limit * 3)) : p.limit;

  const fetchPage = (offset: number, where: SQL | undefined, by = order, limit = pageSize) => db.select(select).from(jobs)
    .innerJoin(companies, eq(companies.id, jobs.companyId))
    .leftJoin(shortlist, and(eq(shortlist.jobId, jobs.id), eq(shortlist.userId, userId)))
    .leftJoin(applications, and(eq(applications.jobId, jobs.id), eq(applications.userId, userId)))
    .leftJoin(jobBookmarks, and(eq(jobBookmarks.jobId, jobs.id), eq(jobBookmarks.userId, userId)))
    .where(and(...conds, where))
    .orderBy(...by).limit(limit).offset(offset);

  type Row = Awaited<ReturnType<typeof fetchPage>>[number];
  const picked = new Map<string, Row>();
  function collect(page: Row[]) {
    for (const row of page) {
      if (picked.size >= p.limit) break;
      if (isSkippedCompany(skip, row.companyName)) continue;
      if (needFullText && needsUsCitizenshipOrClearance({ title: row.title, descriptionText: row.descriptionText })) continue;
      const key = p.group && !discovery ? `${row.companyId}|${row.title.trim().toLowerCase()}` : row.id;
      if (!picked.has(key)) picked.set(key, row);
    }
  }

  // Jobs added by link are few: read them all, and let each take its place among the pages below.
  const added = linked.length ? await fetchPage(0, and(...stored, inArray(jobs.id, linked)), order, linked.length) : [];
  const recency = (row: Row) => (row.postedAt ?? row.firstSeenAt).getTime();
  const fitOf = (row: Row) => row.laneReason === UNSCORED_DISMISSAL && p.view !== "best" ? -1 : row.fit ?? -1;
  const before = (a: Row, b: Row) => (p.sort === "best" && fitOf(a) !== fitOf(b) ? fitOf(a) > fitOf(b)
    : recency(a) !== recency(b) ? recency(a) > recency(b) : a.id < b.id);
  const place = (page: Row[]) => {
    for (const row of page) {
      while (added[0] && before(added[0], row)) collect([added.shift()!]);
      if (!chosen || chosen.fits(row)) collect([row]);
    }
  };
  // Best first over every fresh job would sort them all. The scored ones (few) come first, then the rest newest first,
  // which the recency index gives in order. Lists of scored jobs only need no second pass.
  const scoredOnly = picks || !!minScore;
  const passes = closest || p.sort !== "best" || ownList || discovery || scoredOnly
    ? [{ where: undefined, by: order }]
    : [
      { where: and(isNotNull(shortlist.fit), sql`${shortlist.laneReason} is distinct from ${UNSCORED_DISMISSAL}`), by: order },
      { where: or(isNull(shortlist.fit), eq(shortlist.laneReason, UNSCORED_DISMISSAL)), by: newest },
    ];
  let scanned = 0;
  for (const pass of passes) {
    for (let offset = 0; scanned < Math.max(MAX_SCAN, p.limit * 8) && picked.size < p.limit; offset += pageSize) {
      const page = await fetchPage(offset, and(...stored, ...freshOnly, pass.where), pass.by);
      scanned += pageSize;
      place(page);
      if (page.length < pageSize) break;
    }
  }
  collect(added);

  if (!ownList && !picked.size && (picks || minScore)) {
    const matches = await previewMatches(db, userId, now, and(...conds, ...freshOnly));
    const scores = new Map(matches.filter((m) => m.fit >= (minScore ?? 0)).map((m) => [m.jobId, m]));
    if (scores.size) {
      const page = await fetchPage(0, and(...freshOnly, inArray(jobs.id, [...scores.keys()]), isNull(shortlist.id), isNull(applications.id)), order, scores.size);
      for (const row of page) {
        const match = scores.get(row.id)!;
        row.fit = match.fit;
        row.fitMap = match.fitMap;
        row.reasons = match.reasons;
      }
      if (p.sort === "best") page.sort((a, b) => b.fit! - a.fit!);
      collect(page);
    }
  }

  const rows = [...picked.entries()];
  if (discovery) {
    if (p.sort === "best") rows.sort(([a], [b]) => picksById.get(a)!.rank - picksById.get(b)!.rank);
    for (const [id, row] of rows) {
      const m = unsaved.get(id);
      if (m) Object.assign(row, { fit: m.fit, fitMap: m.fitMap, reasons: m.reasons });
    }
  }
  // Pay is found in the full description of the jobs shown only (a regex over every scanned row made lists slow).
  const payTexts = new Map<string, string | null>();
  if (rows.length) {
    const found = await db.select({ id: jobs.id, payText: sql<string | null>`substring(${jobs.descriptionText} from ${PAY_SQL_PATTERN})` })
      .from(jobs).where(inArray(jobs.id, rows.map(([, r]) => r.id)));
    for (const f of found) payTexts.set(f.id, f.payText);
  }
  const places = p.group && !discovery ? await postingPlaces(db, rows.map(([, r]) => r.companyId), now, p, rows.map(([, r]) => r.title)) : null;
  return rows.map(([key, row]): JobListItem => {
    const description = needFullText ? row.descriptionText.slice(0, LIST_DESCRIPTION_CHARS) : row.descriptionText;
    const item: JobListItem = {
      job: toJob({ ...row, descriptionText: description }, { name: row.companyName, logoUrl: logo(row.logoDomain) }, undefined, { payText: payTexts.get(row.id) ?? null }),
      match: row.fit === null || row.laneReason === UNSCORED_DISMISSAL ? null : { lane: row.lane, laneReason: row.laneReason, flags: row.flags, ...toMatch(row.id, { fit: row.fit, fitMap: row.fitMap ?? [], reasons: row.reasons ?? [], createdAt: row.matchAt ?? now }) },
      applicationStatus: row.appStatus,
      saved: row.savedAt !== null,
    };
    const pick = picksById.get(row.id);
    if (pick) {
      item.pick = pick.kind;
      if (p.group && pick.names.length) { item.locations = pick.names.length; item.locationNames = pick.names; }
    }
    const here = places?.get(key);
    if (here) { item.locations = here.count; item.locationNames = here.names; }
    return item;
  });
}

/** For each (company, title) group: how many postings are open and where (up to 8 names). One query over the groups' companies. */
async function postingPlaces(db: Db, companyIds: string[], now: Date, p: JobListParams, titles: string[] = []): Promise<Map<string, { count: number; names: string[] }>> {
  const out = new Map<string, { count: number; names: string[] }>();
  if (companyIds.length === 0) return out;
  // Only the groups' own titles: a big employer has thousands of open postings, and reading them all made lists slow.
  const wanted = [...new Set(titles.map((t) => t.trim().toLowerCase()))];
  const rows = await db.select({ companyId: jobs.companyId, title: jobs.title, location: jobs.location }).from(jobs)
    .innerJoin(companies, eq(companies.id, jobs.companyId))
    .where(and(inArray(jobs.companyId, [...new Set(companyIds)]), isNull(jobs.closedAt), p.view === "new" ? discoveryJobSql(now, p.maxAgeHours) : freshJobSql(now, p.maxAgeHours),
      wanted.length ? sql`lower(btrim(${jobs.title})) in (${sql.join(wanted.map((t) => sql`${t}`), sql`, `)})` : undefined));
  for (const r of rows) {
    const key = `${r.companyId}|${r.title.trim().toLowerCase()}`;
    const e = out.get(key) ?? { count: 0, names: [] };
    e.count += 1;
    if (r.location && !e.names.includes(r.location) && e.names.length < 8) e.names.push(r.location);
    out.set(key, e);
  }
  return out;
}

/** Counts over open jobs posted in the last 7 days: all of them, the last 24 hours, and those that fit the user's lanes. */
export async function jobsSummary(db: Db, userId: string, now: Date, engineAts?: readonly string[] | null) {
  const scope = engineJobSql(engineAts) ?? sql`true`;
  const hasLanes = await hasEnabledLanes(db, userId);
  const fitsCondition = hasLanes ? laneExists(userId) : await laneCondition(db, userId, now);
  const [row] = await queryRows<{ open: number; today: number; fits: number }>(db, sql`
    SELECT count(*)::int AS open,
      (count(*) FILTER (WHERE ${freshJobSql(now, 24)}))::int AS today,
      ${fitsCondition ? sql`(count(*) FILTER (WHERE ${fitsCondition}))::int` : sql`0`} AS fits
    FROM ${jobs} INNER JOIN ${companies} ON ${companies.id} = ${jobs.companyId}
    WHERE ${jobs.closedAt} IS NULL AND ${companies.blocked} = false AND ${freshJobSql(now)} AND ${scope}`);
  return { open: row?.open ?? 0, newToday: row?.today ?? 0, fitsLanes: row?.fits ?? 0, hasLanes };
}

/** The most common locations of open jobs from the last 7 days, for the Jobs page's location filter. */
export async function jobLocations(db: Db, now: Date, limit = 30): Promise<{ name: string; count: number }[]> {
  return queryRows<{ name: string; count: number }>(db, sql`
    SELECT ${jobs.location} AS name, count(*)::int AS count
    FROM ${jobs} INNER JOIN ${companies} ON ${companies.id} = ${jobs.companyId}
    WHERE ${jobs.closedAt} IS NULL AND ${companies.blocked} = false AND ${freshJobSql(now)} AND ${jobs.location} IS NOT NULL AND ${jobs.location} <> ''
    GROUP BY ${jobs.location} ORDER BY count(*) DESC, ${jobs.location} LIMIT ${limit}`);
}
