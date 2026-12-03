import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { inArray, jobEmbeddings } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { profileEmbedding } from "@norinote/graph";
import { fakeEmbedding } from "@norinote/ai";
import { buildShortlist, clearRequirementVectorCache } from "./shortlist.js";
import { NOW, baseSpec, seedCompany, seedJob, seedLane, seedPoint, seedUser } from "./test-helpers.js";
import { loadMatchProfile, laneRelevance, recentProfileVector, recentRecency, RECENT_LANE_BOOST, RECENT_MIN_RECENCY, RECENT_UNDATED_WEIGHT, type EvidencePoint } from "./profile.js";

let t: TestDb;
let companyId: string;
beforeAll(async () => {
  t = await createTestDb();
  companyId = await seedCompany(t.db);
});
afterAll(() => t.close());
beforeEach(() => clearRequirementVectorCache());

const point = (over: Partial<EvidencePoint> = {}): EvidencePoint => ({
  id: "p", kind: "role", title: "Engineer", org: null, startDate: null, endDate: null, text: "", skills: [],
  scope: {}, metrics: {}, embedding: null,
  ...over,
});

describe("recentRecency", () => {
  it("gives an ongoing or just-ended point the full weight", () => {
    expect(recentRecency(point({ startDate: "2025-01" }), NOW)).toBe(1);
    expect(recentRecency(point({ endDate: "2026-11" }), NOW)).toBe(1);
  });

  it("halves every RECENT_HALF_LIFE_YEARS and floors very old points", () => {
    const twoYearsAgo = NOW.getUTCFullYear() - 2;
    expect(recentRecency(point({ endDate: `${twoYearsAgo}-12` }), NOW)).toBeCloseTo(0.5, 1);
    const ancient = NOW.getUTCFullYear() - 40;
    expect(recentRecency(point({ endDate: `${ancient}` }), NOW)).toBe(RECENT_MIN_RECENCY);
  });

  it("counts undated points as middling", () => {
    expect(recentRecency(point(), NOW)).toBe(RECENT_UNDATED_WEIGHT);
  });
});

describe("laneRelevance", () => {
  it("boosts a point by how much of the lane title it covers", () => {
    expect(laneRelevance(point({ title: "Backend Engineer", skills: ["kubernetes"] }), [{ titles: ["Backend Engineer"] }])).toBe(1 + RECENT_LANE_BOOST);
    expect(laneRelevance(point({ title: "Barista" }), [{ titles: ["Backend Engineer"] }])).toBe(1);
    expect(laneRelevance(point({ title: "Backend Engineer" }), [])).toBe(1);
  });

  it("reads skill words too", () => {
    expect(laneRelevance(point({ title: "Infrastructure", skills: ["docker"] }), [{ titles: ["Docker Engineer"] }])).toBeGreaterThan(1);
  });
});

describe("recentProfileVector", () => {
  it("leans toward the recent point, where the plain mean is balanced", () => {
    const recent = point({ startDate: "2025-01", embedding: [1, 0] });
    const old = point({ startDate: "2016", endDate: `${NOW.getUTCFullYear() - 2}-12`, embedding: [0, 1] });
    const v = recentProfileVector([old, recent], [], NOW)!;
    expect(v[0]!).toBeGreaterThan(v[1]!);
    // weight 1 (ongoing) against the old point's recency.
    expect(Math.hypot(...v)).toBeCloseTo(1, 5);
    expect(v[0]! / v[1]!).toBeCloseTo(1 / recentRecency(old, NOW), 3);
  });

  it("tilts further toward lane-relevant points", () => {
    const off = point({ startDate: "2025-01", embedding: [1, 0] });
    const onLane = point({ title: "Backend Engineer", startDate: "2016", endDate: "2018", embedding: [0, 1] });
    const untitled = recentProfileVector([off, onLane], [], NOW)!;
    const tilted = recentProfileVector([off, onLane], [{ titles: ["Backend Engineer"] }], NOW)!;
    expect(tilted[1]! / tilted[0]!).toBeGreaterThan(untitled[1]! / untitled[0]!);
  });

  it("is null without embedded points or usable weights", () => {
    expect(recentProfileVector([point()], [], NOW)).toBeNull();
  });
});

