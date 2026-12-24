import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DISCOVERY_AGE_HOURS, and, companies, discoveryJobSql, eq, freshJobSql, jobSpecs, jobs } from "@norinote/db";
import { withStatedFacts } from "@norinote/shared";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import ghBoard from "./__fixtures__/greenhouse-board.json";
import { json, noSleep, routeFetch } from "./__fixtures__/helpers.js";
import leverBoard from "./__fixtures__/lever-board.json";
import { CONNECTORS } from "./connectors/index.js";
import { BlockedByHostError } from "./connectors/workday.js";
import { dedupeKey } from "./dedupe.js";
import { fillJobDescription } from "./detail.js";
import { HostBackoff, RateLimitedError } from "./http.js";
import { HostBackedOffError, pollBoard } from "./poll.js";
import { RobotsDisallowedError } from "./robots.js";
import type { Connector, ListResult, NormalizedJob } from "./types.js";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.close(); });
beforeEach(async () => {
  await t.db.delete(jobs);
  await t.db.delete(companies);
});

const GH = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";
const HOUR = 3_600_000;
const t1 = new Date("2026-10-31T10:00:00Z");
const t2 = new Date("2026-10-31T13:00:00Z");
const t3 = new Date("2026-10-31T16:00:00Z");
const t4 = new Date("2026-10-31T19:00:00Z");
const t5 = new Date("2026-10-31T22:00:00Z");
const board = { atsType: "greenhouse", token: "acme" } as const;
const ghFetch = (body: unknown) => routeFetch({ [GH]: () => json(body) });
const withJobs = (...ids: number[]) => ({ jobs: ghBoard.jobs.filter((j) => ids.includes(j.id)) });
/** The fixture's dated jobs published 2 hours before t1, so they are fresh and keep their text. */
const RECENT = "2026-10-31T08:00:00Z";
const recent = <J extends { first_published?: string }>(body: { jobs: J[] }) => ({ jobs: body.jobs.map((j) => (j.first_published ? { ...j, first_published: RECENT } : j)) });

async function allJobs() {
  return t.db.select().from(jobs).orderBy(jobs.externalId);
}
const company = async () => (await t.db.select().from(companies))[0]!;

/** Replace one connector for the duration of `fn`. */
async function withConnector<T>(atsType: keyof typeof CONNECTORS, stub: Partial<Connector>, fn: () => Promise<T>): Promise<T> {
  const original = CONNECTORS[atsType];
  CONNECTORS[atsType] = { ...original, ...stub } as Connector;
  try { return await fn(); } finally { CONNECTORS[atsType] = original; }
}
const feedJob = (externalId: string, over: Partial<NormalizedJob> = {}): NormalizedJob => ({
  atsType: "greenhouse", externalId, companyName: "Acme", companyToken: "acme", title: `Job ${externalId}`, location: null, remote: false,
  descriptionText: "text", applyUrl: `https://x.test/${externalId}`, postedAt: null, ...over,
});
const serving = (read: () => ListResult): Partial<Connector> => ({ ready: true, listJobs: async () => read() });

