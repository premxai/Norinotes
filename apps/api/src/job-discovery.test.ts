import { afterAll, beforeAll, expect, it } from "vitest";
import {
  careerPointEmbeddings, careerPoints, EMBEDDING_DIMENSIONS, eq, inArray, jobEmbeddings, jobs, jobSpecs, MAX_JOB_AGE_HOURS,
  profiles, savedJobs, shortlist, sql,
} from "@norinote/db";
import { heuristicSpec, SPEC_VERSION } from "@norinote/match";
import { makeApi, seedJob, seedShortlist, type Api } from "./testkit.js";
import type { JobListItem } from "./jobs-query.js";

let api: Api;
beforeAll(async () => { api = await makeApi(); });
afterAll(() => api.close());

async function setup(name: string, titles = ["Backend Engineer"], locations = ["Austin, TX"]) {
  const { cookie, user } = await api.signup(name + "@example.test");
  const lane = { name: "Backend", titles, locations, remote: true, enabled: true, minFit: 1 };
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
  const old = await seed("Old", { hoursAgo: 21 * 24 + 1 });
  await api.db.insert(savedJobs).values({ userId, jobId: old.id });
  expect(await list("&status=all&minScore=1&sort=new")).toMatchObject([
    { job: { id: target.id }, match: null },
    { job: { id: adjacent.id }, match: null },
    { job: { id: low.id }, match: { score: 0.05 } },
  ]);
  expect(await list("&limit=1&sort=best")).toMatchObject([{ job: { id: low.id } }]);
  expect(await list("&remote=true")).toHaveLength(3);
  await api.db.update(profiles).set({ preferences: { remote: "no" } }).where(eq(profiles.userId, userId));
  const local = await list();
  expect(local.some((item) => item.job.id === target.id)).toBe(false);
  expect(local.some((item) => item.job.id === adjacent.id)).toBe(true);
});

it("ranks direct titles before higher-scored neighbors, using fit then freshness within each tier", async () => {
  const { userId, list, seed } = await setup("Priority", ["AI Engineer"]);
  const adjacent = await seed("Adjacent", { title: "Software Engineer, AI Security", hoursAgo: 1 });
  const direct = await seed("Direct", { title: "Senior AI Engineer", hoursAgo: 4 });
  const strong = await seed("Strong", { title: "Artificial Intelligence Engineer", hoursAgo: 8 });
  const unscored = await seed("Unscored", { title: "AI Developer", hoursAgo: 2 });
  const related = await seed("Related", { title: "ML Engineer", hoursAgo: 3 });
  await seedShortlist(api.db, userId, adjacent.id, 0.98);
  await seedShortlist(api.db, userId, strong.id, 0.85);
  await seedShortlist(api.db, userId, direct.id, 0.67);
  const ids = async (query: string) => (await list(query)).map((r) => r.job.id);
  expect(await ids("&sort=best")).toEqual([strong.id, direct.id, unscored.id, adjacent.id, related.id]);
  expect(await ids("&sort=best&limit=2&group=false")).toEqual([strong.id, direct.id]);
  expect(await ids("&sort=new&limit=2")).toEqual([adjacent.id, unscored.id]);
});

it("ranks Backend Software Engineer ahead of Backend Engineering Manager for an engineer", async () => {
  const { list, seed, userId } = await setup("RoleNoun");
  const manager = await seed("Manager", { title: "Backend Engineering Manager" });
  const engineer = await seed("Engineer", { title: "Backend Software Engineer" });
  await seedShortlist(api.db, userId, manager.id, 0.95);
  expect((await list("&sort=best")).map((r) => r.job.id)).toEqual([engineer.id, manager.id]);
});

