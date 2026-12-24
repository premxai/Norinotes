import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applications, careerPoints, eq, jobs, jobSpecs, MAX_JOB_AGE_HOURS, profiles, shortlist } from "@norinote/db";
import { decideApplies, PICKS_LIMIT, PICKS_PER_COMPANY, SPEC_VERSION } from "@norinote/match";
import { JobSpec } from "@norinote/shared";
import { bestPicks } from "./best-picks.js";
import { makeApi, seedJob, seedShortlist, type Api } from "./testkit.js";
import type { JobListItem } from "./jobs-query.js";

let api: Api;
beforeAll(async () => { api = await makeApi(); });
afterAll(() => api.close());

const specOf = (skills: string[], over: Record<string, unknown> = {}) => JobSpec.parse({
  mustHaves: [], niceToHaves: [], skills: skills.map((name) => ({ name, level: "working", years: null, required: true })), seniority: "unknown", roleFamily: "",
  yearsMin: null, location: { remote: "unknown", countries: [], cities: [] }, citizenshipRequired: false, clearanceRequired: false, sponsorship: "unknown", responsibilities: [], ...over,
});

let n = 0;
/** A made-up person and their own employers, so the shared index stays apart. */
async function setup(titles: string[], locations: string[] = [], skills = ["Python", "PostgreSQL", "Docker"]) {
  const name = `Zed${String.fromCharCode(97 + n++)}`;
  const { cookie, user } = await api.signup(`${name.toLowerCase()}@example.test`);
  if (titles.length) await api.call("PUT", "/api/lanes", { cookie, body: [{ name: "Search", titles, locations, remote: true, enabled: true, minFit: 0.6 }] });
  if (skills.length) await api.db.insert(careerPoints).values({ userId: user.id, kind: "role", title: titles[0] ?? "Backend Engineer", text: "Built services", skills, startDate: "2021-01" });
  const seed = async (company: string, over: Parameters<typeof seedJob>[1] = {}, spec: JobSpec | null = specOf(["Python", "PostgreSQL"])) => {
    const { job } = await seedJob(api.db, { title: titles[0] ?? "Backend Engineer", company: `${name} ${company}`, ...over });
    if (spec) await api.db.insert(jobSpecs).values({ jobId: job.id, version: SPEC_VERSION, spec, model: "test" });
    return job;
  };
  const get = async <T = JobListItem[]>(path: string) => {
    const response = await api.call<T>("GET", path, { cookie });
    expect(response.status).toBe(200);
    return response.json;
  };
  const mine = (items: JobListItem[]) => items.filter((i) => i.job.companyName.startsWith(`${name} `));
  const picks = async (extra = "") => mine(await get(`/api/jobs?view=discover&sort=best&limit=100${extra}`));
  const all = async (extra: string) => mine(await get(`/api/jobs?view=new&limit=200${extra}`));
  return { name, cookie, userId: user.id, seed, get, picks, all };
}
const names = (items: JobListItem[]) => items.map((i) => i.job.companyName.split(" ").slice(1).join(" "));

