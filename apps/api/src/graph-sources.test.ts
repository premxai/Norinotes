import { stageFacts } from "@norinote/graph";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applications, answerBank, shortlist, approvedEvidence, evidenceState, careerEdges, careerPoints, eq } from "@norinote/db";
import JSZip from "jszip";
import { loadMatchProfile } from "@norinote/match";
import { seedApplication, seedJob, seedShortlist, makeApi, type Api } from "./testkit.js";

let api: Api;
let cookie: string;
let userId: string;
beforeAll(async () => {
  api = await makeApi();
  const s = await api.signup("sources@example.com");
  cookie = s.cookie;
  userId = s.user.id;
});
afterAll(() => api.close());

const add = (kind: string, value: string, c = cookie) => api.call("POST", "/api/graph/sources", { cookie: c, body: { kind, value } });

describe("career graph sources", () => {
  it("adds a GitHub account (a profile link counts) and queues reading it", async () => {
    const res = await add("github", "https://github.com/ada-l/");
    expect(res.status).toBe(201);
    expect(res.json.source).toMatchObject({ kind: "github", value: "ada-l", status: "pending", factsAdded: 0, lastReadAt: null });
    expect(api.queuedOf("graph.read-source").map((q) => (q.payload as { sourceId: string }).sourceId)).toContain(res.json.source.id);
    // The same source again is the same source.
    const again = await add("github", "ada-l");
    expect(again.status).toBe(200);
    expect(again.json.source.id).toBe(res.json.source.id);
  });

  it("keeps a LinkedIn link without reading it, and checks site links", async () => {
    const before = api.queuedOf("graph.read-source").length;
    const li = await add("linkedin", "linkedin.com/in/ada-lovelace/");
    expect(li.json.source).toMatchObject({ kind: "linkedin", value: "https://www.linkedin.com/in/ada-lovelace", status: "done" });
    expect(api.queuedOf("graph.read-source").length).toBe(before);

    expect((await add("site", "ada.example.com")).json.source).toMatchObject({ kind: "site", value: "https://ada.example.com/" });
    expect((await add("site", "http://localhost:3000")).status).toBe(422);
    expect((await add("site", "http://10.0.0.5/admin")).status).toBe(422);
    expect((await add("site", "https://www.linkedin.com/in/ada")).status).toBe(400);
    expect((await add("github", "not a name!")).status).toBe(400);
    expect((await add("linkedin", "https://example.com/in/ada")).status).toBe(400);
    expect((await add("twitter", "ada")).status).toBe(400);
  });

  it("lists, refreshes and removes a source with its facts, re-running matching", async () => {
    const list = (await api.call("GET", "/api/graph/sources", { cookie })).json.sources as { id: string; kind: string }[];
    expect(list.map((s) => s.kind)).toEqual(["github", "linkedin", "site"]);
    const gh = list[0]!;

    const refresh = await api.call("POST", `/api/graph/sources/${gh.id}/refresh`, { cookie });
    expect(refresh.json.source.status).toBe("pending");

    const [imported] = await api.db.insert(careerPoints).values({ userId, kind: "project", title: "norinote-cli", text: "CLI", source: "github", sourceRef: "https://github.com/ada-l/norinote-cli", graphSourceId: gh.id }).returning();
    expect(imported!.reviewStatus).toBe("pending_review");
    await api.call("POST", "/api/graph/review", { cookie, body: { decisions: [{ id: imported!.id, action: "approve" }] } });
    const graph = (await api.call("GET", "/api/graph", { cookie })).json;
    const node = graph.nodes.find((n: { label: string }) => n.label === "norinote-cli");
    expect(node).toMatchObject({ source: "GitHub", origin: { kind: "github", ref: "https://github.com/ada-l/norinote-cli", label: "ada-l/norinote-cli" } });

    const other = await api.signup("sources-other@example.com");
    expect((await api.call("DELETE", `/api/graph/sources/${gh.id}`, { cookie: other.cookie })).status).toBe(404);

    const matches = api.queuedOf("match.user").length;
    const del = await api.call("DELETE", `/api/graph/sources/${gh.id}`, { cookie });
    expect(del.json).toEqual({ ok: true, factsRemoved: 1 });
    expect(await api.db.select().from(careerPoints).where(eq(careerPoints.graphSourceId, gh.id))).toEqual([]);
    expect(api.queuedOf("match.user").length).toBe(matches + 1);
    expect((await api.call("GET", "/api/graph/sources", { cookie })).json.sources).toHaveLength(2);
  });

  it("caps the number of sources", async () => {
    const s = await api.signup("sources-many@example.com");
    for (let i = 0; i < 10; i++) expect((await add("github", `user${i}`, s.cookie)).status).toBe(201);
    expect((await add("github", "user10", s.cookie)).status).toBe(409);
  });

  it("gives every resume or user fact an origin too", async () => {
    await api.db.insert(careerPoints).values({ userId, kind: "role", title: "Engineer", org: "Acme", text: "Built things", source: "resume", sourceQuote: "Engineer, Acme, 2021-2024" });
    const graph = (await api.call("GET", "/api/graph", { cookie })).json;
    const role = graph.nodes.find((n: { type: string }) => n.type === "role");
    expect(role).toMatchObject({ source: "your resume", origin: { kind: "resume", ref: null, label: "Engineer, Acme, 2021-2024" } });
    expect(graph.nodes.filter((n: { type: string }) => n.type === "skill").every((n: { origin: unknown }) => n.origin === null)).toBe(true);
  });
});

