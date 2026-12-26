import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { createFakeProvider, setProvider } from "@norinote/ai";
import { DISCOVERY_AGE_HOURS, applications, applicationSends, applyBatches, careerPoints, companies, eq, inboxMessages, jobSpecs, jobs, lanes, missedJobChecks, profiles, resumes, runEvents, shortlist, users, type Db } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { drainBatches, retryApplication, SERVER_SENDS, setNoriPaused, type BrowserPool, type Driver, type FillResult, type Preparer } from "@norinote/apply";
import { saveAnswer } from "@norinote/answers";
import { embedCareerPoints } from "@norinote/graph";
import { assignInboxAddress, receiveInbound } from "@norinote/inbox";
import type { JobSpecModelOutput } from "@norinote/match";
import { MemoryQueue, JOBS } from "@norinote/queue";
import { stapplyServer } from "../../../packages/ingest/src/__fixtures__/stapply.js";
import { loadConfig, type WorkerConfig } from "./config.js";
import { createLogger, silentLogger } from "./log.js";
import { startWorker, type Worker } from "./worker.js";

const NOW = new Date("2026-10-31T12:00:00Z");
const config = (over: Partial<WorkerConfig> = {}): WorkerConfig => ({ ...loadConfig({}), matchBatchMs: 0, explainTop: 0, ...over });

let t: TestDb;
let savedSubmit: string | undefined;
beforeAll(async () => {
  t = await createTestDb();
  savedSubmit = process.env.ALLOW_REAL_SUBMIT;
  delete process.env.ALLOW_REAL_SUBMIT; // every apply in these tests is a dry run
});
afterAll(async () => {
  if (savedSubmit !== undefined) process.env.ALLOW_REAL_SUBMIT = savedSubmit;
  await t.close();
});
afterEach(() => setProvider(null));

let n = 0;
async function seedUser(db: Db, opts: { workAuth?: Record<string, unknown> } = {}): Promise<string> {
  const [u] = await db.insert(users).values({ email: `w${n++}@example.test`, passwordHash: "x" }).returning();
  await db.insert(profiles).values({
    userId: u!.id, location: "Austin, TX", contact: { name: "Ada Lovelace", email: "ada@example.test" },
    workAuth: opts.workAuth ?? { US: { authorized: true, needsSponsorship: false } },
  });
  return u!.id;
}

// ---------------------------------------------------------------------------------------------------------------------
// Ingest -> understand -> match
// ---------------------------------------------------------------------------------------------------------------------

const BOARD_URL = "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true&pay_transparency=true";
const feed = {
  jobs: [
    {
      id: 9001, title: "Backend Engineer", absolute_url: "https://boards.greenhouse.io/acme/jobs/9001", first_published: "2026-10-30T09:00:00Z",
      location: { name: "Remote - US" }, company_name: "Acme Robotics",
      content: "&lt;p&gt;Backend Engineer. Build backend APIs in Python on Kubernetes with PostgreSQL. Own services end to end.&lt;/p&gt;",
    },
    {
      id: 9002, title: "Marketing Manager", absolute_url: "https://boards.greenhouse.io/acme/jobs/9002", first_published: "2026-10-30T09:00:00Z",
      location: { name: "Remote - US" }, company_name: "Acme Robotics",
      content: "&lt;p&gt;Marketing Manager. Plan campaigns and run events.&lt;/p&gt;",
    },
  ],
};
const mockFetch = (calls: string[]): typeof fetch => (async (input: string | URL | Request) => {
  const url = String(input);
  calls.push(url);
  if (url === BOARD_URL) return new Response(JSON.stringify(feed), { status: 200, headers: { "content-type": "application/json" } });
  return new Response("not found", { status: 404 });
}) as typeof fetch;

const specFor = (over: Partial<JobSpecModelOutput> = {}): JobSpecModelOutput => ({
  pay: null,
  mustHaves: [{ text: "Python", weight: 0.9 }, { text: "Kubernetes", weight: 0.6 }], niceToHaves: [{ text: "PostgreSQL", weight: 0.3 }],
  skills: [
    { name: "Python", level: "advanced", years: null, required: true },
    { name: "Kubernetes", level: "working", years: null, required: true },
    { name: "PostgreSQL", level: "working", years: null, required: false },
  ],
  seniority: "mid", roleFamily: "backend engineering", yearsMin: null,
  location: { remote: "remote", countries: ["United States"], cities: [] },
  citizenshipRequired: false, clearanceRequired: false, sponsorship: "unknown", responsibilities: ["Build APIs"], ...over,
});

