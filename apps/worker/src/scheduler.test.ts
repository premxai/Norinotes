import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { boardCandidates, companies, eq, jobs, lanes, users } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import type { BrowserPool } from "@norinote/apply";
import { CONNECTORS } from "@norinote/ingest";
import { JOBS, MemoryQueue } from "@norinote/queue";
import { loadConfig, type WorkerConfig } from "./config.js";
import { createLogger, silentLogger } from "./log.js";
import { startWorker, type Worker } from "./worker.js";

const NOW = new Date("2026-10-31T12:00:00Z");
const HOUR = 3_600_000;
const config = (over: Partial<WorkerConfig> = {}): WorkerConfig => ({ ...loadConfig({}), matchBatchMs: 0, explainTop: 0, ...over });
const stubPool = { run: async () => { throw new Error("no browser"); }, warmUp: async () => {}, stats: () => ({}), close: async () => {} } as unknown as BrowserPool;

let t: TestDb;
let worker: Worker | undefined;
beforeAll(async () => { t = await createTestDb(); });
afterAll(() => t.close());
afterEach(async () => { await worker?.stop(); worker = undefined; });

const ghBoard = (token: string, titles: string[]) => ({
  jobs: titles.map((title, i) => ({
    id: i + 1, title, absolute_url: `https://boards.greenhouse.io/${token}/jobs/${i + 1}`, first_published: "2026-10-29T09:00:00Z",
    location: { name: "Remote - US" }, company_name: token, content: `&lt;p&gt;${title}&lt;/p&gt;`,
  })),
});
const greenhouseFetch = (boards: Record<string, string[]>): typeof fetch => (async (input: string | URL | Request) => {
  const url = String(input);
  const m = url.match(/boards\/([^/]+)\/jobs\?content=true&pay_transparency=true$/);
  const titles = m ? boards[m[1]!] : undefined;
  if (!titles) return new Response("not found", { status: 404 });
  return new Response(JSON.stringify(ghBoard(m![1]!, titles)), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

async function start(queue: MemoryQueue, over: Partial<WorkerConfig>, fetch: typeof globalThis.fetch, extra: Parameters<typeof startWorker>[0] = {}) {
  worker = await startWorker({ db: t.db, queue, config: config(over), log: silentLogger, now: () => NOW, scheduler: false, seed: false, pool: stubPool, fetch, ...extra });
  return worker;
}
const reset = async () => { await t.db.delete(jobs); await t.db.delete(companies); await t.db.delete(lanes); };

describe("scheduler", () => {
  it("validates candidates with their first poll: jobs found -> active, not found -> dead", async () => {
    await reset();
    await t.db.insert(companies).values([
      { atsType: "greenhouse", atsToken: "real", name: "Real", status: "candidate", discoveredVia: "seed:ats-scrapers" },
      { atsType: "greenhouse", atsToken: "ghost", name: "Ghost", status: "candidate", discoveredVia: "seed:ats-scrapers" },
    ]);
    const lines: Array<Record<string, unknown>> = [];
    const queue = new MemoryQueue();
    await start(queue, {}, greenhouseFetch({ real: ["Backend Engineer"] }), { log: createLogger((l) => lines.push(JSON.parse(l)), () => NOW) });
    expect(await worker!.consumers.enqueueValidations()).toBe(2);
    await queue.drain();
    const rows = await t.db.select().from(companies);
    expect(rows.find((r) => r.atsToken === "real")).toMatchObject({ status: "active", lastJobCount: 1 });
    expect(rows.find((r) => r.atsToken === "ghost")).toMatchObject({ status: "dead", notFoundSince: NOW });
    const polls = lines.filter((l) => l.queue === JOBS.ingestPollBoard);
    expect(polls.map((l) => l.validated).sort()).toEqual(["active", "dead"]);
    // validated boards are not due again soon, the dead one only in a week
    expect(await worker!.consumers.enqueueDueBoards()).toBe(0);
  });

  it("gives candidates their own budget, so a long seed list does not crowd out live boards", async () => {
    await reset();
    for (let i = 0; i < 6; i++) await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: `seed${i}`, name: `Seed ${i}`, status: "candidate" });
    await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: "live", name: "Live", priority: 100 });
    const queue = new MemoryQueue();
    await start(queue, { validatePerRun: 2, boardsPerRun: 1, hostBoardsPerRun: 50 }, greenhouseFetch({}));
    expect(await worker!.consumers.enqueueDueBoards()).toBe(3);
    await queue.drain();
    const dead = await t.db.select().from(companies).where(eq(companies.status, "dead"));
    expect(dead).toHaveLength(2); // two validated (and not found); the other four wait for the next run
  });

  it("queues at most hostBoardsPerRun boards per host group in one run", async () => {
    await reset();
    for (let i = 0; i < 5; i++) await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: `g${i}`, name: `G${i}`, host: "boards-api.greenhouse.io", nextPollAt: new Date(NOW.getTime() - i * HOUR) });
    for (let i = 0; i < 3; i++) await t.db.insert(companies).values({ atsType: "lever", atsToken: `l${i}`, name: `L${i}`, host: "api.lever.co" });
    const queue = new MemoryQueue();
    await start(queue, { hostBoardsPerRun: 2 }, greenhouseFetch({}));
    expect(await worker!.consumers.enqueueDueBoards()).toBe(4);
  });

  it("shortens next_poll_at for a board whose jobs fit enabled lanes", async () => {
    await reset();
    const [u] = await t.db.insert(users).values({ email: "demand@example.test", passwordHash: "x" }).returning();
    await t.db.insert(lanes).values({ userId: u!.id, name: "Backend", titles: ["Backend Engineer"], locations: [], remote: true });
    const [wanted] = await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: "wanted", name: "Wanted" }).returning();
    const [plain] = await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: "plain", name: "Plain" }).returning();
    // Both boards already know one job, so demand is visible before the poll.
    await t.db.insert(jobs).values({ companyId: wanted!.id, atsType: "greenhouse", externalId: "x1", title: "Backend Engineer", applyUrl: "https://x.test", dedupeKey: "kw" });
    await t.db.insert(jobs).values({ companyId: plain!.id, atsType: "greenhouse", externalId: "x2", title: "Cook", applyUrl: "https://x.test", dedupeKey: "kp" });
    const queue = new MemoryQueue();
    await start(queue, {}, greenhouseFetch({ wanted: ["Backend Engineer", "Backend Engineer II"], plain: ["Cook", "Cook II"] }));
    await worker!.consumers.enqueueDueBoards();
    await queue.drain();
    const rows = await t.db.select().from(companies);
    const wait = (token: string) => rows.find((r) => r.atsToken === token)!.nextPollAt!.getTime() - NOW.getTime();
    // Greenhouse is a fast JSON ATS board: lane demand shortens the poll to 45 minutes.
    expect(wait("wanted")).toBe(45 * 60_000);
    expect(wait("wanted")).toBeLessThan(wait("plain"));
    expect(wait("plain")).toBeGreaterThan(8 * HOUR);
  });

  it("limits polls at once per host group to the job system limit (Workable 2, Workday by cluster)", async () => {
    await reset();
    const make = { workable: (i: number) => `w${i}`, workday: (i: number) => `t${i}|wd5|S` } as const;
    for (const atsType of ["workable", "workday"] as const) {
      for (let i = 0; i < 6; i++) await t.db.insert(companies).values({ atsType, atsToken: make[atsType](i), name: `${atsType}${i}` });
    }
    const active = new Map<string, number>();
    const peak = new Map<string, number>();
    const originals = { workable: CONNECTORS.workable, workday: CONNECTORS.workday };
    for (const atsType of ["workable", "workday"] as const) {
      CONNECTORS[atsType] = {
        ...originals[atsType], ready: true,
        listJobs: async () => {
          active.set(atsType, (active.get(atsType) ?? 0) + 1);
          peak.set(atsType, Math.max(peak.get(atsType) ?? 0, active.get(atsType)!));
          await new Promise((r) => setTimeout(r, 20));
          active.set(atsType, active.get(atsType)! - 1);
          return { jobs: [], complete: true };
        },
      };
    }
    try {
      const queue = new MemoryQueue();
      await start(queue, { pollConcurrency: 12, hostBoardsPerRun: 50 }, greenhouseFetch({}));
      await worker!.consumers.enqueueDueBoards();
      await queue.drain();
    } finally { Object.assign(CONNECTORS, originals); }
    expect(peak.get("workable")).toBe(2);
    expect(peak.get("workday")).toBeGreaterThan(2);
    expect(peak.get("workday")).toBeLessThanOrEqual(8);
  });

  it("does not poll a board outside the engine scope, even one queued before the scope was set", async () => {
    await reset();
    const [oracle] = await t.db.insert(companies).values({ atsType: "oracle", atsToken: "acme|US", name: "Acme" }).returning();
    let calls = 0;
    const counting: typeof fetch = (async () => { calls++; return new Response("{}", { status: 200 }); }) as typeof fetch;
    const lines: Array<Record<string, unknown>> = [];
    const queue = new MemoryQueue();
    await start(queue, { engineAts: ["greenhouse"] }, counting, { log: createLogger((l) => lines.push(JSON.parse(l)), () => NOW) });
    await queue.enqueue(JOBS.ingestPollBoard, { companyId: oracle!.id });
    await queue.drain();
    expect(calls).toBe(0);
    expect(lines.find((l) => l.queue === JOBS.ingestPollBoard)).toMatchObject({ skipped: "outside_engine" });
  });

  it("drops the polls of a host that is refusing us and takes the boards up again after its cooldown", async () => {
    await reset();
    await t.db.insert(companies).values(["a", "b", "c", "d"].map((token) => ({ atsType: "greenhouse" as const, atsToken: token, name: token, status: "active" as const })));
    let refusing = true;
    let calls = 0;
    const host: typeof fetch = (async (input: string | URL | Request) => {
      if (String(input).endsWith("/robots.txt")) return new Response("", { status: 404 });
      calls++;
      return refusing ? new Response("slow down", { status: 429, headers: { "retry-after": "120" } })
        : new Response(JSON.stringify({ jobs: [] }), { status: 200 });
    }) as typeof fetch;
    const queued: Array<{ delayed: boolean }> = [];
    class RecordingQueue extends MemoryQueue {
      override async enqueue(...args: Parameters<MemoryQueue["enqueue"]>) {
        const id = await super.enqueue(...args);
        if (id && args[0] === JOBS.ingestPollBoard) queued.push({ delayed: !!args[2]?.delaySeconds });
        return id;
      }
    }
    const lines: Array<Record<string, unknown>> = [];
    // Before the worker starts: the host back-off keeps the clock it was created with.
    const clock = vi.spyOn(Date, "now");
    await start(new RecordingQueue(), { pollConcurrency: 1, boardsPerRun: 10, hostBoardsPerRun: 10 }, host, { log: createLogger((l) => lines.push(JSON.parse(l)), () => NOW) });
    const dropped = () => lines.filter((l) => l.queue === JOBS.ingestPollBoard && l.backedOff).length;
    try {
      expect(await worker!.consumers.enqueueDueBoards()).toBe(4);
      await vi.waitFor(() => expect(dropped()).toBe(3), { timeout: 10_000 });
      // One request found out; the other three boards cost none, and none of them queued a retry of its own.
      expect(calls).toBe(1);
      expect(queued).toHaveLength(4);
      // While the host is cooling down its boards take no place in a run.
      expect(await worker!.consumers.enqueueDueBoards()).toBe(0);

      // After the cooldown, still inside the 15-minute dedupe window: the dropped boards are read.
      refusing = false;
      const later = Date.now() + 121_000;
      clock.mockImplementation(() => later);
      expect(await worker!.consumers.enqueueDueBoards()).toBe(3);
      await vi.waitFor(() => expect(calls).toBeGreaterThanOrEqual(4), { timeout: 10_000 });
      expect(queued.some((q) => q.delayed)).toBe(false);
    } finally { clock.mockRestore(); }
  });

  it("gives a run's places to other boards while the first ones still wait in the queue", async () => {
    await reset();
    await t.db.insert(companies).values(["a", "b", "c", "d"].map((token) => ({ atsType: "greenhouse" as const, atsToken: token, name: token, status: "active" as const })));
    let release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const slow: typeof fetch = (async (input: string | URL | Request) => {
      if (String(input).endsWith("/robots.txt")) return new Response("", { status: 404 });
      await gate;
      return new Response(JSON.stringify({ jobs: [] }), { status: 200 });
    }) as typeof fetch;
    const queue = new MemoryQueue();
    const ids: string[] = [];
    const enqueue = queue.enqueue.bind(queue);
    queue.enqueue = async (name, payload, opts) => { const id = await enqueue(name, payload, opts); if (id && name === JOBS.ingestPollBoard) ids.push((payload as { companyId: string }).companyId); return id; };
    await start(queue, { boardsPerRun: 2, hostBoardsPerRun: 4 }, slow);
    try {
      expect(await worker!.consumers.enqueueDueBoards()).toBe(2);
      expect(await worker!.consumers.enqueueDueBoards()).toBe(2);
      expect(new Set(ids).size).toBe(4);
      // The host's whole share is waiting: it gets no more.
      expect(await worker!.consumers.enqueueDueBoards()).toBe(0);
    } finally { release(); }
    await queue.drain();
  });
});

