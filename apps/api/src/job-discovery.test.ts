import { afterAll, beforeAll, expect, it } from "vitest";
import {
  careerPointEmbeddings, careerPoints, EMBEDDING_DIMENSIONS, eq, jobEmbeddings, jobs, MAX_JOB_AGE_HOURS,
  profiles, savedJobs, shortlist, sql,
} from "@norinote/db";
import { makeApi, seedJob, seedShortlist, type Api } from "./testkit.js";
import type { JobListItem } from "./jobs-query.js";

let api: Api;
beforeAll(async () => { api = await makeApi(); });
afterAll(() => api.close());

async function setup(name: string) {
  const { cookie, user } = await api.signup(name + "@example.test");
  const lane = { name: "Backend", titles: ["Backend Engineer"], locations: ["Austin, TX"], remote: true, enabled: true, minFit: 1 };
  expect((await api.call("PUT", "/api/lanes", { cookie, body: [lane] })).status).toBe(200);
  await api.db.update(profiles).set({ preferences: { salaryMin: 300000, remote: "only" } }).where(eq(profiles.userId, user.id));
  const list = async (extra = "") => {
    const response = await api.call<JobListItem[]>("GET", "/api/jobs?view=discover&q=" + name + extra, { cookie });
    expect(response.status).toBe(200);
    return response.json;
  };
  const seed = (company: string, overrides: Parameters<typeof seedJob>[1] = {}) =>
    seedJob(api.db, { title: "Backend Engineer", company: name + " " + company, ...overrides }).then(({ job }) => job);
  return { userId: user.id, cookie, list, seed };
}

it("discovers fresh target and adjacent roles regardless of pay, score, hidden routing or missing skills", async () => {
  const { userId, list, seed } = await setup("Atlas");
  const target = await seed("Remote", { hoursAgo: 1 });
  const adjacent = await seed("Hybrid", { title: "Platform Engineer", remote: false, location: "Austin, TX (Hybrid)", hoursAgo: 2 });
  const low = await seed("Low", { location: "Austin, TX", remote: false, description: "This is a hybrid role.", hoursAgo: 3 });
  await api.db.update(jobs).set({ payMaxUsd: 50000 }).where(eq(jobs.id, low.id));
  await seedShortlist(api.db, userId, low.id, 0.05, { lane: "hidden" });
  await seedShortlist(api.db, userId, (await seed("Unrelated", { title: "Sous Chef" })).id, 1);
  await seed("Onsite", { location: "Austin, TX", remote: false });
  await seed("Incorrect flag", { location: "Austin, TX", description: "This position is fully onsite." });
  await seed("Elsewhere", { location: "Chicago, IL (Hybrid)", remote: false });
  await seed("Restricted", { location: "Remote - Chicago, IL" });
  await seed("Closed", { closed: true });
  await seedShortlist(api.db, userId, (await seed("Dismissed")).id, 1, { status: "dismissed" });
  const old = await seed("Old", { hoursAgo: MAX_JOB_AGE_HOURS + 1 });
  await api.db.insert(savedJobs).values({ userId, jobId: old.id });
  expect(await list("&status=all&minScore=1&sort=new")).toMatchObject([
    { job: { id: target.id }, match: null },
    { job: { id: adjacent.id }, match: null },
    { job: { id: low.id }, match: { score: 0.05 } },
  ]);
  expect(await list("&limit=1&sort=best")).toMatchObject([{ job: { id: target.id } }]);
  expect(await list("&remote=true")).toHaveLength(3);
  await api.db.update(profiles).set({ preferences: { remote: "no" } }).where(eq(profiles.userId, userId));
  const local = await list();
  expect(local.some((item) => item.job.id === target.id)).toBe(false);
  expect(local.some((item) => item.job.id === adjacent.id)).toBe(true);
});

