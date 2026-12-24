import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { companies, eq, jobBookmarks, jobEmbeddings, jobSeen, jobSpecs, jobStorage, jobs, users } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { enforceJobLimits, withinMatchingLimit, type JobLimits } from "./limits.js";
import { NOW, baseSpec, daysAgo, hoursAgo, seedCompany, seedJob, seedLane, seedUser } from "./test-helpers.js";

let t: TestDb;
let co: string;
let userId: string;
beforeAll(async () => { t = await createTestDb(); });
afterAll(() => t.close());
beforeEach(async () => {
  await t.db.delete(jobs);
  await t.db.delete(companies);
  await t.db.delete(users);
  await t.db.delete(jobStorage);
  co = await seedCompany(t.db);
  await t.db.update(companies).set({ lastSuccessAt: hoursAgo(1) });
  userId = await seedUser(t.db);
  await seedLane(t.db, userId, { titles: ["Data Engineer"], locations: [], minFit: 0.3 });
});

const ROOMY: JobLimits = { jobs: 1000, descriptions: 1000, matching: 1000 };
const run = (limits: Partial<JobLimits> = {}) => enforceJobLimits(t.db, { now: NOW, limits: { ...ROOMY, ...limits } });
const add = (title: string, age: number, over: Partial<Parameters<typeof seedJob>[1]> = {}) =>
  seedJob(t.db, { companyId: co, title, postedAt: daysAgo(age), firstSeenAt: daysAgo(age), description: "text", ...over });
const left = async () => new Set((await t.db.select({ id: jobs.id }).from(jobs)).map((r) => r.id));
const withText = async () => new Set((await t.db.select().from(jobs)).filter((j) => j.descriptionText).map((j) => j.id));
const read = async () => new Set((await t.db.select().from(jobSpecs)).map((s) => s.jobId));

describe("enforceJobLimits", () => {
  it("under the limits, only age deletes and nothing is warned about", async () => {
    const keep = await add("Nurse", 3);
    await add("Nurse", 30);
    const r = await run();
    expect(r).toMatchObject({ deleted: { old: 1 }, descriptionsDropped: 0, matchingDropped: 0, near: {}, after: { jobs: 1, descriptions: 1, matching: 0 } });
    expect(await left()).toEqual(new Set([keep]));
    expect((await t.db.select().from(jobStorage))[0]).toMatchObject({ jobs: 1, textFloor: null, checkedAt: NOW });
  });

  it("warns from 80% of a limit", async () => {
    for (let i = 0; i < 8; i++) await add(`Nurse ${i}`, 1);
    expect((await run({ jobs: 10, descriptions: 11 })).near).toEqual({ jobs: 0.8 });
  });

  it("over the job limit, repeats go first, then the oldest that suit nobody; jobs that suit somebody and saved ones stay", async () => {
    const same = { location: "Austin, TX" };
    const repeatOld = await add("Chef", 2, same);
    const repeatNew = await add("Chef", 1, same);
    await t.db.update(jobs).set({ dedupeKey: "chef" }).where(eq(jobs.title, "Chef"));
    const oldest = await add("Nurse", 12);
    const saved = await add("Welder", 13);
    await t.db.insert(jobBookmarks).values({ userId, jobId: saved });
    const suited = await add("Data Engineer", 13);
    const newer = await add("Driver", 5);
    const fresh = await add("Baker", 0.01);

    expect((await run({ jobs: 6 })).deleted).toEqual({ repeat: 1 });
    expect(await left()).toEqual(new Set([repeatNew, oldest, saved, suited, newer, fresh]));
    expect((await run({ jobs: 4 })).deleted).toEqual({ limit: 2 });
    expect(await left()).toEqual(new Set([repeatNew, saved, suited, fresh]));
    // Nothing left that may go but the job stored minutes ago: the limit gives way, with a warning.
    const last = await run({ jobs: 1 });
    expect(await left()).toEqual(new Set([saved, suited, fresh]));
    expect(last.near.jobs).toBeGreaterThan(1);
    expect(repeatOld).toBeTruthy();
  });

  it("lets postings a limit had dropped back in only once there is room", async () => {
    await add("Nurse", 3); await add("Nurse", 2);
    await run({ jobs: 1 });
    const reasons = async () => (await t.db.select().from(jobSeen)).map((s) => s.reason);
    expect(await reasons()).toEqual(["limit"]);
    await run({ jobs: 1 });
    expect(await reasons()).toEqual(["limit"]);
    await run({ jobs: 10 });
    expect(await reasons()).toEqual(["old"]);
  });

  it("over the description limit, the text goes from the oldest that suit nobody first, then the oldest that suit; rows stay", async () => {
    const suitedOld = await add("Data Engineer", 9);
    const suitedNew = await add("Data Engineer", 1);
    const nurse = await add("Nurse", 1);
    const saved = await add("Welder", 12);
    await t.db.insert(jobBookmarks).values({ userId, jobId: saved });
    expect((await run({ descriptions: 3 })).descriptionsDropped).toBe(1);
    expect(await withText()).toEqual(new Set([suitedOld, suitedNew, saved]));
    expect((await run({ descriptions: 2 })).descriptionsDropped).toBe(1);
    expect(await withText()).toEqual(new Set([suitedNew, saved]));
    expect((await left()).size).toBe(4);
    expect(nurse).toBeTruthy();
    expect((await t.db.select().from(jobStorage))[0]!.textFloor).toEqual(daysAgo(1));
  });

  it("over the matching limit, drops spec and embedding together, and does not pay to read those jobs again", async () => {
    const spec = baseSpec();
    const suitedOld = await add("Data Engineer", 9, { spec, embedText: "a" });
    const suitedNew = await add("Data Engineer", 2, { spec, embedText: "a" });
    const nurse = await add("Nurse", 4, { spec, embedText: "a" });
    const saved = await add("Welder", 12, { spec, embedText: "a" });
    await t.db.insert(jobBookmarks).values({ userId, jobId: saved });
    expect((await run({ matching: 2 })).matchingDropped).toBe(2);
    expect(await read()).toEqual(new Set([suitedNew, saved]));
    expect((await t.db.select().from(jobEmbeddings)).length).toBe(2);
    const newNurse = await add("Nurse", 1);
    const oldNurse = await add("Nurse", 6);
    const suitedLater = await add("Data Engineer", 5);
    expect(await withinMatchingLimit(t.db, [suitedOld, nurse, saved, newNurse, oldNurse, suitedLater])).toEqual([saved, newNurse, suitedLater]);
  });

  it("with no roles at all, every job is judged by age", async () => {
    await t.db.delete(users);
    await add("Nurse", 5);
    const b = await add("Data Engineer", 1);
    await run({ jobs: 1 });
    expect(await left()).toEqual(new Set([b]));
  });
});
