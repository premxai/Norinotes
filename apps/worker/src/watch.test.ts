import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { companies, sql } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import type { ApplyDeps } from "@norinote/apply";
import { JOBS, MemoryQueue } from "@norinote/queue";
import { loadConfig } from "./config.js";
import { registerConsumers } from "./consumers.js";
import { silentLogger } from "./log.js";
import { createWatch, findProblems, type Problem } from "./watch.js";

const NOW = new Date("2026-12-23T12:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
  // The columns of pg-boss's own table that the watch reads.
  await t.db.execute(sql`CREATE SCHEMA pgboss`);
  await t.db.execute(sql`CREATE TYPE pgboss.job_state AS ENUM ('created', 'retry', 'active', 'completed', 'cancelled', 'failed')`);
  await t.db.execute(sql`CREATE TABLE pgboss.job (name text, state pgboss.job_state, start_after timestamptz, completed_on timestamptz, output jsonb)`);
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.db.delete(companies);
  await t.db.execute(sql`DELETE FROM pgboss.job`);
});

let n = 0;
const board = (over: Partial<typeof companies.$inferInsert> = {}) => ({ atsType: "greenhouse" as const, atsToken: `b${n++}`, name: "Board", status: "active" as const, lastPolledAt: ago(5), nextPollAt: ago(-60), ...over });
const waiting = (name: string, minutes: number, state = "created") =>
  t.db.execute(sql`INSERT INTO pgboss.job (name, state, start_after) VALUES (${name}, ${state}::pgboss.job_state, ${ago(minutes).toISOString()}::timestamptz)`);
const failed = async (name: string, count: number, error: string, minutes = 10) => {
  for (let i = 0; i < count; i++) {
    await t.db.execute(sql`INSERT INTO pgboss.job (name, state, start_after, completed_on, output)
      VALUES (${name}, 'failed', ${ago(minutes).toISOString()}::timestamptz, ${ago(minutes).toISOString()}::timestamptz, ${JSON.stringify({ name: error, message: "private" })}::jsonb)`);
  }
};
const find = (over: Partial<Parameters<typeof findProblems>[1]> = {}) => findProblems(t.db, { now: NOW, engineAts: [], pgboss: true, ...over });
const keys = async (over: Partial<Parameters<typeof findProblems>[1]> = {}) => (await find(over)).map((p) => p.key);

describe("findProblems", () => {
  it("finds nothing in an empty or a healthy system", async () => {
    expect(await keys()).toEqual([]);
    await t.db.insert(companies).values(board());
    await waiting(JOBS.matchUser, 2);
    await waiting(JOBS.understandJob, 100);
    await waiting(JOBS.matchUser, -30); // not due yet
    expect(await keys()).toEqual([]);
  });

  it("notices that no board was read for half an hour", async () => {
    await t.db.insert(companies).values([board({ lastPolledAt: ago(31) }), board({ lastPolledAt: ago(300) })]);
    expect(await keys()).toEqual(["collection:stalled"]);
  });

  it("notices collection falling far behind, only for the boards in scope", async () => {
    await t.db.insert(companies).values([
      ...Array.from({ length: 40 }, () => board()),
      ...Array.from({ length: 60 }, () => board({ nextPollAt: ago(25 * 60) })),
      ...Array.from({ length: 120 }, () => board({ atsType: "lever" })),
    ]);
    expect(await keys({ engineAts: ["greenhouse"] })).toEqual(["collection:behind"]);
    expect(await keys({ engineAts: ["greenhouse", "lever"] })).toEqual([]);
  });

  it("leaves out hosts that refuse us, unless they hold too many of the boards", async () => {
    const wd = (host: string, over = {}) => board({ atsType: "workday", host, nextPollAt: ago(48 * 60), ...over });
    await t.db.insert(companies).values([
      ...Array.from({ length: 60 }, () => board({ lastSuccessAt: ago(30) })),
      ...Array.from({ length: 50 }, () => board({ lastSuccessAt: ago(300), nextPollAt: ago(25 * 60) })),
      ...Array.from({ length: 48 }, () => wd("wd1.myworkdayjobs.com")),
      ...Array.from({ length: 2 }, () => wd("wd1.myworkdayjobs.com", { lastSuccessAt: ago(400) })),
    ]);
    // 100 of 160 are overdue, but only 50 of the 110 that answer.
    expect(await keys()).toEqual([]);
    await t.db.insert(companies).values(Array.from({ length: 10 }, () => wd("wd3.myworkdayjobs.com")));
    expect(await keys()).toEqual(["collection:behind"]);
  });

  it("notices too few good reads in an hour, only while enough boards that answer are due", async () => {
    const due = (count: number, over = {}) => Array.from({ length: count }, () => board({ nextPollAt: ago(10), lastSuccessAt: ago(300), ...over }));
    await t.db.insert(companies).values([...due(299), ...due(100, { atsType: "workday", host: "wd1.myworkdayjobs.com", lastSuccessAt: null, nextPollAt: ago(48 * 60) })]);
    expect(await keys()).toEqual([]);
    await t.db.insert(companies).values([...due(1), ...due(298, { lastSuccessAt: ago(59), nextPollAt: ago(-60) })]);
    expect(await find()).toEqual([{ key: "collection:slow", checks: 3, text: "Nori worker: job collection is slow. Only 298 boards were read in the last hour, and 300 are due." }]);
    await t.db.insert(companies).values(due(2, { lastSuccessAt: ago(1), nextPollAt: ago(-60) }));
    expect(await keys()).toEqual([]);
  });

  it("lets postings wait while they are being worked off", async () => {
    for (let i = 0; i < 13; i++) await waiting(JOBS.understandJob, 200);
    const done = () => t.db.execute(sql`INSERT INTO pgboss.job (name, state, start_after, completed_on) VALUES (${JOBS.understandJob}, 'completed', ${ago(90).toISOString()}::timestamptz, ${ago(20).toISOString()}::timestamptz)`);
    await done();
    expect(await keys()).toEqual(["waiting:understand.job"]);
    await done();
    expect(await keys()).toEqual([]);
  });

  it("notices work that waits too long, with a limit per queue", async () => {
    await waiting(JOBS.matchUser, 16);
    await waiting(JOBS.applyRun, 20);
    await waiting(JOBS.understandJob, 181, "retry");
    expect(await find()).toEqual([
      { key: "waiting:understand.job", text: "Nori worker: 1 understand.job jobs are waiting, the oldest for 181 minutes." },
      { key: "waiting:match.user", text: "Nori worker: 1 match.user jobs are waiting, the oldest for 16 minutes." },
    ]);
    expect(await keys({ pgboss: false })).toEqual([]);
  });

  it("notices many failed jobs but not refusals by a job site, and passes on no error text", async () => {
    await failed(JOBS.ingestPollBoard, 30, "RateLimitedError");
    await failed(JOBS.ingestPollBoard, 9, "Error");
    await failed(JOBS.matchUser, 30, "Error", 90);
    expect(await keys()).toEqual([]);
    await failed(JOBS.ingestPollBoard, 1, "Error");
    const [p] = await find();
    expect(p).toEqual({ key: "failing:ingest.poll-board", text: "Nori worker: 10 ingest.poll-board jobs failed for good in the last hour." });
  });
});

