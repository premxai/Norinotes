import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applications, channels, companies, eq, jobs, resumes, shortlist, users } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import type { Page } from "playwright";
import { saveSchedule, type BrowserPool, type Driver, type FillResult, type Preparer } from "@norinote/apply";
import { placeInGroup, type DECISION_FIT_MAPS } from "@norinote/match/testing";
import { saveTelegramSettings, strongFitEvents } from "@norinote/telegram";
import { MemoryQueue, JOBS } from "@norinote/queue";
import { loadConfig } from "./config.js";
import { silentLogger } from "./log.js";
import { startWorker } from "./worker.js";

const NOW = new Date("2026-11-26T18:00:00Z");
let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(() => t.close());

const pool: BrowserPool = {
  artifactsDir: "/tmp/artifacts",
  async run(_label, fn) {
    const value = await fn({} as Page, { context: {} as never, keepArtifacts: () => {}, screenshot: async (tag) => `/tmp/artifacts/${tag}.png` });
    return { value, artifacts: {} };
  },
  warmUp: async () => {}, close: async () => {},
  stats: () => ({ size: 1, active: 0, waiting: 0, browserLaunched: true, launches: 1 }),
};
const filled: FillResult = {
  status: "filled", formUrl: "https://x.test/form", durationMs: 10, pending: [],
  fields: [{ label: "First Name", value: "Ada", kind: "text" }], files: [{ label: "Resume/CV", path: "/tmp/resume.pdf" }],
};
const driver: Driver = {
  name: "greenhouse", detect: () => true, formUrl: () => null,
  fill: async () => filled,
  submit: async () => { throw new Error("a dry run must never submit"); },
};
const prepared: string[] = [];
const preparer: Preparer = {
  async prepare(applicationId) {
    prepared.push(applicationId);
    const [r] = await t.db.insert(resumes).values({ applicationId, content: {}, pdfPath: "/tmp/resume.pdf" }).returning();
    await t.db.update(applications).set({ resumeId: r!.id }).where(eq(applications.id, applicationId));
    return { outcome: "prepared" };
  },
};

let n = 0;
async function person(optIn: "schedule" | "telegram" | "telegram-alert-off" | "paused" | "none") {
  const [u] = await t.db.insert(users).values({ email: `fast${n++}@example.test`, passwordHash: "x" }).returning();
  if (optIn === "schedule" || optIn === "paused") await saveSchedule(t.db, u!.id, { enabled: true, paused: optIn === "paused" });
  if (optIn === "telegram" || optIn === "telegram-alert-off") await t.db.insert(channels).values({ userId: u!.id, kind: "telegram", address: `chat${n}` });
  if (optIn === "telegram-alert-off") await saveTelegramSettings(t.db, u!.id, { events: { strongFit: false } });
  return u!.id;
}
async function strongFit(userId: string, fit = 0.9, group: keyof typeof DECISION_FIT_MAPS = "strong") {
  const [c] = await t.db.insert(companies).values({ name: `Co ${n}`, atsType: "greenhouse", atsToken: `co${n++}` }).returning();
  const [j] = await t.db.insert(jobs).values({ companyId: c!.id, atsType: "greenhouse", externalId: `x${n}`, title: "Backend Engineer", postedAt: new Date(), applyUrl: `https://job-boards.greenhouse.io/co/jobs/${n}`, dedupeKey: `f${n}` }).returning();
  // No career points: match.new-jobs leaves this row as it is, and only the strong-fit step acts on it.
  await t.db.insert(shortlist).values({ userId, jobId: j!.id, fit, status: "new" });
  await placeInGroup(t.db, userId, j!.id, group);
  // Like match.new-jobs, persist the lane the notifier reads without reassessing the job.
  const lane = group === "hard_no" ? "hidden" : group === "strong" ? "auto" : "review";
  await t.db.update(shortlist).set({ lane }).where(eq(shortlist.jobId, j!.id));
  return j!.id;
}