it("looks beyond a full page of newer related jobs for direct matches", async () => {
  const { list, seed } = await setup("Overflow", ["AI Engineer"]);
  const target = await seed("Direct", { title: "AI Engineer", hoursAgo: 48 });
  const neighbor = await seed("Neighbor", { title: "Platform Engineer", hoursAgo: 1 });
  await api.db.execute(sql`
    INSERT INTO jobs (company_id, ats_type, external_id, title, location, remote, apply_url, dedupe_key)
    SELECT ${neighbor.companyId}, 'greenhouse', 'wide-' || i, 'Platform Engineer', 'Remote - US', true,
      'https://example.test/wide/' || i, 'wide-' || i FROM generate_series(1, 1001) i
  `);
  expect(await list("&sort=best&limit=1")).toMatchObject([{ job: { id: target.id } }]);
  expect(await list("&sort=best&limit=1&group=false")).toMatchObject([{ job: { id: target.id } }]);
});

it("keeps eligible cities when an older scored copy wins the group", async () => {
  const { list, seed, userId } = await setup("Copies", ["AI Engineer"], ["United States"]);
  const title = "AI Engineer";
  const newer = await seed("Seattle", { title, location: "Seattle, WA (Hybrid)", hoursAgo: 1 });
  const older = await seed("Austin", { title, location: "Austin, TX (Hybrid)", hoursAgo: 12 });
  await api.db.update(jobs).set({ companyId: newer.companyId }).where(eq(jobs.id, older.id));
  await seedShortlist(api.db, userId, older.id, 0.8);
  expect(await list("&sort=best&limit=1")).toMatchObject([{
    job: { id: older.id }, locations: 2, locationNames: [older.location, newer.location],
  }]);
  expect(await list("&sort=new&limit=1")).toMatchObject([{ job: { id: newer.id } }]);
});