describe("createWatch", () => {
  const run = (find: () => Promise<Problem[]>, timeoutMs?: number) => {
    const told: string[] = [];
    return { told, watch: createWatch({ find, log: silentLogger, onProblem: (key, text) => told.push(`${key}: ${text}`), timeoutMs }) };
  };

  it("reports the database after two failures in a row, without the error message", async () => {
    let down = true;
    const { told, watch } = run(async () => { if (down) throw Object.assign(new Error("connect postgres://user:pw@host"), { code: "ECONNREFUSED" }); return []; });
    await watch();
    down = false; await watch();
    down = true; await watch();
    expect(told).toEqual([]);
    await watch();
    expect(told).toEqual(["database: Nori worker: the database is not answering (Error ECONNREFUSED)."]);
  });

  it("tells about a problem that needs several checks only when they come in a row", async () => {
    let slow = true;
    const { told, watch } = run(async () => (slow ? [{ key: "s", text: "slow", checks: 3 }] : []));
    await watch(); await watch();
    slow = false; await watch();
    slow = true; await watch(); await watch();
    expect(told).toEqual([]);
    await watch();
    expect(told).toEqual(["s: slow"]);
  });

  it("counts a check that never ends as a failure", async () => {
    const { told, watch } = run(() => new Promise(() => {}), 5);
    await watch(); await watch();
    expect(told).toHaveLength(1);
  });
});

describe("final failures of a board poll", () => {
  const queue = new MemoryQueue();
  afterEach(() => queue.stop());

  it("a job site's 429 is not reported, a real failure is", async () => {
    const [limited, broken] = await t.db.insert(companies).values([board({ atsToken: "limited" }), board({ atsType: "lever", atsToken: "broken" })]).returning();
    const exhausted: string[] = [];
    const fetch = (async (input: string | URL | Request) => String(input).includes("greenhouse")
      ? new Response("", { status: 429, headers: { "retry-after": "3600" } })
      : new Response("", { status: String(input).endsWith("robots.txt") ? 404 : 500 })) as typeof globalThis.fetch;
    await queue.start();
    await registerConsumers({
      db: t.db, queue, log: silentLogger, config: loadConfig({}), apply: {} as ApplyDeps, fetch, now: () => NOW,
      onExhausted: (name, reason) => exhausted.push(`${name} ${reason}`),
    });
    for (const c of [limited!, broken!]) await queue.enqueue(JOBS.ingestPollBoard, { companyId: c.id }, { retryLimit: 0 });
    await queue.drain();
    expect(queue.stats(JOBS.ingestPollBoard).failed).toBe(2);
    expect(exhausted).toEqual(["ingest.poll-board Error"]);
  });
});