describe("buildShortlist: the rank stage vector", () => {
  // One lane and two jobs whose spec documents are identical (same title, empty base spec), so the BM25 arm of the
  // fused rank is constant across them and the candidate order reduces to the dense cosine order. The marker lane
  // word keeps the other tests in this file (with other lanes and jobs) out of each other's fusion windows.
  const seedPair = async (laneWord: string, aText: string, bText: string, points?: Array<{ title: string; text: string; start: string; end?: string }>) => {
    const userId = await seedUser(t.db);
    await seedLane(t.db, userId, { titles: [`${laneWord} Engineer`], locations: [], remote: true });
    const ids = [
      await seedJob(t.db, { companyId, title: `${laneWord} Engineer`, embedText: aText, spec: baseSpec() }),
      await seedJob(t.db, { companyId, title: `${laneWord} Engineer`, embedText: bText, spec: baseSpec() }),
    ];
    for (const p of points ?? []) await seedPoint(t.db, userId, { title: p.title, text: p.text, start: p.start, end: p.end });
    return { userId, ids };
  };
  const cosine = (a: readonly number[], b: readonly number[]) => {
    const dot = a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);
    return dot / (Math.hypot(...a) * Math.hypot(...b));
  };
  const cosinesOf = async (ids: readonly string[]) => {
    const vectors = await t.db.select({ jobId: jobEmbeddings.jobId, embedding: jobEmbeddings.embedding }).from(jobEmbeddings).where(inArray(jobEmbeddings.jobId, [...ids]));
    return new Map(vectors.map((r) => [r.jobId, r.embedding] as const));
  };
  // SQL ranks by cosine distance ascending, ties broken by job id; mirror both.
  const byCosine = (vec: readonly number[], jobOf: ReadonlyMap<string, number[]>) =>
    [...jobOf.keys()].sort((a, b) => cosine(vec, jobOf.get(b)!) - cosine(vec, jobOf.get(a)!) || a.localeCompare(b));

  it("ranks by the rank vector but reports similarity to the full profile vector", async () => {
    const { userId, ids } = await seedPair("Qubo", "quokka zeta scores", "manatee zeta revenue");

    const full = fakeEmbedding("quokka zeta scores");
    const rank = fakeEmbedding("manatee zeta revenue");
    const stats = await buildShortlist(t.db, userId, { now: NOW, profileEmbedding: full, rankProfileEmbedding: rank, widen: false });

    const jobOf = await cosinesOf(ids);
    expect(stats.candidateIds).toEqual(byCosine(rank, jobOf));
    for (const item of stats.items) expect(item.similarity).toBeCloseTo(cosine(full, jobOf.get(item.jobId)!), 5);
  });

  it("defaults to the recent-weighted profile vector computed from the stored points", async () => {
    const { userId, ids } = await seedPair("Fuga", "quokka python pipeline", "manatee terraform infra", [
      { title: "Fuga Engineer", text: "quokka python pipeline", start: "2025-01" },
      { title: "Fuga Engineer", text: "manatee terraform infra", start: "2018", end: "2020" },
    ]);

    const profile = await loadMatchProfile(t.db, userId, NOW);
    const recent = recentProfileVector(profile.points, profile.lanes, NOW)!;
    const full = await profileEmbedding(t.db, userId, NOW);

    const stats = await buildShortlist(t.db, userId, { now: NOW, profileEmbedding: full!, widen: false });
    const jobOf = await cosinesOf(ids);
    expect(stats.candidateIds).toEqual(byCosine(recent, jobOf));
    for (const item of stats.items) expect(item.similarity).toBeCloseTo(cosine(full!, jobOf.get(item.jobId)!), 5);
  });
});