it("requires explicit provider consent and a disambiguating company or domain", async () => {
  expect((await add("linkedin_api", "linkedin.com/in/ada")).status).toBe(400);
  expect((await add("portfolio_firecrawl", "ada.example.com")).status).toBe(400);
  const body = { kind: "web_exa", value: "Ada Example", consent: true };
  expect((await api.call("POST", "/api/graph/sources", { cookie, body })).status).toBe(400);
  const result = await api.call("POST", "/api/graph/sources", { cookie, body: { ...body, affiliation: "Acme" } });
  expect(result.json.source.value).toBe('"Ada Example" "Acme"');
  expect((await add("orcid", "not-an-id")).status).toBe(400);
  expect((await add("linkedin_export", "not-an-upload")).status).toBe(400);
});

it("isolates imports until atomic owner review; preserves decisions and provenance across uploads", async () => {
  const { user, cookie } = await api.signup("review@example.test");
  const zip = new JSZip();
  zip.file("Positions.csv", 'Company Name,Title,Started On,Finished On,Description\n"Acme, Inc",Engineer,Jan 2021,Dec 2022,Built infrastructure\nBeta,Intern,2019,2020,Wrote tests');
  zip.file("Skills.csv", "Name\nRedis");
  zip.file("Connections.csv", "Name\nUnrelated Person");
  const form = new FormData();
  form.set("file", new Blob([await zip.generateAsync({ type: "arraybuffer" })]), "Archive.zip");
  const upload = () => api.call("POST", "/api/graph/linkedin-export", { cookie, form });
  const initial = await upload();
  expect(initial.json.source).toMatchObject({ factsAdded: 3, kind: "linkedin_export" });
  const profile = () => loadMatchProfile(api.db, user.id, new Date());
  expect((await profile()).points).toEqual([]);
  const pending = async () => (await api.call("GET", "/api/graph/review", { cookie })).json.points as (typeof careerPoints.$inferSelect)[];
  const rows = await pending();
  const role = rows.find((p) => p.title === "Engineer")!;
  const reject = { action: "reject", id: rows.find((p) => p.title === "Intern")!.id };
  const approve = { action: "approve", id: rows.find((p) => p.title === "Redis")!.id };
  expect(role).toMatchObject({ sourceRef: "Positions.csv", reviewStatus: "pending_review", org: "Acme, Inc" });
  expect((await api.call("PATCH", "/api/graph/nodes/" + role.id, { cookie, body: { title: "Bypass" } })).status).toBe(404);
  const review = (decisions: unknown[], session = cookie) => api.call("POST", "/api/graph/review", { cookie: session, body: { decisions } });
  const edit = { action: "edit", id: role.id, patch: { skills: ["Go", "SQL"], statement: "Built 5 Go tools" } };
  expect((await review([edit], (await api.signup("review-other@example.test")).cookie)).status).toBe(409);
  expect((await review([reject, { ...edit, patch: { endDate: "2001" } }])).status).toBe(400);
  expect(await pending()).toHaveLength(3);
  await api.db.update(careerPoints).set({ endDate: "2000" }).where(eq(careerPoints.id, reject.id));
  expect((await review([edit, approve, reject])).json).toEqual({ verified: 2, rejected: 1 });
  expect((await review([approve])).status).toBe(409);
  zip.file("Positions.csv", 'Company Name,Title,Started On,Finished On,Description\n"Acme, Inc",Engineer,Jan 2021,Dec 2022,Updated description\nBeta,Intern,2019,2020,Changed text');
  form.set("file", new Blob([await zip.generateAsync({ type: "arraybuffer" })]), "Archive.zip");
  expect((await upload()).json.source.factsAdded).toBe(1);
  expect((await pending()).map((p) => p.title)).toEqual(["Intern"]);
  zip.file("Positions.csv", 'Company Name,Title,Started On,Finished On,Description\n"Acme, Inc",Engineer,Jan 2021,Dec 2023,Different term');
  form.set("file", new Blob([await zip.generateAsync({ type: "arraybuffer" })]), "Archive.zip");
  expect((await upload()).json.source.factsAdded).toBe(1);
  expect((await pending())[0]?.endDate).toBe("2023-12");
  expect((await profile()).points.map((p) => p.title).sort()).toEqual(["Engineer", "Redis"]);
  const edges = () => api.db.select().from(careerEdges).where(eq(careerEdges.userId, user.id));
  expect(await edges()).toEqual(expect.arrayContaining([
    expect.objectContaining({ toPointId: role.id, provenance: "linkedin", depth: "primary", months: null }),
    expect.objectContaining({ toPointId: role.id, depth: "mention", months: null }),
  ]));
  const [saved] = await api.db.select().from(careerPoints).where(eq(careerPoints.id, role.id));
  expect(saved).toMatchObject({ text: "Built 5 Go tools", sourceQuote: "Built infrastructure", reviewStatus: "verified" });
  await api.call("DELETE", "/api/graph/sources/" + initial.json.source.id, { cookie });
  expect(await edges()).toEqual([]);
  expect((await profile()).points).toEqual([]);
});