describe("pollBoard", () => {
  it("keeps Workable's first page but honours a later page's cooldown across boards", async () => {
    const backoff = new HostBackoff(2, { now: () => 0 });
    const fetch = routeFetch({
      "https://apply.workable.com/api/": (url) => url.includes("&token=")
        ? new Response(null, { status: 429, headers: { "retry-after": "900" } })
        : json({ jobs: [{ title: "Engineer", shortcode: "ABC" }], nextPage: "page2" }),
    });
    const opts = { fetch, backoff, now: t1, http: noSleep };
    expect(await pollBoard(t.db, { atsType: "workable", token: "a" }, opts)).toMatchObject({ complete: false, added: 1 });
    await expect(pollBoard(t.db, { atsType: "workable", token: "b" }, opts)).rejects.toMatchObject({ retryAfterMs: 900_000 });
  });

  it("does not take a read its host cut short for a full one: nothing closes, the size is kept and it is read again soon", async () => {
    const token = "acme|wd9|Jobs";
    await t.db.insert(companies).values({ atsType: "workday", atsToken: token, name: "Acme", status: "active" });
    const page = (from: number, total: number) => json({ total: from ? 0 : total, jobPostings: Array.from({ length: 20 }, (_, i) => ({
      title: `Job ${from + i}`, externalPath: `/job/X/J_${from + i}`, bulletFields: [`R${from + i}`], locationsText: "Austin, TX", postedOn: "Posted 30+ Days Ago" })) });
    let refuse = false;
    const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/robots.txt")) return new Response("", { status: 404 });
      const { offset } = JSON.parse(String(init!.body)) as { offset: number };
      return refuse && offset > 0 ? new Response("", { status: 429 }) : page(offset, 60);
    }) as typeof globalThis.fetch;
    const read = (at: Date) => pollBoard(t.db, { atsType: "workday", token }, { now: at, fetch, http: { ...noSleep, now: () => at.getTime() } });
    const full = await read(t1);
    expect(full).toMatchObject({ complete: true, total: 60 });
    expect(full.nextPollAt!.getTime() - t1.getTime()).toBe(24 * HOUR); // a quiet board
    refuse = true;
    for (const at of [t2, t3]) {
      const cut = await read(at);
      expect(cut).toMatchObject({ complete: false, total: 20, closed: 0 });
      expect(cut.nextPollAt!.getTime() - at.getTime()).toBe(6 * HOUR);
    }
    const [c] = await t.db.select().from(companies).where(eq(companies.atsToken, token));
    expect(c).toMatchObject({ lastJobCount: 60, status: "active", errorStreak: 0 });
    expect((await t.db.select().from(jobs).where(eq(jobs.companyId, c!.id))).every((j) => j.closedAt === null && j.missingReads === 0)).toBe(true);
  });

  it("keeps identical Workday requisitions separate without replacing legacy job IDs", async () => {
    const a = { atsType: "workday", token: "a|wd1|External" } as const;
    const b = { ...a, token: "b|wd2|External" };
    const job = feedJob("R-123", { atsType: "workday", descriptionText: "" });
    await withConnector("workday", {
      ...serving(() => ({ jobs: [job, job], complete: true })),
      fetchJob: async (token, id) => {
        expect([token, id]).toEqual([b.token, "R-123"]);
        return { ...job, descriptionText: "Details" };
      },
    }, async () => {
      const first = await pollBoard(t.db, a, { now: t1 });
      await t.db.update(jobs).set({ externalId: "R-123" });
      const second = await pollBoard(t.db, b, { now: t2 });
      expect(second).toMatchObject({ added: 1, total: 1 });
      expect(await fillJobDescription(t.db, second.newJobIds[0]!)).toBe("filled");
      for (const source of [a, b]) {
        expect(await pollBoard(t.db, source, { now: t3 })).toMatchObject({ added: 0, updated: 1 });
      }
      const rows = await allJobs();
      expect(rows).toHaveLength(2);
      expect(rows.find((r) => r.externalId === "R-123")?.id).toBe(first.newJobIds[0]);
      expect(new Set(rows.map((r) => r.companyId)).size).toBe(2);
    });
  });

  it.each(["greenhouse", "lever", "ashby", "workable", "rippling", "workday"] as const)(
    "does not interpret a %s error envelope as a complete empty feed", async (atsType) => {
      const fetch = routeFetch({ "https://": () => json({ error: "unavailable" }) });
      const token = atsType === "workday" ? "acme|wd5|External" : "acme";
      await expect(pollBoard(t.db, { atsType, token }, { fetch, now: t1 })).rejects.toThrow(/job list/);
      expect(await company()).toBeUndefined();
    },
  );

  it("confirms removals even when the smaller feed's ETag does not change", async () => {
    await pollBoard(t.db, board, { now: t1, fetch: ghFetch(ghBoard) });
    const fetch = routeFetch({ [GH]: (_, init) => new Headers(init?.headers).has("if-none-match")
      ? new Response(null, { status: 304 })
      : json(withJobs(4001), 200, { etag: '"smaller"' }) });
    expect((await pollBoard(t.db, board, { now: t2, fetch })).closed).toBe(0);
    expect((await pollBoard(t.db, board, { now: t3, fetch })).closed).toBe(2);
    expect((await pollBoard(t.db, board, { now: t4, fetch })).notModified).toBe(true);
  });

  it("adds new jobs, creates the company row and reports newJobIds", async () => {
    const res = await pollBoard(t.db, board, { now: t1, fetch: ghFetch(recent(ghBoard)) });
    expect(res).toMatchObject({ added: 3, updated: 0, closed: 0, total: 3, skipped: null, complete: true, notFound: false, notModified: false });
    const rows = await allJobs();
    expect(rows).toHaveLength(3);
    expect(res.newJobIds.sort()).toEqual(rows.map((r) => r.id).sort());

    const c = await company();
    expect(c).toMatchObject({ atsType: "greenhouse", atsToken: "acme", name: "Acme Robotics", blocked: false, status: "active", errorStreak: 0, lastJobCount: 3 });
    expect(c.lastPolledAt?.getTime()).toBe(t1.getTime());
    expect(c.lastSuccessAt?.getTime()).toBe(t1.getTime());
    expect(c.nextPollAt?.getTime()).toBe(res.nextPollAt?.getTime());

    const first = rows.find((r) => r.externalId === "4001");
    expect(first).toMatchObject({
      companyId: c.id, title: "Senior Frontend Engineer", location: "Remote - US", remote: true, closedAt: null, missingReads: 0,
      applyUrl: "https://boards.greenhouse.io/acme/jobs/4001",
    });
    expect(first?.descriptionText).toContain("Build UI with React & TypeScript.");
    expect(first?.descriptionText).not.toContain("<");
    expect(first?.firstSeenAt.getTime()).toBe(t1.getTime());
    expect(first?.lastSeenAt.getTime()).toBe(t1.getTime());
    expect(first?.postedAt?.toISOString()).toBe("2026-10-31T08:00:00.000Z");
    expect(first?.dedupeKey).toBe("acme robotics|senior frontend engineer|remote us");
  });

  it("uses an existing company row's name and records the poll time", async () => {
    await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: "acme", name: "Acme (seeded)" });
    await pollBoard(t.db, board, { now: t1, fetch: ghFetch(ghBoard) });
    const rows = await t.db.select().from(companies);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.name).toBe("Acme (seeded)");
    expect(rows[0]?.lastPolledAt?.getTime()).toBe(t1.getTime());
    // dedupe_key uses the job's own company name from the feed
    expect((await allJobs())[0]?.dedupeKey).toBe(dedupeKey({ companyName: "Acme Robotics", title: "Senior Frontend Engineer", location: "Remote - US" }));
  });

  it("updates known jobs without duplicating, keeping first_seen_at and moving last_seen_at", async () => {
    await pollBoard(t.db, board, { now: t1, fetch: ghFetch(recent(ghBoard)) });
    const before = await allJobs();
    const edited = recent({ jobs: ghBoard.jobs.map((j) => (j.id === 4002 ? { ...j, title: "Senior Data Engineer", content: "&lt;p&gt;New text&lt;/p&gt;" } : j)) });
    const res = await pollBoard(t.db, board, { now: t2, fetch: ghFetch(edited) });
    expect(res).toMatchObject({ added: 0, updated: 3, closed: 0, total: 3, newJobIds: [] });
    const after = await allJobs();
    expect(after.map((r) => r.id)).toEqual(before.map((r) => r.id));
    const changed = after.find((r) => r.externalId === "4002");
    expect(changed).toMatchObject({ title: "Senior Data Engineer", descriptionText: "New text" });
    expect(changed?.firstSeenAt.getTime()).toBe(t1.getTime());
    expect(changed?.lastSeenAt.getTime()).toBe(t2.getTime());
    expect(changed?.dedupeKey).toBe("acme|senior data engineer|new york ny");
  });

  it("keeps posted_at when a later feed has no date, and fills it when one appears", async () => {
    await pollBoard(t.db, board, { now: t1, fetch: ghFetch(ghBoard) });
    const nodates = { jobs: ghBoard.jobs.map(({ first_published: _a, updated_at: _b, ...rest }) => rest) };
    await pollBoard(t.db, board, { now: t2, fetch: ghFetch(nodates) });
    const rows = await allJobs();
    expect(rows.find((r) => r.externalId === "4001")?.postedAt?.toISOString()).toBe("2025-02-10T14:00:00.000Z");
    expect(rows.find((r) => r.externalId === "4003")?.postedAt).toBeNull();
    await pollBoard(t.db, board, { now: t3, fetch: ghFetch(ghBoard) });
    expect((await allJobs()).find((r) => r.externalId === "4002")?.postedAt?.toISOString()).toBe("2025-03-02T15:00:00.000Z");
  });

  it("invalidates pay only when the board supplies a changed description", async () => {
    await pollBoard(t.db, board, { now: t1, fetch: ghFetch(recent(ghBoard)) });
    await t.db.update(jobs).set({ payMinUsd: 100000, payMaxUsd: 120000, payDisclosed: true });
    const edited = recent({ jobs: ghBoard.jobs.map((j) => ({ ...j, content: String(j.id) === "4001" ? "Updated salary" : "" })) });
    await pollBoard(t.db, board, { now: t2, fetch: ghFetch(edited) });
    const rows = await allJobs();
    expect(rows.find((r) => r.externalId === "4001")).toMatchObject({ payMinUsd: null, payMaxUsd: null, payDisclosed: false });
    expect(rows.find((r) => r.externalId === "4002")?.payDisclosed).toBe(true);
  });

  describe("facts from the job system's own fields", () => {
    const read = (now: Date, over: Partial<NormalizedJob>) => withConnector("greenhouse", serving(() => ({ jobs: [feedJob("1", { location: "Austin, TX", postedAt: t1, ...over })], complete: true })),
      () => pollBoard(t.db, board, { now }));
    const pay = [{ min: 50, max: 60, currency: "USD", period: "hour" as const }];
    const row = async () => (await allJobs())[0]!;

    it("fills the pay columns from a stated salary, and clears them when the employer takes it away", async () => {
      await read(t1, { pay, descriptionText: withStatedFacts("text", { pay }) });
      expect(await row()).toMatchObject({ payMinUsd: 104000, payMaxUsd: 124800, payDisclosed: true });
      await read(t2, { pay: [], descriptionText: "text" });
      expect(await row()).toMatchObject({ payMinUsd: null, payMaxUsd: null, payDisclosed: false });
    });

    it("keeps the pay read from the description when only the header appears above it", async () => {
      await read(t1, {});
      await t.db.update(jobs).set({ payMinUsd: 100000, payMaxUsd: 120000, payDisclosed: true });
      await read(t2, { workplace: "hybrid", descriptionText: withStatedFacts("text", { workplace: "hybrid" }) });
      expect(await row()).toMatchObject({ payMaxUsd: 120000, payDisclosed: true, descriptionText: "Workplace: Hybrid\n\ntext" });
      const unnamed = [{ ...pay[0]!, period: null }];
      await read(t3, { pay: unnamed, descriptionText: withStatedFacts("text", { pay: unnamed }) });
      expect(await row()).toMatchObject({ payMaxUsd: 120000, payDisclosed: true });
      await read(t4, { descriptionText: withStatedFacts("new text", { pay: unnamed }) });
      expect(await row()).toMatchObject({ payMaxUsd: null, payDisclosed: false });
    });

    it("corrects a stored spec that called a hybrid job remote, and leaves other specs alone", async () => {
      await read(t1, { remote: true });
      const { id } = await row();
      const mode = async () => ((await t.db.select().from(jobSpecs).where(eq(jobSpecs.jobId, id)))[0]!.spec as { location: { remote: string } }).location.remote;
      await t.db.insert(jobSpecs).values({ jobId: id, version: 1, model: "test", spec: { location: { remote: "remote", countries: [], cities: [] } } as never });
      await read(t2, { remote: true, workplace: "remote" });
      expect(await mode()).toBe("remote");
      await read(t3, { remote: false, workplace: "hybrid" });
      expect(await mode()).toBe("hybrid");
    });

    it("keeps dedupe_key when a job names more places than before", async () => {
      await read(t1, { location: "Austin, TX" });
      const before = (await row()).dedupeKey;
      await read(t2, { location: "Austin, TX | Boston, MA", mainLocation: "Austin, TX" });
      expect(await row()).toMatchObject({ dedupeKey: before, location: "Austin, TX | Boston, MA", us: true });
    });
  });

  it("does not wipe a stored description when a later list read has none (Workday lists carry no text)", async () => {
    await pollBoard(t.db, board, { now: t1, fetch: ghFetch(recent(ghBoard)) });
    const textless = recent({ jobs: ghBoard.jobs.map((j) => ({ ...j, content: "" })) });
    await pollBoard(t.db, board, { now: t2, fetch: ghFetch(textless) });
    expect((await allJobs()).find((r) => r.externalId === "4001")?.descriptionText).toContain("Build UI with React");
  });

  describe("closing jobs", () => {
    it("closes a job only after two complete reads in a row miss it, reopens it if it returns, and never touches other boards", async () => {
      await pollBoard(t.db, board, { now: t1, fetch: ghFetch(ghBoard) });
      await pollBoard(t.db, { atsType: "lever", token: "globex" }, { now: t1, fetch: routeFetch({ "https://api.lever.co/v0/postings/globex": () => json(leverBoard) }) });

      // first miss: counted, nothing closed
      const first = await pollBoard(t.db, board, { now: t2, fetch: ghFetch(withJobs(4001)) });
      expect(first).toMatchObject({ added: 0, updated: 1, closed: 0, total: 1, complete: true });
      expect((await allJobs()).filter((r) => r.closedAt)).toHaveLength(0);
      expect((await allJobs()).filter((r) => r.missingReads === 1).map((r) => r.externalId).sort()).toEqual(["4002", "4003"]);

      // second miss: closed
      const second = await pollBoard(t.db, board, { now: t3, fetch: ghFetch(withJobs(4001)) });
      expect(second).toMatchObject({ closed: 2, total: 1 });
      const rows = await allJobs();
      expect(rows.filter((r) => r.closedAt).map((r) => r.externalId).sort()).toEqual(["4002", "4003"]);
      expect(rows.find((r) => r.externalId === "4002")?.closedAt?.getTime()).toBe(t3.getTime());
      expect(rows.filter((r) => r.atsType === "lever").every((r) => r.closedAt === null && r.missingReads === 0)).toBe(true);

      // closing is not repeated
      expect((await pollBoard(t.db, board, { now: t4, fetch: ghFetch(withJobs(4001)) })).closed).toBe(0);

      // a returning job reopens and is an update, not a new job
      const back = await pollBoard(t.db, board, { now: t5, fetch: ghFetch(withJobs(4001, 4002)) });
      expect(back).toMatchObject({ added: 0, updated: 2, closed: 0, newJobIds: [] });
      expect((await allJobs()).find((r) => r.externalId === "4002")).toMatchObject({ closedAt: null, missingReads: 0 });
    });

    it("resets the miss counter when a job is seen again, so misses must be consecutive", async () => {
      await pollBoard(t.db, board, { now: t1, fetch: ghFetch(ghBoard) });
      await pollBoard(t.db, board, { now: t2, fetch: ghFetch(withJobs(4001, 4002)) }); // 4003 missed once
      await pollBoard(t.db, board, { now: t3, fetch: ghFetch(ghBoard) }); // seen again
      expect((await allJobs()).find((r) => r.externalId === "4003")?.missingReads).toBe(0);
      await pollBoard(t.db, board, { now: t4, fetch: ghFetch(withJobs(4001, 4002)) }); // missed once again
      expect((await allJobs()).filter((r) => r.closedAt)).toHaveLength(0);
    });

    it("never closes or counts anything on an incomplete read, and keeps no validator from it", async () => {
      await pollBoard(t.db, board, { now: t1, fetch: ghFetch(ghBoard) });
      await withConnector("greenhouse", serving(() => ({ jobs: [feedJob("4001")], complete: false, etag: "\"partial\"" })), async () => {
        for (const at of [t2, t3, t4]) {
          expect(await pollBoard(t.db, board, { now: at })).toMatchObject({ closed: 0, complete: false });
        }
      });
      const rows = await allJobs();
      expect(rows.every((r) => r.closedAt === null && r.missingReads === 0)).toBe(true);
      expect(await company()).toMatchObject({ etag: null, status: "active" });
    });

    it("does not treat an empty complete read as proof on the first miss", async () => {
      await pollBoard(t.db, board, { now: t1, fetch: ghFetch(ghBoard) });
      const res = await pollBoard(t.db, board, { now: t2, fetch: ghFetch({ jobs: [] }) });
      expect(res).toMatchObject({ total: 0, closed: 0 });
      expect((await allJobs()).every((r) => r.closedAt === null && r.missingReads === 1)).toBe(true);
    });
  });

  describe("board gone (not found)", () => {
    it("goes on probation and closes jobs only after 3 days of not-found answers", async () => {
      await pollBoard(t.db, board, { now: t1, fetch: ghFetch(ghBoard) });
      const gone = routeFetch({});
      const at = (hours: number) => new Date(t1.getTime() + hours * HOUR);

      const first = await pollBoard(t.db, board, { now: at(1), fetch: gone });
      expect(first).toMatchObject({ notFound: true, closed: 0, status: "probation", previousStatus: "active" });
      let c = await company();
      expect(c.notFoundSince?.getTime()).toBe(at(1).getTime());
      expect(c.nextPollAt?.getTime()).toBe(at(13).getTime());
      expect((await allJobs()).every((r) => r.closedAt === null)).toBe(true);

      // 71 hours after the first not-found answer: still open
      expect((await pollBoard(t.db, board, { now: at(72), fetch: gone })).closed).toBe(0);
      expect((await allJobs()).every((r) => r.closedAt === null)).toBe(true);

      // 72 hours after: closed, board is dead and rechecked weekly
      const last = await pollBoard(t.db, board, { now: at(73), fetch: gone });
      expect(last).toMatchObject({ closed: 3, status: "dead" });
      c = await company();
      expect(c).toMatchObject({ status: "dead", lastJobCount: 0, statusReason: "board not found" });
      expect(c.nextPollAt?.getTime()).toBe(at(73 + 168).getTime());
      expect((await allJobs()).every((r) => r.closedAt !== null)).toBe(true);
    });

    it("ends probation when the board comes back", async () => {
      await pollBoard(t.db, board, { now: t1, fetch: ghFetch(ghBoard) });
      await pollBoard(t.db, board, { now: t2, fetch: routeFetch({}) });
      const back = await pollBoard(t.db, board, { now: t3, fetch: ghFetch(ghBoard) });
      expect(back).toMatchObject({ status: "active", previousStatus: "probation", closed: 0 });
      expect(await company()).toMatchObject({ status: "active", notFoundSince: null, statusReason: null });
    });

    it("an incomplete notFound (Workday, Oracle) is still not found", async () => {
      await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: "acme", name: "Acme" });
      await withConnector("greenhouse", serving(() => ({ jobs: [], complete: false, notFound: true })), async () => {
        expect(await pollBoard(t.db, board, { now: t1 })).toMatchObject({ notFound: true, status: "probation" });
      });
    });
  });

  describe("conditional requests", () => {
    it("confirms second-week jobs on a 304, but not after an incomplete or missing read", async () => {
      const now = new Date(t1.getTime() + 8 * 24 * HOUR);
      const visible = () => t.db.select({ id: jobs.id }).from(jobs)
        .innerJoin(companies, eq(companies.id, jobs.companyId)).where(discoveryJobSql(now));
      const headers = { etag: '"v1"' };
      await pollBoard(t.db, board, { now: t1, fetch: routeFetch({ [GH]: () => json(recent(ghBoard), 200, headers) }) });
      expect(await visible()).toEqual([]);
      await pollBoard(t.db, board, { now, fetch: routeFetch({ [GH]: () => new Response(null, { status: 304, headers }) }) });
      expect((await visible()).length).toBeGreaterThan(0);
      await t.db.update(jobs).set({ missingReads: 1 });
      expect(await visible()).toEqual([]);
      await t.db.update(jobs).set({ missingReads: 0 });
      await t.db.update(companies).set({ etag: null });
      expect(await visible()).toEqual([]);
    });

    it("sends If-None-Match and answers a 304 without touching a single job", async () => {
      await pollBoard(t.db, board, { now: t1, fetch: routeFetch({ [GH]: () => json(ghBoard, 200, { etag: "\"v1\"" }) }) });
      let c = await company();
      expect(c.etag).toBe("\"v1\"");
      const before = await allJobs();

      const seen: Array<string | null> = [];
      const second = routeFetch({ [GH]: (_u, init) => { seen.push(new Headers(init?.headers).get("if-none-match")); return new Response(null, { status: 304, headers: { etag: "\"v1\"" } }); } });
      const res = await pollBoard(t.db, board, { now: t2, fetch: second });
      expect(seen).toEqual(["\"v1\""]);
      expect(res).toMatchObject({ notModified: true, added: 0, updated: 0, closed: 0, newJobIds: [], status: "active" });
      expect(await allJobs()).toEqual(before);
      c = await company();
      expect(c.lastSuccessAt?.getTime()).toBe(t2.getTime());
      expect(c.nextPollAt?.getTime()).toBe(res.nextPollAt?.getTime());
      expect(c).toMatchObject({ etag: "\"v1\"", lastJobCount: 3, errorStreak: 0 });
    });

    it("reads a board in full again after it was disabled (no stale validator)", async () => {
      await pollBoard(t.db, board, { now: t1, fetch: routeFetch({ [GH]: () => json(ghBoard, 200, { etag: "\"v1\"" }) }) });
      await t.db.update(companies).set({ status: "disabled" });
      const seen: Array<string | null> = [];
      await pollBoard(t.db, board, { now: t2, fetch: routeFetch({ [GH]: (_u, init) => { seen.push(new Headers(init?.headers).get("if-none-match")); return json(ghBoard); } }) });
      expect(seen).toEqual([null]);
      expect((await company()).status).toBe("active");
    });
  });

  describe("board first read", () => {
    it("records the first successful read and keeps it through later reads, full or 304", async () => {
      await pollBoard(t.db, board, { now: t1, fetch: routeFetch({ [GH]: () => json(withJobs(4001, 4002), 200, { etag: "\"v1\"" }) }) });
      expect((await company()).firstReadAt?.getTime()).toBe(t1.getTime());

      await pollBoard(t.db, board, { now: t2, fetch: ghFetch(ghBoard) });
      expect((await company()).firstReadAt?.getTime()).toBe(t1.getTime());
      await pollBoard(t.db, board, { now: t3, fetch: routeFetch({ [GH]: () => new Response(null, { status: 304, headers: { etag: "\"v1\"" } }) }) });
      const c = await company();
      expect(c.lastSuccessAt?.getTime()).toBe(t3.getTime());
      expect(c.firstReadAt?.getTime()).toBe(t1.getTime());

      // Jobs on the first read were first seen at that read; a job that appears later was first seen after it.
      const seen = new Map((await allJobs()).map((j) => [j.externalId, j.firstSeenAt.getTime()]));
      expect(seen.get("4001")).toBe(t1.getTime());
      expect(seen.get("4003")).toBe(t2.getTime());
    });

    it("is not set by a failed read, only by the first one that succeeds", async () => {
      await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: "acme", name: "Acme" });
      await expect(pollBoard(t.db, board, { now: t1, fetch: routeFetch({ [GH]: () => new Response("boom", { status: 500 }) }) })).rejects.toThrow(/500/);
      expect((await company()).firstReadAt).toBeNull();
      await pollBoard(t.db, board, { now: t2, fetch: ghFetch(ghBoard) });
      expect((await company()).firstReadAt?.getTime()).toBe(t2.getTime());
    });
  });

  describe("registry state", () => {
    const candidate = (token = "acme", over: Partial<typeof companies.$inferInsert> = {}) =>
      t.db.insert(companies).values({ atsType: "greenhouse", atsToken: token, name: token, status: "candidate", discoveredVia: "seed:ats-scrapers", ...over });

    it("validates a candidate: jobs found makes it active", async () => {
      await candidate();
      const res = await pollBoard(t.db, board, { now: t1, fetch: ghFetch(ghBoard) });
      expect(res).toMatchObject({ previousStatus: "candidate", status: "active" });
      expect(await company()).toMatchObject({ status: "active", priority: 0, lastJobCount: 3 });
    });

    it("validates a candidate: an empty feed makes it active at low priority, and jobs later restore it", async () => {
      await candidate();
      await pollBoard(t.db, board, { now: t1, fetch: ghFetch({ jobs: [] }) });
      let c = await company();
      expect(c).toMatchObject({ status: "active", priority: -10, lastJobCount: 0 });
      expect(c.emptySince?.getTime()).toBe(t1.getTime());
      await pollBoard(t.db, board, { now: t2, fetch: ghFetch(ghBoard) });
      c = await company();
      expect(c).toMatchObject({ status: "active", priority: 0, emptySince: null });
    });

    it("validates a candidate: not found makes it dead, with a weekly recheck", async () => {
      await candidate();
      const res = await pollBoard(t.db, board, { now: t1, fetch: routeFetch({}) });
      expect(res).toMatchObject({ previousStatus: "candidate", status: "dead", notFound: true });
      const c = await company();
      expect(c.nextPollAt?.getTime()).toBe(t1.getTime() + 168 * HOUR);
    });

    it("does not lower the priority of a curated board that is empty", async () => {
      await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: "acme", name: "Acme", priority: 100 });
      await pollBoard(t.db, board, { now: t1, fetch: ghFetch({ jobs: [] }) });
      expect((await company()).priority).toBe(100);
    });

    it("disables a board that has had no jobs for 14 days, and brings it back when jobs appear", async () => {
      await candidate();
      await pollBoard(t.db, board, { now: t1, fetch: ghFetch({ jobs: [] }) });
      await pollBoard(t.db, board, { now: new Date(t1.getTime() + 13 * 24 * HOUR), fetch: ghFetch({ jobs: [] }) });
      expect((await company()).status).toBe("active");
      const at14 = new Date(t1.getTime() + 14 * 24 * HOUR);
      await pollBoard(t.db, board, { now: at14, fetch: ghFetch({ jobs: [] }) });
      let c = await company();
      expect(c).toMatchObject({ status: "disabled", statusReason: "no jobs for 14 days" });
      expect(c.nextPollAt?.getTime()).toBe(at14.getTime() + 168 * HOUR);
      await pollBoard(t.db, board, { now: new Date(at14.getTime() + 168 * HOUR), fetch: ghFetch(ghBoard) });
      c = await company();
      expect(c).toMatchObject({ status: "active", emptySince: null, statusReason: null });
    });

    it("counts errors once per backoff window, backs off, and disables the board on the fifth in a row", async () => {
      await candidate("acme", { status: "active" });
      const boom = routeFetch({ [GH]: () => new Response("boom", { status: 500 }) });
      const fail = (at: Date) => expect(pollBoard(t.db, board, { now: at, fetch: boom })).rejects.toThrow(/500/);

      await fail(t1);
      let c = await company();
      expect(c).toMatchObject({ errorStreak: 1, status: "active" });
      expect(c.nextPollAt?.getTime()).toBe(t1.getTime() + 30 * 60_000);
      // the queue's quick retry of the same failure is not a second error
      await fail(new Date(t1.getTime() + 60_000));
      expect((await company()).errorStreak).toBe(1);

      let at = new Date(t1.getTime() + 31 * 60_000);
      await fail(at);
      expect((await company()).errorStreak).toBe(2);
      for (const streak of [3, 4]) {
        at = new Date((await company()).nextPollAt!.getTime() + 1000);
        await fail(at);
        expect((await company()).errorStreak).toBe(streak);
      }
      expect((await company()).status).toBe("active");
      at = new Date((await company()).nextPollAt!.getTime() + 1000);
      await fail(at);
      c = await company();
      expect(c).toMatchObject({ errorStreak: 5, status: "disabled", statusReason: "5 failed polls in a row" });
      expect(c.nextPollAt?.getTime()).toBe(at.getTime() + 168 * HOUR);
      expect(c.lastPolledAt).toBeNull();

      // a good read clears the streak
      await pollBoard(t.db, board, { now: new Date(at.getTime() + 168 * HOUR), fetch: ghFetch(ghBoard) });
      expect(await company()).toMatchObject({ errorStreak: 0, status: "active", statusReason: null });
    });

    it("drops an expired boost on the next successful poll and keeps a running one", async () => {
      await candidate("acme", { status: "active", boostUntil: new Date(t1.getTime() - HOUR) });
      await pollBoard(t.db, board, { now: t1, fetch: ghFetch(ghBoard) });
      expect((await company()).boostUntil).toBeNull();
      await t.db.update(companies).set({ boostUntil: new Date(t2.getTime() + HOUR) });
      await pollBoard(t.db, board, { now: t2, fetch: ghFetch(ghBoard) });
      expect((await company()).boostUntil?.getTime()).toBe(t2.getTime() + HOUR);
    });

    it("does not hold rate limiting against the board, but lets the host's other boards go first", async () => {
      await candidate("acme", { status: "active" });
      const limited = routeFetch({ [GH]: () => new Response("", { status: 429 }) });
      await expect(pollBoard(t.db, board, { now: t1, fetch: limited, http: noSleep })).rejects.toBeInstanceOf(RateLimitedError);
      expect(await company()).toMatchObject({ errorStreak: 0, status: "active", lastPolledAt: null, nextPollAt: new Date(t1.getTime() + 30 * 60_000) });
    });

    it("sets next_poll_at from new jobs in the last 7 days, and lane demand shortens fast JSON ATS boards to 45m / 15m", async () => {
      const recent = { jobs: ghBoard.jobs.map((j) => ({ ...j, first_published: "2026-10-30T10:00:00Z" })) };
      const quiet = await pollBoard(t.db, board, { now: t1, fetch: ghFetch(recent) });
      expect(await company()).toMatchObject({ newJobs7d: 3 });
      // 24h / (1 + 3/7) = 16.8h
      expect(quiet.nextPollAt!.getTime() - t1.getTime()).toBe(Math.round(24 * HOUR / (1 + 3 / 7)));
      const wanted = await pollBoard(t.db, board, { now: t1, fetch: ghFetch(recent), demand: 3 });
      expect(wanted.nextPollAt!.getTime() - t1.getTime()).toBe(45 * 60_000);
      const hot = await pollBoard(t.db, board, { now: t1, fetch: ghFetch(recent), demand: 3, matching7d: 3 });
      expect(hot.nextPollAt!.getTime() - t1.getTime()).toBe(15 * 60_000);
    });

    it("counts a job as new by its posting date, not by the day it was first seen", async () => {
      await pollBoard(t.db, board, { now: t1, fetch: ghFetch(ghBoard) }); // fixture jobs were posted in early 2025
      expect(await company()).toMatchObject({ newJobs7d: 1 }); // only the job without a date counts (first seen now)
    });
  });

  it("reports only the genuinely new jobs", async () => {
    await pollBoard(t.db, board, { now: t1, fetch: ghFetch(withJobs(4001, 4002)) });
    const res = await pollBoard(t.db, board, { now: t2, fetch: ghFetch(ghBoard) });
    expect(res).toMatchObject({ added: 1, updated: 2, total: 3 });
    const [row] = await t.db.select().from(jobs).where(and(eq(jobs.externalId, "4003")));
    expect(res.newJobIds).toEqual([row?.id]);
  });

  it("skips blocked boards without any request", async () => {
    const f = routeFetch({});
    expect(await pollBoard(t.db, { atsType: "lever", token: "jobgether" }, { now: t1, fetch: f })).toMatchObject({ skipped: "blocked", added: 0, total: 0, newJobIds: [] });
    await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: "sneaky", name: "Sneaky", blocked: true });
    expect((await pollBoard(t.db, { atsType: "greenhouse", token: "sneaky" }, { now: t1, fetch: f })).skipped).toBe("blocked");
    expect(f).not.toHaveBeenCalled();
    expect(await t.db.select().from(jobs)).toHaveLength(0);
    expect((await t.db.select().from(companies).where(eq(companies.atsToken, "jobgether")))).toHaveLength(0);
  });

  it("drops postings that name a blocked aggregator inside a board", async () => {
    const feed = { jobs: [...withJobs(4001).jobs, { ...ghBoard.jobs[1]!, id: 9001, company_name: "Jobgether" }] };
    const res = await pollBoard(t.db, board, { now: t1, fetch: ghFetch(feed) });
    expect(res).toMatchObject({ added: 1, total: 1 });
  });

  it("strips NUL characters that Postgres text cannot store", async () => {
    const feed = { jobs: [{ ...ghBoard.jobs[0]!, first_published: RECENT, title: "Eng\u0000ineer", content: "&lt;p&gt;a\u0000b&lt;/p&gt;" }] };
    await pollBoard(t.db, board, { now: t1, fetch: ghFetch(feed) });
    expect((await allJobs())[0]).toMatchObject({ title: "Engineer", descriptionText: "ab" });
  });

  it("backs a host off after repeated rate limiting, and a failing feed does not count as a poll", async () => {
    const limited = routeFetch({ [GH]: () => new Response("", { status: 429 }) });
    const backoff = new HostBackoff(2);
    const opts = { now: t1, fetch: limited, http: noSleep, backoff };
    await expect(pollBoard(t.db, board, opts)).rejects.toBeInstanceOf(RateLimitedError);
    await expect(pollBoard(t.db, board, opts)).rejects.toBeInstanceOf(RateLimitedError);
    const calls = limited.mock.calls.length;
    await expect(pollBoard(t.db, board, opts)).rejects.toBeInstanceOf(HostBackedOffError);
    expect(limited.mock.calls.length).toBe(calls);
    expect(backoff.isBackedOff("boards-api.greenhouse.io")).toBe(true);

    await expect(pollBoard(t.db, board, { now: t1, fetch: routeFetch({ [GH]: () => new Response("boom", { status: 500 }) }) })).rejects.toThrow(/500/);
    const rows = await t.db.select().from(companies);
    expect(rows.every((c) => c.lastPolledAt === null)).toBe(true);
  });

  it("disables a board whose host answers 401/403, without retries, and rechecks it in a week", async () => {
    const wd = { atsType: "workday", token: "acme|wd5|External" } as const;
    await t.db.insert(companies).values({ atsType: "workday", atsToken: wd.token, name: "Acme", status: "active" });
    const f = routeFetch({ "https://": () => new Response("", { status: 403 }) });
    await expect(pollBoard(t.db, wd, { now: t1, fetch: f })).rejects.toBeInstanceOf(BlockedByHostError);
    const c = await company();
    expect(c).toMatchObject({ status: "disabled", statusReason: "blocked by host (403)", errorStreak: 0 });
    expect(c.nextPollAt?.getTime()).toBe(t1.getTime() + 168 * HOUR);
  });

  it("disables a board whose feed robots.txt disallows, without reading the feed, and rechecks it in a week", async () => {
    await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: "acme", name: "Acme", status: "active" });
    const f = routeFetch({ "https://boards-api.greenhouse.io/robots.txt": () => new Response("User-agent: *\nDisallow: /v1/\n"), [GH]: () => json(ghBoard) });
    await expect(pollBoard(t.db, board, { now: t1, fetch: f })).rejects.toBeInstanceOf(RobotsDisallowedError);
    expect(f).toHaveBeenCalledTimes(1);
    const c = await company();
    expect(c).toMatchObject({ status: "disabled", statusReason: "disallowed by robots.txt", errorStreak: 0 });
    expect(c.nextPollAt?.getTime()).toBe(t1.getTime() + 168 * HOUR);
    expect(await allJobs()).toHaveLength(0);
  });

  it("uses the registry name for systems whose feed has no company name", async () => {
    const wd = { atsType: "workday", token: "acme|wd5|External" } as const;
    await t.db.insert(companies).values({ atsType: "workday", atsToken: wd.token, name: "Initech Systems" });
    const job = feedJob("R-1", { atsType: "workday", companyToken: wd.token, title: "Engineer" });
    await withConnector("workday", serving(() => ({ jobs: [job], complete: true })), () => pollBoard(t.db, wd, { now: t1 }));
    expect((await t.db.select().from(jobs))[0]?.dedupeKey).toBe(dedupeKey({ companyName: "Initech Systems", title: "Engineer", location: null }));
  });
});

