import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  applications, companies, eq, jobBookmarks, jobSeen, jobs, outcomeEvents, queryRows, savedJobs, shortlist, sql, users,
} from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { noSleep } from "./__fixtures__/helpers.js";
import { addJobByUrl } from "./add-job.js";
import { CONNECTORS } from "./connectors/index.js";
import { pollBoard, type PollOptions } from "./poll.js";
import { assertKnownReferences, countPrunable, deleteJobs, pruneJobs } from "./prune.js";
import { linkRepost } from "./repost.js";
import { purgeSeen } from "./seen.js";
import type { Connector, ListResult, NormalizedJob } from "./types.js";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.close(); });
beforeEach(async () => {
  await t.db.delete(jobs);
  await t.db.delete(companies);
  await t.db.delete(users);
});

const DAY = 24 * 3_600_000;
const NOW = new Date("2026-10-31T12:00:00Z");
const day = (d: number) => new Date(NOW.getTime() + d * DAY);
let n = 0;

async function company(over: Partial<typeof companies.$inferInsert> = {}) {
  const [c] = await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: `prune-${n++}`, name: "Prune Co", status: "active", firstReadAt: day(-60), lastSuccessAt: day(-1), ...over }).returning();
  return c!;
}
async function job(companyId: string, over: Partial<typeof jobs.$inferInsert> = {}) {
  const id = `p${n++}`;
  const [j] = await t.db.insert(jobs).values({
    companyId, atsType: "greenhouse", externalId: id, title: "Engineer", descriptionText: "text", applyUrl: `https://x.test/${id}`, dedupeKey: id,
    postedAt: day(-1), firstSeenAt: over.postedAt ?? day(-1), lastSeenAt: NOW, us: true, ...over,
  }).returning();
  return j!;
}
async function user() {
  const [u] = await t.db.insert(users).values({ email: `prune${n++}@example.test`, passwordHash: "x" }).returning();
  return u!.id;
}
const ids = async () => new Set((await t.db.select({ id: jobs.id }).from(jobs)).map((r) => r.id));
const seen = () => t.db.select().from(jobSeen);

/** How each table that points to a job gets a row for it. A new table must be added here and to prune.ts. */
const REFER: Record<string, (userId: string, jobId: string) => Promise<unknown>> = {
  applications: (userId, jobId) => t.db.insert(applications).values({ userId, jobId, status: "submitted" }),
  saved_jobs: (userId, jobId) => t.db.insert(savedJobs).values({ userId, jobId }),
  job_bookmarks: (userId, jobId) => t.db.insert(jobBookmarks).values({ userId, jobId }),
  shortlist: (userId, jobId) => t.db.insert(shortlist).values({ userId, jobId, fit: 0.5, status: "dismissed" }),
  // A skip has no application, so nothing else points to the job.
  outcome_events: (userId, jobId) => t.db.insert(outcomeEvents).values({ userId, jobId, kind: "maybe_skipped", source: "person" }),
};