it("All Jobs adds only dated, recently confirmed older jobs, and Picks none", async () => {
  const { cookie, list: picks, seed } = await setup("WeekTwo");
  const list = async (extra = "") => (await api.call("GET", "/api/jobs?view=new&q=WeekTwo" + extra, { cookie })).json;
  const older = (company: string) => seed(company, { hoursAgo: 10 * 24 });
  const open = await older("Current");
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000);
  await seed("Closed", { hoursAgo: 9 * 24, closed: true });
  await api.db.update(jobs).set({ missingReads: 1 }).where(eq(jobs.id, (await older("Missing")).id));
  await api.db.update(jobs).set({ lastSeenAt: ago(25) }).where(eq(jobs.id, (await older("Unconfirmed")).id));
  await api.db.update(jobs).set({ postedAt: null }).where(eq(jobs.id, (await older("Undated")).id));
  await api.db.update(jobs).set({ originalPostedAt: ago(22 * 24) }).where(eq(jobs.id, (await older("Repost")).id));
  expect(await list("&status=all")).toMatchObject([{ job: { id: open.id } }]);
  expect(await list("&maxAgeHours=" + MAX_JOB_AGE_HOURS)).toEqual([]);
  expect(await list("&maxAgeHours=504")).toHaveLength(1);
  await api.db.update(jobs).set({ postedAt: ago(20 * 24) }).where(eq(jobs.id, open.id));
  expect(await list("&maxAgeHours=336")).toEqual([]);
  expect(await list("&maxAgeHours=504")).toHaveLength(1);
  expect((await api.call("GET", "/api/jobs?view=new&maxAgeHours=505", { cookie })).status).toBe(400);
  expect((await api.call("GET", "/api/jobs?view=discover&maxAgeHours=169", { cookie })).status).toBe(400);
  expect(await picks()).toEqual([]);
  expect((await api.call("POST", "/api/shortlist/" + open.id + "/dismiss", { cookie, body: {} })).status).toBe(200);
  // Like a newer one, a skipped job stays in All Jobs.
  expect(await list()).toHaveLength(1);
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

it("keeps AI neighbors without required skills but rejects unrelated jobs even with identical embeddings and skills", async () => {
  const { seed, list, userId } = await setup("Inference", ["AI Engineer"]);
  const [point] = await api.db.insert(careerPoints).values({
    userId, kind: "role", title: "AI Engineer", text: "Built inference services", skills: ["Python", "Docker"],
  }).returning();
  const embedding = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => Number(i === 0));
  await api.db.insert(careerPointEmbeddings).values({ userId, careerPointId: point!.id, embedding, model: "synthetic" });
  const adjacent = [
    "AI Engineer", "Applied AI Architect, Enterprise", "ML Engineer", "Machine Learning Engineer",
    "Research Engineer", "Research Scientist", "Forward Deployed Engineer", "Member of Technical Staff",
    "Software Engineer, Finance", "Data Engineer", "Software Engineer, Marketing", "AI Operations Engineer",
    "Senior Software Engineer, AI Security", "Staff Software Engineer, Platform Security", "Staff Software Engineer, Security",
    "Google AI Solutions Architect (Pre-Sales)", "Android Software Engineer", "Data Center Software Engineer",
    "Senior Backend Developer", "Full-Stack Engineer", "Platform Engineer", "Site Reliability Engineer",
    "Infrastructure Engineer", "Kubernetes Infrastructure Engineer", "Founding Engineer", "MLOps Engineer", "Senior Data Scientist",
    "Cloud Engineer", "DevOps Engineer", "Inference Engineer", "Computer Vision Engineer",
    "Intern, Machine Learning & AI", "Intern, AI – Data Science", "Head of Machine Learning - Perception",
  ];
  for (const title of adjacent) await seed(title, { title, description: "Join us." });
  const description = "Our team builds AI systems with Python and Docker.";
  await seed("Unusual", { title: "Inference Wrangler", description });
  await seed("Client", { title: "Endpoint Platform Engineer", description: "Develop applications for Windows using Python and Docker." });
  await seed("DeviceFleet", { title: "Client Platform Engineer", description: "Manage employee Macs and deploy applications to employee laptops using Python and Docker." });
  await seed("Generic", { title: "Planning Lead", description: "Build financial models with Python and Docker." });
  const rejected: string[] = [];
  for (const title of [
    "Finance & Strategy Compute, Non-Accelerator", "Sr. SEO & AEO Manager", "People Data & Insights Analyst",
    "Senior Supplier Quality Engineer", "Senior Financial Analyst, FP&A", "Product Manager, Applied AI",
    "Marketing Systems Engineer", "Technical Insider Risk Investigator", "Economist, Atlas Benchmarks", "Applied AI Delivery Lead",
    "Technical Support Engineer", "Operations Manager", "AI Operations Manager", "Product Support Specialist",
    "Senior Data Center Engineer", "Marketing Platform Engineer", "Full Stack Analyst, Marketing",
    "Sales Manager, Cloud Engineer Team", "AI Support Engineer", "Intern, AI - Product Management", "Corporate Infrastructure Engineer", "Energy Infrastructure Engineer",
  ]) {
    const job = await seed(title, { title, description });
    rejected.push(job.id);
    await api.db.insert(jobEmbeddings).values({ jobId: job.id, embedding, model: "synthetic" });
    await api.db.insert(jobSpecs).values({ jobId: job.id, version: SPEC_VERSION, model: "heuristic", spec: heuristicSpec(job) });
  }
  const expected = [...adjacent, "Inference Wrangler", "Endpoint Platform Engineer"].sort();
  expect((await list()).map(({ job }) => job.title).sort()).toEqual(expected);
  await api.db.update(jobSpecs).set({
    model: "synthetic-ai", spec: sql`jsonb_set(${jobSpecs.spec}, '{roleFamily}', '"software_engineering"')`,
  }).where(inArray(jobSpecs.jobId, rejected));
  expect((await list()).map(({ job }) => job.title).sort()).toEqual(expected);
});