describe("Best Picks", () => {
  it("narrows the person's roles to the jobs that fit, says why in words, and saves nothing", async () => {
    const me = await setup(["Backend Engineer"]);
    await me.seed("Weak", { hoursAgo: 1 }, specOf(["Python", "Kafka", "Terraform", "Scala"]));
    const strong = await me.seed("Strong", { hoursAgo: 30 });
    await me.seed("Citizens", {}, specOf(["Python", "PostgreSQL"], { citizenshipRequired: true }));
    await me.seed("Stranger", {}, specOf(["Terraform", "Pulumi", "WireGuard"]));
    await me.seed("Chef", { title: "Sous Chef" });
    await me.seed("Old", { hoursAgo: MAX_JOB_AGE_HOURS + 5 });
    await me.seed("Closed", { closed: true });
    const list = await me.picks();
    // Not one of the skills, but the same work they do now: last, and the reason says only that.
    expect(names(list)).toEqual(["Strong", "Weak", "Stranger"]);
    expect(list[2]!.pick).toMatchObject({ label: "good", reasons: expect.not.arrayContaining([expect.stringContaining("You have")]) });
    expect(list[0]).toMatchObject({ job: { id: strong.id }, match: null, pick: { kind: "role", label: "strong" } });
    expect(list[0]!.pick!.reasons[0]).toBe("You have Python and PostgreSQL");
    // The list is for reading only: no saved match, so nothing more for Nori to send.
    expect(await api.db.select().from(shortlist).where(eq(shortlist.userId, me.userId))).toEqual([]);
    expect((await decideApplies(api.db, me.userId, { now: new Date() })).decisions).toEqual([]);
    // All Jobs still has every job of the role, the ones left out here included.
    expect(names(await me.all("&roles=mine")).sort()).toEqual(["Citizens", "Old", "Stranger", "Strong", "Weak"]);
  });

  it("is a short list, with a few jobs per employer", async () => {
    const me = await setup(["Quantum Baker"]);
    for (let i = 0; i < PICKS_LIMIT + 6; i++) await me.seed(`Shop ${i}`);
    for (const team of ["Bread", "Cakes", "Pies", "Rolls", "Tarts"]) await me.seed("Big", { title: `Quantum Baker, ${team}`, hoursAgo: 0 });
    const list = await me.picks();
    expect(list).toHaveLength(PICKS_LIMIT);
    expect(names(list).filter((x) => x === "Big")).toHaveLength(PICKS_PER_COMPANY);
  });

  it("uses a detailed score Nori already has: a good one leads, one below the bar or ruled out is left out", async () => {
    const me = await setup(["Backend Engineer"]);
    await me.seed("Close");
    await seedShortlist(api.db, me.userId, (await me.seed("Scored", { hoursAgo: 90 }, specOf(["Python"]))).id, 0.95);
    await seedShortlist(api.db, me.userId, (await me.seed("Below")).id, 0.3, { status: "maybe" });
    await seedShortlist(api.db, me.userId, (await me.seed("Ruled out")).id, 0.9, { lane: "hidden" });
    await seedShortlist(api.db, me.userId, (await me.seed("Skipped")).id, 0.9, { status: "dismissed" });
    const list = await me.picks();
    expect(names(list)).toEqual(["Scored", "Close"]);
    expect(list[0]!.pick!.label).toBe("strong");
  });

  it("adds close roles, marked, only while the person's own are few", async () => {
    const few = await setup(["Backend Engineer"]);
    await few.seed("Own");
    await few.seed("Near", { title: "Platform Engineer", hoursAgo: 0 });
    await few.seed("Far", { title: "Registered Nurse" });
    expect((await few.picks()).map((i) => [i.job.title, i.pick!.kind])).toEqual([["Backend Engineer", "role"], ["Platform Engineer", "related"]]);
    expect(await few.get("/api/jobs/picks-status")).toMatchObject({ related: 1, rolesFrom: "chosen", roles: ["Backend Engineer"] });
  });

  it("reuses a recent list, and still drops what the person skipped, applied to, or what closed", async () => {
    const me = await setup(["Backend Engineer"]);
    const [skipped, applied, closed, kept] = [await me.seed("Skipped"), await me.seed("Applied"), await me.seed("Closing"), await me.seed("Kept")];
    const start = new Date();
    const mine = [skipped.id, applied.id, closed.id, kept.id];
    const ids = async (at: Date) => (await bestPicks(api.db, me.userId, at)).picks.flatMap((p) => p.ids).filter((id) => mine.includes(id));
    expect(await ids(start)).toHaveLength(4);
    expect((await api.call("POST", `/api/shortlist/${skipped.id}/dismiss`, { cookie: me.cookie, body: {} })).status).toBe(200);
    await api.db.insert(applications).values({ userId: me.userId, jobId: applied.id, status: "submitted" });
    await api.db.update(jobs).set({ closedAt: new Date() }).where(eq(jobs.id, closed.id));
    const later = await me.seed("Later", { hoursAgo: 0 });
    mine.push(later.id);
    expect(await ids(new Date(start.getTime() + 60_000))).toEqual([kept.id]);
    expect((await ids(new Date(start.getTime() + 6 * 60_000))).sort()).toEqual([kept.id, later.id].sort());
    // A changed search makes a new list at once.
    await api.db.update(profiles).set({ preferences: { excludeCompanies: [`${me.name} Later`] } }).where(eq(profiles.userId, me.userId));
    expect(await ids(new Date(start.getTime() + 6 * 60_000))).toEqual([kept.id]);
  });

  it("joins one role's cities, and the page's filters narrow the list", async () => {
    const me = await setup(["Backend Engineer"]);
    await me.seed("Multi", { location: "Austin, TX", remote: false });
    const second = await me.seed("Multi", { location: "Denver, CO", remote: false });
    expect(await me.picks()).toMatchObject([{ locations: 2 }]);
    expect(await me.picks("&location=Denver")).toMatchObject([{ job: { id: second.id } }]);
    expect(await me.picks("&location=Boston")).toEqual([]);
  });

  it("reads the workplace the employer states, and pay and workplace lines do not split a job", async () => {
    const me = await setup(["Backend Engineer"], ["Austin, TX"]);
    const text = "Build APIs in Python.";
    const readAsRemote = specOf(["Python", "PostgreSQL"], { location: { remote: "remote", countries: [], cities: [] } });
    // Read as remote before the employer's own field was kept. The field decides: hybrid in Chicago is not remote work.
    await me.seed("Far", { location: "Chicago, IL", remote: true, description: `Workplace: Hybrid\n\n${text}` }, readAsRemote);
    await me.seed("Anywhere", { location: "Chicago, IL", remote: true, description: `Workplace: Remote\n\n${text}` }, specOf(["Python", "PostgreSQL"], { location: { remote: "onsite", countries: [], cities: [] } }));
    const several = "Boston, MA | Austin, TX | London";
    const near = await me.seed("Near", { location: several, remote: false, hoursAgo: 1, description: `Salary: $150,000 - $180,000 per year\nWorkplace: Hybrid\n\n${text}` });
    await me.seed("Near", { location: "Austin, TX", remote: false, hoursAgo: 2, description: `Salary: $140,000 - $170,000 per year\nWorkplace: Hybrid\n\n${text}` });
    const list = await me.picks();
    expect(names(list).sort()).toEqual(["Anywhere", "Near"]);
    expect(list.find((i) => i.job.id === near.id)).toMatchObject({
      job: { location: several, workplace: "hybrid", pay: { min: 150000, max: 180000, currency: "USD", period: "year" } },
      locations: 2, locationNames: [several, "Austin, TX"], pick: { reasons: expect.arrayContaining(["Fits your place: Austin, TX"]) },
    });
    // A search reads titles, companies, places and skills, never those lines.
    expect(await me.all(`&q=${encodeURIComponent(`${me.name} salary`)}`)).toEqual([]);
    expect(names(await me.all(`&roles=mine&places=${encodeURIComponent("Boston, MA")}`))).toEqual(["Near"]);
  });

  it("keeps different openings that share a title at one employer", async () => {
    const me = await setup(["Backend Engineer"]);
    for (const team of ["payments", "search", "search"]) await me.seed("Big", { description: `Work on the ${team} team.` });
    expect(await me.picks()).toHaveLength(2);
  });

  it("lets people skip a pick that has no score, without showing a made-up one", async () => {
    const me = await setup(["Backend Engineer"]);
    const pick = await me.seed("Own");
    const other = await me.seed("Other", { title: "Pastry Chef" });
    const skip = (id: string) => api.call("POST", `/api/shortlist/${id}/dismiss`, { cookie: me.cookie, body: { reason: "missing_skills" } });
    expect((await skip(other.id)).status).toBe(404);
    expect((await skip(pick.id)).status).toBe(200);
    expect(await me.picks()).toEqual([]);
    expect((await me.get<{ match: unknown }>(`/api/jobs/${pick.id}`)).match).toBeNull();
    expect((await me.all("&roles=mine")).map((i) => i.match)).toEqual([null]);
  });

  it("is empty, and says why, for someone with no role yet", async () => {
    const me = await setup([], [], []);
    expect(await me.picks()).toEqual([]);
    expect(await me.get("/api/jobs/picks-status")).toMatchObject({ total: 0, lookedAt: null, rolesFrom: "none", roles: [] });
  });
});