describe("deleting jobs", () => {
  it("knows every table that points to a job, by the live schema", async () => {
    const rows = await queryRows<{ t: string; act: string }>(t.db, sql`SELECT c.relname AS t, k.confdeltype AS act FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
      WHERE k.contype = 'f' AND k.confrelid = 'public.jobs'::regclass`);
    expect(rows.map((r) => r.t).sort()).toEqual([...Object.keys(REFER), "job_embeddings", "job_specs", "jobs"].sort());
    await expect(assertKnownReferences(t.db)).resolves.toBeUndefined();
  });

  it("refuses to delete anything once a table it does not know points to jobs", async () => {
    const old = await job((await company()).id, { postedAt: day(-40) });
    await t.db.execute(sql`CREATE TABLE later_table (job_id uuid REFERENCES jobs(id) ON DELETE CASCADE)`);
    try {
      await expect(pruneJobs(t.db, { now: NOW })).rejects.toThrow(/later_table/);
      await expect(deleteJobs(t.db, [{ id: old.id, why: "limit" }], NOW)).rejects.toThrow(/later_table/);
      expect(await ids()).toContain(old.id);
    } finally { await t.db.execute(sql`DROP TABLE later_table`); }
  });

  for (const table of Object.keys(REFER)) {
    it(`never deletes a job that ${table} points to, for age, for closing or for a limit`, async () => {
      const co = await company();
      const u = await user();
      const old = await job(co.id, { postedAt: day(-40) });
      const closed = await job(co.id, { postedAt: day(-40), closedAt: day(-20) });
      const free = await job(co.id, { postedAt: day(-40) });
      for (const j of [old, closed]) await REFER[table]!(u, j.id);
      const count = async () => Number((await queryRows<{ n: number }>(t.db, sql`SELECT count(*)::int AS n FROM ${sql.identifier(table)}`))[0]!.n);
      const before = await count();
      expect((await countPrunable(t.db, NOW)).keptForUsers).toBe(2);
      await pruneJobs(t.db, { now: NOW });
      await deleteJobs(t.db, [old, closed].map((j) => ({ id: j.id, why: "limit" as const })), NOW);
      const left = await ids();
      expect([left.has(old.id), left.has(closed.id), left.has(free.id)]).toEqual([true, true, false]);
      expect(await count()).toBe(before);
    });
  }

  it("deletes by reason, exactly what the dry run counted, and finds nothing the second time", async () => {
    const co = await company();
    const stay = [
      await job(co.id),
      await job(co.id, { postedAt: day(-13) }),
      await job(co.id, { postedAt: day(-14.1) }), // 6 hours of grace
      await job(co.id, { postedAt: day(-5), closedAt: day(-3) }),
      await job(co.id, { postedAt: null, firstSeenAt: day(-3) }),
    ];
    await job(co.id, { postedAt: day(-5), closedAt: day(-8) });
    await job(co.id, { postedAt: day(-20) });
    await job(co.id, { postedAt: day(-2), originalPostedAt: day(-50) });
    await job(co.id, { us: false });
    await job(co.id, { postedAt: null, firstSeenAt: day(-60) });
    const plan = await countPrunable(t.db, NOW);
    expect(plan).toEqual({ delete: { closed: 1, old: 2, foreign: 1, undated: 1 }, keep: 5, keptForUsers: 0, records: 5 });
    const done = await pruneJobs(t.db, { now: NOW });
    expect(done).toMatchObject({ deleted: 5, byReason: plan.delete, finished: true });
    expect(await ids()).toEqual(new Set(stay.map((j) => j.id)));
    expect((await seen()).map((s) => s.reason).sort()).toEqual(["closed", "foreign", "old", "old", "undated"]);
    expect((await seen()).find((s) => s.reason === "closed")).toMatchObject({ goneAt: day(-8), knownAt: day(-5) });
    expect((await pruneJobs(t.db, { now: NOW })).deleted).toBe(0);
  });

  it("stops between batches and carries on in the next run", async () => {
    const co = await company();
    for (let i = 0; i < 60; i++) await job(co.id, { postedAt: day(-40), descriptionText: "x".repeat(1500) });
    const stop = new AbortController();
    const first = await pruneJobs(t.db, { now: NOW, pages: 1, signal: stop.signal, onBatch: () => stop.abort() });
    expect(first).toMatchObject({ finished: false, batches: 1 });
    const left = (await ids()).size;
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThan(60);
    expect(await pruneJobs(t.db, { now: NOW, pages: 1 })).toMatchObject({ finished: true, deleted: left });
  });

  it("clears the link of a repost whose first posting goes, and keeps its date", async () => {
    const co = await company();
    const first = await job(co.id, { postedAt: day(-10), closedAt: day(-8) });
    const again = await job(co.id, { repostOfJobId: first.id, originalPostedAt: day(-10) });
    await pruneJobs(t.db, { now: NOW });
    expect((await t.db.select().from(jobs).where(eq(jobs.id, again.id)))[0]).toMatchObject({ repostOfJobId: null, originalPostedAt: day(-10) });
  });

  it("files nothing for a board nobody has read for a month", async () => {
    await job((await company({ lastSuccessAt: day(-40) })).id, { postedAt: day(-50) });
    expect(await pruneJobs(t.db, { now: NOW })).toMatchObject({ deleted: 1 });
    expect(await seen()).toEqual([]);
  });
});

