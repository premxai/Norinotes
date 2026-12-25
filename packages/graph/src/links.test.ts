import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { careerEdges, careerPoints, eq, users } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { skillEvidence } from "./edges.js";
import { deleteCareerPoint, getGraph, heuristicPoints, linkResults, replaceResumePoints, updateCareerPoint } from "./index.js";

let t: TestDb;
let n = 0;
beforeAll(async () => { t = await createTestDb(); });
afterAll(() => t.close());

const RESUME = `EXPERIENCE
Platform Engineer | Initech | Jan 2021 - Present
- Migrated 40 services to Kubernetes, cutting deploy time 60%.
Data Engineer | Globex | Mar 2018 - Dec 2020
- Cut report time 45% by building an Airflow pipeline.

PROJECTS
Kiln | Rust, SQLite
- Checks 4,000 jobs a day.`;

async function newUser() {
  const [u] = await t.db.insert(users).values({ email: `links${n++}@example.test`, passwordHash: "x" }).returning();
  return u!.id;
}
/** Every link as "result > job (relation)" or "result > job: skill (relation, depth)". */
async function linksOf(userId: string) {
  const points = new Map((await t.db.select().from(careerPoints).where(eq(careerPoints.userId, userId))).map((p) => [p.id, p]));
  const edges = await t.db.select().from(careerEdges).where(eq(careerEdges.userId, userId));
  return edges.filter((e) => e.relation !== "exercised_in").map((e) => {
    const to = points.get(e.toPointId)!;
    const label = to.derivedFrom ? `${points.get(to.derivedFrom)!.title}: ${to.title} (${e.depth})` : to.title;
    expect(e.months).toBeNull();
    return `${points.get(e.fromPointId)!.text.split(" ")[0]} > ${label}`;
  }).sort();
}
const EXPECTED = [
  "Checks > Kiln",
  "Cut > Data Engineer", "Cut > Data Engineer: Airflow (primary)",
  "Migrated > Platform Engineer", "Migrated > Platform Engineer: Kubernetes (primary)",
];

describe("links from results", () => {
  it("joins each result to its job or project and to the skills it shows there", async () => {
    const userId = await newUser();
    await replaceResumePoints(t.db, userId, heuristicPoints(RESUME));
    expect(await linksOf(userId)).toEqual(EXPECTED);
    const graph = await getGraph(t.db, userId);
    expect(graph.partOf).toHaveLength(3);
    for (const { from, to } of graph.partOf) {
      expect(graph.points.find((p) => p.id === from)?.kind).toBe("achievement");
      expect(graph.points.find((p) => p.id === to)?.kind).toMatch(/role|project/);
    }
  });

  it("keeps them through corrections to the job, a new upload and a detailed read", async () => {
    const userId = await newUser();
    const drafts = heuristicPoints(RESUME);
    const saved = await replaceResumePoints(t.db, userId, drafts);
    const role = saved.find((p) => p.title === "Data Engineer")!;
    await updateCareerPoint(t.db, userId, role.id, { title: "Analytics Lead", org: "Globex Holdings", startDate: "2017-01", text: "Ran reporting on Airflow." });
    const renamed = EXPECTED.map((l) => l.replace("Data Engineer", "Analytics Lead"));
    expect(await linksOf(userId)).toEqual(renamed);
    await replaceResumePoints(t.db, userId, drafts);
    expect(await linksOf(userId)).toEqual(renamed);
    await replaceResumePoints(t.db, userId, drafts, { refine: true });
    expect(await linksOf(userId)).toEqual(renamed);
  });

  it("keeps a corrected result under its job, and drops links to what the owner removed", async () => {
    const userId = await newUser();
    const drafts = heuristicPoints(RESUME);
    const saved = await replaceResumePoints(t.db, userId, drafts);
    const result = saved.find((p) => p.text.startsWith("Migrated"))!;
    await updateCareerPoint(t.db, userId, result.id, { text: "Migrated 45 services to Kubernetes." });
    await replaceResumePoints(t.db, userId, drafts);
    expect(await linksOf(userId)).toEqual(EXPECTED);
    const role = saved.find((p) => p.title === "Platform Engineer")!;
    const current = (await getGraph(t.db, userId)).points.find((p) => p.title === role.title)!;
    await updateCareerPoint(t.db, userId, current.id, { skills: [] });
    expect(await linksOf(userId)).toEqual(EXPECTED.filter((l) => !l.includes("Kubernetes")));
    await deleteCareerPoint(t.db, userId, current.id);
    expect(await linksOf(userId)).toEqual(EXPECTED.filter((l) => !l.startsWith("Migrated")));
  });

  it("follows an owner who moves a result, and never guesses between equal jobs", () => {
    const base = { title: "", org: null, startDate: null, endDate: null, text: "" };
    const job = (id: string, org: string, text = "") => ({ id, now: { ...base, kind: "role" as const, title: "Engineer", org, startDate: "2020", text } });
    const win = { ...base, kind: "achievement" as const, org: "Initech", startDate: "2020", text: "Cut costs 40%." };
    expect([...linkResults([job("a", "Initech"), job("b", "Initech"), { id: "r", now: win }])]).toEqual([]);
    expect([...linkResults([job("a", "Initech", "• Cut costs 40%."), job("b", "Globex", "• Cut costs 40%."), { id: "r", now: win }])]).toEqual([["r", "a"]]);
    expect([...linkResults([job("a", "Initech", "• Cut costs 40%."), job("b", "Globex"), { id: "r", now: { ...win, org: "Globex" }, first: win }])]).toEqual([["r", "b"]]);
  });
});

