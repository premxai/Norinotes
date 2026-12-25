import { afterAll, beforeAll, expect, it } from "vitest";
import { profiles } from "@norinote/db";
import { makeApi, seedApplication, seedJob, seedShortlist, type Api } from "./testkit.js";

let api: Api;
const now = new Date();
now.setUTCHours(10, 0, 0, 0);
beforeAll(async () => { api = await makeApi({ now: () => now }); });
afterAll(() => api.close());

it("requires authentication and returns progress even for an empty queue", async () => {
  expect((await api.call("GET", "/api/queue")).status).toBe(401);
  const { cookie } = await api.signup("emptyqueue@example.com");
  expect((await api.call("GET", "/api/queue", { cookie })).json).toMatchObject({
    calibration: { used: 0, target: 5, unlocked: false }, laneA: [], laneB: [], dailyCap: { used: 0, limit: 20 },
  });
});

it("projects persisted matches without rescoring, isolating users and counting approvals since local midnight", async () => {
  const { cookie, user } = await api.signup("queue@example.com");
  const other = await api.signup("otherqueue@example.com");
  const get = async () => (await api.call("GET", "/api/queue", { cookie })).json;
  const strong = (await seedJob(api.db)).job.id;
  const review = (await seedJob(api.db)).job.id;
  await seedShortlist(api.db, user.id, strong, 0.91, { lane: "auto", fitMap: [{ requirement: "Python", score: 1 }] });
  await seedShortlist(api.db, user.id, review, 0.76, { status: "maybe", laneReason: "Unlisted salary" });
  await seedShortlist(api.db, user.id, (await seedJob(api.db)).job.id, 1, { lane: "hidden" });
  await seedShortlist(api.db, user.id, (await seedJob(api.db, { closed: true })).job.id, 1);
  await seedShortlist(api.db, other.user.id, (await seedJob(api.db)).job.id, 1);
  await seedApplication(api.db, other.user.id, strong, { status: "submitted", approvedAt: now });
  expect(await get()).toMatchObject({
    calibration: { used: 0, unlocked: false }, laneA: [], dailyCap: { used: 0 },
    laneB: [{ jobId: strong, laneReason: "Autopilot Calibration (0/5)", matched: ["Python"], application: null },
      { jobId: review, laneReason: "Unlisted salary" }],
  });

  const settings = { dailyCap: 7, preferences: { calibrationTarget: 2, noriSchedule: { enabled: true, timezone: "America/Los_Angeles" }, noriPaused: true } };
  await api.db.insert(profiles).values({ userId: user.id, ...settings }).onConflictDoUpdate({ target: profiles.userId, set: settings });
  for (const at of [now, new Date(now.getTime() - 6 * 3_600_000)]) {
    const id = (await seedJob(api.db)).job.id;
    await seedShortlist(api.db, user.id, id, 0.86, { lane: "auto", status: "applied" });
    await seedApplication(api.db, user.id, id, { status: "submitted", submittedAt: at, approvedAt: at });
  }
  expect(await get()).toMatchObject({
    calibration: { used: 2, target: 2, unlocked: true }, dailyCap: { used: 1, limit: 7 }, autopilot: { enabled: true, paused: true },
    laneA: [{ jobId: strong }, { application: { status: "submitted" } }], laneB: [{ jobId: review }],
  });
});

it("lists what is ready for the person to send from their Chrome, oldest first, without one they already pressed Submit on", async () => {
  const { cookie, user } = await api.signup("ready@example.com");
  const other = await api.signup("otherready@example.com");
  const add = async (company: string, minutesAgo: number, to = {}, opts = {}) => {
    const { job } = await seedJob(api.db, { company, ...opts });
    return (await seedApplication(api.db, user.id, job.id, { status: "ready_to_finish", approvedAt: new Date(now.getTime() - minutesAgo * 60_000), ...to })).id;
  };
  const newer = await add("Newer Co", 5);
  const older = await add("Older Co", 50);
  await add("Pressed Co", 60, { receipt: { chromeClickedAt: now.toISOString() } });
  await add("Closed Co", 70, {}, { closed: true });
  await add("Waiting Co", 80, { status: "prepared" });
  const { ready } = (await api.call("GET", "/api/queue", { cookie })).json;
  expect(ready.map((r: { id: string }) => r.id)).toEqual([older, newer]);
  expect(ready[0]).toEqual({ id: older, title: expect.any(String), companyName: "Older Co" });
  expect((await api.call("GET", "/api/queue", { cookie: other.cookie })).json.ready).toEqual([]);
});

it("groups locations and suppresses alternate postings after applying", async () => {
  const { cookie, user } = await api.signup("locations@example.com");
  const get = async () => (await api.call("GET", "/api/queue", { cookie })).json;
  const company = "Many Places";
  const first = (await seedJob(api.db, { company, location: "Boston, MA" })).job.id;
  const second = (await seedJob(api.db, { company, location: "Austin, TX" })).job.id;
  await seedShortlist(api.db, user.id, first, 0.92);
  await seedShortlist(api.db, user.id, second, 0.84);
  expect(await get()).toMatchObject({ laneB: [{ jobId: first, locationNames: ["Boston, MA", "Austin, TX"] }] });
  expect((await api.call("POST", "/api/applications", { cookie, body: { jobId: first } })).status).toBe(201);
  expect(await get()).toMatchObject({ laneB: [] });
});

it("skips every posting represented by one Queue card", async () => {
  const { cookie, user } = await api.signup("skiplocations@example.com");
  const company = "Many Cities";
  const first = (await seedJob(api.db, { company, title: "Sr. Engineer" })).job.id;
  const second = (await seedJob(api.db, { company, title: "Senior Engineer", location: "Boston, MA" })).job.id;
  await seedShortlist(api.db, user.id, first, 0.92);
  await seedShortlist(api.db, user.id, second, 0.84);
  const team = (await seedJob(api.db, { company, title: "Senior Engineer (Payments)" })).job.id;
  await seedShortlist(api.db, user.id, team, 0.83);
  expect((await api.call("POST", `/api/shortlist/${first}/dismiss`, { cookie, body: {} })).status).toBe(200);
  expect((await api.call("GET", "/api/queue", { cookie })).json).toMatchObject({ laneB: [{ jobId: team }] });
});