describe("worker: poll, understand, match", () => {
  let worker: Worker;
  let queue: MemoryQueue;
  const fetched: string[] = [];

  beforeEach(() => {
    fetched.length = 0;
    setProvider(createFakeProvider({ chat: (req) => (req.jsonSchema?.name === "job_spec" ? specFor() : undefined) }));
  });
  afterEach(async () => { await worker?.stop(); });

  it("polls a due board, understands its jobs, and the batched match puts the right one on the shortlist", async () => {
    const [company] = await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: "acme", name: "Acme Robotics" }).returning();
    const userId = await seedUser(t.db);
    await t.db.insert(lanes).values({ userId, name: "Backend", titles: ["Backend Engineer"], locations: [], remote: true, minFit: 0.2 });
    await t.db.insert(careerPoints).values({
      userId, kind: "role", title: "Backend Engineer", org: "Initech", startDate: "2022-01", endDate: null, skills: ["Python", "Kubernetes", "PostgreSQL"],
      text: "Backend Engineer. Built backend APIs in Python on Kubernetes with PostgreSQL. Owned services end to end.",
    });
    await embedCareerPoints(t.db, userId);

    queue = new MemoryQueue();
    worker = await startWorker({ db: t.db, queue, config: config(), log: silentLogger, fetch: mockFetch(fetched), now: () => NOW, scheduler: false, seed: false, pool: stubPool().pool });

    // The scheduler finds the board once; asking again while it is queued adds nothing.
    expect(await worker.consumers.enqueueDueBoards()).toBe(1);
    expect(await worker.consumers.enqueueDueBoards()).toBe(0);
    await queue.drain();
    // robots.txt first (a 404 here: nothing disallowed), then the feed.
    expect(fetched).toEqual(["https://boards-api.greenhouse.io/robots.txt", BOARD_URL]);

    const rows = await t.db.select().from(jobs).where(eq(jobs.companyId, company!.id));
    expect(rows.map((j) => j.title).sort()).toEqual(["Backend Engineer", "Marketing Manager"]);
    // Only the job that fits a lane is read by the model; the marketing job waits until somebody's lane fits it.
    const backendJob = rows.find((j) => j.title === "Backend Engineer")!;
    expect((await t.db.select().from(jobSpecs)).map((r) => r.jobId)).toEqual([backendJob.id]);
    expect(queue.stats(JOBS.understandJob)).toMatchObject({ completed: 1, failed: 0 });

    // The understood job waits for the batch window, then one match.new-jobs run covers it.
    expect(queue.stats(JOBS.matchNewJobs).completed).toBe(0);
    await worker.consumers.flushMatchBatch();
    await queue.drain();
    expect(queue.stats(JOBS.matchNewJobs)).toMatchObject({ completed: 1, failed: 0 });

    const list = await t.db.select({ jobId: shortlist.jobId, fit: shortlist.fit, status: shortlist.status }).from(shortlist).where(eq(shortlist.userId, userId));
    const backend = rows.find((j) => j.title === "Backend Engineer")!;
    expect(list.map((r) => r.jobId)).toEqual([backend.id]);
    expect(list[0]).toMatchObject({ status: "new" });
    expect(list[0]!.fit).toBeGreaterThan(0.2);
    expect(queue.failures()).toEqual([]);

    // The board was just polled, so it is not due again for hours.
    expect(await worker.consumers.enqueueDueBoards()).toBe(0);
  });

  it("match.user rebuilds a shortlist from the stored index", async () => {
    const userId = await seedUser(t.db);
    await t.db.insert(lanes).values({ userId, name: "Backend", titles: ["Backend Engineer"], locations: [], remote: true, minFit: 0.2 });
    await t.db.insert(careerPoints).values({
      userId, kind: "role", title: "Backend Engineer", org: "Initech", startDate: "2022-01", endDate: null, skills: ["Python", "Kubernetes", "PostgreSQL"],
      text: "Backend Engineer. Built backend APIs in Python on Kubernetes with PostgreSQL. Owned services end to end.",
    });
    queue = new MemoryQueue();
    worker = await startWorker({ db: t.db, queue, config: config(), log: silentLogger, now: () => NOW, scheduler: false, seed: false, pool: stubPool().pool });
    await queue.enqueue(JOBS.matchUser, { userId, reason: "graph" });
    await queue.drain();
    expect(queue.failures()).toEqual([]);
    // Jobs from the previous test are in the database, so the rebuild finds the backend job.
    const list = await t.db.select().from(shortlist).where(eq(shortlist.userId, userId));
    expect(list.length).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Prepare and apply
// ---------------------------------------------------------------------------------------------------------------------

function stubPool() {
  const state = { runs: 0, labels: [] as string[] };
  const pool: BrowserPool = {
    artifactsDir: "/tmp/artifacts",
    async run(label, fn) {
      state.runs++;
      state.labels.push(label);
      const value = await fn({} as Page, { context: {} as never, keepArtifacts: () => {}, screenshot: async (tag) => `/tmp/artifacts/${tag}.png` });
      return { value, artifacts: {} };
    },
    warmUp: async () => {},
    stats: () => ({ size: 3, active: 0, waiting: 0, browserLaunched: true, launches: 1 }),
    close: async () => {},
  };
  return { pool, state };
}

const filled = (): FillResult => ({
  status: "filled", formUrl: "https://x.test/form", durationMs: 10, pending: [],
  fields: [{ label: "First Name", value: "Ada", kind: "text" }], files: [{ label: "Resume/CV", path: "/tmp/resume.pdf" }],
});

function stubDriver(fill: (answers: Record<string, string>, call: number) => FillResult) {
  const calls: Array<Record<string, string>> = [];
  const driver: Driver = {
    name: "greenhouse",
    detect: () => true,
    formUrl: () => null,
    async fill(_page, ctx) { calls.push({ ...ctx.answers }); return fill(ctx.answers, calls.length); },
    async submit() { throw new Error("a dry run must never submit"); },
  };
  return { driver, calls };
}

/** Writes a resume row the way the real Preparer does (tailor sets `resume_id`), then reports prepared. */
function stubPreparer(db: Db): Preparer & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async prepare(applicationId) {
      calls.push(applicationId);
      const [owner] = await db.select({ version: users.evidenceVersion }).from(applications)
        .innerJoin(users, eq(applications.userId, users.id)).where(eq(applications.id, applicationId));
      const [r] = await db.insert(resumes).values({ applicationId, evidenceVersion: owner!.version, content: {}, pdfPath: "/tmp/resume.pdf" }).returning();
      await db.update(applications).set({ resumeId: r!.id }).where(eq(applications.id, applicationId));
      return { outcome: "prepared" };
    },
  };
}

