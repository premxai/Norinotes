import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, applications, companies, eq, jobs, profiles, sql, runEvents, shortlist, users } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { placeInGroup, type DECISION_FIT_MAPS } from "@norinote/match/testing";
import { saveNoriSettings } from "./batch.js";
import { DEFAULT_SCHEDULE, saveSchedule } from "./schedule.js";
import { APPLY_DECISION_STEP, autoApplyPick, autopilotOn, autopilotStrongFit, newStrongFits, prepareStrongFitsAhead, STRONG_FIT_STEP } from "./strong-fit.js";
import { letServerSend } from "./let-server-send.js";

letServerSend();

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(() => t.close());

const NOW = new Date("2026-11-26T18:00:00Z");
let seq = 0;
async function user() {
  const [u] = await t.db.insert(users).values({ email: `strong${seq++}@example.test`, passwordHash: "x" }).returning();
  await saveSchedule(t.db, u!.id, { enabled: true });
  return u!.id;
}
async function job(company: string, opts: { companyId?: string; atsType?: "greenhouse" | "workday" } = {}) {
  const n = seq++;
  const atsType = opts.atsType ?? "greenhouse";
  const companyId = opts.companyId ?? (await t.db.insert(companies).values({ name: company, atsType, atsToken: `c${n}` }).returning())[0]!.id;
  const [j] = await t.db.insert(jobs).values({ companyId, atsType, externalId: `e${n}`, title: `Engineer ${n}`, applyUrl: `https://job-boards.greenhouse.io/x/jobs/${n}`, dedupeKey: `k${n}` }).returning();
  return { id: j!.id, companyId };
}
const fitOn = (userId: string, jobId: string, fit: number, status: "new" | "dismissed" = "new") =>
  t.db.insert(shortlist).values({ userId, jobId, fit, status });

describe("newStrongFits", () => {
  it("returns the new shortlist rows at 0.8 or more for these jobs, best first", async () => {
    const u = await user();
    const [a, b, c, d] = [await job("A"), await job("B"), await job("C"), await job("D")];
    await fitOn(u, a.id, 0.81);
    await fitOn(u, b.id, 0.79);
    await fitOn(u, c.id, 0.95);
    await fitOn(u, d.id, 0.9, "dismissed");
    expect(await newStrongFits(t.db, [a.id, b.id, c.id, d.id])).toEqual([{ userId: u, jobId: c.id, fit: 0.95 }, { userId: u, jobId: a.id, fit: 0.81 }]);
    expect(await newStrongFits(t.db, [])).toEqual([]);
  });
});