it("requires distinct approved skills and role meaning for unfamiliar titles, even beyond the preview", async () => {
  const { userId, list, seed } = await setup("Beacon");
  const point = { userId, kind: "role" as const, title: "Backend Engineer", text: "Built APIs", skills: ["Python", "PostgreSQL", "Docker"] };
  const [approved] = await api.db.insert(careerPoints).values(point).returning();
  await api.db.insert(careerPoints).values({ ...point, skills: ["React", "TypeScript"], reviewStatus: "pending_review" });
  const title = "Member of Technical Staff";
  const description = "Build distributed systems and APIs using Python and Postgres.";
  const duty = await seed("Services", { title, description: "Introduction. ".repeat(110) + description });
  await seed("Weak", { title, description: "Build APIs in Python. Python required." });
  await seed("Tools", { title, description: "Teach Python and PostgreSQL courses." });
  await seed("Unverified", { title, description: "Build web applications with React and TypeScript." });
  await seed("Wrong city", { title, description, location: "Remote - Miami, FL" });
  const semantic = await seed("Semantic", { title, description: "Own our transaction layer with Python and Docker." });
  expect(await list()).toMatchObject([{ job: { id: duty.id } }]);
  const embedding = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => Number(i === 0));
  await api.db.insert(careerPointEmbeddings).values({ userId, careerPointId: approved!.id, embedding, model: "synthetic" });
  await api.db.insert(jobEmbeddings).values({ jobId: semantic.id, embedding, model: "synthetic" });
  expect((await list()).map((item) => item.job.id).sort()).toEqual([duty.id, semantic.id].sort());
  expect(await api.db.select().from(shortlist).where(eq(shortlist.userId, userId))).toEqual([]);
});

it("looks past unrelated pages before limiting", async () => {
  const { list, seed } = await setup("Cascade");
  const match = await seed("Tools");
  await api.db.execute(sql`
    INSERT INTO jobs (company_id, ats_type, external_id, title, remote, apply_url, dedupe_key)
    SELECT ${match.companyId}, 'greenhouse', 'noise-' || i, 'Sous Chef', true,
      'https://example.test/' || i, 'noise-' || i FROM generate_series(1, 2500) i
  `);
  expect(await list("&limit=1")).toMatchObject([{ job: { id: match.id } }]);
});

it("distinguishes part-week and full-week office schedules from feed flags", async () => {
  const { seed, list } = await setup("Delta");
  const hybrid = await seed("Local", { remote: false, location: "Austin, TX", description: "You will work three days a week in the office." });
  await seed("Office", { remote: true, location: "Austin, TX", description: "You must be onsite 5 days per week." });
  expect(await list("&remote=true")).toMatchObject([{ job: { id: hybrid.id } }]);
});

it("accepts nationwide U.S. labels without losing named regional restrictions", async () => {
  const { seed, list } = await setup("Echo");
  const match = await seed("National", { location: "Remote - U.S." });
  await seed("Regional", { location: "Remote - U.S. (California)" });
  expect(await list()).toMatchObject([{ job: { id: match.id } }]);
});

it("lets people dismiss an unscored adjacent pick without exposing a placeholder score", async () => {
  const { cookie, seed, list } = await setup("Foxtrot");
  const pick = await seed("Platform", { title: "Platform Engineer" });
  const other = await seed("Other", { title: "Pastry Chef" });
  const skip = (id: string) => api.call("POST", `/api/shortlist/${id}/dismiss`, { cookie, body: { reason: "missing_skills" } });
  expect(await list()).toMatchObject([{ job: { id: pick.id }, match: null }]);
  expect((await skip(other.id)).status).toBe(404);
  expect((await skip(pick.id)).status).toBe(200);
  expect(await list()).toEqual([]);
  expect((await api.call("GET", "/api/jobs/" + pick.id, { cookie })).json.match).toBeNull();
  expect((await api.call("GET", "/api/jobs?view=new&q=Foxtrot", { cookie })).json).toMatchObject([{ match: null }, { match: null }]);
  const [newer] = await api.db.insert(jobs).values({
    ...pick, id: undefined, postedAt: new Date(), externalId: "newer", dedupeKey: "newer", location: "Austin, TX",
  }).returning();
  const grouped = await api.call("GET", "/api/jobs?view=new&q=Foxtrot&sort=best&group=true", { cookie });
  expect(grouped.json[0]).toMatchObject({ job: { id: newer!.id }, match: null });
});

it("does not turn optional attendance into a hybrid location requirement", async () => {
  const { seed, list } = await setup("Gamma");
  await seed("Optional", { description: "Remote. You may work two days a week in the office." });
  await seed("Choice", { description: "Working onsite 3 days per week is optional." });
  await seed("Required", { description: "Remote interviews are optional. You must work onsite 3 days per week." });
  expect((await list()).map((r) => r.job.companyName).sort()).toEqual(["Gamma Choice", "Gamma Optional"]);
});