async function seedApplication(db: Db, userId: string, title = "Backend Engineer", token = `apply${n++}`): Promise<string> {
  const [c] = await db.insert(companies).values({ atsType: "greenhouse", atsToken: token, name: "Acme Robotics" }).returning();
  const [j] = await db.insert(jobs).values({
    companyId: c!.id, atsType: "greenhouse", externalId: `e${n++}`, title, location: "Remote", remote: true, descriptionText: "", applyUrl: "https://boards.greenhouse.io/acme/jobs/1", dedupeKey: `d${n++}`,
  }).returning();
  const [a] = await db.insert(applications).values({ userId, jobId: j!.id, status: "queued" }).returning();
  return a!.id;
}

const statusOf = async (db: Db, id: string) => (await db.select().from(applications).where(eq(applications.id, id)))[0]!;

/**
 * The one promise of the switch (packages/apply/src/person-sends.ts): while it is off, no way of starting an application
 * opens an employer's page here, let alone presses Submit, even with ALLOW_REAL_SUBMIT=true as in production.
 */
describe("worker: with server sending off, nothing presses Submit", () => {
  const env = process.env.ALLOW_REAL_SUBMIT;
  beforeAll(() => { process.env.ALLOW_REAL_SUBMIT = "true"; });
  afterAll(() => { if (env === undefined) delete process.env.ALLOW_REAL_SUBMIT; else process.env.ALLOW_REAL_SUBMIT = env; });

  it("one with answers missing goes on to its form when it is in line, and waits for the answers when it is not", async () => {
    const queue = new MemoryQueue(), made = stubPreparer(t.db);
    const why = { id: "field:why", text: "Why us?", type: "textarea" as const, options: [], required: true };
    const preparer: Preparer = { prepare: async (id) => { await made.prepare(id); return { outcome: "needs_user", reason: "The form asks 1 question only you can answer.", pending: [why] }; } };
    const worker = await startWorker({
      db: t.db, queue, config: config(), log: silentLogger, now: () => NOW, scheduler: false, seed: false, pool: stubPool().pool, preparer,
      fetch: (async () => new Response("not found", { status: 404 })) as typeof globalThis.fetch, applyOverrides: { drivers: [], stillOpen: undefined },
    });
    try {
      const after: Record<string, typeof applications.$inferSelect> = {};
      for (const inLine of [true, false]) {
        const userId = await seedUser(t.db), id = await seedApplication(t.db, userId, `missing ${inLine}`);
        await t.db.update(applications).set({ approvedAt: NOW }).where(eq(applications.id, id));
        if (inLine) await t.db.insert(applicationSends).values({ applicationId: id, userId });
        await queue.enqueue(JOBS.prepareApplication, { applicationId: id });
        await queue.drain();
        after[String(inLine)] = (await t.db.select().from(applications).where(eq(applications.id, id)))[0]!;
      }
      expect(after.true).toMatchObject({ status: "ready_to_finish", pendingQuestions: [], receipt: { leftForPage: ["Why us?"] } });
      expect(after.false).toMatchObject({ status: "needs_user", pendingQuestions: [why] });
      expect(queue.stats(JOBS.applyRun)).toMatchObject({ completed: 0, failed: 0 });
    } finally {
      await worker.stop();
    }
  });

  it("whichever way it was started", async () => {
    expect([...SERVER_SENDS]).toEqual([]); // as shipped
    const queue = new MemoryQueue();
    const pool = stubPool();
    const touched: string[] = [];
    const driver: Driver = {
      name: "greenhouse", detect: () => true, formUrl: () => null,
      async fill() { touched.push("fill"); return filled(); },
      async submit() { touched.push("submit"); return { status: "submitted", submitClicked: true, durationMs: 1 } as never; },
    };
    const worker = await startWorker({
      db: t.db, queue, config: config(), log: silentLogger, now: () => NOW, scheduler: false, seed: false, pool: pool.pool, preparer: stubPreparer(t.db),
      fetch: (async () => new Response("not found", { status: 404 })) as typeof globalThis.fetch, applyOverrides: { drivers: [driver], stillOpen: undefined },
    });
    const change = (id: string, to: Partial<typeof applications.$inferInsert>) => t.db.update(applications).set(to).where(eq(applications.id, id));
    const lost = new Date(NOW.getTime() - 30 * 60_000);
    const started: Record<string, string> = {};
    const app = async (name: string, to: Partial<typeof applications.$inferInsert> = {}) => {
      const userId = await seedUser(t.db);
      const id = started[name] = await seedApplication(t.db, userId, name);
      if (Object.keys(to).length) await change(id, to);
      return { id, userId };
    };
    const prepare = async (id: string) => { await queue.enqueue(JOBS.prepareApplication, { applicationId: id }); await queue.drain(); };
    try {
      // Apply on Jobs, on Queue, in Telegram or Apply now: approved, then prepared.
      await prepare((await app("approved before it was prepared", { approvedAt: NOW })).id);

      // A click on a prepared one, and runs autopilot or a batch queued before the switch went off.
      for (const trigger of ["click", "autopilot"] as const) {
        const { id } = await app(`a queued ${trigger} run`);
        await prepare(id);
        await queue.enqueue(JOBS.applyRun, { applicationId: id, trigger });
        await queue.drain();
      }

      // A batch, by the drain.
      const batched = await app("a batch");
      const [batch] = await t.db.insert(applyBatches).values({ userId: batched.userId, status: "running", total: 1, explicitlySelected: true }).returning();
      await change(batched.id, { batchId: batch!.id });
      await prepare(batched.id);
      expect(await drainBatches(t.db, { now: NOW })).toEqual([]);

      // A run a deploy cut short on the employer's page.
      const cut = await app("a lost run");
      await prepare(cut.id);
      await change(cut.id, { status: "applying", approvedAt: lost, attempts: 1, updatedAt: lost });
      await worker.consumers.recoverStaleRuns();
      await queue.drain();

      // Try again, and an old Finish request.
      const again = await app("a retry");
      await prepare(again.id);
      await change(again.id, { status: "ready_to_finish", approvedAt: lost });
      expect(await retryApplication(t.db, again.id)).toMatchObject({ ok: true });
      await queue.enqueue(JOBS.applyRun, { applicationId: again.id, trigger: "click" });
      const finish = await app("an old Finish");
      await prepare(finish.id);
      await change(finish.id, { status: "ready_to_finish", approvedAt: lost });
      await queue.enqueue(JOBS.applyFinish, { userId: finish.userId, applicationIds: [finish.id] });
      await queue.drain();

      expect(queue.failures()).toEqual([]);
      const statuses: Record<string, string> = {};
      for (const [name, id] of Object.entries(started)) statuses[name] = (await statusOf(t.db, id)).status;
      expect(statuses).toEqual(Object.fromEntries(Object.keys(started).map((name) => [name, "ready_to_finish"])));
      expect(touched).toEqual([]);
      expect(pool.state.labels).toEqual([]);
    } finally {
      await worker.stop();
    }
  });
});