describe("prepareStrongFitsAhead", () => {
  it("creates an application per strong fit, marked as prepared ahead, and the job leaves the list", async () => {
    const u = await user();
    const a = await job("Alpha");
    await fitOn(u, a.id, 0.9);
    await placeInGroup(t.db, u, a.id, "strong");
    const res = await prepareStrongFitsAhead(t.db, u, await newStrongFits(t.db, [a.id]), { now: NOW });
    expect(res.created).toEqual([{ jobId: a.id, applicationId: expect.any(String), fit: 0.9 }]);
    const [app] = await t.db.select().from(applications).where(eq(applications.id, res.created[0]!.applicationId));
    expect(app).toMatchObject({ status: "queued", approvedAt: null });
    expect((await t.db.select().from(runEvents).where(and(eq(runEvents.applicationId, app!.id), eq(runEvents.step, STRONG_FIT_STEP)))).length).toBe(1);
    expect((await t.db.select().from(shortlist).where(and(eq(shortlist.userId, u), eq(shortlist.jobId, a.id))))[0]!.status).toBe("applied");
  });

  it("follows the batch rules: skip list, recent company, one per company, job systems, only this person's fits", async () => {
    const u = await user();
    const other = await user();
    await saveNoriSettings(t.db, u, { skipCompanies: ["Skipme"] });
    const good = await job("Good");
    const sameCompany = await job("Good", { companyId: good.companyId });
    const skipped = await job("Skipme Inc");
    const workday = await job("Wd", { atsType: "workday" });
    const recent = await job("Recent");
    const recentOther = await job("Recent", { companyId: recent.companyId });
    await t.db.insert(applications).values({ userId: u, jobId: recentOther.id, status: "submitted", createdAt: NOW });
    for (const j of [good, sameCompany, skipped, workday, recent]) await fitOn(u, j.id, 0.85);
    for (const j of [good, sameCompany, skipped, workday, recent]) await placeInGroup(t.db, u, j.id, "strong");
    await fitOn(other, good.id, 0.85);
    const fits = await newStrongFits(t.db, [good.id, sameCompany.id, skipped.id, workday.id, recent.id]);
    const res = await prepareStrongFitsAhead(t.db, u, fits, { now: NOW, atsTypes: ["greenhouse"] });
    expect(res.created.map((c) => c.jobId)).toEqual([expect.any(String)]);
    expect([good.id, sameCompany.id]).toContain(res.created[0]!.jobId);
    expect(res.skipped).toEqual(expect.arrayContaining([
      { jobId: skipped.id, reason: "skipped_company" }, { jobId: workday.id, reason: "not_supported" }, { jobId: recent.id, reason: "applied_recently" },
    ]));
    expect(res.skipped.some((s) => s.reason === "same_company")).toBe(true);
    expect((await t.db.select().from(applications).where(eq(applications.userId, other))).length).toBe(0);
  });

  it("takes one person and one job, and says why when it does not start", async () => {
    const u = await user();
    const [good, stretch, workday] = [await job("One"), await job("Stretch"), await job("Wd2", { atsType: "workday" })];
    for (const [j, group] of [[good, "strong"], [stretch, "stretch"], [workday, "strong"]] as const) { await fitOn(u, j.id, 0.6); await placeInGroup(t.db, u, j.id, group); }
    const pick = (jobId: string) => autoApplyPick(t.db, { userId: u, jobId }, { now: NOW, atsTypes: ["greenhouse"] });
    expect(await pick(stretch.id)).toEqual({ started: false, reason: "ask" });
    expect(await pick(workday.id)).toEqual({ started: false, reason: "not_supported" });
    expect(await pick("00000000-0000-4000-8000-000000000000")).toEqual({ started: false, reason: "not_found" });
    const res = await pick(good.id);
    expect(res).toMatchObject({ started: true });
    // Twice for the same job: the second one starts nothing.
    expect(await pick(good.id)).toMatchObject({ started: false });
    await t.db.update(applications).set({ status: "prepared" }).where(eq(applications.id, (res as { applicationId: string }).applicationId));
    expect(await autopilotStrongFit(t.db, (res as { applicationId: string }).applicationId, { now: NOW, atsTypes: ["greenhouse"] })).toMatchObject({ started: true });
    await saveSchedule(t.db, u, { paused: true });
    const other = await job("Other");
    await fitOn(u, other.id, 0.9);
    expect(await pick(other.id)).toEqual({ started: false, reason: "autopilot_off" });
  });

  it("never prepares a hard no of the apply decision", async () => {
    const u = await user();
    const [ok, no] = [await job("Fine"), await job("Nope")];
    for (const j of [ok, no]) await fitOn(u, j.id, 0.9);
    await placeInGroup(t.db, u, ok.id, "strong");
    await placeInGroup(t.db, u, no.id, "hard_no");
    const res = await prepareStrongFitsAhead(t.db, u, await newStrongFits(t.db, [ok.id, no.id]), { now: NOW });
    expect(res.created.map((c) => c.jobId)).toEqual([ok.id]);
    expect(res.skipped).toEqual([{ jobId: no.id, reason: "not_a_fit" }]);
  });

  it("prepares at most the daily limit of strong fits ahead in a day", async () => {
    const u = await user();
    await saveNoriSettings(t.db, u, { dailyLimit: 2 });
    const js = [await job("P"), await job("Q"), await job("R")];
    for (const j of js) await fitOn(u, j.id, 0.9);
    for (const j of js) await placeInGroup(t.db, u, j.id, "strong");
    const first = await prepareStrongFitsAhead(t.db, u, await newStrongFits(t.db, [js[0]!.id, js[1]!.id]), { now: NOW });
    expect(first.created.length).toBe(2);
    const second = await prepareStrongFitsAhead(t.db, u, await newStrongFits(t.db, [js[2]!.id]), { now: NOW });
    expect(second).toEqual({ created: [], skipped: [{ jobId: js[2]!.id, reason: "daily_limit" }] });
    const tomorrow = await prepareStrongFitsAhead(t.db, u, await newStrongFits(t.db, [js[2]!.id]), { now: new Date(NOW.getTime() + 86_400_000) });
    expect(tomorrow.created.length).toBe(1);
  });
});

