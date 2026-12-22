import { importIdentity, stageFacts } from "@norinote/graph";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { careerPoints, eq, graphSources, users } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { createFakeProvider, setProvider } from "@norinote/ai";
import { readGraphSource, repoDrafts, robotsAllows } from "./graph-sources.js";

const NOW = new Date("2026-11-07T12:00:00Z");
const publicLookup = async () => ["93.184.216.34"];
let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(() => t.close());
beforeEach(() => { vi.stubEnv("GITHUB_GRAPH_TOKEN", ""); });
afterEach(() => { setProvider(null); vi.unstubAllEnvs(); });

let seq = 0;
async function source(kind: typeof graphSources.$inferSelect["kind"], value: string) {
  const [u] = await t.db.insert(users).values({ email: `src${seq++}@example.test`, passwordHash: "x", emailVerifiedAt: NOW }).returning();
  const [s] = await t.db.insert(graphSources).values({ userId: u!.id, kind, value }).returning();
  return s!;
}

const repo = (over: Record<string, unknown>) => ({
  name: "tool", description: "A tool", language: "TypeScript", topics: [], html_url: "https://github.com/ada/tool", fork: false, archived: false,
  created_at: "2025-01-10T00:00:00Z", pushed_at: "2026-10-01T00:00:00Z", ...over,
});

