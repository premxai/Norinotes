import { createHash } from "node:crypto";
/** Read only explicitly configured sources. Only review can promote a suggestion to evidence. */
import { exa, githubGraph, linkedInApi, portfolio, publications } from "./graph-providers.js";
import { AiUnavailableError, BudgetExceededError } from "@norinote/ai";
import { and, eq, graphSources, sql, systemLlmUsage, users, type Db } from "@norinote/db";
import { draftsFromText, stageFacts, normalizeSkills, type ImportedFact, type DraftPoint } from "@norinote/graph";
import { USER_AGENT, htmlToText, safeFetch, type HostLookup } from "@norinote/ingest";

export type SourceReadDeps = { fetch?: typeof fetch; lookup?: HostLookup; now?: () => Date };
export type SourceReadResult = { userId: string; status: "done" | "failed"; factsAdded: number; error?: string };

const GITHUB_API = "https://api.github.com";
const MAX_REPOS = 10;
const MAX_SITE_BYTES = 600_000;
const TIMEOUT_MS = 15_000;

type Repo = {
  name: string; description: string | null; language: string | null; topics?: string[]; html_url: string;
  fork: boolean; archived: boolean; created_at?: string; pushed_at?: string;
};



/** A repo worth a card: the person's own (not a fork), not archived, and saying something (a description, a language or topics). */
export function repoDrafts(repos: Repo[], _now: Date): DraftPoint[] {

  return repos
    .filter((r) => !r.fork && !r.archived && (r.description || r.language || r.topics?.length))
    .slice(0, MAX_REPOS)
    .map((r): DraftPoint => {

      const text = (r.description ?? "").trim();
      return {
        kind: "project", title: r.name.slice(0, 200), org: null,
        startDate: null, endDate: null,
        text, skills: normalizeSkills([r.language ?? "", ...(r.topics ?? [])].filter(Boolean)), scope: {}, metrics: [],
        // The person's own words on GitHub, so the card quotes them.
        sourceQuote: text || null,
      };
    });
}

async function getWithTimeout(doFetch: typeof fetch, url: string, init: RequestInit = {}): Promise<Response> {
  return doFetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "user-agent": USER_AGENT, ...(init.headers ?? {}) } });
}

async function readGithub(username: string, deps: SourceReadDeps): Promise<{ drafts: DraftPoint[]; refs: string[] }> {
  const doFetch = deps.fetch ?? fetch;
  const res = await getWithTimeout(doFetch, `${GITHUB_API}/users/${encodeURIComponent(username)}/repos?sort=pushed&per_page=${MAX_REPOS}&type=owner`, {
    headers: { accept: "application/vnd.github+json" },
  });
  if (res.status === 404) throw new Error(`There is no GitHub account called ${username}.`);
  if (res.status === 403 || res.status === 429) throw new Error("GitHub is limiting requests right now. Try again in an hour.");
  if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
  const repos = (await res.json()) as Repo[];
  if (!Array.isArray(repos)) throw new Error("GitHub sent something unexpected.");
  const usable = repos.filter((r) => !r.fork && !r.archived && (r.description || r.language || r.topics?.length)).slice(0, MAX_REPOS);
  return { drafts: repoDrafts(usable, (deps.now ?? (() => new Date()))()), refs: usable.map((r) => r.html_url) };
}

/** robots.txt allows `path` for every agent (a missing or unreadable robots.txt allows it). */
export function robotsAllows(robots: string, path: string): boolean {
  let applies = false;
  const rules: string[] = [];
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const [, key, value] = m as unknown as [string, string, string];
    if (/^user-agent$/i.test(key)) applies = value.trim() === "*" || /norinote/i.test(value);
    else if (applies && /^disallow$/i.test(key) && value.trim()) rules.push(value.trim());
  }
  return !rules.some((r) => path.startsWith(r));
}

async function readSite(url: string, deps: SourceReadDeps): Promise<string> {
  const doFetch = deps.fetch ?? fetch;
  const u = new URL(url);
  const robots = await safeFetch(`${u.origin}/robots.txt`, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "user-agent": USER_AGENT } }, { fetch: doFetch, lookup: deps.lookup })
    .then(async (r) => (r.ok ? r.text() : ""))
    .catch(() => "");
  if (!robotsAllows(robots, u.pathname || "/")) throw new Error("That site's robots.txt asks not to be read.");
  const res = await safeFetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "user-agent": USER_AGENT, accept: "text/html,text/plain" } }, { fetch: doFetch, lookup: deps.lookup });
  if (!res.ok) throw new Error(`The site answered ${res.status}.`);
  const type = res.headers.get("content-type") ?? "";
  if (type && !/text\/(html|plain)|application\/xhtml/.test(type)) throw new Error("That link is not a web page.");
  const raw = (await res.text()).slice(0, MAX_SITE_BYTES);
  const text = /html/i.test(type) || /<html|<body|<p[\s>]/i.test(raw) ? htmlToText(raw) : raw;
  if (text.replace(/\s+/g, " ").trim().length < 40) throw new Error("There was too little text on that page to read.");
  return text;
}

