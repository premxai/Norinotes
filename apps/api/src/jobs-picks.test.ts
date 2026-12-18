import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MAX_JOB_AGE_HOURS, careerPoints, eq, jobSpecs, jobs, profiles, shortlist } from "@norinote/db";
import * as matcher from "@norinote/match";
import { heuristicSpec, SPEC_VERSION } from "@norinote/match";
import { makeApi, seedJob, seedShortlist, seedApplication, type Api } from "./testkit.js";

let api: Api;
const lane = (over: Record<string, unknown>) => ({ name: "Engineer", titles: ["Software Engineer"], locations: [], remote: true, minFit: 0.6, enabled: true, ...over });
beforeAll(async () => { api = await makeApi(); });
afterAll(() => api.close());

describe("Picks before the first background match", () => {
  it("scores a résumé-derived lane after skipping preferences", async () => {
    const { cookie, user } = await api.signup("temporary@example.com");
    const text = "Built production services with TypeScript, Python, Docker, Kubernetes and PostgreSQL.";
    await api.db.insert(careerPoints).values({
      userId: user.id, kind: "role", title: "Software Engineer", startDate: "2020-01", endDate: "2025-01",
      text, skills: ["TypeScript", "Python", "Docker", "Kubernetes", "PostgreSQL"], sourceQuote: text,
    });
    const { job } = await seedJob(api.db, { company: "Temporary Picks", description: text.repeat(12) });
    await api.db.insert(jobSpecs).values({ jobId: job.id, model: "test", version: SPEC_VERSION, spec: { ...heuristicSpec(job), seniority: "mid" } });
    const { json } = await api.call("GET", "/api/jobs?q=Temporary", { cookie });
    expect(json).toMatchObject([{ job: { id: job.id }, match: { score: expect.any(Number) } }]);
    await api.db.update(jobs).set({ closedAt: new Date() }).where(eq(jobs.id, job.id));
    const weak = await seedJob(api.db, { company: "Temporary Weak", description: "Requirements: Rust and Scala." });
    expect((await api.call("GET", "/api/jobs?q=Temporary", { cookie })).json).toEqual([]);
    expect((await api.call("GET", "/api/jobs?q=Temporary&minScore=0", { cookie })).json)
      .toMatchObject([{ job: { id: weak.job.id }, match: { score: expect.any(Number) } }]);
    await api.db.update(jobs).set({ closedAt: new Date() }).where(eq(jobs.id, weak.job.id));
  });

  it("scores eligible jobs without writing a shortlist or relaxing explicit filters", async () => {
    const { cookie, user } = await api.signup("picks@example.com");
    await api.call("PUT", "/api/lanes", { cookie, body: [lane({ locations: ["Austin"] })] });
    const text = "Built production services with TypeScript, Python, Docker, Kubernetes and PostgreSQL.";
    await api.db.insert(careerPoints).values({
      userId: user.id, kind: "role", title: "Software Engineer", startDate: "2020-01", endDate: "2025-01",
      text, skills: ["TypeScript", "Python", "Docker", "Kubernetes", "PostgreSQL"], sourceQuote: text,
    });
    const description = "Requirements: TypeScript, Python, Docker, Kubernetes and PostgreSQL. " + text.repeat(12);
    const { job } = await seedJob(api.db, { description });
    await api.db.insert(jobSpecs).values({ jobId: job.id, model: "test", version: SPEC_VERSION, spec: { ...heuristicSpec(job), seniority: "mid" } });
    const basic = await seedJob(api.db, { description, title: "Senior Software Engineer" });
    await seedJob(api.db, { description, company: "Skip Labs" });
    await seedJob(api.db, { description, title: "Sous Chef" });
    await seedJob(api.db, { description, remote: false, location: "Chicago, IL" });
    await seedJob(api.db, { description: "Active security clearance required. " + description });
    await seedJob(api.db, { description, closed: true });
    await seedJob(api.db, { description, hoursAgo: MAX_JOB_AGE_HOURS + 1 });
    await seedShortlist(api.db, user.id, (await seedJob(api.db, { description })).job.id, 0.95, { status: "dismissed" });
    await seedApplication(api.db, user.id, (await seedJob(api.db, { description })).job.id);

    const list = async (query = "") => (await api.call("GET", "/api/jobs?" + query, { cookie })).json;
    await seedJob(api.db, { description, remote: false, location: "Austin, TX" });
    const preferences = { remote: "only", excludeCompanies: ["Skip Labs"] };
    const setLevels = (seniority: string[]) => api.db.update(profiles)
      .set({ preferences: { ...preferences, seniority } }).where(eq(profiles.userId, user.id));
    await setLevels(["mid", "senior"]);
    const picks = await list();
    await setLevels(["senior", "mid"]);
    expect((await list()).map((r: { match: { score: number } }) => r.match.score))
      .toEqual(picks.map((r: { match: { score: number } }) => r.match.score));
    expect(picks.map((r: { job: { id: string } }) => r.job.id)).toEqual([job.id, basic.job.id]);
    expect(picks[0].match.score).toBeGreaterThanOrEqual(0.9);
    expect(picks[1].match.score).toBeGreaterThanOrEqual(0.6);
    for (const floor of [0.6, 0.8, 0.85, 0.9]) {
      const filtered = await list("minScore=" + floor);
      expect(filtered.map((r: { job: { id: string } }) => r.job.id)).toEqual(floor === 0.6 ? [job.id, basic.job.id] : [job.id]);
    }
    expect(await list("view=new&lanes=false&minScore=0.9")).toMatchObject([{ job: { id: job.id } }]);
    expect(await list("minScore=1")).toEqual([]);
    expect(await list("q=Chef")).toEqual([]);
    for (const query of ["onsite=true", "ats=lever", "q=missing", "lanes=false&q=Skip"]) {
      expect(await list(query)).toEqual([]);
    }
    expect(await list("ats=greenhouse&q=Senior")).toMatchObject([{ job: { id: basic.job.id } }]);
    expect(await api.db.select().from(shortlist).where(eq(shortlist.userId, user.id))).toHaveLength(1);
    const [profile] = await api.db.select().from(profiles).where(eq(profiles.userId, user.id));
    expect(profile?.preferences).toEqual({ ...preferences, seniority: ["senior", "mid"] });
    await api.db.insert(jobs).values({
      ...job, id: undefined, location: "Remote - Austin, TX", externalId: "other-city", dedupeKey: "other-city",
    });
    expect(await list("group=false")).toHaveLength(3);
    expect((await api.call("POST", `/api/shortlist/${job.id}/dismiss`, { cookie })).status).toBe(200);
    expect(await list()).toMatchObject([{ job: { id: basic.job.id } }]);
    const [newOpening] = await api.db.insert(jobs).values({
      ...job, id: undefined, firstSeenAt: new Date(), externalId: "new-opening", dedupeKey: "new-opening",
    }).returning();
    expect(await list()).toContainEqual(expect.objectContaining({ job: expect.objectContaining({ id: newOpening!.id }) }));
    await api.db.update(profiles).set({ preferences: { remote: "no" } }).where(eq(profiles.userId, user.id));
    expect(await list()).toMatchObject([{ job: { remote: false } }]);
    await api.db.update(profiles).set({ preferences: {} }).where(eq(profiles.userId, user.id));
    await api.call("PUT", "/api/lanes", { cookie, body: [lane({ minFit: 1 })] });
    // Only deliberate Any fit bypasses the configured lane minimum.
    expect(await list()).toEqual([]);
    expect(await list("minScore=0")).toContainEqual(expect.objectContaining({ job: expect.objectContaining({ id: basic.job.id }) }));
    expect(await list("minScore=1")).toEqual([]);
  });
});