describe("All Jobs", () => {
  it("opens on the person's roles and places, and reaches everything when they are cleared", async () => {
    const me = await setup(["AI Engineer"], ["Austin, TX"]);
    await me.seed("Austin", { location: "Austin, TX", remote: false });
    await me.seed("Remote", { title: "Senior Machine Learning Engineer" });
    await me.seed("Boston", { location: "Boston, MA", remote: false });
    await me.seed("Hospital", { title: "Registered Nurse", location: "Austin, TX", remote: false });
    expect(await me.get("/api/jobs/preferences")).toEqual({ from: "chosen", roles: ["AI Engineer"], places: ["Austin, TX", "Remote"] });
    expect(names(await me.all("&roles=mine&places=mine")).sort()).toEqual(["Austin", "Remote"]);
    expect(names(await me.all("&roles=mine")).sort()).toEqual(["Austin", "Boston", "Remote"]);
    expect(await me.all("")).toHaveLength(4);
    expect(names(await me.all(`&roles=${encodeURIComponent("Registered Nurse|Data Analyst")}`))).toEqual(["Hospital"]);
    expect(names(await me.all(`&roles=mine&places=${encodeURIComponent("Boston, MA")}`))).toEqual(["Boston"]);
    expect(names(await me.all("&places=Remote"))).toEqual(["Remote"]);
    // A typed search without the filters covers the whole pool.
    expect(names(await me.all(`&q=${encodeURIComponent(`${me.name} nurse`)}`))).toEqual(["Hospital"]);
  });

  it("takes the latest role on the résumé when none was chosen, and nothing when there is none", async () => {
    const resume = await setup([], []);
    expect(await resume.get("/api/jobs/preferences")).toMatchObject({ from: "resume", roles: [expect.stringContaining("Backend Engineer")] });
    const blank = await setup([], [], []);
    await blank.seed("Any");
    expect(await blank.get("/api/jobs/preferences")).toEqual({ from: "none", roles: [], places: [] });
    expect(await blank.all("&roles=mine&places=mine")).toHaveLength(1);
  });

  it("adds only dated, recently confirmed older jobs, and Best Picks none", async () => {
    const me = await setup(["Backend Engineer"]);
    const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000);
    const older = (company: string) => me.seed(company, { hoursAgo: 10 * 24 });
    const open = await older("Current");
    await me.seed("Closed", { hoursAgo: 9 * 24, closed: true });
    await api.db.update(jobs).set({ missingReads: 1 }).where(eq(jobs.id, (await older("Missing")).id));
    await api.db.update(jobs).set({ lastSeenAt: ago(25) }).where(eq(jobs.id, (await older("Unconfirmed")).id));
    await api.db.update(jobs).set({ postedAt: null }).where(eq(jobs.id, (await older("Undated")).id));
    await api.db.update(jobs).set({ originalPostedAt: ago(22 * 24) }).where(eq(jobs.id, (await older("Repost")).id));
    expect(await me.all("&status=all")).toMatchObject([{ job: { id: open.id } }]);
    expect(await me.all(`&maxAgeHours=${MAX_JOB_AGE_HOURS}`)).toEqual([]);
    await api.db.update(jobs).set({ postedAt: ago(20 * 24) }).where(eq(jobs.id, open.id));
    expect(await me.all("&maxAgeHours=336")).toEqual([]);
    expect(await me.all("&maxAgeHours=504")).toHaveLength(1);
    expect((await api.call("GET", "/api/jobs?view=new&maxAgeHours=505", { cookie: me.cookie })).status).toBe(400);
    expect((await api.call("GET", "/api/jobs?view=discover&maxAgeHours=169", { cookie: me.cookie })).status).toBe(400);
    expect(await me.picks()).toEqual([]);
    // Skipping an older job is still possible, and it stays in All Jobs.
    expect((await api.call("POST", `/api/shortlist/${open.id}/dismiss`, { cookie: me.cookie, body: {} })).status).toBe(200);
    expect(await me.all("")).toHaveLength(1);
  });

  it("offers each place of a job with several as its own filter choice", async () => {
    const me = await setup(["Backend Engineer"]);
    await me.seed("Two", { location: "Boise, ID | Fargo, ND", remote: false });
    const { locations } = await me.get<{ locations: { name: string }[] }>("/api/jobs/locations");
    expect(locations.some((l) => l.name.includes(" | "))).toBe(false);
  });
});
