import { and, inArray, approvedEvidence, careerEdges, careerPoints, verifiedFact, eq, type Db } from "@norinote/db";
import { skillPeriod, type CareerPoint } from "@norinote/shared";
import { normalizeSkills, skillParents } from "./skills.js";
import { refreshEdges } from "./edges.js";
import { resultTitle } from "./heuristic.js";
import { toCareerPoint } from "./store.js";
import { currentMonthIndex, extractMetrics, extractScope, monthIndex } from "./text.js";

export type SkillSummary = {
  skill: string;
  /** Years of dated work using it, overlapping periods counted once. 0 when it only appears in an undated skills list. */
  years: number;
  /** `YYYY-MM` of the most recent use; null when no point that names it has dates. */
  lastUsed: string | null;
  /** True when a current (open-ended) point uses it. */
  current: boolean;
  /** Ids of the points that name it. */
  points: string[];
  /** Broader groups, nearest first: Kubernetes -> Container Orchestration, DevOps. */
  parents: string[];
};

/** A result (`from`) and the job or project it was part of (`to`). */
export type PartOf = { from: string; to: string };

export type Graph = { points: CareerPoint[]; skills: SkillSummary[]; partOf: PartOf[] };

const ymd = (m: number) => `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`;

/** Total months covered by a set of [start, end] month intervals, overlaps counted once. */
function unionMonths(intervals: [number, number][]): number {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  let total = 0;
  let curStart = -Infinity, curEnd = -Infinity;
  for (const [s, e] of sorted) {
    if (s > curEnd) { if (curEnd > -Infinity) total += curEnd - curStart + 1; curStart = s; curEnd = e; }
    else curEnd = Math.max(curEnd, e);
  }
  if (curEnd > -Infinity) total += curEnd - curStart + 1;
  return total;
}

/** Skills with years, last use and the points behind them, from a set of points. Pure, so it is easy to test. */
export function summarizeSkills(points: CareerPoint[], now = new Date()): SkillSummary[] {
  const nowIdx = currentMonthIndex(now);
  const by = new Map<string, { name: string; intervals: [number, number][]; ids: string[]; last: number | null; current: boolean }>();
  for (const p of points) {
    const start = p.startDate ? monthIndex(p.startDate, "start") : null;
    const end = p.endDate ? monthIndex(p.endDate, "end") : start !== null ? nowIdx : null;
    // A licence's dates are when it was issued and expires, not time spent using its skills (an AWS certificate is not years of AWS).
    const legacy: [number, number] | null = p.kind !== "certification" && start !== null && end !== null && end >= start ? [start, Math.min(end, nowIdx)] : null;
    for (const name of p.skills) {
      const period = skillPeriod(p, name);
      const from = period && monthIndex(period.startDate, "start");
      const to = period?.endDate ? monthIndex(period.endDate, "end") : nowIdx;
      const interval: [number, number] | null = from !== null && to !== null && from <= Math.min(to, nowIdx)
        ? [from, Math.min(to, nowIdx)] : p.revision ? null : legacy;
      const k = name.toLowerCase();
      const e = by.get(k) ?? { name, intervals: [], ids: [], last: null, current: false };
      if (!e.ids.includes(p.id)) e.ids.push(p.id);
      if (interval) {
        e.intervals.push(interval);
        e.last = Math.max(e.last ?? -Infinity, interval[1]);
        if (period ? !period.endDate : !p.endDate) e.current = true;
      }
      by.set(k, e);
    }
  }
  return [...by.values()]
    .map((e): SkillSummary => ({
      skill: e.name,
      years: Math.round((unionMonths(e.intervals) / 12) * 10) / 10,
      lastUsed: e.last === null ? null : ymd(e.last),
      current: e.current,
      points: e.ids,
      parents: skillParents(e.name),
    }))
    .sort((a, b) => b.years - a.years || b.points.length - a.points.length || a.skill.localeCompare(b.skill));
}