describe("autopilot for strong fits", () => {
  /** A strong fit Nori prepared ahead for this person, now prepared and waiting; `group` is where the apply decision puts it. */
  async function preparedAhead(userId: string, company = "Auto", companyId?: string, group: keyof typeof DECISION_FIT_MAPS = "strong") {
    const j = await job(company, companyId ? { companyId } : {});
    await fitOn(userId, j.id, 0.9);
    await placeInGroup(t.db, userId, j.id, "strong");
    const res = await prepareStrongFitsAhead(t.db, userId, await newStrongFits(t.db, [j.id]), { now: NOW });
    const id = res.created[0]!.applicationId;
    await placeInGroup(t.db, userId, j.id, group);
    await t.db.update(applications).set({ status: "prepared", preparedAt: NOW }).where(eq(applications.id, id));
    return { id, job: j };
  }
  const statusOf = async (id: string) => (await t.db.select().from(applications).where(eq(applications.id, id)))[0]!;

  it("checks calibration before preparation and again before sending", async () => {
    const u = await user();
    const j = await job("Not yet");
    await fitOn(u, j.id, 0.9);
    await placeInGroup(t.db, u, j.id, "strong", false);
    const fits = await newStrongFits(t.db, [j.id]);
    expect(await prepareStrongFitsAhead(t.db, u, fits, { now: NOW })).toEqual({ created: [], skipped: [{ jobId: j.id, reason: "ask" }] });
    const a = await preparedAhead(u);
    await t.db.update(profiles).set({ preferences: sql`${profiles.preferences} - 'calibrationOverride'` }).where(eq(profiles.userId, u));
    expect(await autopilotStrongFit(t.db, a.id, { now: NOW })).toMatchObject({ started: false, reason: "ask", detail: "Autopilot Calibration (0/5)" });
    expect(await statusOf(a.id)).toMatchObject({ status: "prepared", approvedAt: null });
  });

  it("acts only while the schedule is on and not paused", () => {
    const on = { ...DEFAULT_SCHEDULE, enabled: true };
    expect(autopilotOn(on)).toBe(true);
    expect(autopilotOn({ ...on, paused: true })).toBe(false);
    expect(autopilotOn(DEFAULT_SCHEDULE)).toBe(false);
  });

  it("sends a prepared strong fit at once when the schedule is on, and never when it is off or paused", async () => {
    const off = await user();
    const a = await preparedAhead(off);
    await saveSchedule(t.db, off, { enabled: false });
    expect(await autopilotStrongFit(t.db, a.id, { now: NOW })).toEqual({ started: false, reason: "autopilot_off" });
    await saveSchedule(t.db, off, { enabled: true, paused: true });
    expect(await autopilotStrongFit(t.db, a.id, { now: NOW })).toEqual({ started: false, reason: "autopilot_off" });
    expect(await statusOf(a.id)).toMatchObject({ status: "prepared", approvedAt: null });

    await saveSchedule(t.db, off, { paused: false });
    expect(await autopilotStrongFit(t.db, a.id, { now: NOW })).toEqual({ started: true, group: "strong" });
    expect(await statusOf(a.id)).toMatchObject({ status: "applying", approvedAt: NOW });
    // Asked again (a retried job): nothing more happens.
    expect(await autopilotStrongFit(t.db, a.id, { now: NOW })).toEqual({ started: false, reason: "not_waiting" });
  });

  it("never sends a ghost job on its own: the apply decision asks instead, and it waits for the person", async () => {
    const u = await user();
    await saveSchedule(t.db, u, { enabled: true });
    const a = await preparedAhead(u, "Haunted");
    const [title] = (await t.db.select({ title: jobs.title }).from(jobs).where(eq(jobs.id, a.job.id))).map((r) => r.title);
    const firstSeen = (n: number) => new Date(Date.now() - n * 86_400_000);
    for (const [i, days] of [50, 30].entries()) {
      await t.db.insert(jobs).values({ companyId: a.job.companyId, atsType: "greenhouse", externalId: `old-${a.id}-${i}`, title: title!, applyUrl: "https://job-boards.greenhouse.io/x/jobs/old", dedupeKey: `old${i}`, firstSeenAt: firstSeen(days), closedAt: firstSeen(days - 10) });
    }
    expect(await autopilotStrongFit(t.db, a.id, { now: NOW })).toMatchObject({ started: true });

    const b = await preparedAhead(u, "Haunted too");
    const [bTitle] = (await t.db.select({ title: jobs.title }).from(jobs).where(eq(jobs.id, b.job.id))).map((r) => r.title);
    for (const [i, days] of [50, 30, 10].entries()) {
      await t.db.insert(jobs).values({ companyId: b.job.companyId, atsType: "greenhouse", externalId: `old-${b.id}-${i}`, title: bTitle!, applyUrl: "https://job-boards.greenhouse.io/x/jobs/old", dedupeKey: `oldb${i}`, firstSeenAt: firstSeen(days), closedAt: firstSeen(days - 5) });
    }
    const ghostSend = await autopilotStrongFit(t.db, b.id, { now: NOW });
    expect(ghostSend).toMatchObject({ started: false, reason: "ask" });
    const [logged] = await t.db.select().from(runEvents).where(and(eq(runEvents.applicationId, b.id), eq(runEvents.step, "apply_decision")));
    expect((logged?.data as { reasons?: string[] })?.reasons?.[0]).toBe("Reposted 3 times in 60 days");
    expect(await statusOf(b.id)).toMatchObject({ status: "prepared", approvedAt: null });
  });

  it("leaves alone an application the person prepared themselves", async () => {
    const u = await user();
    await saveSchedule(t.db, u, { enabled: true });
    const j = await job("Own");
    await fitOn(u, j.id, 0.95);
    const [app] = await t.db.insert(applications).values({ userId: u, jobId: j.id, status: "prepared", preparedAt: NOW }).returning();
    expect(await autopilotStrongFit(t.db, app!.id, { now: NOW })).toEqual({ started: false, reason: "not_strong_fit" });
  });

  it("stays within the daily limit, the company cooldown, the skip list and the job systems", async () => {
    const u = await user();
    await saveSchedule(t.db, u, { enabled: true });
    const first = await preparedAhead(u, "One");
    const second = await preparedAhead(u, "Two");
    await saveNoriSettings(t.db, u, { dailyLimit: 1 });
    expect(await autopilotStrongFit(t.db, second.id, { now: NOW, atsTypes: ["lever"] })).toEqual({ started: false, reason: "not_supported" });
    expect(await autopilotStrongFit(t.db, first.id, { now: NOW })).toEqual({ started: true, group: "strong" });
    expect(await autopilotStrongFit(t.db, second.id, { now: NOW })).toEqual({ started: false, reason: "daily_limit", group: "strong" });
    expect(await statusOf(second.id)).toMatchObject({ status: "prepared", approvedAt: null });

    const v = await user();
    await saveSchedule(t.db, v, { enabled: true });
    const sameCompany = await preparedAhead(v, "Cool");
    await t.db.insert(applications).values({ userId: v, jobId: (await job("Cool", { companyId: sameCompany.job.companyId })).id, status: "submitted", createdAt: NOW });
    expect(await autopilotStrongFit(t.db, sameCompany.id, { now: NOW })).toEqual({ started: false, reason: "not_a_fit", detail: "You applied to this company in the last 60 days", group: null });
    const skipped = await preparedAhead(v, "Skipme");
    await saveNoriSettings(t.db, v, { skipCompanies: ["Skipme"] });
    expect(await autopilotStrongFit(t.db, skipped.id, { now: NOW })).toEqual({ started: false, reason: "not_a_fit", detail: "A company you skip", group: null });
  });

  it("sends only what the apply decision sends: a stretch is asked about, a hard no is not sent, and the weekly pace stops sends", async () => {
    const u = await user();
    await saveSchedule(t.db, u, { enabled: true });
    const stretch = await preparedAhead(u, "Stretchy", undefined, "stretch");
    expect(await autopilotStrongFit(t.db, stretch.id, { now: NOW })).toMatchObject({ started: false, reason: "ask", group: "stretch" });
    expect(await statusOf(stretch.id)).toMatchObject({ status: "prepared", approvedAt: null });
    const [logged] = await t.db.select().from(runEvents).where(and(eq(runEvents.applicationId, stretch.id), eq(runEvents.step, APPLY_DECISION_STEP)));
    expect(logged!.data).toMatchObject({ group: "stretch", action: "ask", reasons: [expect.any(String)] });

    // Prepared as a strong fit, then the posting turned out to need a must-have the person lacks.
    const hardNo = await preparedAhead(u, "Nope");
    await placeInGroup(t.db, u, hardNo.job.id, "hard_no");
    expect(await autopilotStrongFit(t.db, hardNo.id, { now: NOW })).toEqual({ started: false, reason: "not_a_fit", detail: "Missing a must-have: Kubernetes", group: null });

    const paced = await preparedAhead(u, "Paced");
    // Cautious: 10 a week. Ten approvals in the last 7 days use the week up.
    await saveNoriSettings(t.db, u, { aggressiveness: "cautious", dailyLimit: 50 });
    for (let i = 0; i < 10; i++) {
      await t.db.insert(applications).values({ userId: u, jobId: (await job(`Week ${i}`)).id, status: "submitted", approvedAt: new Date(NOW.getTime() - (i + 1) * 3_600_000) });
    }
    const held = await job("Next week");
    await fitOn(u, held.id, 0.9);
    await placeInGroup(t.db, u, held.id, "strong");
    expect(await prepareStrongFitsAhead(t.db, u, await newStrongFits(t.db, [held.id]), { now: NOW }))
      .toEqual({ created: [], skipped: [{ jobId: held.id, reason: "later" }] });
    expect(await autopilotStrongFit(t.db, paced.id, { now: NOW })).toEqual({ started: false, reason: "weekly_pace", group: "strong" });
    expect(await statusOf(paced.id)).toMatchObject({ status: "prepared", approvedAt: null });
  });
});
