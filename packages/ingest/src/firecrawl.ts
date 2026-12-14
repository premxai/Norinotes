import { BudgetGuard } from "@norinote/shared";

/**
 * Thin Firecrawl client with strict per-call credit cap, session budget ledger, and URL idempotency keys.
 * Used strictly as a fallback when plain HTTP fetch is blocked (403/JS-only career sites, liveness fallback,
 * salary benchmarks, and company research). Fails closed/null when FIRECRAWL_API_KEY is unset.
 */

export type FirecrawlClientOptions = {
  apiKey: string | undefined;
  /** Max credits allowed per single Firecrawl request (default 1). */
  maxCreditsPerCall?: number;
  /** Max credits allowed per worker session (default 50). */
  sessionCreditBudget?: number;
  /** Request timeout in ms (default 12s). */
  timeoutMs?: number;
  fetch?: typeof globalThis.fetch;
  budget?: BudgetGuard;
};

export type FirecrawlScrapeResult = {
  ok: true;
  markdown: string;
  title: string | null;
  statusCode: number | null;
  cached: boolean;
} | {
  ok: false;
  reason: string;
};

const FIRECRAWL_ENDPOINT = "https://api.firecrawl.dev/v1/scrape";
const CLOSED_RE = /(?:this job (?:is )?no longer available|position (?:has been|is) (?:filled|closed)|no longer accepting applications|job not found)/i;

function normalizeUrlKey(raw: string): string {
  try {
    const u = new URL(raw);
    u.hash = "";
    return `${u.origin}${u.pathname}${u.search}`.toLowerCase();
  } catch {
    return raw.trim().toLowerCase();
  }
}

export function createFirecrawlClient(opts: FirecrawlClientOptions) {
  const apiKey = opts.apiKey?.trim() || undefined;
  const fetchFn = opts.fetch ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? 12_000;
  const budget = opts.budget ?? new BudgetGuard({
    maxCostPerCall: opts.maxCreditsPerCall ?? 1,
    sessionBudget: opts.sessionCreditBudget ?? 50,
  });

  const enabled = Boolean(apiKey);

  async function scrapeMarkdown(url: string, operation = "scrape"): Promise<FirecrawlScrapeResult> {
    if (!apiKey) return { ok: false, reason: "FIRECRAWL_API_KEY not configured" };
    if (!/^https?:\/\//i.test(url)) return { ok: false, reason: "non-http url" };

    const key = `firecrawl:${operation}:${normalizeUrlKey(url)}`;
    try {
      const { value, cached } = await budget.run(
        { provider: "firecrawl", operation, cost: 1, idempotencyKey: key },
        async () => {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), timeoutMs);
          try {
            const res = await fetchFn(FIRECRAWL_ENDPOINT, {
              method: "POST",
              signal: ctrl.signal,
              headers: {
                Authorization: `Bearer ${apiKey}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                url,
                formats: ["markdown"],
                onlyMainContent: true,
              }),
            });
            if (!res.ok) throw new Error(`Firecrawl HTTP ${res.status}`);
            const json = (await res.json()) as {
              success?: boolean;
              data?: { markdown?: string; metadata?: { title?: string; statusCode?: number } };
            };
            if (!json.success || !json.data) throw new Error("Firecrawl returned empty payload");
            return {
              markdown: (json.data.markdown ?? "").slice(0, 40_000),
              title: json.data.metadata?.title ?? null,
              statusCode: json.data.metadata?.statusCode ?? null,
            };
          } finally {
            clearTimeout(timer);
          }
        },
      );
      return { ok: true, ...value, cached };
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Fallback liveness check for 403/JS-only career portals: returns { live: false } only on clear 404/410 or closed text. */
  async function checkLivenessFallback(url: string): Promise<{ live: boolean; reason?: string }> {
    const res = await scrapeMarkdown(url, "liveness");
    if (!res.ok) return { live: true, reason: `firecrawl skipped (${res.reason})` };
    if (res.statusCode === 404 || res.statusCode === 410) {
      return { live: false, reason: `Firecrawl observed HTTP ${res.statusCode} (posting closed)` };
    }
    if (CLOSED_RE.test(res.markdown)) {
      return { live: false, reason: "Firecrawl observed closed-posting text on JS-rendered page" };
    }
    return { live: true };
  }

  /** Lightweight company research snippet from the company's homepage or about page. */
  async function extractCompanyResearch(domain: string): Promise<{ summary: string | null; cached: boolean }> {
    const host = domain.trim().replace(/^https?:\/\//i, "").split("/")[0];
    if (!host) return { summary: null, cached: false };
    const res = await scrapeMarkdown(`https://${host}`, "company_research");
    if (!res.ok) return { summary: null, cached: false };
    const clean = res.markdown.replace(/\s+/g, " ").trim().slice(0, 1200);
    return { summary: clean || null, cached: res.cached };
  }

  return { enabled, budget, scrapeMarkdown, checkLivenessFallback, extractCompanyResearch };
}
