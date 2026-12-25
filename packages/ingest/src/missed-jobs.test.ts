import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { boardCandidates, companies, jobs, missedJobChecks, sql } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { stapplyServer, type StapplyRow } from "./__fixtures__/stapply.js";
import { checkMissedJobs, missedJobsCheckDue, saveMissedJobsCheck, type MissedJobsOptions, type MissedJobsSummary } from "./missed-jobs.js";
import { pruneJobs } from "./prune.js";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(() => t.close());
beforeEach(async () => {
  await t.db.delete(jobs);
  await t.db.delete(companies);
  await t.db.delete(boardCandidates);
  await t.db.delete(missedJobChecks);
});

const HOUR = 3_600_000;
const NOW = new Date("2026-12-24T12:00:00Z");
const ago = (h: number) => new Date(NOW.getTime() - h * HOUR);
const UPDATED = ago(12);
let n = 0;

const row = (over: Partial<StapplyRow> = {}): StapplyRow => {
  const id = `${1000 + n++}`;
  return {
    ats_type: "greenhouse", country_iso: "US", posted_at: ago(48).toISOString(), is_stale: false, url: `https://boards.greenhouse.io/acme/jobs/${id}`,
    company: "Acme", ats_id: id, requisition_id: null, fetched_at: ago(20).toISOString(), ...over,
  };
};
const wd = (tenant: string, cluster: string, req: string, over: Partial<StapplyRow> = {}) => row({
  ats_type: "workday", url: `https://${tenant}.${cluster}.myworkdayjobs.com/careers/job/Austin/Nurse_${req}-1`, ats_id: `${tenant}/job/${req}`, requisition_id: req, company: tenant, ...over,
});
async function company(over: Partial<typeof companies.$inferInsert> = {}) {
  const [c] = await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: `co-${n++}`, name: `Co ${n}`, status: "active", firstReadAt: ago(900), lastSuccessAt: ago(2), ...over }).returning();
  return c!;
}
async function job(companyId: string, externalId: string, over: Partial<typeof jobs.$inferInsert> = {}) {
  await t.db.insert(jobs).values({ companyId, atsType: "greenhouse", externalId, title: "Nurse", applyUrl: "https://x.test", dedupeKey: externalId, postedAt: ago(48), firstSeenAt: ago(48), us: true, ...over });
}
const check = (rows: StapplyRow[], opts: MissedJobsOptions & Parameters<typeof stapplyServer>[3] = {}) =>
  checkMissedJobs(t.db, { now: NOW, engineAts: ["greenhouse", "workday"], fetch: stapplyServer("all", rows, UPDATED, opts).fetch, ...opts });
const system = (s: MissedJobsSummary, name: string) => s.systems.find((x) => x.system === name);