it("discovers unfamiliar titles by duties without admitting unrelated jobs or stale onsite picks", async () => {
  const { cookie, user } = await api.signup("duties@example.com");
  await api.call("PUT", "/api/lanes", { cookie, body: [lane({ locations: ["Austin"], minFit: 1 })] });
  const text = "Reconcile invoice discrepancies and audit supplier payments.";
  await api.db.insert(careerPoints).values({
    userId: user.id, kind: "role", title: "Software Engineer", text, skills: ["Python"], sourceQuote: text,
  });
  const title = "Orbit Specialist";
  const good = await seedJob(api.db, { company: "Orbit Good", title, description: "Responsibilities: " + text });
  await api.db.insert(jobSpecs).values({ jobId: good.job.id, model: "test", version: SPEC_VERSION,
    spec: { ...heuristicSpec(good.job), responsibilities: [] } });
  await seedJob(api.db, { company: "Orbit Bad", title, description: "Responsibilities: Pick fruit and pack crates." });
  await seedJob(api.db, { company: "Orbit Repeat", title, description: "Responsibilities: Audit audit audit." });
  await seedJob(api.db, { company: "Orbit Stack", title: "Software Engineer", description: "Requirements: Python, Swift, Kotlin, Android." });
  const stale = await seedJob(api.db, { company: "Orbit Office", location: "Austin, TX", remote: false });
  await seedShortlist(api.db, user.id, stale.job.id, 0.98);
  await api.db.update(profiles).set({ preferences: { remote: "only" } }).where(eq(profiles.userId, user.id));
  const result = await api.call("GET", "/api/jobs?view=discover&q=Orbit", { cookie });
  expect(result.json).toMatchObject([{ job: { id: good.job.id }, match: { explanation: {
    reasons: expect.arrayContaining([expect.stringContaining("Shared words in your résumé (Software Engineer): “" + text + "”")]),
  } } }]);
  expect((await api.call("GET", "/api/shortlist", { cookie })).json).toEqual([]);
  await seedJob(api.db, { company: "Ledger Paraphrase", title, description: "Responsibilities: Audit supplier payments and investigate invoice discrepancies. Requirements: Python." });
  await seedJob(api.db, { company: "Ledger Unrelated", title, description: "Responsibilities: Inspect aircraft engines. Requirements: Python." });
  const paraphrase = await api.call("GET", "/api/jobs?view=discover&q=Ledger", { cookie });
  expect(paraphrase.json).toMatchObject([{ job: { companyName: "Ledger Paraphrase" }, match: { explanation: {
    reasons: expect.arrayContaining([expect.stringContaining("Shared words in your résumé (Software Engineer): “" + text + "”")]),
  } } }]);
});