/**
 * Reads one source and stores its facts. Never throws for a source that cannot be read: the source is marked failed with
 * a message the person can act on. Returns null when the source no longer exists.
 */
export async function readGraphSource(db: Db, sourceId: string, deps: SourceReadDeps = {}): Promise<SourceReadResult | null> {
  const now = deps.now ?? (() => new Date());
  const [src] = await db.select().from(graphSources).where(eq(graphSources.id, sourceId)).limit(1);
  if (!src) return null;
  if (src.kind === "linkedin_export") return { userId: src.userId, status: "done", factsAdded: 0 };
  if (src.kind === "linkedin") {
    // Kept so the person's link is on file; LinkedIn is never fetched.
    await db.update(graphSources).set({ status: "done", error: null, lastReadAt: now() }).where(eq(graphSources.id, src.id));
    return { userId: src.userId, status: "done", factsAdded: 0 };
  }
  const [reading] = await db.update(graphSources).set({ status: "reading", error: null,
    generation: sql`${graphSources.generation} + 1`,
  }).where(and(eq(graphSources.id, src.id), eq(graphSources.generation, src.generation))).returning();
  if (!reading) return null;
  const active = and(eq(graphSources.id, src.id), eq(graphSources.generation, reading.generation));
  let fingerprint: string | undefined;
  try {
    const read = deps.fetch ?? fetch;
    const providers: Record<string, string> = {
      linkedin_api: process.env.ENRICHLAYER_API_KEY?.trim() ? "ENRICHLAYER_API_KEY" : "FIRECRAWL_API_KEY",
      portfolio_firecrawl: "FIRECRAWL_API_KEY", web_exa: "EXA_API_KEY",
    };
    const key = providers[src.kind];
    if (key) {
      const [owner] = await db.select({ verified: users.emailVerifiedAt }).from(users).where(eq(users.id, src.userId));
      if (!owner?.verified || !process.env[key]?.trim()) throw new Error("Provider unavailable");
      // Reserve before dispatch: concurrent workers and retries share one daily allowance per provider.
      const cap = Number(process.env.GRAPH_PROVIDER_DAILY_LIMIT ?? 25);
      if (!Number.isSafeInteger(cap) || cap <= 0) throw new Error("Provider disabled");
      const [reserved] = await db.insert(systemLlmUsage).values({
        day: now().toISOString().slice(0, 10), model: "graph:" + src.kind, calls: 1,
      }).onConflictDoUpdate({
        target: [systemLlmUsage.day, systemLlmUsage.model],
        set: { calls: sql`${systemLlmUsage.calls} + 1`, updatedAt: now() },
        setWhere: sql`${systemLlmUsage.calls} < ${cap}`,
      }).returning();
      if (!reserved) throw new Error("Daily allowance reached");
    }
    let facts: ImportedFact[];
    switch (src.kind) {
      case "github": {
        const token = process.env.GITHUB_GRAPH_TOKEN;
        if (token) facts = await githubGraph(read, src.value, token, now());
        else {
          const { drafts, refs } = await readGithub(src.value, deps);
          facts = drafts.map((draft, i) => ({ draft, ref: refs[i]! }));
        }
        break;
      }
      case "linkedin_api": facts = await linkedInApi(db, src.userId, read, src.value, now()); break;
      case "web_exa": facts = await exa(read, src.value); break;
      case "orcid": facts = await publications(read, src.value); break;
      case "portfolio_firecrawl": facts = await portfolio(db, src.userId, read, src.value); break;
      case "site": {
        const text = await readSite(src.value, deps);
        fingerprint = createHash("sha256").update(text).digest("hex");
        if (src.fingerprint === fingerprint) {
          await db.update(graphSources).set({ status: "done", lastReadAt: now(), factsAdded: 0 }).where(active);
          return { userId: src.userId, status: "done", factsAdded: 0 };
        }
        const drafts = await draftsFromText(db, src.userId, text.replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[email]"));
        facts = drafts.map((draft) => ({ draft, ref: src.value }));
        break;
      }
    }
    const saved = await stageFacts(db, src.id, facts, now(), { generation: reading.generation, fingerprint,
      incomplete: src.kind === "github" && facts.filter((f) => f.draft.kind === "project").length >= MAX_REPOS });
    return { userId: src.userId, status: "done", factsAdded: saved.factsAdded };
  } catch (err) {
    const error = err instanceof BudgetExceededError ? "Today's AI allowance is used up. Try again tomorrow."
      : err instanceof AiUnavailableError ? "The AI service is unavailable. Try Refresh in a few minutes."
      : src.kind === "site" || (src.kind === "github" && !process.env.GITHUB_GRAPH_TOKEN)
        ? (err instanceof Error ? err.message : String(err)).slice(0, 300)
        : "Could not read this provider. Check the source and provider configuration.";
    await db.update(graphSources).set({ status: "failed", error, incomplete: true, lastReadAt: now() }).where(active);
    return { userId: src.userId, status: "failed", factsAdded: 0, error };
  }
}