describe("checkMissedJobs", () => {
  it("counts recent US jobs only, leaves job boards out, and does not sample systems Nori does not read", async () => {
    const s = await check([
      row(), row({ country_iso: "DE" }), row({ country_iso: null }), row({ posted_at: ago(24 * 9).toISOString() }), row({ posted_at: null }), row({ posted_at: "soon" }), row({ is_stale: true }),
      row({ ats_type: "phenom", url: "https://careers.x.test/1" }), row({ ats_type: "phenom", url: "https://careers.x.test/2" }), row({ ats_type: "lever", url: "https://jobs.lever.co/a/1" }),
      row({ ats_type: "wellfound" }), row({ ats_type: "builtin" }),
    ], { rowGroupSize: 5 });
    expect(s).toMatchObject({ jobs: 4, found: 0, foundPct: 0, days: 7, fileUpdatedAt: UPDATED.toISOString() });
    expect(system(s, "phenom")).toEqual({ system: "phenom", jobs: 2, sampled: 0, found: 0, reasons: { system_unsupported: 2 } });
    expect(system(s, "lever")).toMatchObject({ sampled: 0, reasons: { system_off: 1 } });
    expect(s.systems.map((x) => x.system).sort()).toEqual(["greenhouse", "lever", "phenom"]);
  });

  it("says why each job is missing", async () => {
    const good = await company({ atsToken: "Good", name: "Good" });
    await job(good.id, "1"); // found, whatever the case of the board's name in the address
    await job(good.id, "2", { closedAt: ago(3) });
    await job(good.id, "3", { postedAt: ago(24 * 60), firstSeenAt: ago(24 * 60) }); // deleted for age, then only on file
    await pruneJobs(t.db, { now: NOW });
    await company({ atsToken: "slow", lastSuccessAt: ago(24 * 5) });
    await company({ atsToken: "early", lastSuccessAt: ago(30) });
    await company({ atsToken: "failing", lastSuccessAt: ago(24 * 9), errorStreak: 3 });
    await company({ atsToken: "refused", lastSuccessAt: null, status: "disabled", statusReason: "blocked by host (403)" });
    await company({ atsToken: "reposter", blocked: true });
    await company({ atsToken: "unchecked", status: "candidate", lastSuccessAt: null });
    await t.db.insert(boardCandidates).values({ atsType: "greenhouse", atsToken: "Listed", name: "Listed" });
    const at = (board: string, id: string) => row({ url: `https://boards.greenhouse.io/${board}/jobs/${id}`, ats_id: id, company: board });
    const s = await check([
      at("good", "1"), at("good", "2"), at("good", "3"), at("good", "4"), at("slow", "5"), at("early", "6"), at("failing", "7"), at("refused", "8"),
      at("reposter", "9"), at("unchecked", "10"), at("listed", "11"), at("nobody", "12"),
    ]);
    expect(system(s, "greenhouse")).toEqual({ system: "greenhouse", jobs: 12, sampled: 12, found: 1, reasons: {
      closed: 1, own_rules: 2, not_on_board: 1, board_overdue: 1, posted_since: 1, board_failing: 1, host_refuses: 1, company_waiting: 2, company_unknown: 1,
    } });
    expect(s.companies.find((c) => c.name === "nobody")).toEqual({ name: "nobody", system: "greenhouse", reason: "company_unknown", jobs: 1 });
  });

  it("finds a job shown on the employer's own domain by its id, and the employer by name", async () => {
    const c = await company({ atsToken: "coinbase", name: "Coinbase" });
    await job(c.id, "8072054");
    const own = (id: string) => row({ url: `https://www.coinbase.com/careers/positions/${id}?gh_jid=${id}`, ats_id: id, company: "Coinbase" });
    await company({ atsToken: "onemedical", name: "Onemedical", lastSuccessAt: ago(24 * 5) });
    const rows = [own("8072054"), own("9"), { ...own("10"), company: "One Medical" }, { ...own("11"), company: "???" }];
    expect(system(await check(rows), "greenhouse")).toMatchObject({ sampled: 4, found: 1, reasons: { not_on_board: 1, board_overdue: 1, company_unknown: 1 } });
  });

  it("matches Workday by requisition number within the employer, on any of its sites, with and without the company prefix", async () => {
    const a = await company({ atsType: "workday", atsToken: "acme|wd12|Other_Site" });
    const b = await company({ atsType: "workday", atsToken: "bolt|wd12|careers" });
    await job(a.id, `wd:${a.id}:R1`, { atsType: "workday" });
    await job(b.id, "R2", { atsType: "workday" });
    // R2 exists at another employer only: not the same job.
    const s = await check([wd("acme", "wd12", "R1"), wd("bolt", "wd12", "R2"), wd("acme", "wd12", "R2")]);
    expect(system(s, "workday")).toMatchObject({ sampled: 3, found: 2, reasons: { not_on_board: 1 } });
  });

  it("tells a host that refuses us from a board that is merely late", async () => {
    for (let i = 0; i < 20; i++) await company({ atsType: "workday", atsToken: `t${i}|wd5|careers`, lastSuccessAt: i ? null : ago(3) });
    for (let i = 0; i < 4; i++) await company({ atsType: "workday", atsToken: `u${i}|wd12|careers`, lastSuccessAt: i ? ago(90) : ago(3) });
    const s = await check([wd("t9", "wd5", "R1"), wd("u2", "wd12", "R2")]);
    expect(system(s, "workday")!.reasons).toEqual({ host_refuses: 1, board_overdue: 1 });
  });

  it("samples at random, scales the answer up and does not change the database", async () => {
    const good = await company({ atsToken: "acme" });
    const rows = Array.from({ length: 400 }, () => row());
    for (const r of rows.slice(0, 200)) await job(good.id, r.ats_id as string);
    let x = 7;
    const random = () => (x = (x * 16807) % 2147483647) / 2147483647;
    const before = await t.db.select().from(companies);
    const s = await check([...rows, ...Array.from({ length: 600 }, () => row({ ats_type: "phenom" }))], { perSystem: 100, random, rowGroupSize: 50 });
    expect(system(s, "greenhouse")).toMatchObject({ jobs: 400, sampled: 100 });
    expect(s.supportedPct).toBeGreaterThan(35);
    expect(s.supportedPct).toBeLessThan(65);
    expect(s.foundPct).toBeCloseTo(s.supportedPct! * 0.4, 0);
    expect(s.found + Object.values(s.reasons).reduce((a, b) => a + b, 0)).toBe(1000);
    expect(await t.db.select().from(companies)).toEqual(before);
    expect(await t.db.select().from(missedJobChecks)).toEqual([]);
  });
});