describe("pollBoard: US jobs only", () => {
  it("stores a job outside the US as not US, without its text, and never as fresh", async () => {
    const jobAt = (id: number, location: string) => ({ id, title: "Machine Learning Engineer", absolute_url: `https://job-boards.greenhouse.io/acme/jobs/${id}`, first_published: RECENT, location: { name: location }, content: "Train models." });
    const r = await pollBoard(t.db, board, { now: t1, fetch: ghFetch({ jobs: [jobAt(1, "Austin, TX"), jobAt(2, "London, United Kingdom"), jobAt(3, "Remote - Philippines")] }) });
    expect(r).toMatchObject({ added: 3, trimmed: 2 });
    const rows = await allJobs();
    expect(rows.map((j) => [j.externalId, j.us, j.descriptionText])).toEqual([["1", true, "Train models."], ["2", false, ""], ["3", false, ""]]);
    const visible = await t.db.select({ id: jobs.externalId }).from(jobs).innerJoin(companies, eq(companies.id, jobs.companyId)).where(freshJobSql(t1));
    expect(visible.map((v) => v.id)).toEqual(["1"]);
  });
});

describe("pollBoard: only fresh jobs keep their description", () => {
  const old = new Date(t1.getTime() - (DISCOVERY_AGE_HOURS + 28) * HOUR);
  const fresh = new Date(t1.getTime() - 2 * HOUR);
  const texts = async () => Object.fromEntries((await allJobs()).map((r) => [r.externalId, r.descriptionText]));
  const read = (list: NormalizedJob[], now: Date) => withConnector("greenhouse", serving(() => ({ jobs: list, complete: true })), () => pollBoard(t.db, board, { now }));

  it("stores a job posted more than 21 days ago, or undated on the board's first read, without its description", async () => {
    const res = await read([feedJob("old", { postedAt: old }), feedJob("new", { postedAt: fresh }), feedJob("undated")], t1);
    expect(res).toMatchObject({ added: 3, trimmed: 2 });
    expect(await texts()).toEqual({ new: "text", old: "", undated: "" });
  });

  it("keeps descriptions of confirmed older jobs for discovery", async () => {
    await read([feedJob("confirmed", { postedAt: new Date(t1.getTime() - 20 * 24 * HOUR) })], t1);
    expect(await texts()).toEqual({ confirmed: "text" });
  });

  it("does not refill a trimmed job on later polls, and keeps the text of an undated job first seen on a later read", async () => {
    const list = [feedJob("old", { postedAt: old }), feedJob("undated")];
    await read(list, t1);
    const res = await read([...list, feedJob("later")], t2);
    expect(res).toMatchObject({ added: 1, updated: 2, trimmed: 2 });
    expect(await read([...list, feedJob("later")], t3)).toMatchObject({ trimmed: 2 });
    expect(await texts()).toEqual({ later: "text", old: "", undated: "" });
  });

  it("keeps the text an older job got back for a user, and refills a job whose feed dates it recently again", async () => {
    await read([feedJob("needed", { postedAt: old }), feedJob("reposted", { postedAt: old })], t1);
    // A pasted link or an application read the posting again (addJobByUrl, fillJobDescription).
    await t.db.update(jobs).set({ descriptionText: "read again" }).where(eq(jobs.externalId, "needed"));
    await read([feedJob("needed", { postedAt: old }), feedJob("reposted", { postedAt: t2 })], t2);
    expect(await texts()).toEqual({ needed: "read again", reposted: "text" });
  });
});
