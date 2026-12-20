import { setTimeout as delay } from "node:timers/promises";
import { draftsFromText, extractMetrics, findSkills, normalizeDate, normalizeSkills, type DraftPoint, type ImportedFact } from "@norinote/graph";
import type { Db } from "@norinote/db";
import { enrichLinkedIn, USER_AGENT } from "@norinote/ingest";

function required(key: string) {
  const value = process.env[key]?.trim();
  if (!value) throw new Error("This import provider is not configured.");
  return value;
}

async function request<T>(read: typeof fetch, url: string, headers: Record<string, string>, body?: unknown): Promise<T> {
  const response = await read(url, {
    signal: AbortSignal.timeout(15_000), redirect: "error",
    headers: { "user-agent": USER_AGENT, accept: "application/json", "content-type": "application/json", ...headers },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new Error(`Import provider responded ${response.status}.`);
  return await response.json() as T;
}

function project(title: string, text: string): DraftPoint {
  return {
    kind: "project", title: title.slice(0, 200), text: text.slice(0, 2000), sourceQuote: text.slice(0, 2000) || title,
    org: null, startDate: null, endDate: null, skills: findSkills(text), scope: {}, metrics: extractMetrics(text),
  };
}

type Repository = {
  name: string; nameWithOwner: string; url: string; description: string | null; createdAt: string; pushedAt: string | null;
  isFork: boolean; isArchived: boolean; isPrivate: boolean; stargazerCount: number; languages: { nodes: { name: string }[] };
  readme: { text: string | null } | null;
};
type Repos = { nodes: Repository[] };

const query = `query Graph($login: String!) {
  user(login: $login) {
    pinnedItems(first: 6, types: REPOSITORY) { nodes { ...Repo } }
    stars: repositories(first: 10, privacy: PUBLIC, ownerAffiliations: OWNER, isFork: false, orderBy: {field: STARGAZERS, direction: DESC}) { nodes { ...Repo } }
    recent: repositories(first: 10, privacy: PUBLIC, ownerAffiliations: OWNER, isFork: false, orderBy: {field: PUSHED_AT, direction: DESC}) { nodes { ...Repo } }
  }
}
fragment Repo on Repository {
  name nameWithOwner url description createdAt pushedAt isFork isArchived isPrivate stargazerCount
  languages(first: 8, orderBy: {field: SIZE, direction: DESC}) { nodes { name } }
  readme: object(expression: "HEAD:README.md") { ... on Blob { text } }
}`;

export async function githubGraph(read: typeof fetch, login: string, token: string, now: Date): Promise<ImportedFact[]> {
  const result = await request<{ data?: { user: { pinnedItems: Repos; stars: Repos; recent: Repos } }; errors?: unknown[] }>(
    read, "https://api.github.com/graphql", { authorization: "Bearer " + token }, { query, variables: { login } });
  const user = result.data?.user;
  if (!user || result.errors?.length) throw new Error("GitHub could not read this profile.");
  const seen = new Set<string>();
  const facts: ImportedFact[] = [];
  const ranked = [...user.stars.nodes, ...user.recent.nodes].sort((a, b) =>
    b.stargazerCount - a.stargazerCount || (b.pushedAt ?? "").localeCompare(a.pushedAt ?? ""));
  for (const repo of [...user.pinnedItems.nodes, ...ranked]) {
    if (!repo || repo.isPrivate || repo.isFork || repo.isArchived || seen.has(repo.nameWithOwner)
      || repo.nameWithOwner.split("/")[0]?.toLowerCase() !== login.toLowerCase()) continue;
    seen.add(repo.nameWithOwner);
    const ref = repo.url;
    const externalId = "github:repo:" + repo.nameWithOwner.toLowerCase();
    const lines = (repo.readme?.text ?? "").slice(0, 16_000).split(/\r?\n/).map((l) => l.trim())
      .filter((l) => l.length >= 25 && l.length <= 500 && !/^(?:[#!<`]|\[!)/.test(l));
    const draft = project(repo.name, repo.description || lines[0] || repo.name);
    draft.skills = normalizeSkills(repo.languages.nodes.map((l) => l.name));
    draft.scope = { stars: repo.stargazerCount };
    draft.startDate = repo.createdAt.slice(0, 7);
    if (repo.pushedAt && Date.parse(repo.pushedAt) < now.getTime() - 180 * 86400000) draft.endDate = repo.pushedAt.slice(0, 7);
    facts.push({ draft, ref, externalId, confidence: 0.9 });
    const achievement = lines.find((l) => l !== draft.text && /\d|built|improved|reduced|supports|implemented/i.test(l));
    if (achievement || repo.stargazerCount) {
      const quote = achievement ?? `${repo.name} has ${repo.stargazerCount} GitHub stars.`;
      facts.push({ ref, externalId: externalId + ":achievement", draft: {
        ...project(repo.name, quote), kind: "achievement", org: repo.name, startDate: draft.startDate, endDate: draft.endDate,
      } });
    }
    if (seen.size >= 10) break;
  }
  return facts;
}

export async function linkedInApi(db: Db, userId: string, read: typeof fetch, url: string, now: Date): Promise<ImportedFact[]> {
  type DateParts = { year: number; month?: number };
  type Experience = { title: string; company: string; description?: string; starts_at?: DateParts; ends_at?: DateParts };
  const date = (d?: DateParts) => d?.year ? normalizeDate([d.year, d.month].filter(Boolean).join("-")) : null;
  type Profile = { experiences: Experience[] };
  const data = process.env.ENRICHLAYER_API_KEY?.trim()
    ? await request<Profile>(read, "https://enrichlayer.com/api/v2/profile?profile_url=" + encodeURIComponent(url),
      { authorization: "Bearer " + required("ENRICHLAYER_API_KEY") })
    : await enrichLinkedIn(db, userId, url, { fetch: read, now }) as Profile;
  return data.experiences.filter((e) => e.title).slice(0, 40).map((e) => ({
    ref: url, draft: { ...project(e.title, e.description || e.title), kind: "role", org: e.company || null,
      startDate: date(e.starts_at), endDate: date(e.ends_at) },
  }));
}

export async function exa(read: typeof fetch, query: string): Promise<ImportedFact[]> {
  type Result = { url: string; title: string; highlights?: string[]; publishedDate?: string };
  const data = await request<{ results: Result[] }>(read, "https://api.exa.ai/search", { "x-api-key": required("EXA_API_KEY") },
    { query: query + " talks blogs open source packages", numResults: 8, contents: { highlights: true } });
  return data.results.filter((r) => r.title && /^https?:\/\//i.test(r.url)).slice(0, 8).map((r) => ({
    ref: r.url, externalId: "exa:" + r.url, confidence: 0.4,
    draft: { ...project(r.title, r.highlights?.[0] || r.title), startDate: normalizeDate(r.publishedDate), endDate: normalizeDate(r.publishedDate) },
  }));
}

export async function publications(read: typeof fetch, id: string): Promise<ImportedFact[]> {
  type Work = { id: string; title: string; publication_year: number; doi?: string };
  const url = new URL("https://api.openalex.org/works");
  url.searchParams.set("filter", "authorships.author.orcid:https://orcid.org/" + id);
  url.searchParams.set("per_page", "30");
  if (process.env.OPENALEX_API_KEY) url.searchParams.set("api_key", process.env.OPENALEX_API_KEY);
  const works = await request<{ results: Work[] }>(read, url.href, {}).catch(() => null);
  if (works?.results.length) return works.results.filter((w) => w.title).map((w) => ({
    ref: w.doi || w.id, externalId: "openalex:" + w.id.split("/").pop(),
    draft: { ...project(w.title, w.title), startDate: normalizeDate(String(w.publication_year)), endDate: normalizeDate(String(w.publication_year)) },
  }));
  type Summary = { title: { title: { value: string } }; "put-code": number; "publication-date"?: { year?: { value: string } } };
  const response = await request<{ group: { "work-summary": Summary[] }[] }>(read, `https://pub.orcid.org/v3.0/${id}/works`, {});
  return response.group.slice(0, 30).flatMap((group) => {
    const work = group["work-summary"][0];
    if (!work) return [];
    const title = work.title.title.value;
    const year = normalizeDate(work["publication-date"]?.year?.value);
    return [{ ref: `https://orcid.org/${id}`, externalId: "orcid:" + work["put-code"],
      draft: { ...project(title, title), startDate: year, endDate: year } }];
  });
}

export async function portfolio(db: Db, userId: string, read: typeof fetch, url: string): Promise<ImportedFact[]> {
  const headers = { authorization: "Bearer " + required("FIRECRAWL_API_KEY") };
  const endpoint = "https://api.firecrawl.dev/v2/crawl";
  const { id } = await request<{ id: string }>(read, endpoint, headers, {
    url, limit: 8, allowExternalLinks: false, allowSubdomains: false, ignoreRobotsTxt: false, scrapeOptions: { formats: ["markdown"] },
  });
  if (!id) throw new Error("Portfolio crawl could not start.");
  type Page = { markdown?: string; metadata?: { sourceURL?: string } };
  for (let i = 0; i < 15; i++) {
    if (i) await delay(2000);
    const crawl = await request<{ status: string; data: Page[] }>(read, endpoint + "/" + encodeURIComponent(id), headers);
    if (crawl.status === "failed" || crawl.status === "cancelled") break;
    if (crawl.status !== "completed") continue;
    const facts: ImportedFact[] = [];
    for (const page of crawl.data.slice(0, 8)) {
      const ref = page.metadata?.sourceURL ?? url;
      if (!page.markdown || new URL(ref).origin !== new URL(url).origin) continue;
      const drafts = await draftsFromText(db, userId, page.markdown.slice(0, 20_000));
      facts.push(...drafts.map((draft) => ({ ref, draft })));
    }
    return facts;
  }
  throw new Error("Portfolio crawl did not complete.");
}