describe("a file that cannot be trusted", () => {
  const rows = Array.from({ length: 30 }, () => row());
  const bad: Record<string, [Parameters<typeof stapplyServer>[3] & MissedJobsOptions, RegExp]> = {
    "is old": [{ manifest: (m) => { m.updated_at = ago(24 * 5).toISOString(); } }, /file is from 2026-12-19/],
    "has no manifest entry": [{ manifest: (m) => { delete m.all; } }, /does not describe/],
    "points somewhere else": [{ manifest: (m) => { m.all = { ...m.all, parquet: "https://elsewhere.test/all.parquet" }; } }, /does not describe/],
    "is not the size announced": [{ manifest: (m) => { m.all = { ...m.all, parquet_size_bytes: 999_999 }; } }, /not the size/],
    "has other rows than announced": [{ manifest: (m) => { m.all = { ...m.all, rows: 31 }; } }, /number of rows/],
    "is sent whole instead of in parts": [{ onPart: () => new Response("x", { status: 200 }) }, /HTTP 200 for a part/],
    "changes while it is read": [{ onPart: (_r, count, h) => { if (count > 1) expect(h["if-match"]).toBe('"v1"'); return count > 2 ? new Response("", { status: 412 }) : undefined; } }, /changed while/],
    "is too much to download": [{ maxBytes: 1000 }, /more than/],
    "takes too long": [{ maxMs: -1 }, /took longer/],
  };
  for (const [name, [opts, message]] of Object.entries(bad)) it(name, async () => { await expect(check(rows, opts)).rejects.toThrow(message); });

  it("misses a column, or has it with another type", async () => {
    await expect(check(rows.map(({ posted_at: _, ...r }) => r as StapplyRow))).rejects.toThrow(/posted_at is missing/);
    await expect(check(rows.map((r) => ({ ...r, is_stale: "false" })), { flags: [] })).rejects.toThrow(/is_stale/);
  });

  it("stops when the worker stops", async () => {
    const stop = new AbortController();
    stop.abort();
    await expect(check(rows, { signal: stop.signal })).rejects.toThrow(/stopped/);
  });
});

describe("stored checks", () => {
  const WEEK = 7 * 24 * HOUR;
  const summary = { jobs: 1 } as MissedJobsSummary;
  it("are due a week after the last one, or a day after one that failed", async () => {
    expect(await missedJobsCheckDue(t.db, NOW, WEEK)).toBe(true);
    await saveMissedJobsCheck(t.db, ago(24 * 6), { summary });
    expect(await missedJobsCheckDue(t.db, NOW, WEEK)).toBe(false);
    await saveMissedJobsCheck(t.db, ago(25), { error: "HTTP 500" });
    expect(await missedJobsCheckDue(t.db, NOW, WEEK)).toBe(true);
    await saveMissedJobsCheck(t.db, ago(23), { error: "HTTP 500" });
    expect(await missedJobsCheckDue(t.db, NOW, WEEK)).toBe(false);
  });
  it("are kept for the last 60 runs", async () => {
    for (let i = 0; i < 63; i++) await saveMissedJobsCheck(t.db, ago(100 - i), { summary });
    const [r] = await t.db.select({ n: sql<number>`count(*)::int`, first: sql<string>`min(ran_at)` }).from(missedJobChecks);
    expect(r!.n).toBe(60);
    expect(new Date(r!.first)).toEqual(ago(97));
  });
});