it("checks each target independently when a lane spans different professions", async () => {
  const { seed, list, userId } = await setup("Mixed", ["AI Engineer", "Financial Analyst"]);
  await api.db.insert(careerPoints).values({
    userId, kind: "role", title: "AI Engineer", text: "Built inference services", skills: ["Python", "Docker"],
  });
  const description = "Build AI systems with Python and Docker.";
  await seed("Finance", { title: "Senior Financial Analyst, FP&A", description });
  await seed("Engineering", { title: "Forward Deployed Engineer", description });
  await seed("SEO", { title: "SEO Manager", description });
  expect((await list()).map(({ job }) => job.title).sort()).toEqual(["Forward Deployed Engineer", "Senior Financial Analyst, FP&A"]);
});

it("groups duplicate postings without hiding distinct openings sharing a generic title", async () => {
  const { seed, list, cookie, userId } = await setup("Distinct", ["AI Engineer"]);
  const title = "Member of Technical Staff";
  const older = await seed("Lab", { title, description: "Build agents", hoursAgo: 3 });
  const duplicate = await seed("Copy", { title, description: "Train models", hoursAgo: 2 });
  const newer = await seed("Other", { title, description: "Train models", hoursAgo: 1 });
  await api.db.update(jobs).set({ companyId: older.companyId }).where(inArray(jobs.id, [duplicate.id, newer.id]));
  await seed("Science", { title: "Research Scientist, Life Sciences", description: "Study biology." });
  expect((await list("&sort=new")).map(({ job }) => job.id)).toEqual([newer.id, older.id]);
  expect(await list("&group=false")).toHaveLength(3);
  const city = await seed("City", { title, description: "Train models in Austin", location: "Austin, TX (Hybrid)" });
  await api.db.update(jobs).set({ companyId: older.companyId }).where(eq(jobs.id, city.id));
  await seedShortlist(api.db, userId, city.id, 0.8);
  await seedShortlist(api.db, userId, older.id, 0.7);
  expect((await api.call("POST", "/api/shortlist/" + newer.id + "/dismiss", { cookie, body: {} })).status).toBe(200);
  expect(await list("&group=false")).toMatchObject([{ job: { id: older.id } }]);
  expect(await api.db.select({ status: shortlist.status }).from(shortlist).where(eq(shortlist.jobId, city.id)))
    .toEqual([{ status: "dismissed" }]);
});

it("keeps seniority variants of explicit AI targets outside engineering", async () => {
  const { seed, list } = await setup("Analytical", ["AI Data Analyst"]);
  const job = await seed("Data", { title: "Senior AI Data Analyst" });
  expect(await list()).toMatchObject([{ job: { id: job.id } }]);
});

it("matches adjacent data work across the analytics and engineering classifications", async () => {
  const { seed, list, userId } = await setup("Dashboards", ["Data Analyst"]);
  await api.db.insert(careerPoints).values({
    userId, kind: "role", title: "Data Analyst", text: "Built dashboards", skills: ["Python", "PostgreSQL"],
  });
  const title = "Analytics Engineer";
  const match = await seed("Data", { title, description: "Build dashboards using Python and PostgreSQL." });
  await seed("Other", { title, description: "Maintain Python and PostgreSQL services." });
  expect(await list()).toMatchObject([{ job: { id: match.id } }]);
});

it("recognizes U.S. office labels without treating foreign or unknown places as American", async () => {
  const { seed, list, userId } = await setup("Offices", ["Backend Engineer"], ["United States"]);
  await api.db.update(profiles).set({ preferences: {} }).where(eq(profiles.userId, userId));
  const latin = await seed("Latin", { location: "Latin America", remote: true });
  // A posted job may have been marked US before region parsing was corrected.
  await api.db.update(jobs).set({ us: true }).where(eq(jobs.id, latin.id));
  const domestic = [
    "SF Office", "S.F. HQ (Hybrid)", "Hybrid - NYC Office", "LA Headquarters", "DC Office",
    "Alpharetta", "Wenatchee", "Seattle Office", "London, UK; SF Office", "Richmond, VA",
  ];
  for (const location of [...domestic, "SF Office, Canada", "London, UK", "Toronto Office", "Berlin, DE",
    "Aachen", "CZE - Brno", "Chengdu", "Utrecht", "Richmond", "Hybrid", "Office", "Unknown HQ"]) {
    await seed(location, { location, remote: false });
  }
  expect((await list()).map(({ job }) => job.location).sort()).toEqual(domestic.sort());
  expect((await list("&remote=true")).map(({ job }) => job.location).sort()).toEqual(["Hybrid - NYC Office", "S.F. HQ (Hybrid)"]);
});