describe("worker: prepare and apply", () => {
  let worker: Worker;
  let queue: MemoryQueue;
  // The run itself, which stays in the code while the switch is off.
  beforeAll(() => { SERVER_SENDS.add("greenhouse"); });
  afterAll(() => { SERVER_SENDS.clear(); });
  afterEach(async () => { await worker?.stop(); });

  /** No network: the seeded jobs have no text, so preparing reads their postings; every posting is gone unless `fetch` says otherwise. */
  const gone = (async () => new Response("not found", { status: 404 })) as typeof globalThis.fetch;

  async function boot(driver: Driver, preparer: Preparer, fetch: typeof globalThis.fetch = gone) {
    queue = new MemoryQueue();
    const pool = stubPool();
    worker = await startWorker({
      db: t.db, queue, config: config(), log: silentLogger, now: () => NOW, scheduler: false, seed: false, pool: pool.pool, preparer, fetch,
      // The open check has its own tests (still-open.test.ts, and the one below): here every read of a posting is a 404.
      applyOverrides: { drivers: [driver], stillOpen: undefined },
    });
    return pool;
  }

  it("gives an older job back its description and spec before preparing it", async () => {
    // Lean storage: the job was collected (or swept) without its text, and was understood by nobody.
    const userId = await seedUser(t.db);
    const appId = await seedApplication(t.db, userId, "Backend Engineer", "lean-acme");
    const [app] = await t.db.select().from(applications).where(eq(applications.id, appId));
    const [job] = await t.db.select().from(jobs).where(eq(jobs.id, app!.jobId));
    const posting = (async (input: string | URL | Request) => {
      if (String(input) !== `https://boards-api.greenhouse.io/v1/boards/lean-acme/jobs/${job!.externalId}?content=true&pay_transparency=true`) return new Response("not found", { status: 404 });
      return new Response(JSON.stringify({
        id: job!.externalId, title: "Backend Engineer", absolute_url: "https://boards.greenhouse.io/lean-acme/jobs/1", location: { name: "Remote" },
        company_name: "Acme Robotics", content: "&lt;p&gt;Build backend APIs in Python.&lt;/p&gt;",
      }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const preparer = stubPreparer(t.db);
    await boot(stubDriver(() => filled()).driver, preparer, posting);

    await queue.enqueue(JOBS.prepareApplication, { applicationId: appId });
    await queue.drain();
    expect(queue.failures()).toEqual([]);
    expect(preparer.calls).toEqual([appId]);
    expect((await t.db.select().from(jobs).where(eq(jobs.id, job!.id)))[0]?.descriptionText).toBe("Build backend APIs in Python.");
    expect(await t.db.select().from(jobSpecs).where(eq(jobSpecs.jobId, job!.id))).toHaveLength(1);
    expect(await statusOf(t.db, appId)).toMatchObject({ status: "prepared" });
  });

  it("reads the job with the model before preparing it when its only spec is the heuristic one", async () => {
    const userId = await seedUser(t.db);
    const appId = await seedApplication(t.db, userId, "Backend Engineer", "lean-heuristic");
    const [app] = await t.db.select().from(applications).where(eq(applications.id, appId));
    await t.db.insert(jobSpecs).values({ jobId: app!.jobId, version: 0, spec: { ...specFor(), mustHaves: [], niceToHaves: [], skills: [], requirementWeights: {} } as never, model: "heuristic" });
    await boot(stubDriver(() => filled()).driver, stubPreparer(t.db));

    await queue.enqueue(JOBS.prepareApplication, { applicationId: appId });
    await queue.drain();
    expect(queue.failures()).toEqual([]);
    const specs = await t.db.select().from(jobSpecs).where(eq(jobSpecs.jobId, app!.jobId));
    expect(specs.map((s) => s.version).sort()).toEqual([0, 1]);
  });

  it("prepares a queued application with the Preparer, then a click runs a dry-run apply on the pool", async () => {
    const userId = await seedUser(t.db);
    const appId = await seedApplication(t.db, userId);
    const { driver, calls } = stubDriver(() => filled());
    const preparer = stubPreparer(t.db);
    const pool = await boot(driver, preparer);

    await queue.enqueue(JOBS.prepareApplication, { applicationId: appId });
    await queue.drain();
    expect(preparer.calls).toEqual([appId]);
    expect(await statusOf(t.db, appId)).toMatchObject({ status: "prepared" });
    expect(pool.state.runs).toBe(0); // nothing touches the browser before the click

    await queue.enqueue(JOBS.applyRun, { applicationId: appId, trigger: "click" });
    await queue.drain();
    expect(queue.failures()).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(pool.state.runs).toBe(1);
    const after = await statusOf(t.db, appId);
    // Dry run: the form was filled and the run stopped before submit, back at prepared with a receipt that says so.
    expect(after).toMatchObject({ status: "prepared" });
    expect(after.approvedAt).not.toBeNull();
    expect(after.submittedAt).toBeNull();
    expect(after.receipt).toMatchObject({ dryRun: true });
    const events = (await t.db.select().from(runEvents).where(eq(runEvents.applicationId, appId))).map((e) => e.step);
    expect(events).toContain("apply_start");
  });

  it("answers the questions a form asked from the profile and resumes by itself", async () => {
    const userId = await seedUser(t.db);
    const appId = await seedApplication(t.db, userId, "Platform Engineer");
    const ask = { id: "authorized-to-work", text: "Are you legally authorized to work in the United States?", type: "text" as const, options: [], required: true };
    const { driver, calls } = stubDriver((answers) => (answers[ask.id]
      ? filled()
      : { status: "needs_user", formUrl: null, fields: [], files: [], pending: [ask], needsUser: { kind: "questions", reason: "One question needs an answer" }, durationMs: 5 }));
    await boot(driver, stubPreparer(t.db));

    await queue.enqueue(JOBS.prepareApplication, { applicationId: appId });
    await queue.drain();
    await queue.enqueue(JOBS.applyRun, { applicationId: appId, trigger: "click" });
    await queue.drain();

    expect(queue.failures()).toEqual([]);
    // First pass asked, the worker answered from the profile defaults, the second pass had the answer.
    expect(calls).toHaveLength(2);
    expect(calls[1]![ask.id]).toBeTruthy();
    expect(await statusOf(t.db, appId)).toMatchObject({ status: "prepared" });
  });

  it("holds an application the person approved before a pause, and sends it once they resume", async () => {
    const userId = await seedUser(t.db);
    const appId = await seedApplication(t.db, userId, "Paused Engineer", "paused-acme");
    await t.db.update(applications).set({ approvedAt: NOW }).where(eq(applications.id, appId));
    const { driver, calls } = stubDriver(() => filled());
    await boot(driver, stubPreparer(t.db));

    await setNoriPaused(t.db, userId, true);
    await queue.enqueue(JOBS.prepareApplication, { applicationId: appId });
    await queue.drain();
    expect(queue.failures()).toEqual([]);
    // Prepared, but Nori did not touch the employer's page: the approval waits for the resume.
    expect(calls).toHaveLength(0);
    expect(await statusOf(t.db, appId)).toMatchObject({ status: "prepared" });

    await setNoriPaused(t.db, userId, false);
    await queue.enqueue(JOBS.prepareApplication, { applicationId: appId });
    await queue.drain();
    expect(calls).toHaveLength(1);
    expect((await statusOf(t.db, appId)).receipt).toMatchObject({ dryRun: true });
  });

  it("sends a batch application the person already approved as soon as it is prepared", async () => {
    const userId = await seedUser(t.db);
    const appId = await seedApplication(t.db, userId, "Batch Engineer");
    const [batch] = await t.db.insert(applyBatches).values({ userId, status: "running", total: 1 }).returning();
    await t.db.update(applications).set({ batchId: batch!.id, approvedAt: NOW }).where(eq(applications.id, appId));
    const { driver, calls } = stubDriver(() => filled());
    await boot(driver, stubPreparer(t.db));
    await queue.enqueue(JOBS.prepareApplication, { applicationId: appId });
    await queue.drain();
    expect(queue.failures()).toEqual([]);
    // The form was filled (a dry run here), so it went on to the employer's page.
    expect(calls).toHaveLength(1);
    expect((await statusOf(t.db, appId)).receipt).toMatchObject({ dryRun: true });
  });

  it("picks up an application a lost run left in applying, and never clicks submit twice", async () => {
    const userId = await seedUser(t.db);
    const appId = await seedApplication(t.db, userId, "Recovered Engineer");
    const clicked = await seedApplication(t.db, userId, "Clicked Engineer");
    const { driver, calls } = stubDriver(() => filled());
    await boot(driver, stubPreparer(t.db));
    for (const id of [appId, clicked]) {
      await queue.enqueue(JOBS.prepareApplication, { applicationId: id });
      await queue.drain();
    }
    // A deploy killed both runs on the employer's page; one had already clicked submit.
    const lost = new Date(NOW.getTime() - 30 * 60_000);
    await t.db.update(applications).set({ status: "applying", approvedAt: lost, attempts: 1, updatedAt: lost }).where(eq(applications.id, appId));
    await t.db.update(applications).set({ status: "applying", approvedAt: lost, attempts: 1, updatedAt: lost, receipt: { submitClicked: true } }).where(eq(applications.id, clicked));

    expect(await worker.consumers.recoverStaleRuns()).toBeGreaterThanOrEqual(2);
    await queue.drain();
    expect(queue.failures()).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(await statusOf(t.db, appId)).toMatchObject({ status: "prepared" });
    const after = await statusOf(t.db, clicked);
    expect(after.status).toBe("needs_user");
    expect(after.error).toMatch(/will not send it again/);
  });

  it("leaves a question it cannot answer for the user", async () => {
    const userId = await seedUser(t.db);
    const appId = await seedApplication(t.db, userId, "Data Engineer");
    const ask = { id: "favourite-sorting-algorithm", text: "What is your favourite sorting algorithm?", type: "select" as const, options: ["Quick", "Merge"], required: true };
    const { driver, calls } = stubDriver(() => ({ status: "needs_user", formUrl: null, fields: [], files: [], pending: [ask], needsUser: { kind: "questions", reason: "One question needs an answer" }, durationMs: 5 }));
    await boot(driver, stubPreparer(t.db));
    await queue.enqueue(JOBS.prepareApplication, { applicationId: appId });
    await queue.drain();
    await queue.enqueue(JOBS.applyRun, { applicationId: appId, trigger: "click" });
    await queue.drain();
    expect(calls).toHaveLength(1);
    expect(await statusOf(t.db, appId)).toMatchObject({ status: "needs_user" });
  });

  /** A form that asks `ask` until it has an answer, then fills. */
  const asking = (ask: { id: string; text: string; type: "text" | "textarea"; options: string[]; required: boolean }) =>
    stubDriver((answers) => (answers[ask.id]
      ? filled()
      : { status: "needs_user", formUrl: null, fields: [], files: [], pending: [ask], needsUser: { kind: "questions", reason: "One question needs an answer" }, durationMs: 5 }));

  it("never drafts an answer to a question raised at the click: no model call, no answer, no resubmit", async () => {
    const userId = await seedUser(t.db);
    await t.db.insert(careerPoints).values({ userId, kind: "role", title: "Backend Engineer", org: "Initech", startDate: "2021-01", text: "Built payment APIs in Python." });
    const appId = await seedApplication(t.db, userId, "Payments Engineer");
    // A model that would happily write an answer if anyone asked it.
    const provider = createFakeProvider({ chat: () => ({ answerable: true, answer: "I built payment APIs in Python at Initech, which is why this team appeals to me." }) });
    const ask = { id: "why-do-you-want-to-work-here", text: "Why do you want to work here?", type: "textarea" as const, options: [], required: true };
    const { driver, calls } = asking(ask);
    await boot(driver, stubPreparer(t.db));

    await queue.enqueue(JOBS.prepareApplication, { applicationId: appId });
    await queue.drain();
    setProvider(provider);
    await queue.enqueue(JOBS.applyRun, { applicationId: appId, trigger: "click" });
    await queue.drain();

    expect(queue.failures()).toEqual([]);
    expect(provider.calls).toHaveLength(0);
    expect(calls).toHaveLength(1);
    const after = await statusOf(t.db, appId);
    expect(after.status).toBe("needs_user");
    expect(after.answers[ask.id]).toBeUndefined();
    expect(after.pendingQuestions).toEqual([ask]);
  });

  it("does not reuse a model draft from the answer bank at the click, but does reuse what the person typed", async () => {
    const userId = await seedUser(t.db);
    const drafted = { id: "what-are-you-most-proud-of", text: "What are you most proud of?", type: "text" as const, options: [], required: true };
    const typed = { id: "typical-working-hours", text: "Typical working hours", type: "text" as const, options: [], required: true };
    await saveAnswer(t.db, userId, drafted.text, "Shipping the payments API.", "model");
    await saveAnswer(t.db, userId, typed.text, "9am to 5pm Central", "user");

    const draftedApp = await seedApplication(t.db, userId, "Drafted Engineer");
    const first = asking(drafted);
    await boot(first.driver, stubPreparer(t.db));
    await queue.enqueue(JOBS.prepareApplication, { applicationId: draftedApp });
    await queue.drain();
    await queue.enqueue(JOBS.applyRun, { applicationId: draftedApp, trigger: "click" });
    await queue.drain();
    expect(first.calls).toHaveLength(1);
    expect(await statusOf(t.db, draftedApp)).toMatchObject({ status: "needs_user" });
    await worker.stop();

    const typedApp = await seedApplication(t.db, userId, "Typed Engineer");
    const second = asking(typed);
    await boot(second.driver, stubPreparer(t.db));
    await queue.enqueue(JOBS.prepareApplication, { applicationId: typedApp });
    await queue.drain();
    await queue.enqueue(JOBS.applyRun, { applicationId: typedApp, trigger: "click" });
    await queue.drain();
    expect(queue.failures()).toEqual([]);
    expect(second.calls).toHaveLength(2);
    expect(second.calls[1]![typed.id]).toBe("9am to 5pm Central");
    expect(await statusOf(t.db, typedApp)).toMatchObject({ status: "prepared" });
  });
});

describe("worker: inbox and lifecycle", () => {
  it("inbox.receive reprocesses a stored message and an unknown id does not crash the queue", async () => {
    const userId = await seedUser(t.db);
    const address = await assignInboxAddress(t.db, userId, "inbox.example.test");
    const stored = await receiveInbound(t.db, { from: "no-reply@us.greenhouse-mail.io", to: address, subject: "Security code", text: "Your security code is 664422.", messageId: "w-1" });
    if (!stored.stored) throw new Error("not stored");
    const queue = new MemoryQueue();
    const worker = await startWorker({ db: t.db, queue, config: config(), log: silentLogger, scheduler: false, seed: false, pool: stubPool().pool });
    await queue.enqueue(JOBS.inboxReceive, { messageId: stored.messageId });
    await queue.enqueue(JOBS.inboxReceive, { messageId: "00000000-0000-4000-8000-000000000000" });
    await queue.drain();
    expect(queue.failures()).toEqual([]);
    expect((await t.db.select().from(inboxMessages).where(eq(inboxMessages.id, stored.messageId)))[0]).toMatchObject({ kind: "verification_code", code: "664422" });
    await worker.stop();
    await worker.stop(); // stopping twice is harmless
  });

  it("runs the storage sweep: trims a job out of the window that nobody refers to, keeps an applied one, logs the counts", async () => {
    const [c] = await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: `sweep${n++}`, name: "Old Co", firstReadAt: new Date(NOW.getTime() - 30 * 86_400_000) }).returning();
    const posted = new Date(NOW.getTime() - (DISCOVERY_AGE_HOURS + 28) * 3_600_000);
    const old = async (id: string) => (await t.db.insert(jobs).values({
      companyId: c!.id, atsType: "greenhouse", externalId: id, title: "Engineer", descriptionText: "Long text.", applyUrl: `https://example.test/${id}`,
      postedAt: posted, firstSeenAt: posted, dedupeKey: id,
    }).returning())[0]!.id;
    const nobodys = await old(`sweep-a${n++}`);
    const applied = await old(`sweep-b${n++}`);
    await t.db.insert(applications).values({ userId: await seedUser(t.db), jobId: applied, status: "submitted" });

    const lines: Array<Record<string, unknown>> = [];
    const worker = await startWorker({
      db: t.db, queue: new MemoryQueue(), config: config(), log: createLogger((l) => lines.push(JSON.parse(l)), () => NOW), now: () => NOW,
      scheduler: false, seed: false, pool: stubPool().pool,
    });
    try {
      expect(await worker.consumers.sweepJobs()).toBeGreaterThanOrEqual(1);
      expect(lines.find((l) => l.event === "jobs.sweep")).toMatchObject({ ok: true, more: false });
      const text = async (id: string) => (await t.db.select().from(jobs).where(eq(jobs.id, id)))[0]?.descriptionText;
      expect(await text(nobodys)).toBe("");
      expect(await text(applied)).toBe("Long text.");
    } finally {
      await worker.stop();
    }
  });

  it("with the storage limits on, the sweep deletes what may not be shown and warns near a limit; with them off it deletes nothing", async () => {
    const [c] = await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: `limit${n++}`, name: "Limit", firstReadAt: new Date(NOW.getTime() - 60 * 86_400_000), lastSuccessAt: NOW }).returning();
    const posted = new Date(NOW.getTime() - 40 * 86_400_000);
    const id = `limit-a${n++}`;
    const [j] = await t.db.insert(jobs).values({ companyId: c!.id, atsType: "greenhouse", externalId: id, title: "Engineer", applyUrl: `https://example.test/${id}`, postedAt: posted, firstSeenAt: posted, dedupeKey: id }).returning();
    const there = async () => (await t.db.select().from(jobs).where(eq(jobs.id, j!.id))).length;
    for (const mode of ["off", "store", "on"] as const) {
      const lines: Array<Record<string, unknown>> = [];
      const worker = await startWorker({
        db: t.db, queue: new MemoryQueue(), config: { ...config(), jobLimits: mode, jobLimitCounts: { jobs: 1, descriptions: 1, matching: 1 } },
        log: createLogger((l) => lines.push(JSON.parse(l)), () => NOW), now: () => NOW, scheduler: false, seed: false, pool: stubPool().pool,
      });
      try {
        await worker.consumers.sweepJobs();
        expect(await there()).toBe(mode === "on" ? 0 : 1);
        expect(lines.some((l) => l.event === "jobs.limits")).toBe(mode === "on");
        if (mode === "on") expect(lines.some((l) => l.event === "jobs.limit_near" && l.level === "warn")).toBe(true);
      } finally { await worker.stop(); }
    }
  });

  it("runs the missed-jobs check only when it is switched on and due, and stores a failure instead of retrying at once", async () => {
    const day = 86_400_000;
    let at = NOW;
    const row = { ats_type: "phenom", country_iso: "US", posted_at: new Date(NOW.getTime() - day).toISOString(), is_stale: false, url: "https://x.test/1", company: "Acme", ats_id: "1", requisition_id: null, fetched_at: NOW.toISOString() };
    const lines: Array<Record<string, unknown>> = [];
    const start = (missedJobsEveryMs: number, fetch: typeof globalThis.fetch) => startWorker({
      db: t.db, queue: new MemoryQueue(), config: { ...config(), missedJobsEveryMs }, log: createLogger((l) => lines.push(JSON.parse(l)), () => at), now: () => at,
      scheduler: false, seed: false, pool: stubPool().pool, fetch,
    });
    const file = stapplyServer("all", [row], NOW).fetch;
    const rows = () => t.db.select().from(missedJobChecks).orderBy(missedJobChecks.ranAt);
    const off = await start(0, file);
    try { expect(await off.consumers.checkMissedJobs()).toBe(false); } finally { await off.stop(); }
    const on = await start(7 * day, file);
    try {
      expect(await on.consumers.checkMissedJobs()).toBe(true);
      expect(await on.consumers.checkMissedJobs()).toBe(false);
      expect(lines.find((l) => l.event === "jobs.missed")).toMatchObject({ ok: true, jobs: 1, reasons: { system_unsupported: 1 } });
      at = new Date(NOW.getTime() + 8 * day); // the file is now too old
      expect(await on.consumers.checkMissedJobs()).toBe(true);
      expect(await on.consumers.checkMissedJobs()).toBe(false);
    } finally { await on.stop(); }
    expect((await rows()).map((r) => [r.summary !== null, r.error])).toEqual([[true, null], [false, expect.stringMatching(/file is from/)]]);
  });

  it("finds a visible company's logo domain in its postings and logs the counts", async () => {
    const [c] = await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: `logo${n++}`, name: "Logoworks", firstReadAt: new Date(NOW.getTime() - 30 * 86_400_000) }).returning();
    const posted = new Date(NOW.getTime() - 3_600_000);
    const id = `logo-a${n++}`;
    await t.db.insert(jobs).values({
      companyId: c!.id, atsType: "greenhouse", externalId: id, title: "Engineer", descriptionText: "Questions? talent@logoworks.com",
      applyUrl: `https://boards.greenhouse.io/logoworks/jobs/${id}`, postedAt: posted, firstSeenAt: posted, dedupeKey: id,
    });

    const lines: Array<Record<string, unknown>> = [];
    const worker = await startWorker({
      db: t.db, queue: new MemoryQueue(), config: config(), log: createLogger((l) => lines.push(JSON.parse(l)), () => NOW), now: () => NOW,
      scheduler: false, seed: false, pool: stubPool().pool,
    });
    try {
      expect(await worker.consumers.findLogoDomains()).toBeGreaterThanOrEqual(1);
      expect(lines.find((l) => l.event === "companies.logo-domains")).toMatchObject({ ok: true });
      expect((await t.db.select().from(companies).where(eq(companies.id, c!.id)))[0]?.logoDomain).toBe("logoworks.com");
    } finally {
      await worker.stop();
    }
  });

  it("seeds the board registry and starts without a browser", async () => {
    const db = (await createTestDb());
    try {
      const queue = new MemoryQueue();
      const pool = stubPool().pool;
      const worker = await startWorker({ db: db.db, queue, config: config(), log: silentLogger, scheduler: false, pool });
      expect((await db.db.select().from(companies)).length).toBeGreaterThan(50);
      await worker.stop();
    } finally {
      await db.close();
    }
  });
});