describe("skill strength", () => {
  const evidence = (text: string, skill: string, over: Partial<typeof careerPoints.$inferSelect> = {}) => skillEvidence({
    kind: "role", title: "Engineer", org: "Initech", startDate: "2015-01", endDate: "2023-01", text, source: "resume", sourceQuote: null, periods: [], ...over,
  } as typeof careerPoints.$inferSelect, skill, new Date("2024-01-01"));

  it.each([
    ["Migrated billing to PostgreSQL.", "PostgreSQL"], ["Designed the Kafka event model.", "Kafka"], ["Shipped a React editor.", "React"],
    ["Cut load time 40% by rebuilding the Redis cache.", "Redis"], ["Reduced errors 20% with Terraform checks.", "Terraform"],
    ["Rewrote the importer on Postgres.", "PostgreSQL"], ["Maintain the Python SDK.", "Python"],
  ])("counts the work in %j", (text, skill) => expect(evidence(text, skill).depth).toBe("primary"));

  it.each([
    ["Assisted the team that built a Kafka pipeline.", "Kafka"], ["Exposure to Terraform while others led the rollout.", "Terraform"],
    ["Day-to-day tools: Python and SQL.", "Python"], ["Reduced Python errors by asking for reviews.", "Python"],
  ])("does not overstate %j", (text, skill) => expect(evidence(text, skill).depth).toBe("secondary"));

  it("reads a project's stated stack as use, and an unnamed skill as a mention", () => {
    expect(evidence("Checks jobs.", "Rust", { kind: "project", sourceQuote: "Kiln | Rust, SQLite" }).depth).toBe("secondary");
    expect(evidence("Checks jobs.", "Rust").depth).toBe("mention");
  });

  it("never turns the length of a job into the length of a skill", async () => {
    expect(evidence("Built Python services.", "Python").months).toBeNull();
    expect(evidence("Built Python services 2020-01 to 2020-06.", "Python").months).toBe(6);
    const userId = await newUser();
    await replaceResumePoints(t.db, userId, heuristicPoints(RESUME));
    expect((await getGraph(t.db, userId)).skills.every((s) => s.years === 0 && s.lastUsed === null)).toBe(true);
  });
});
