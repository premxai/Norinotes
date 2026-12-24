import { skillPeriod } from "@norinote/shared";
import { and, careerEdges, careerPoints, eq, inArray, isNull, type Db } from "@norinote/db";
import { linkResults, originalClaims, type Linkable } from "./links.js";
import { findSkills, normalizeSkills } from "./skills.js";
import { currentMonthIndex, monthIndex } from "./text.js";

type Point = typeof careerPoints.$inferSelect;
const provenance = {
  resume: "resume", user: "user", github: "github", site: "portfolio", portfolio_firecrawl: "portfolio",
  linkedin: "linkedin", linkedin_api: "linkedin", linkedin_export: "linkedin", web_exa: "exa", orcid: "orcid",
};

const DID = "accelerated|architected|authored|automated|built|coded|configured|consolidated|containerized|created|debugged|delivered|deployed|designed|developed|devised|engineered|established|extended|founded|implemented|instrumented|integrated|introduced|launched|led|maintained|managed|migrated|modernized|modernised|operated|optimized|optimised|orchestrated|overhauled|owned|pioneered|ported|productionized|programmed|prototyped|rebuilt|redesigned|refactored|released|replaced|replatformed|rewrote|rolled out|scaled|set up|shipped|spearheaded|standardized|standardised|trained|tuned|upgraded|wrote";
const DOING = "architecting|automating|building|coding|configuring|consolidating|containerizing|creating|deploying|designing|developing|engineering|implementing|instrumenting|integrating|introducing|launching|leading|managing|migrating|optimizing|optimising|orchestrating|owning|porting|rebuilding|redesigning|refactoring|replacing|rewriting|rolling out|scaling|setting up|shipping|training|tuning|writing";
const RESULT = "accelerated|boosted|cut|decreased|doubled|eliminated|grew|halved|improved|increased|lifted|lowered|raised|reduced|saved|sped|tripled";
/** The person did the work: a building verb, "by building ...", or a result reached with, by or on something. */
const HANDS_ON = new RegExp(`\\b(?:${DID})\\b|\\b(?:by|through|via|while|for|and)\\s+(?:\\w+ly\\s+)?(?:${DOING})\\b|^\\W*(?:build|design|develop|deploy|implement|lead|maintain|manage|own|operate|write)s?\\b`, "i");
const REACHED = new RegExp(`\\b(?:${RESULT})\\b.*\\b(?:by|with|using|via|through|on)\\b(.*)`, "i");
/** Openings that say the person was near the work, not that they did it. */
const NEARBY = /^\W*(?:assisted|attended|exposed|exposure|familiar|helped|interested|learned|learning|observed|participated|shadowed|studied|studying|supported)\b/i;

export function skillEvidence(point: Point, skill: string, now: Date) {
  const pattern = new RegExp(`(?:^|[^a-z0-9])${skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`, "i");
  const all = point.text.split("\n");
  let lines = all.filter((line) => pattern.test(line));
  // The line may use another name for it ("Postgres" for PostgreSQL).
  if (!lines.length) lines = all.filter((line) => findSkills(line).includes(skill));
  const handsOn = (line: string) => !NEARBY.test(line) && (HANDS_ON.test(line) || pattern.test(REACHED.exec(line)?.[1] ?? ""));
  const strong = lines.length && (pattern.test(point.title) || lines.some(handsOn));
  // A project's header states what it was made with ("Kiln | Rust, SQLite"); that is use, though not how much.
  const stack = point.kind === "project" && pattern.test(point.sourceQuote ?? "");
  const depth = strong ? "primary" : lines.length || stack || pattern.test(point.title) || point.source === "github" ? "secondary" : "mention";
  const period = skillPeriod(point, skill);
  const start = period && monthIndex(period.startDate, "start");
  const current = currentMonthIndex(now);
  const end = period?.endDate ? monthIndex(period.endDate, "end") : current;
  const months = depth !== "mention" && typeof start === "number" && end !== null && Math.min(current, end) >= start
    ? Math.min(current, end) - start + 1 : null;
  return { depth, months } as const;
}