describe("board discovery", () => {
  it("verifies due candidates within the engine scope, promotes the good ones and logs the outcomes", async () => {
    await reset();
    await t.db.delete(boardCandidates);
    await t.db.insert(boardCandidates).values([
      { atsType: "greenhouse", atsToken: "strong", name: "Strong", sources: ["seed:open-jobs"] },
      { atsType: "greenhouse", atsToken: "weak", name: "Weak", sources: ["seed:open-jobs"] },
      { atsType: "lever", atsToken: "elsewhere", name: "Elsewhere", sources: ["seed:open-jobs"] },
    ]);
    const lines: Array<Record<string, unknown>> = [];
    await start(new MemoryQueue(), { engineAts: ["greenhouse"] }, greenhouseFetch({
      strong: ["Machine Learning Engineer", "Senior Product Manager"], weak: ["Account Executive"],
    }), { log: createLogger((l) => lines.push(JSON.parse(l)), () => NOW) });
    expect(await worker!.consumers.verifyDiscoveredBoards()).toBe(1);
    const rows = await t.db.select().from(boardCandidates);
    expect(Object.fromEntries(rows.map((r) => [r.atsToken, r.status]))).toEqual({ strong: "promoted", weak: "low_value", elsewhere: "new" });
    expect(rows.find((r) => r.atsToken === "strong")!.targetJobs).toEqual({ ai_ml: 1, product: 1 });
    const [company] = await t.db.select().from(companies).where(eq(companies.atsToken, "strong"));
    expect(company).toMatchObject({ status: "active", discoveredVia: "seed:open-jobs" });
    expect(lines.find((l) => l.event === "discovery.verify")).toMatchObject({ ok: true, verified: 2, promoted: 1, low_value: 1 });
  });

  it("is off unless DISCOVERY_EVERY_MINUTES is set", () => {
    expect(loadConfig({}).discoveryEveryMs).toBe(0);
    expect(loadConfig({ DISCOVERY_EVERY_MINUTES: "30", DISCOVERY_BATCH: "10" })).toMatchObject({ discoveryEveryMs: 1_800_000, discoveryBatch: 10 });
  });
});
