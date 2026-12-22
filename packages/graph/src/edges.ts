import { skillPeriod } from "@norinote/shared";
import { careerEdges, careerPoints, inArray, type Db } from "@norinote/db";
import { normalizeSkills } from "./skills.js";
import { currentMonthIndex, monthIndex } from "./text.js";

type Point = typeof careerPoints.$inferSelect;
const provenance = {
  resume: "resume", user: "user", github: "github", site: "portfolio", portfolio_firecrawl: "portfolio",
  linkedin: "linkedin", linkedin_api: "linkedin", linkedin_export: "linkedin", web_exa: "exa", orcid: "orcid",
};

export function skillEvidence(point: Point, skill: string, now: Date) {
  const pattern = new RegExp(`(?:^|[^a-z0-9])${skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`, "i");
  const lines = point.text.split("\n").filter((line) => pattern.test(line));
  const strong = lines.length && (pattern.test(point.title) || lines.some((line) => /\b(built|developed|implemented|deployed|managed|led)\b/i.test(line)));
  const depth = strong ? "primary" : lines.length || pattern.test(point.title) || point.source === "github" ? "secondary" : "mention";
  const period = skillPeriod(point, skill);
  const start = period && monthIndex(period.startDate, "start");
  const current = currentMonthIndex(now);
  const end = period?.endDate ? monthIndex(period.endDate, "end") : current;
  const months = depth !== "mention" && typeof start === "number" && end !== null && Math.min(current, end) >= start
    ? Math.min(current, end) - start + 1 : null;
  return { depth, months } as const;
}

/** Each skill occurrence inherits its parent's approval and lifetime; it is not independent evidence. */
export async function refreshEdges(tx: Db, points: Point[], now = new Date()) {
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