it("does not route DC offices to Washington state", async () => {
  const { seed, list } = await setup("Capital", ["Backend Engineer"], ["Washington"]);
  await seed("Capital", { location: "DC Office (Hybrid)", remote: false });
  expect(await list()).toHaveLength(0);
});

it("preserves LA as Louisiana unless it names an office", async () => {
  const { seed, list } = await setup("Bayou", ["Backend Engineer"], ["Louisiana"]);
  await seed("State", { location: "LA", remote: false, description: "Hybrid role." });
  await seed("Office", { location: "LA Office (Hybrid)", remote: false });
  expect((await list()).map(({ job }) => job.location)).toEqual(["LA"]);
});

it("lists every eligible city for identical postings even after filling the feed", async () => {
  const { seed, list, userId } = await setup("Orbital", ["Backend Engineer"], ["United States"]);
  await api.db.update(profiles).set({ preferences: {} }).where(eq(profiles.userId, userId));
  const copy = { remote: false, description: "Build our telemetry API" };
  const first = await seed("CO", { ...copy, location: "Golden, CO", hoursAgo: 1 });
  const copies = await Promise.all(["San Francisco, CA", "Golden, CO", "Toronto, Canada", "Seattle, WA"].map(
    (location, i) => seed("Copy" + i, { ...copy, location, hoursAgo: 2 + i, ...(i === 3 ? { description: "Build a database" } : {}) }),
  ));
  await api.db.update(jobs).set({ companyId: first.companyId }).where(inArray(jobs.id, copies.map(j => j.id)));
  expect(await list("&limit=1")).toMatchObject([{
    job: { id: first.id }, locations: 2, locationNames: ["Golden, CO", "San Francisco, CA"],
  }]);
  expect(await list()).toHaveLength(2);
});

it("reads the employer's stated facts: hybrid is not remote, pay is on the card, and the header does not split a group", async () => {
  const { list, seed } = await setup("Facts");
  const text = "Build APIs in TypeScript.";
  const places = "Austin, TX | Boston, MA | Chicago, IL | Denver, CO | Miami, FL | New York, NY | Phoenix, AZ | Portland, OR | Seattle, WA | London";
  const far = await seed("Far", { location: "Chicago, IL", remote: false, description: "Workplace: Hybrid\n\n" + text });
  const ten = await seed("Near", { location: places, remote: false, description: "Salary: $150,000 - $180,000 per year\nWorkplace: Hybrid\n\n" + text, hoursAgo: 1 });
  const twin = await seed("Twin", { location: "Austin, TX", remote: false, description: "Salary: $140,000 - $170,000 per year\nWorkplace: Hybrid\n\n" + text, hoursAgo: 2 });
  await api.db.update(jobs).set({ companyId: ten.companyId }).where(eq(jobs.id, twin.id));
  const found = await list();
  expect(found.map((x) => x.job.id)).not.toContain(far.id);
  expect(found).toMatchObject([{ job: { id: ten.id, location: places, workplace: "hybrid", pay: { min: 150000, max: 180000, currency: "USD", period: "year" } }, locations: 2 }]);
});

it("offers each place of a job with several as its own filter choice", async () => {
  const { cookie, seed } = await setup("Choices");
  await seed("Two", { location: "Boise, ID | Fargo, ND", remote: false });
  const res = await api.call<{ locations: { name: string; count: number }[] }>("GET", "/api/jobs/locations", { cookie });
  const names = res.json.locations.map((l) => l.name);
  expect(names.some((n) => n.includes(" | "))).toBe(false);
});