it("preserves corrected LinkedIn roles through approved closure and reopening", async () => {
  const { cookie, user } = await api.signup("term@example.test");
  async function upload(end: string, description = "Built Go tools") {
    const zip = new JSZip();
    zip.file("Positions.csv", "Company Name,Title,Started On,Finished On,Description\nAcme,Engineer,Jan 2021," + end + "," + description);
    const form = new FormData();
    form.set("file", new Blob([await zip.generateAsync({ type: "arraybuffer" })]), "Archive.zip");
    await api.call("POST", "/api/graph/linkedin-export", { cookie, form });
    return (await api.call("GET", "/api/graph/review", { cookie })).json.points[0]?.id;
  }
  const approve = (id: string) => api.call("POST", "/api/graph/review", { cookie, body: { decisions: [{ id, action: "approve" }] } });
  const ends = async () => (await loadMatchProfile(api.db, user.id, new Date())).points.map((p) => p.endDate);
  const id = await upload("");
  await approve(id);
  await api.db.update(careerPoints).set({ itemKey: null, sourceVersion: null }).where(eq(careerPoints.id, id));
  const before = await evidenceState(api.db, user.id);
  expect(await upload("")).toBeUndefined();
  expect(await evidenceState(api.db, user.id)).toEqual(before);
  await api.call("PATCH", "/api/graph/nodes/" + id, { cookie, body: { title: "Senior Engineer", skills: ["Go", "SQL"] } });
  const ended = await upload("Dec 2023", "Led a team of 6 building Redis services");
  expect(await ends()).toEqual([null]);
  await approve(ended);
  expect(await ends()).toEqual(["2023-12"]);
  const [closed] = await api.db.select().from(careerPoints).where(eq(careerPoints.id, id));
  expect(closed).toMatchObject({ scope: { teamSize: 6 }, text: "Led a team of 6 building Redis services", sourceQuote: "Led a team of 6 building Redis services", skills: ["Go", "SQL"] });
  await approve(await upload(""));
  expect(await ends()).toEqual([null]);
  const [role] = await api.db.select().from(careerPoints).where(eq(careerPoints.id, id));
  expect(role).toMatchObject({ title: "Senior Engineer", skills: ["Go", "SQL"], reviewStatus: "verified" });
});