/** Answers like the given routes; anything else is a 404. Records every URL asked for. */
function fakeFetch(routes: Record<string, () => Response>) {
  const asked: string[] = [];
  const f = (async (input: string | URL | Request) => {
    const url = String(input);
    asked.push(url);
    const hit = Object.entries(routes).find(([prefix]) => url.startsWith(prefix));
    return hit ? hit[1]() : new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { f, asked };
}

describe("reading a GitHub source", () => {
  it("turns the person's own repos into project facts and replaces them on the next read", async () => {
    const s = await source("github", "ada");
    const repos = [
      repo({ name: "norinote-cli", description: "CLI for job search", topics: ["cli", "postgresql"], html_url: "https://github.com/ada/norinote-cli" }),
      repo({ name: "forked-thing", fork: true }),
      repo({ name: "old", archived: true }),
      repo({ name: "empty", description: null, language: null, topics: [] }),
      repo({ name: "stale", description: "Old work", pushed_at: "2024-03-02T00:00:00Z", html_url: "https://github.com/ada/stale" }),
    ];
    const { f, asked } = fakeFetch({ "https://api.github.com/users/ada/repos": () => Response.json(repos) });
    const res = await readGraphSource(t.db, s.id, { fetch: f, now: () => NOW });
    expect(res).toMatchObject({ status: "done", factsAdded: 2 });
    // Only the named account was asked for: no search.
    expect(asked.every((u) => u.startsWith("https://api.github.com/users/ada/"))).toBe(true);

    const facts = await t.db.select().from(careerPoints).where(eq(careerPoints.graphSourceId, s.id));
    const cli = facts.find((p) => p.title === "norinote-cli")!;
    expect(cli).toMatchObject({ kind: "project", source: "github", sourceRef: "https://github.com/ada/norinote-cli", text: "CLI for job search", endDate: null });
    expect(cli.skills.map((x) => x.toLowerCase())).toEqual(expect.arrayContaining(["typescript"]));
    expect(facts.find((p) => p.title === "stale")!.endDate).toBeNull();
    const [row] = await t.db.select().from(graphSources).where(eq(graphSources.id, s.id));
    expect(row).toMatchObject({ status: "done", factsAdded: 2, error: null });

    // Read again with one repo: the old facts are replaced, not added to.
    const again = fakeFetch({ "https://api.github.com/users/ada/repos": () => Response.json([repos[0]]) });
    await readGraphSource(t.db, s.id, { fetch: again.f, now: () => NOW });
    expect(await t.db.select().from(careerPoints).where(eq(careerPoints.graphSourceId, s.id))).toHaveLength(1);
  });

  it("marks an unknown account failed with a clear message", async () => {
    const s = await source("github", "nobody-here");
    const { f } = fakeFetch({});
    expect(await readGraphSource(t.db, s.id, { fetch: f, now: () => NOW })).toMatchObject({ status: "failed", error: "There is no GitHub account called nobody-here." });
    const [row] = await t.db.select().from(graphSources).where(eq(graphSources.id, s.id));
    expect(row!.status).toBe("failed");
  });

  it("keeps only meaningful repos as cards", () => {
    expect(repoDrafts([repo({ fork: true }), repo({ description: null, language: null })], NOW)).toEqual([]);
  });
});

describe("reading a site", () => {
  it("reads the page with the resume reader, keeping only quoted facts", async () => {
    const s = await source("site", "https://ada.example.com/");
    const page = "<html><body><h1>Ada</h1><p>Senior Engineer at Acme Cloud since 2021. Built the billing platform in Go.</p></body></html>";
    const { f } = fakeFetch({
      "https://ada.example.com/robots.txt": () => new Response("User-agent: *\nDisallow: /private", { headers: { "content-type": "text/plain" } }),
      "https://ada.example.com/": () => new Response(page, { headers: { "content-type": "text/html" } }),
    });
    const noScope = { team_size: null, users: null, budget: null, ownership: null };
    setProvider(createFakeProvider({
      chat: (req) => req.jsonSchema?.name === "career_graph" ? {
        roles: [{ title: "Senior Engineer", org: "Acme Cloud", start: "2021", end: null, text: "Built the billing platform in Go.", skills: ["Go"], scope: noScope, metrics: [], source_quote: "Senior Engineer at Acme Cloud since 2021" }],
        projects: [], achievements: [], education: [], certifications: [], skills: [],
      } : undefined,
    }));
    const res = await readGraphSource(t.db, s.id, { fetch: f, lookup: publicLookup, now: () => NOW });
    expect(res).toMatchObject({ status: "done" });
    const facts = await t.db.select().from(careerPoints).where(eq(careerPoints.graphSourceId, s.id));
    expect(facts.length).toBeGreaterThan(0);
    expect(facts.every((p) => p.source === "site" && p.sourceRef === "https://ada.example.com/")).toBe(true);
  });

  it("honours robots.txt and never reads a private address", async () => {
    const blocked = await source("site", "https://shy.example.com/");
    const robots = fakeFetch({ "https://shy.example.com/robots.txt": () => new Response("User-agent: *\nDisallow: /", { headers: { "content-type": "text/plain" } }) });
    expect(await readGraphSource(t.db, blocked.id, { fetch: robots.f, lookup: publicLookup, now: () => NOW })).toMatchObject({ status: "failed", error: "That site's robots.txt asks not to be read." });

    const internal = await source("site", "https://intranet.example.com/");
    const any = fakeFetch({ "https://intranet.example.com/": () => new Response("<p>secret</p>") });
    const res = await readGraphSource(t.db, internal.id, { fetch: any.f, lookup: async () => ["10.0.0.5"], now: () => NOW });
    expect(res!.status).toBe("failed");
    expect(any.asked).toEqual([]);
  });

  it("never fetches a LinkedIn link", async () => {
    const s = await source("linkedin", "https://www.linkedin.com/in/ada");
    const { f, asked } = fakeFetch({});
    expect(await readGraphSource(t.db, s.id, { fetch: f, now: () => NOW })).toMatchObject({ status: "done", factsAdded: 0 });
    expect(asked).toEqual([]);
  });

  it("parses robots.txt groups", () => {
    expect(robotsAllows("User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /tmp", "/about")).toBe(true);
    expect(robotsAllows("User-agent: *\nDisallow: /tmp", "/tmp/x")).toBe(false);
    expect(robotsAllows("", "/")).toBe(true);
  });
});

it("reads owned public GraphQL repos, deduplicates pins, and stages quoted README evidence", async () => {
  vi.stubEnv("GITHUB_GRAPH_TOKEN", "fixture");
  const s = await source("github", "ada");
  const item = { name: "tool", nameWithOwner: "ada/tool", url: "https://github.com/ada/tool", createdAt: "2023-01-01",
    description: "A CLI", languages: { nodes: [{ name: "Go" }, { name: "Python" }] }, stargazerCount: 25,
    readme: { text: "# Tool\nReduced processing time by 30% with Go." } };
  const user = { pinnedItems: { nodes: [item] }, stars: { nodes: [item, { ...item, nameWithOwner: "ada/secret", isPrivate: true }] },
    recent: { nodes: [{ ...item, nameWithOwner: "other/tool" }, { ...item, nameWithOwner: "ada/fork", isFork: true }] } };
  const { f } = fakeFetch({ "https://api.github.com/graphql": () => Response.json({ data: { user } }) });
  expect(await readGraphSource(t.db, s.id, { fetch: f, now: () => NOW })).toMatchObject({ factsAdded: 2 });
  const rows = await t.db.select().from(careerPoints).where(eq(careerPoints.graphSourceId, s.id));
  expect(rows.every((p) => p.reviewStatus === "pending_review" && p.sourceRef === item.url)).toBe(true);
  expect(rows.find((p) => p.kind === "project")).toMatchObject({ externalId: "github:repo:ada/tool", skills: ["Go", "Python"], scope: { stars: 25 } });
  expect(rows.find((p) => p.kind === "achievement")!.sourceQuote).toBe("Reduced processing time by 30% with Go.");
});

it("does not make paid requests without provider keys", async () => {
  const { f, asked } = fakeFetch({});
  for (const [kind, key] of [["linkedin_api", "ENRICHLAYER_API_KEY"], ["web_exa", "EXA_API_KEY"], ["portfolio_firecrawl", "FIRECRAWL_API_KEY"]] as const) {
    vi.stubEnv(key, "");
    const src = await source(kind, "https://ada.example.com");
    expect(await readGraphSource(t.db, src.id, { fetch: f })).toMatchObject({ status: "failed" });
  }
  expect(asked).toEqual([]);
});

it("attributes works to the explicit ORCID and stores the paper citation", async () => {
  const s = await source("orcid", "0000-0002-1825-0097");
  const { f, asked } = fakeFetch({ "https://api.openalex.org/works": () => Response.json({
    results: [{ id: "https://openalex.org/W123", title: "Efficient Algorithms", publication_year: 2022, doi: "https://doi.org/example" }],
  }) });
  await readGraphSource(t.db, s.id, { fetch: f });
  expect(asked[0]).toContain(s.value);
  const [row] = await t.db.select().from(careerPoints).where(eq(careerPoints.graphSourceId, s.id));
  expect(row).toMatchObject({ externalId: "openalex:W123", sourceRef: "https://doi.org/example", reviewStatus: "pending_review" });
});

it("uses only experience fields from EnrichLayer and cites Exa hits", async () => {
  vi.stubEnv("ENRICHLAYER_API_KEY", "fixture");
  vi.stubEnv("EXA_API_KEY", "fixture");
  const linkedin = await source("linkedin_api", "https://www.linkedin.com/in/ada");
  const web = await source("web_exa", '"Ada" "Acme"');
  const { f, asked } = fakeFetch({
    "https://enrichlayer.com/api/v2/profile?profile_url=": () => Response.json({
      experiences: [{ title: "Engineer", company: "Acme", starts_at: { month: 5, year: 2020 }, description: "Built the Go API" }],
      extra: { interests: ["not part of a career import"] },
    }),
    "https://api.exa.ai/search": () => Response.json({ results: [{ title: "Talk on Go", url: "https://ada.test/talk" }] }),
  });
  for (const src of [linkedin, web]) expect(await readGraphSource(t.db, src.id, { fetch: f })).toMatchObject({ factsAdded: 1 });
  expect(new URL(asked[0]!).searchParams.get("profile_url")).toBe(linkedin.value);
  const [role] = await t.db.select().from(careerPoints).where(eq(careerPoints.graphSourceId, linkedin.id));
  expect(role).toMatchObject({ kind: "role", startDate: "2020-05", org: "Acme", scope: {}, reviewStatus: "pending_review" });
  const [talk] = await t.db.select().from(careerPoints).where(eq(careerPoints.graphSourceId, web.id));
  expect(talk).toMatchObject({ sourceRef: "https://ada.test/talk", reviewStatus: "pending_review" });
});

it("bounds the Firecrawl request and passes only same-origin markdown to the quote checker", async () => {
  vi.stubEnv("FIRECRAWL_API_KEY", "fixture");
  const src = await source("portfolio_firecrawl", "https://ada.example.com/");
  const quote = "Built the billing platform in Go for Acme.";
  const ai = createFakeProvider({ chat: () => ({
    projects: [{ title: "Billing", org: null, start: null, end: null, text: quote, skills: ["Go"], metrics: [],
      scope: { team_size: null, users: null, budget: null, ownership: null }, source_quote: quote }],
    roles: [], achievements: [], education: [], certifications: [], skills: [],
  }) });
  setProvider(ai);
  const read = vi.fn<typeof fetch>(async (_, options) => options?.method === "POST" ? Response.json({ id: "crawl" })
    : Response.json({ status: "completed", data: [
      { markdown: quote, metadata: { sourceURL: src.value + "work" } },
      { markdown: quote, metadata: { sourceURL: "https://other.example.com/" } },
    ] }));
  expect(await readGraphSource(t.db, src.id, { fetch: read })).toMatchObject({ factsAdded: 1 });
  expect(JSON.parse(String(read.mock.calls[0]![1]!.body))).toMatchObject({ limit: 8, ignoreRobotsTxt: false, allowExternalLinks: false });
  expect(ai.calls).toHaveLength(1);
  const [point] = await t.db.select().from(careerPoints).where(eq(careerPoints.graphSourceId, src.id));
  expect(point).toMatchObject({ reviewStatus: "pending_review", sourceRef: src.value + "work", sourceQuote: quote });
});

it("shares daily crawl reservations across accounts and excludes unconfirmed users", async () => {
  vi.stubEnv("FIRECRAWL_API_KEY", "fixture");
  vi.stubEnv("GRAPH_PROVIDER_DAILY_LIMIT", "1");
  const a = await source("portfolio_firecrawl", "https://a.example.com/");
  const b = await source("portfolio_firecrawl", "https://b.example.com/");
  await t.db.update(users).set({ emailVerifiedAt: null }).where(eq(users.id, a.userId));
  const read = vi.fn<typeof fetch>(async () => new Response(null, { status: 503 }));
  const run = (id: string) => readGraphSource(t.db, id, { fetch: read, now: () => new Date("2025-03-01") });
  await run(a.id);
  expect(read).not.toHaveBeenCalled();
  await t.db.update(users).set({ emailVerifiedAt: NOW }).where(eq(users.id, a.userId));
  await Promise.all([run(a.id), run(b.id)]);
  expect(read).toHaveBeenCalledTimes(1);
});

it("uses Alexandria EnrichLayer with only the Firecrawl key", async () => {
  vi.stubEnv("ENRICHLAYER_API_KEY", "");
  vi.stubEnv("FIRECRAWL_API_KEY", "fixture");
  const src = await source("linkedin_api", "https://www.linkedin.com/in/example");
  const read: typeof fetch = async (url, init) => {
    expect(url).toBe("https://api.firecrawl.dev/v2/scrape");
    expect(JSON.parse(String(init?.body))).toEqual({ alexandria: {
      provider: "enrichlayer", capability: "people/profile", options: { profile_url: src.value },
    } });
    return Response.json({ success: true, data: { alexandria: [{ data: { experiences: [{ title: "Engineer", company: "Example" }] } }] } });
  };
  expect(await readGraphSource(t.db, src.id, { fetch: read })).toMatchObject({ factsAdded: 1 });
});

it("links a changed legacy project to the approved correction without touching unchanged evidence", async () => {
  const src = await source("linkedin_export", "LinkedIn export");
  const ref = "Projects.csv";
  const draft = { kind: "project" as const, title: "Atlas", org: null, startDate: null, endDate: null,
    text: "Built Atlas", skills: [], sourceQuote: "Built Atlas", scope: {}, metrics: [] };
  const [original] = await t.db.insert(careerPoints).values({ ...draft, metrics: {}, source: src.kind,
    userId: src.userId, graphSourceId: src.id, sourceRef: ref, externalId: importIdentity(src.kind, ref, draft) }).returning();
  const [saved] = await t.db.update(careerPoints).set({ reviewStatus: "verified", title: "Atlas Lab",
    corrected: ["title"] }).where(eq(careerPoints.id, original!.id)).returning();
  await stageFacts(t.db, src.id, [{ ref, draft }], NOW);
  const rows = () => t.db.select().from(careerPoints).where(eq(careerPoints.graphSourceId, src.id));
  expect(await rows()).toEqual([saved]);
  const other = { ref, draft: { ...draft, title: "Atlas Lab", text: "Different project", sourceQuote: "Different project" } };
  await stageFacts(t.db, src.id, [other, { ref, draft }], NOW);
  expect(await rows()).toEqual(expect.arrayContaining([saved,
    expect.objectContaining({ title: "Atlas Lab", reviewStatus: "pending_review", replaces: null })]));
  await stageFacts(t.db, src.id, [{ ref, draft: { ...draft, text: "Built Atlas in Go", sourceQuote: "Built Atlas in Go" } }], NOW);
  expect(await rows()).toEqual(expect.arrayContaining([
    expect.objectContaining({ title: "Atlas Lab", disputed: ["text"] }),
    expect.objectContaining({ reviewStatus: "pending_review", replaces: original!.id }),
  ]));
});

it("supersedes a legacy pending term on a partial LinkedIn refresh", async () => {
  const src = await source("linkedin_export", "LinkedIn export");
  const ref = "Positions.csv";
  const draft = { kind: "role" as const, title: "Engineer", org: "Atlas", startDate: "2021-01", endDate: null,
    text: "Built Atlas", skills: [], sourceQuote: "Built Atlas", scope: {}, metrics: [] };
  await t.db.insert(careerPoints).values({ ...draft, metrics: {}, source: src.kind,
    userId: src.userId, graphSourceId: src.id, sourceRef: ref, externalId: importIdentity(src.kind, ref, draft) });
  await stageFacts(t.db, src.id, [{ ref, draft: { ...draft, endDate: "2023-12" } }], NOW, { incomplete: true });
  expect(await t.db.select().from(careerPoints).where(eq(careerPoints.graphSourceId, src.id)))
    .toEqual([expect.objectContaining({ endDate: "2023-12", reviewStatus: "pending_review" })]);
});
