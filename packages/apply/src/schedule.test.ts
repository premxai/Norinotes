import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applications, applyBatches, companies, eq, jobs, runEvents, shortlist, users } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { placeInGroup, type DECISION_FIT_MAPS } from "@norinote/match/testing";
import { DEFAULT_SCHEDULE, isDue, localClock, nextRunOn, readSchedule, runSchedules, saveSchedule } from "./schedule.js";
import { saveNoriSettings } from "./batch.js";
import { STRONG_FIT_STEP } from "./strong-fit.js";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(() => t.close());

// Monday 2026-11-09, 09:10 in Los Angeles (17:10 UTC).
const MON_0910 = new Date("2026-11-09T17:10:00Z");
const on = { ...DEFAULT_SCHEDULE, enabled: true };

describe("when the schedule runs", () => {
  it("reads the local day and time", () => {
    expect(localClock(MON_0910, "America/Los_Angeles")).toEqual({ date: "2026-11-09", day: "mon", minutes: 9 * 60 + 10 });
  });

  it("is due on a chosen day from the time to midnight, every half hour", () => {
    expect(isDue(on, MON_0910)).toBe(true);
    // Having sent this morning does not end the day; the last look decides.
    expect(isDue({ ...on, lastRunOn: "2026-11-09" }, MON_0910)).toBe(true);
    expect(isDue({ ...on, lastCheckAt: "2026-11-09T16:41:00.000Z" }, MON_0910)).toBe(false);
    expect(isDue({ ...on, lastCheckAt: "2026-11-09T16:40:00.000Z" }, MON_0910)).toBe(true);
    expect(isDue({ ...on, time: "10:00" }, MON_0910)).toBe(false);
    expect(isDue({ ...on, days: ["tue"] }, MON_0910)).toBe(false);
    expect(isDue({ ...on, paused: true }, MON_0910)).toBe(false);
    expect(isDue(DEFAULT_SCHEDULE, MON_0910)).toBe(false);
    expect(isDue(on, new Date("2026-11-10T07:59:00Z"))).toBe(true); // Monday 23:59
    expect(isDue(on, new Date("2026-11-10T08:01:00Z"))).toBe(false); // Tuesday 00:01, before the time
  });

  it("says the next day it works on, today included", () => {
    expect(nextRunOn(on, MON_0910)).toBe("2026-11-09");
    expect(nextRunOn({ ...on, lastRunOn: "2026-11-09" }, MON_0910)).toBe("2026-11-09");
    expect(nextRunOn({ ...on, days: ["sat"] }, MON_0910)).toBe("2026-11-14");
    expect(nextRunOn({ ...on, paused: true }, MON_0910)).toBeNull();
  });

  it("falls back to sensible values for anything malformed", () => {
    expect(readSchedule({ noriSchedule: { enabled: true, days: ["funday"], time: "25:00", timezone: "Mars/Base" } })).toMatchObject({ enabled: true, days: DEFAULT_SCHEDULE.days, time: "09:00", timezone: "America/Los_Angeles" });
  });
});