it("versions approvals, keeps independent supports, and prevents stale refresh or cross-owner reads", async () => {
  const { user, cookie: session } = await api.signup("versions@example.test");
  const first = (await add("site", "https://portfolio.example.org", session)).json.source.id;
  const second = (await add("github", "fixture-user", session)).json.source.id;
  const facts = (text: string) => [{ ref: "fixture", draft: { kind: "project" as const, title: "Atlas",
    org: null, startDate: null, endDate: null, text, skills: ["Rust"], sourceQuote: text, scope: {}, metrics: [] } }];
  const now = new Date();
  const read = () => approvedEvidence(api.db, user.id);
  const state = () => evidenceState(api.db, user.id);
  const before = await state();
  const original = facts("Built Atlas with Rust");
  for (const id of [first, second]) await stageFacts(api.db, id, original, now);
  expect(await read()).toEqual([]);
  expect(await state()).toEqual(before);
  const cards = async () => (await api.call("GET", "/api/graph/review", { cookie: session })).json.points as { id: string }[];
  const approve = async () => api.call("POST", "/api/graph/review", { cookie: session,
    body: { decisions: (await cards()).map(({ id }) => ({ id, action: "approve" })) } });
  expect((await approve()).json.verified).toBe(2);
  const claims = await read();
  expect(claims).toHaveLength(1);
  expect(claims[0]!.supports).toHaveLength(2);
  const path = "/api/graph/nodes/" + claims[0]!.p.id + "/history";
  expect((await api.call("GET", path, { cookie })).json.revisions).toEqual([]);
  expect((await api.call("GET", path, { cookie: session })).json.revisions).toHaveLength(2);
  const verified = await state();
  await stageFacts(api.db, first, original, now);
  await stageFacts(api.db, second, [], now, { incomplete: true });
  expect(await state()).toEqual(verified);
  await stageFacts(api.db, second, [], now);
  expect((await read())[0]!.supports).toHaveLength(1);
  await expect(evidenceState(api.db, user.id, verified.version)).rejects.toThrow(/changed/);
  await stageFacts(api.db, first, facts("Built Atlas with Rust for a lab"), now);
  expect(await cards()).toHaveLength(1);
  expect((await approve()).json.verified).toBe(1);
  expect((await read())[0]!.p.text).toContain("lab");
  await api.call("DELETE", "/api/graph/sources/" + first, { cookie: session });
  await expect(stageFacts(api.db, first, original, now)).rejects.toThrow(/not available/);
  expect(await read()).toEqual([]);
});

it("revokes an in-flight approval and model answers before submit, not historical submissions", async () => {
  const { user } = await api.signup("revoked@example.test");
  const userId = user.id;
  const [p] = await api.db.insert(careerPoints).values({ userId, source: "user", kind: "role", title: "Engineer", text: "Used Rust" }).returning();
  const { job } = await seedJob(api.db, { title: "Rust Engineer" });
  const other = await seedJob(api.db, { title: "Historical Engineer" });
  const live = await seedApplication(api.db, userId, job.id, { status: "applying", approvedAt: new Date(), answers: { why: "Rust" } });
  const sent = await seedApplication(api.db, userId, other.job.id, { status: "submitted", submittedAt: new Date() });
  await seedShortlist(api.db, userId, job.id, 0.95);
  await api.db.insert(answerBank).values([
    { userId, source: "model", questionText: "Why this team?", answer: "Rust" },
    { userId, source: "user", questionText: "Location?", answer: "Austin" },
  ]);
  await api.db.delete(careerPoints).where(eq(careerPoints.id, p!.id));
  const rows = await api.db.select().from(applications).where(eq(applications.userId, userId));
  expect(rows.find((r) => r.id === live.id)).toMatchObject({ status: "failed", approvedAt: null, answers: {}, answersBeforeGraphReview: { why: "Rust" } });
  expect(rows.find((r) => r.id === sent.id)).toEqual(sent);
  expect(await api.db.select().from(shortlist).where(eq(shortlist.userId, userId))).toMatchObject([{ lane: "hidden", fit: 0, fitMap: [] }]);
  expect(await api.db.select().from(answerBank).where(eq(answerBank.userId, userId))).toMatchObject([{ source: "user", answer: "Austin" }]);
});