it("rechecks widened remote recommendations against the current hard preference", async () => {
  const { cookie, user } = await api.signup("widen-remote@example.com");
  await api.call("PUT", "/api/lanes", { cookie, body: [lane({ locations: ["Austin"], remote: false })] });
  const { job } = await seedJob(api.db, { company: "Widened Example", remote: true, location: "Remote - US" });
  await seedShortlist(api.db, user.id, job.id, 0.8, { reasons: ["widened:remote"] });
  const count = async (path: string) => (await api.call("GET", path, { cookie })).json.length;
  const paths = ["/api/jobs?q=Widened", "/api/shortlist"];
  for (const path of paths) expect(await count(path)).toBe(1);
  await api.db.update(profiles).set({ preferences: { remote: "no" } }).where(eq(profiles.userId, user.id));
  for (const path of paths) expect(await count(path)).toBe(0);
});

it("keeps underfilled Picks ordered and runs discovery only on request, without scheduling work", async () => {
  const { cookie, user } = await api.signup("opt-in@example.com");
  await api.call("PUT", "/api/lanes", { cookie, body: [lane({ minFit: 1 })] });
  const text = "Reconcile invoice discrepancies and audit supplier payments.";
  await api.db.insert(careerPoints).values({
    userId: user.id, kind: "role", title: "Software Engineer", text: "• " + text, skills: ["Python"], sourceQuote: "Software Engineer | 2020",
  });
  const extra = await seedJob(api.db, { company: "OptIn Extra", title: "Orbit Specialist", description: "Responsibilities: " + text });
  const read = async (query = "") => (await api.call("GET", "/api/jobs?q=OptIn" + query, { cookie })).json;
  const spy = vi.spyOn(matcher, "previewMatches");
  try {
    expect(await read()).toEqual([]);
    expect(spy.mock.calls.map((call) => call[5])).toEqual(["recommended"]);
    spy.mockClear();
    for (const fit of [0.1, 0.2]) {
      const { job } = await seedJob(api.db, { company: "OptIn " + fit });
      await seedShortlist(api.db, user.id, job.id, fit);
    }
    const queued = api.queued.length;
    const picks = await read();
    expect(picks).toMatchObject([{ match: { score: 0.2 } }, { match: { score: 0.1 } }]);
    expect(await read()).toEqual(picks);
    expect(spy).not.toHaveBeenCalled();
    expect(await read("&view=discover")).toMatchObject([{ job: { id: extra.job.id }, match: { explanation: {
      reasons: expect.arrayContaining([expect.stringContaining("Shared words in your profile (Software Engineer): “" + text + "”")]),
    } } }]);
    expect(spy.mock.calls.map((call) => call[5])).toEqual(["discover"]);
    expect(await read("&view=discover&minScore=0.9")).toEqual([]);
    expect(await read()).toEqual(picks);
    const fresh = await seedJob(api.db, { company: "OptIn Fresh", description: "Requirements: Python." });
    expect(await read("&minScore=0.01")).toContainEqual(expect.objectContaining({ job: expect.objectContaining({ id: fresh.job.id }) }));
    expect(await read("&view=discover&minScore=0.01")).not.toContainEqual(expect.objectContaining({ job: expect.objectContaining({ id: fresh.job.id }) }));
    const weak = await seedJob(api.db, { company: "OptIn Weak", description: "Requirements: Rust." });
    expect(await read()).toEqual(picks);
    expect(await read("&minScore=0")).toContainEqual(expect.objectContaining({ job: expect.objectContaining({ id: weak.job.id }) }));
    expect(await read("&minScore=0.9")).toEqual([]);
    expect(api.queued).toHaveLength(queued);
    expect(await api.db.select().from(shortlist).where(eq(shortlist.userId, user.id))).toHaveLength(2);
    await api.db.insert(jobSpecs).values({ jobId: extra.job.id, version: 1, model: "heuristic",
      spec: { ...heuristicSpec(extra.job), responsibilities: [] } });
    await seedShortlist(api.db, user.id, extra.job.id, 0.3, { reasons: ["Similar duties in your history: Software Engineer"] });
    expect((await read())[0].match.explanation.reasons[0]).toContain(text);
  } finally {
    spy.mockRestore();
  }
});