describe("running the schedules", () => {
  it("starts one batch of Recommended jobs within today's limit, and looks again only after a while", async () => {
    const [u] = await t.db.insert(users).values({ email: "schedule@example.test", passwordHash: "x" }).returning();
    await saveNoriSettings(t.db, u!.id, { dailyLimit: 2, minFit: 0.7 });
    for (const [i, fit] of [0.9, 0.85, 0.8, 0.5].entries()) {
      const [c] = await t.db.insert(companies).values({ name: `Sched ${i}`, atsType: "greenhouse", atsToken: `sched-${i}` }).returning();
      const [j] = await t.db.insert(jobs).values({ companyId: c!.id, atsType: "greenhouse", externalId: `s${i}`, title: "Engineer", applyUrl: `https://job-boards.greenhouse.io/sched-${i}/jobs/${i}`, dedupeKey: `sched${i}`, postedAt: new Date(MON_0910.getTime() - 3_600_000), firstSeenAt: new Date(MON_0910.getTime() - 3_600_000) }).returning();
      await t.db.insert(shortlist).values({ userId: u!.id, jobId: j!.id, fit, fitMap: [], reasons: [], status: "new" });
      await placeInGroup(t.db, u!.id, j!.id, fit >= 0.8 ? "strong" : "stretch");
    }
    // Off: nothing happens.
    expect((await runSchedules(t.db, { now: MON_0910 })).filter((r) => r.userId === u!.id)).toEqual([]);

    await saveSchedule(t.db, u!.id, { enabled: true });
    const runs = (await runSchedules(t.db, { now: MON_0910 })).filter((r) => r.userId === u!.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.created).toHaveLength(2);
    const batches = await t.db.select().from(applyBatches).where(eq(applyBatches.userId, u!.id));
    expect(batches).toHaveLength(1);
    // Not again a minute later, nor half an hour later while that batch is still going.
    expect((await runSchedules(t.db, { now: new Date(MON_0910.getTime() + 31 * 60_000) })).filter((r) => r.userId === u!.id)).toEqual([]);
    expect((await runSchedules(t.db, { now: new Date(MON_0910.getTime() + 60_000) })).filter((r) => r.userId === u!.id)).toEqual([]);
  });

  /** A person with the schedule on and these new matches, each placed in its apply decision group; returns the job ids. */
  async function scheduled(name: string, jobsIn: Array<{ group: keyof typeof DECISION_FIT_MAPS; hoursOld: number }>) {
    const [u] = await t.db.insert(users).values({ email: `${name}@example.test`, passwordHash: "x" }).returning();
    const ids: string[] = [];
    for (const [i, j] of jobsIn.entries()) {
      const at = new Date(MON_0910.getTime() - j.hoursOld * 3_600_000);
      const [c] = await t.db.insert(companies).values({ name: `${name} ${i}`, atsType: "greenhouse", atsToken: `${name}-${i}` }).returning();
      const [row] = await t.db.insert(jobs).values({ companyId: c!.id, atsType: "greenhouse", externalId: `${name}${i}`, title: "Backend Engineer", applyUrl: `https://job-boards.greenhouse.io/${name}-${i}/jobs/${i}`, dedupeKey: `${name}${i}`, postedAt: at, firstSeenAt: at }).returning();
      await t.db.insert(shortlist).values({ userId: u!.id, jobId: row!.id, fit: 0.8, fitMap: [], reasons: [], status: "new" });
      await placeInGroup(t.db, u!.id, row!.id, j.group);
      ids.push(row!.id);
    }
    await saveSchedule(t.db, u!.id, { enabled: true });
    return { userId: u!.id, ids };
  }
  const sentJobs = async (userId: string, now = MON_0910) => {
    const run = (await runSchedules(t.db, { now })).find((r) => r.userId === userId);
    if (!run?.created.length) return [];
    return (await t.db.select({ jobId: applications.jobId }).from(applications).where(eq(applications.userId, userId))).map((a) => a.jobId).sort();
  };
  const mix = [{ group: "strong", hoursOld: 3 }, { group: "worth_a_shot", hoursOld: 3 }, { group: "worth_a_shot", hoursOld: 72 }, { group: "stretch", hoursOld: 3 }, { group: "hard_no", hoursOld: 3 }] as const;

  it("on cautious sends only strong jobs", async () => {
    const p = await scheduled("cautious", [...mix]);
    await saveNoriSettings(t.db, p.userId, { aggressiveness: "cautious" });
    expect(await sentJobs(p.userId)).toEqual([p.ids[0]]);
  });

  it("on balanced also sends worth-a-shot jobs posted in the last 2 days, never a stretch or a hard no", async () => {
    const p = await scheduled("balanced", [...mix]);
    expect(await sentJobs(p.userId)).toEqual([p.ids[0], p.ids[1]].sort());
  });

  /** Everything Nori started for the person so far was sent, at `at`. */
  const allSent = async (userId: string, at: Date) => {
    await t.db.update(applications).set({ status: "submitted", approvedAt: at, submittedAt: at }).where(eq(applications.userId, userId));
    await t.db.update(applyBatches).set({ status: "done" }).where(eq(applyBatches.userId, userId));
  };
  const later = (minutes: number) => new Date(MON_0910.getTime() + minutes * 60_000);
  const run = async (userId: string, now: Date) => (await runSchedules(t.db, { now })).find((r) => r.userId === userId);

  it("sends a good job that appears later the same day, and stops at the daily limit", async () => {
    const p = await scheduled("allday", [{ group: "strong", hoursOld: 3 }, { group: "strong", hoursOld: 3 }, { group: "strong", hoursOld: 3 }]);
    await saveNoriSettings(t.db, p.userId, { dailyLimit: 2 });
    await t.db.update(shortlist).set({ status: "dismissed" }).where(eq(shortlist.userId, p.userId));
    const appear = (i: number) => t.db.update(shortlist).set({ status: "new" }).where(eq(shortlist.jobId, p.ids[i]!));
    await appear(0);
    expect((await run(p.userId, MON_0910))?.created).toHaveLength(1);
    await allSent(p.userId, later(5));
    expect(await run(p.userId, later(31))).toBeUndefined(); // nothing new: nothing is sent to fill the limit
    await appear(1);
    expect((await run(p.userId, later(8 * 60)))?.created).toHaveLength(1);
    await allSent(p.userId, later(8 * 60 + 5));
    await appear(2);
    expect(await run(p.userId, later(9 * 60))).toMatchObject({ created: [], reason: "daily limit used" });
  });

  it("lets only one of two workers looking at the same moment start a batch", async () => {
    const p = await scheduled("two", [{ group: "strong", hoursOld: 3 }]);
    const both = (await Promise.all([runSchedules(t.db, { now: MON_0910 }), runSchedules(t.db, { now: MON_0910 })])).flat().filter((r) => r.userId === p.userId);
    expect(both.flatMap((r) => r.created)).toHaveLength(1);
  });

  it("sends a strong fit it prepared ahead and had to hold, but not one the person must decide on", async () => {
    const p = await scheduled("held", [{ group: "strong", hoursOld: 3 }, { group: "strong", hoursOld: 3 }, { group: "strong", hoursOld: 3 }]);
    const add = async (i: number, steps: string[]) => {
      const [a] = await t.db.insert(applications).values({ userId: p.userId, jobId: p.ids[i]!, status: "prepared" }).returning();
      await t.db.update(shortlist).set({ status: "applied" }).where(eq(shortlist.jobId, p.ids[i]!));
      for (const step of steps) await t.db.insert(runEvents).values({ applicationId: a!.id, step, message: step });
      return a!.id;
    };
    const held = await add(0, [STRONG_FIT_STEP]);
    await add(1, [STRONG_FIT_STEP, "safety_veto"]);
    await add(2, []); // the person opened it themselves
    const r = await run(p.userId, MON_0910);
    expect(r?.batchId).toBeTruthy();
    expect((await t.db.select({ id: applications.id }).from(applications).where(eq(applications.batchId, r!.batchId!))).map((a) => a.id)).toEqual([held]);
  });

  it("stops when the weekly pace is used up", async () => {
    const p = await scheduled("paced", [{ group: "strong", hoursOld: 3 }, { group: "strong", hoursOld: 3 }, { group: "strong", hoursOld: 3 }]);
    // Cautious: 10 a week; 9 approved in the last 7 days leave room for one.
    await saveNoriSettings(t.db, p.userId, { aggressiveness: "cautious" });
    const [c] = await t.db.insert(companies).values({ name: "Paced past", atsType: "greenhouse", atsToken: "paced-past" }).returning();
    for (let i = 0; i < 9; i++) {
      const [old] = await t.db.insert(jobs).values({ companyId: c!.id, atsType: "greenhouse", externalId: `pp${i}`, title: `Old ${i}`, applyUrl: `https://job-boards.greenhouse.io/pp/jobs/${i}`, dedupeKey: `pp${i}` }).returning();
      await t.db.insert(applications).values({ userId: p.userId, jobId: old!.id, status: "submitted", approvedAt: new Date(MON_0910.getTime() - (i + 2) * 86_400_000 / 2) , createdAt: new Date(MON_0910.getTime() - 90 * 86_400_000) });
    }
    const run = (await runSchedules(t.db, { now: MON_0910 })).find((r) => r.userId === p.userId);
    expect(run!.created).toHaveLength(1);
  });
});