describe("boards read with the limits on", () => {
  let listed: ListResult;
  const original = CONNECTORS.greenhouse;
  beforeAll(() => { CONNECTORS.greenhouse = { ...original, ready: true, listJobs: async () => listed } as Connector; });
  afterAll(() => { CONNECTORS.greenhouse = original; });
  const post = (externalId: string, over: Partial<NormalizedJob> = {}): NormalizedJob => ({
    atsType: "greenhouse", externalId, companyName: "Acme", companyToken: "acme", title: `Job ${externalId}`, location: "Austin, TX", remote: false,
    descriptionText: "text", applyUrl: `https://x.test/${externalId}`, postedAt: null, ...over,
  });
  const read = (at: Date, list: NormalizedJob[], over: Partial<ListResult> = {}, opts: PollOptions = {}) => {
    listed = { jobs: list, complete: true, notFound: false, notModified: false, ...over } as ListResult;
    return pollBoard(t.db, { atsType: "greenhouse", token: "acme" }, { now: at, onlyFresh: true, http: noSleep, ...opts });
  };
  const stored = async () => (await t.db.select().from(jobs)).map((j) => j.externalId).sort();
  const co = async () => (await t.db.select().from(companies).where(eq(companies.atsToken, "acme")))[0]!;

  it("gives a row only to jobs that may be shown, and still counts the whole board", async () => {
    const r = await read(day(0), [post("new", { postedAt: day(-1) }), post("old", { postedAt: day(-30) }), post("undated"), post("abroad", { postedAt: day(-1), location: "Berlin, Germany" })]);
    expect(r).toMatchObject({ added: 1, unstored: 3, total: 4, status: "active" });
    expect(await stored()).toEqual(["new"]);
    expect(await co()).toMatchObject({ lastJobCount: 4 });
    // A board with nothing to show is not an empty board.
    await read(day(1), [post("old", { postedAt: day(-30) })]);
    expect(await co()).toMatchObject({ lastJobCount: 1, emptySince: null, status: "active" });
  });

  it("without the setting, stores every job as before", async () => {
    expect(await read(day(0), [post("old", { postedAt: day(-30) }), post("undated")], {}, { onlyFresh: false })).toMatchObject({ added: 2, unstored: 0 });
    expect(await seen()).toEqual([]);
  });

  it("an undated job of the first read, or one that was deleted, never comes back as new", async () => {
    await read(day(0), [post("first")]);
    await read(day(1), [post("first"), post("later")]);
    expect(await stored()).toEqual(["later"]);
    // "later" ages out, is deleted, and stays on the board.
    await pruneJobs(t.db, { now: day(10) });
    expect(await stored()).toEqual([]);
    for (const d of [10, 11, 40, 100]) expect(await read(day(d), [post("first"), post("later")])).toMatchObject({ added: 0, unstored: 2 });
    expect(await purgeSeen(t.db, day(100))).toBe(0); // still on the board
  });

  it("an old job whose board gives it a new date keeps its first date", async () => {
    await read(day(0), [post("a", { postedAt: day(-30) }), post("b", { postedAt: day(-3) })]);
    expect(await read(day(1), [post("a", { postedAt: day(1) }), post("b", { postedAt: day(1) })])).toMatchObject({ added: 0 });
    expect(await stored()).toEqual(["b"]);
    expect((await t.db.select().from(jobs))[0]).toMatchObject({ originalPostedAt: day(-3) });
    // Day 12: posted "today" by the board, 15 days old in truth.
    await read(day(12), [post("a", { postedAt: day(12) }), post("b", { postedAt: day(12) })]);
    await pruneJobs(t.db, { now: day(12) });
    expect(await stored()).toEqual([]);
    // Rounding ("3 days ago") is not a new date.
    await read(day(13), [post("c", { postedAt: day(10) })]);
    await read(day(14), [post("c", { postedAt: day(11.5) })]);
    expect((await t.db.select().from(jobs))[0]).toMatchObject({ externalId: "c", originalPostedAt: null });
  });

  it("closes after two complete reads, reopens the same row, and files it a week after closing", async () => {
    const a = post("a", { postedAt: day(-1) });
    await read(day(0), [a, post("x", { postedAt: day(0) })]);
    await read(day(1), [post("x", { postedAt: day(0) })], { complete: false });
    expect((await t.db.select().from(jobs).where(eq(jobs.externalId, "a")))[0]!.missingReads).toBe(0);
    await read(day(1), [post("x", { postedAt: day(0) })]);
    expect(await read(day(1.5), [post("x", { postedAt: day(0) })])).toMatchObject({ closed: 1 });
    expect(await read(day(2), [a, post("x", { postedAt: day(0) })])).toMatchObject({ added: 0, updated: 2 });
    await read(day(3), [post("x", { postedAt: day(0) })]);
    await read(day(3.5), [post("x", { postedAt: day(0) })]);
    await pruneJobs(t.db, { now: day(9) });
    expect(await stored()).toEqual(["a", "x"]);
    await pruneJobs(t.db, { now: day(11) });
    expect(await stored()).toEqual(["x"]);
    // It returns while still in the window: stored with the date it always had.
    expect(await read(day(12), [a])).toMatchObject({ added: 1 });
    expect((await t.db.select().from(jobs).where(eq(jobs.externalId, "a")))[0]).toMatchObject({ postedAt: day(-1), firstSeenAt: day(-1), closedAt: null });
    expect(await seen()).toEqual([]);
  });

  it("a record goes 30 days after the posting left, only on a complete read, and the posting is new after that", async () => {
    await read(day(0), [post("a"), post("b")]);
    await read(day(1), [post("b")], { complete: false });
    expect((await seen()).filter((s) => s.goneAt)).toEqual([]);
    await read(day(2), [post("b")]);
    expect((await seen()).filter((s) => s.goneAt)).toHaveLength(1);
    // Back within 30 days: still the same old posting, present again.
    await read(day(20), [post("a"), post("b")]);
    expect((await seen()).filter((s) => s.goneAt)).toEqual([]);
    await read(day(21), [post("b")]);
    await read(day(45), [post("b")]);
    // A record past its 30 days counts for nothing, purged or not.
    expect(await read(day(52), [post("a"), post("b")])).toMatchObject({ added: 1, unstored: 1 });
    expect(await seen()).toHaveLength(1);
  });

  it("purges records 30 days after they left, but keeps them for the 60-day repost counts", async () => {
    await read(day(0), [post("a", { postedAt: day(-40) }), post("b", { postedAt: day(-5) }), post("c", { location: "Berlin, Germany", postedAt: day(0) })]);
    await read(day(1), [post("b", { postedAt: day(-5) })]);
    expect(await purgeSeen(t.db, day(30))).toBe(0);
    await read(day(31), [post("b", { postedAt: day(-5) })]);
    expect(await purgeSeen(t.db, day(32))).toBe(1); // a; c is known for 32 days only
    await read(day(60), [post("b", { postedAt: day(-5) })]);
    expect(await purgeSeen(t.db, day(61))).toBe(1);
  });

  it("a board nobody could read for a month starts again: its undated jobs are of unknown age, its records are gone", async () => {
    await read(day(0), [post("a")]);
    expect(await purgeSeen(t.db, day(31))).toBe(1);
    expect(await read(day(31), [post("a"), post("b")])).toMatchObject({ added: 0, unstored: 2 });
    expect((await co()).firstReadAt).toEqual(day(31));
    expect(await read(day(32), [post("a"), post("b"), post("c")])).toMatchObject({ added: 1 });
    // The same without the purge in between: the reset does not depend on when the sweep ran.
    await read(day(61.5), [post("a"), post("d")]);
    expect(await stored()).not.toContain("d");
  });

  it("a 304 touches no record and keeps the board read", async () => {
    await read(day(0), [post("a")]);
    await read(day(1), [], { notModified: true });
    expect((await seen())[0]).toMatchObject({ goneAt: null });
    expect((await co()).lastSuccessAt).toEqual(day(1));
  });

  it("a board that is gone for good takes its records' postings with it", async () => {
    await read(day(0), [post("a")]);
    await read(day(1), [], { notFound: true });
    expect((await seen())[0]!.goneAt).toBeNull();
    await read(day(5), [], { notFound: true });
    expect((await seen())[0]!.goneAt).toEqual(day(5));
  });

  it("a repost of a closed posting whose row is gone keeps the first date", async () => {
    await read(day(0), [post("first", { title: "Platform Engineer", postedAt: day(-10) })]);
    await read(day(0.5), []);
    await read(day(1), []);
    await pruneJobs(t.db, { now: day(9) });
    await read(day(9), [post("second", { title: "Platform Engineer", postedAt: day(9) }), post("other", { title: "Nurse", postedAt: day(9) })]);
    for (const j of await t.db.select().from(jobs)) await linkRepost(t.db, j.id);
    const rows = new Map((await t.db.select().from(jobs)).map((j) => [j.externalId, j.originalPostedAt]));
    expect(rows).toEqual(new Map([["second", day(-10)], ["other", null]]));
  });

  it("a job dropped by a limit stays out while it is on file, and comes in once there is room", async () => {
    const a = post("a", { postedAt: day(-1) });
    await read(day(0), [a]);
    await deleteJobs(t.db, (await t.db.select().from(jobs)).map((j) => ({ id: j.id, why: "limit" as const })), day(0));
    expect(await read(day(1), [a])).toMatchObject({ added: 0, unstored: 1 });
    await t.db.update(jobSeen).set({ reason: "old" });
    expect(await read(day(2), [a])).toMatchObject({ added: 1 });
  });

  it("a pasted link stores the job whatever is on file, and claims it in the same step", async () => {
    await read(day(0), [post("77", { postedAt: day(-90) })]);
    const u = await user();
    CONNECTORS.greenhouse = { ...CONNECTORS.greenhouse, fetchJob: async () => post("77", { postedAt: day(-90) }) } as Connector;
    await addJobByUrl(t.db, "https://boards.greenhouse.io/acme/jobs/77", { now: day(1), importer: u });
    expect(await t.db.select().from(savedJobs)).toHaveLength(1);
    expect(await seen()).toEqual([]);
    await pruneJobs(t.db, { now: day(1) });
    expect(await stored()).toEqual(["77"]);
    expect(await read(day(2), [post("77", { postedAt: day(-90) })])).toMatchObject({ added: 0, updated: 1 });
  });
});

it("files a Workday job under its own number, so the next read knows it", async () => {
  const co = await company({ atsType: "workday", atsToken: "acme|wd9|Jobs" });
  const w = CONNECTORS.workday;
  const p: NormalizedJob = { atsType: "workday", externalId: "R1", companyName: "Acme", companyToken: co.atsToken, title: "Nurse", location: "Austin, TX", remote: false, descriptionText: "", applyUrl: "https://x.test/R1", postedAt: null };
  CONNECTORS.workday = { ...w, listJobs: async () => ({ jobs: [p], complete: true }) as ListResult } as Connector;
  try {
    const read = (at: Date) => pollBoard(t.db, { atsType: "workday", token: co.atsToken }, { now: at, onlyFresh: true });
    expect(await read(day(0))).toMatchObject({ added: 1 });
    await pruneJobs(t.db, { now: day(9) });
    expect(await read(day(9))).toMatchObject({ added: 0, unstored: 1 });
    expect(await seen()).toHaveLength(1);
  } finally { CONNECTORS.workday = w; }
});