/**
 * Rebuilds the links from a user's results to the job or project they came from (`part_of`) and to the skills they
 * show there (`evidence_for`). It looks at all the user's approved facts, so a correction or a new resume never leaves
 * a link behind or loses one.
 */
export async function linkAchievements(tx: Db, userId: string, now = new Date()) {
  const points = await tx.select().from(careerPoints).where(and(eq(careerPoints.userId, userId), isNull(careerPoints.derivedFrom),
    eq(careerPoints.reviewStatus, "verified"), inArray(careerPoints.kind, ["role", "project", "achievement"])));
  const results = points.filter((p) => p.kind === "achievement");
  if (!results.length) return;
  await tx.delete(careerEdges).where(and(eq(careerEdges.userId, userId), inArray(careerEdges.relation, ["part_of", "evidence_for"])));
  const first = new Map((await originalClaims(tx, userId, points.filter((p) => p.revision > 1))).map((p) => [p.id, p]));
  const parents = linkResults(points.map((p): Linkable => ({ id: p.id, source: p.source, now: p, first: first.get(p.id) })));
  if (!parents.size) return;
  const skills = await tx.select({ id: careerPoints.id, title: careerPoints.title, parent: careerPoints.derivedFrom }).from(careerPoints)
    .where(and(eq(careerPoints.userId, userId), inArray(careerPoints.derivedFrom, [...new Set(parents.values())])));
  const nodes = new Map(skills.map((s) => [`${s.parent}|${s.title.toLowerCase()}`, s.id]));
  const edges = results.flatMap((p) => {
    const parent = parents.get(p.id);
    if (!parent) return [];
    const link = { userId, fromPointId: p.id, provenance: provenance[p.source] };
    return [{ ...link, toPointId: parent, relation: "part_of" as const, depth: "primary" as const },
      ...normalizeSkills(p.skills).flatMap((skill) => {
        const node = nodes.get(`${parent}|${skill.toLowerCase()}`);
        return node ? [{ ...link, toPointId: node, relation: "evidence_for" as const, depth: skillEvidence(p, skill, now).depth }] : [];
      })];
  });
  for (let i = 0; i < edges.length; i += 500) await tx.insert(careerEdges).values(edges.slice(i, i + 500));
}

/** Each skill occurrence inherits its parent's approval and lifetime; it is not independent evidence. */
export async function refreshEdges(tx: Db, points: Point[], now = new Date()) {
  await refreshSkills(tx, points, now);
  // New skill rows replace the old ones, so the results that pointed at them are linked again.
  for (const userId of new Set(points.map((p) => p.userId))) await linkAchievements(tx, userId, now);
}

async function refreshSkills(tx: Db, points: Point[], now: Date) {
  const parents = points.filter((p) => p.reviewStatus === "verified" && (p.kind === "role" || p.kind === "project"));
  if (!parents.length) return;
  const byId = new Map(parents.map((p) => [p.id, p]));
  await tx.delete(careerPoints).where(inArray(careerPoints.derivedFrom, [...byId.keys()]));
  const skills = parents.flatMap((p) => normalizeSkills(p.skills).map((title) => ({
    userId: p.userId, kind: "skill" as const, title, derivedFrom: p.id, source: p.source, sourceRef: p.sourceRef,
    confidence: p.confidence, graphSourceId: p.graphSourceId,
  })));
  for (let i = 0; i < skills.length; i += 500) {
    const rows = await tx.insert(careerPoints).values(skills.slice(i, i + 500)).returning();
    await tx.insert(careerEdges).values(rows.map((s) => {
      const parent = byId.get(s.derivedFrom!)!;
      return {
        userId: s.userId, fromPointId: s.id, toPointId: parent.id, relation: "exercised_in" as const,
        provenance: provenance[parent.source], ...skillEvidence(parent, s.title, now),
      };
    }));
  }
}