describe("config", () => {
  it("reads sizes from the environment and falls back to defaults", () => {
    expect(loadConfig({})).toMatchObject({ browserPoolSize: 3, scheduleEveryMs: 180_000, pollsPerHost: 4, hostBoardsPerRun: 8, validatePerRun: 50, databaseUrl: undefined });
    expect(loadConfig({ BROWSER_POOL_SIZE: "4", DATABASE_URL: "postgres://x", SCHEDULE_EVERY_MINUTES: "5" })).toMatchObject({ browserPoolSize: 4, scheduleEveryMs: 300_000, databaseUrl: "postgres://x" });
    expect(loadConfig({ BROWSER_POOL_SIZE: "nope" }).browserPoolSize).toBe(3);
    expect(loadConfig({})).toMatchObject({ jobSweepEveryMs: 3_600_000, jobSweepBatch: 500 });
    expect(loadConfig({})).toMatchObject({ jobLimits: "off", jobLimitCounts: { jobs: 750_000, descriptions: 150_000, matching: 50_000 } });
    expect(loadConfig({}).missedJobsEveryMs).toBe(0);
    expect(loadConfig({ MISSED_JOBS_EVERY_DAYS: "7" }).missedJobsEveryMs).toBe(7 * 86_400_000);
    expect(loadConfig({ JOB_LIMITS: "true" }).jobLimits).toBe("off");
    expect(loadConfig({ JOB_LIMITS: "store" }).jobLimits).toBe("store");
    expect(loadConfig({ JOB_LIMITS: " On ", JOB_MAX_ROWS: "9000", JOB_MAX_DESCRIPTIONS: "0" })).toMatchObject({ jobLimits: "on", jobLimitCounts: { jobs: 9000, descriptions: 150_000 } });
    expect(loadConfig({ JOB_SWEEP_EVERY_MINUTES: "0", JOB_SWEEP_BATCH: "50" })).toMatchObject({ jobSweepEveryMs: 0, jobSweepBatch: 50 });
    expect(loadConfig({})).toMatchObject({ logoDomainsEveryMs: 900_000, logoDomainsBatch: 500 });
    expect(loadConfig({ LOGO_DOMAINS_EVERY_MINUTES: "0", LOGO_DOMAINS_BATCH: "20" })).toMatchObject({ logoDomainsEveryMs: 0, logoDomainsBatch: 20 });
  });
});