describe("fast path: strong fits are prepared right after matching, and autopilot approves them", () => {
  it("offers both jobs even when autopilot would hold a second send at the same company", async () => {
    const userId = await person("telegram");
    const first = await strongFit(userId);
    const second = await strongFit(userId);
    const [job] = await t.db.select().from(jobs).where(eq(jobs.id, first));
    await t.db.update(jobs).set({ companyId: job!.companyId }).where(eq(jobs.id, second));
    const alerts = await strongFitEvents(t.db, userId, new Date(0), { webUrl: "https://app.test", secret: "s" });
    expect(alerts.map((a) => a.dedupeKey).sort()).toEqual([first, second].sort().map((id) => `strong_fit:job:${id}`));
  });

  it("prepares only scheduled sends and offers Telegram-only matches without an application", async () => {
    const queue = new MemoryQueue();
    const worker = await startWorker({ db: t.db, queue, config: { ...loadConfig({}), matchBatchMs: 0, explainTop: 0 }, log: silentLogger, now: () => NOW, scheduler: false, seed: false, pool, preparer, applyOverrides: { drivers: [driver], stillOpen: undefined } });
    try {
      const people = { schedule: await person("schedule"), telegram: await person("telegram"), alertOff: await person("telegram-alert-off"), paused: await person("paused"), none: await person("none") };
      const strong = {
        schedule: await strongFit(people.schedule), telegram: await strongFit(people.telegram), alertOff: await strongFit(people.alertOff),
        paused: await strongFit(people.paused), none: await strongFit(people.none),
      };
      const plausible = await strongFit(people.schedule, 0.75);
      await queue.enqueue(JOBS.matchNewJobs, { jobIds: [...Object.values(strong), plausible] });
      await queue.drain();
      expect(queue.failures()).toEqual([]);

      const apps = await t.db.select().from(applications);
      const forJob = (jobId: string) => apps.find((a) => a.jobId === jobId);
      // Schedule on: autopilot approves it as soon as it is prepared, and it waits for the person's own Chrome: no run is
      // queued. Telegram alone never starts preparation.
      expect(forJob(strong.schedule)!.approvedAt).toEqual(NOW);
      expect(forJob(strong.schedule)).toMatchObject({ status: "ready_to_finish", receipt: { needsUser: { kind: "own_chrome" } } });
      expect(queue.stats(JOBS.applyRun)).toMatchObject({ completed: 0, failed: 0 });
      expect(forJob(strong.telegram)).toBeUndefined();
      const alerts = await strongFitEvents(t.db, people.telegram, new Date(0), { webUrl: "https://app.test", secret: "s" });
      expect(alerts).toMatchObject([{ applicationId: null, dedupeKey: `strong_fit:job:${strong.telegram}` }]);
      expect(alerts[0]!.payload.text).toContain("Tap Apply to tailor");
      expect(forJob(strong.alertOff)).toBeUndefined();
      expect(forJob(strong.paused)).toBeUndefined();
      expect(forJob(strong.none)).toBeUndefined();
      expect(forJob(plausible)).toBeUndefined();
      expect(prepared).toEqual([forJob(strong.schedule)!.id]);
      expect(queue.stats(JOBS.prepareApplication)).toMatchObject({ completed: 1, failed: 0 });
    } finally {
      await worker.stop();
    }
  });
});

describe("fast path: autopilot sends only what the apply decision sends", () => {
  it("sends a prepared strong fit on balanced, and asks about an unprepared stretch through the strong-fit alert instead of sending it", async () => {
    const queue = new MemoryQueue();
    const worker = await startWorker({ db: t.db, queue, config: { ...loadConfig({}), matchBatchMs: 0, explainTop: 0 }, log: silentLogger, now: () => NOW, scheduler: false, seed: false, pool, preparer, applyOverrides: { drivers: [driver], stillOpen: undefined } });
    try {
      const userId = await person("schedule");
      const strong = await strongFit(userId);
      const stretch = await strongFit(userId, 0.85, "stretch");
      const blocked = await strongFit(userId, 0.98, "hard_no");
      await queue.enqueue(JOBS.matchNewJobs, { jobIds: [strong, stretch, blocked] });
      await queue.drain();
      expect(queue.failures()).toEqual([]);

      const apps = await t.db.select().from(applications).where(eq(applications.userId, userId));
      const forJob = (jobId: string) => apps.find((a) => a.jobId === jobId)!;
      expect(forJob(strong).approvedAt).toEqual(NOW);
      expect(forJob(stretch)).toBeUndefined();
      expect(forJob(blocked)).toBeUndefined();
      const alerts = await strongFitEvents(t.db, userId, new Date(0), { webUrl: "https://app.test", secret: "s" });
      expect(alerts.map((a) => a.dedupeKey)).toEqual([`strong_fit:job:${stretch}`]);
      expect(alerts[0]!.payload.text).toMatch(/^<b>Your call<\/b>: Backend Engineer at Co /);
      expect(JSON.stringify(alerts[0]!.payload.keyboard)).toContain("Skip");
    } finally {
      await worker.stop();
    }
  });
});

describe("match batch", () => {
  it("waits half a second by default", () => {
    expect(loadConfig({}).matchBatchMs).toBe(500);
  });
});