/** The user's career points (newest first) and a skills summary for the graph view. */
export async function getGraph(db: Db, userId: string, now = new Date()): Promise<Graph> {
  const rows = await approvedEvidence(db, userId);
  const points = rows.map(({ p, supports }) => ({ ...toCareerPoint(p), supports })).sort((a, b) => (b.endDate ?? "9999").localeCompare(a.endDate ?? "9999") || (b.startDate ?? "").localeCompare(a.startDate ?? ""));
  // A fact several sources agree on shows as one point; a link to any of its copies is a link to that point.
  const shown = new Map(rows.flatMap(({ p, supports }) => supports.map((s) => [s.id, p.id] as const)));
  const links = await db.select({ from: careerEdges.fromPointId, to: careerEdges.toPointId }).from(careerEdges)
    .where(and(eq(careerEdges.userId, userId), eq(careerEdges.relation, "part_of")));
  const partOf = new Map(links.flatMap(({ from, to }) => {
    const link = { from: shown.get(from), to: shown.get(to) };
    return link.from && link.to ? [[`${link.from}>${link.to}`, { from: link.from, to: link.to }] as const] : [];
  }));
  return { points, skills: summarizeSkills(points, now), partOf: [...partOf.values()] };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What can change on a point. Dates are `YYYY` or `YYYY-MM`, null for none (an open end date means current). */
export type CareerPointPatch = {
  periods?: CareerPoint["periods"];
  title?: string;
  org?: string | null;
  text?: string;
  skills?: string[];
  startDate?: string | null;
  endDate?: string | null;
};

export class CareerPointPatchError extends Error {}

/**
 * Edits one of the user's points in place and returns it, or null when it is not theirs or does not exist. Skills are
 * normalised as the resume's are, and a changed text gets its metrics read again. The point keeps its source and
 * survives later resume uploads. Its embedding is stale until the next
 * `embedCareerPoints` (matching runs it). Throws `CareerPointPatchError` when the end date is before the start date.
 */
export async function updateCareerPoint(db: Db, userId: string, id: string, patch: CareerPointPatch): Promise<CareerPoint | null> {
  if (!UUID.test(id)) return null;
  const [row] = await db.select().from(careerPoints).where(and(verifiedFact, eq(careerPoints.id, id), eq(careerPoints.userId, userId))).limit(1);
  if (!row) return null;
  const set = patchValues(row, patch);
  if (Object.keys(set).length === 0) return toCareerPoint(row);
  return db.transaction(async (tx) => {
    const [updated] = await tx.update(careerPoints).set({
      ...set, corrected: [...new Set([...row.corrected, ...Object.keys(set)])],
      disputed: row.disputed.filter((key) => !(key in set)),
    }).where(and(eq(careerPoints.revision, row.revision), verifiedFact, eq(careerPoints.id, id), eq(careerPoints.userId, userId))).returning();
    if (!updated) return null;
    await refreshEdges(tx, [updated]);
    return toCareerPoint(updated);
  });
}

export function patchValues(row: typeof careerPoints.$inferSelect, patch: CareerPointPatch) {
  const set: Partial<typeof careerPoints.$inferInsert> = {};
  if (patch.title !== undefined) set.title = patch.title;
  if (patch.org !== undefined) set.org = patch.org || null;
  if (patch.skills !== undefined) set.skills = normalizeSkills(patch.skills);
  if (patch.periods || patch.skills) {
    const skills = set.skills ?? row.skills;
    set.periods = (patch.periods ?? row.periods).filter((period) => skills.includes(period.skill));
    if (set.periods.some((period) => period.endDate && period.endDate < period.startDate)) {
      throw new CareerPointPatchError("Skill use ends before it starts");
    }
  }
  if (patch.startDate !== undefined) set.startDate = patch.startDate;
  if (patch.endDate !== undefined) set.endDate = patch.endDate;
  if (patch.text !== undefined && patch.text !== row.text) {
    set.text = patch.text;
    // A resume result is titled by its own words, so a corrected statement retitles it.
    if (row.kind === "achievement" && row.source === "resume" && patch.title === undefined) set.title = resultTitle(patch.text);
    if (row.source === "linkedin_export" || row.source === "linkedin_api") {
      const scope: Record<string, unknown> = {};
      for (const line of patch.text.split("\n")) {
        for (const [key, value] of Object.entries(extractScope(line))) scope[key] ??= value;
      }
      set.scope = scope;
    }
    const seen = new Set<string>();
    const items = patch.text.split("\n").flatMap(extractMetrics).filter((m) => {
      const key = `${m.value}|${m.unit}|${m.measures}`;
      return seen.has(key) ? false : (seen.add(key), true);
    });
    set.metrics = { ...row.metrics, items };
  }
  const start = set.startDate !== undefined ? set.startDate : row.startDate;
  const end = set.endDate !== undefined ? set.endDate : row.endDate;
  if (start && end && (monthIndex(end, "end") ?? Infinity) < (monthIndex(start, "start") ?? -Infinity)) {
    throw new CareerPointPatchError("The end date is before the start date");
  }
  return set;
}

/** Deletes one of the user's points (its embedding goes with it). False when it was not theirs or does not exist. */
export async function deleteCareerPoint(db: Db, userId: string, id: string): Promise<boolean> {
  if (!UUID.test(id)) return false;
  return db.transaction(async (tx) => {
    await tx.select({ id: careerPoints.id }).from(careerPoints)
      .where(and(verifiedFact, eq(careerPoints.userId, userId))).orderBy(careerPoints.id).for("update");
    const claim = (await approvedEvidence(tx, userId)).find((row) => row.supports.some((s) => s.id === id));
    const ids = claim?.supports.map((s) => s.id) ?? [id];
    const gone = await tx.delete(careerPoints).where(and(verifiedFact, inArray(careerPoints.id, ids),
      eq(careerPoints.userId, userId))).returning({ id: careerPoints.id });
    return gone.length > 0;
  });
}
