import { createFirecrawlClient } from "@norinote/ingest";

/**
 * Lightweight pre-tailor / pre-apply liveness check.
 * Skips definitely dead postings (404/410 or explicit closed-posting phrases) before spending LLM tokens on tailoring
 * or launching a Playwright apply session. Always fails OPEN on timeouts, 403/429 bot walls, or transient 5xx so live
 * postings behind Cloudflare/WAF are never falsely dropped. When FIRECRAWL_API_KEY is configured, uses a budget-capped
 * Firecrawl fallback only on 403/JS-blocked responses.
 */

const sharedFirecrawl = createFirecrawlClient({
  apiKey: process.env.FIRECRAWL_API_KEY,
  maxCreditsPerCall: 1,
  sessionCreditBudget: Number(process.env.FIRECRAWL_SESSION_BUDGET ?? 50),
});

export type LivenessResult =
  | { live: true; reason?: string }
  | { live: false; reason: string; status?: number };

const CLOSED_PHRASES = [
  /this job (?:is )?no longer available/i,
  /this position (?:has been|is) (?:filled|closed|no longer open)/i,
  /no longer accepting applications/i,
  /this (?:role|posting|opening) (?:has )?(?:expired|closed)/i,
  /sorry,\s*we couldn['’]t find anything here/i,
  /the job you are looking for (?:is no longer|does not exist|could not be found)/i,
  /job not found/i,
];

const CLOSED_URL_RE = /(?:[?&]error=true|[?&]not_found=true|\/not-found\b|\/job-closed\b)/i;

const TIMEOUT_MS = 5_000;

export async function checkJobLiveness(
  applyUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<LivenessResult> {
  if (!applyUrl || !/^https?:\/\//i.test(applyUrl)) {
    return { live: true, reason: "non-http url" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(applyUrl, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "user-agent": "Mozilla/5.0 (compatible; NorinoteLiveness/1.0)",
        accept: "text/html,application/json;q=0.9,*/*;q=0.5",
      },
    });

    if (res.status === 404 || res.status === 410) {
      return { live: false, status: res.status, reason: `Employer returned HTTP ${res.status} (posting closed)` };
    }

    if (res.url && CLOSED_URL_RE.test(res.url)) {
      return { live: false, status: res.status, reason: "Redirected to closed/not-found page" };
    }

    // Optional budget-capped Firecrawl fallback on 403 bot walls when FIRECRAWL_API_KEY is configured
    if (res.status === 403 && sharedFirecrawl.enabled) {
      const fb = await sharedFirecrawl.checkLivenessFallback(applyUrl);
      if (!fb.live) return { live: false, status: 403, reason: fb.reason ?? "Firecrawl detected closed posting" };
    }

    // Only inspect body on 200 OK; fail open on 403/429/5xx (bot walls / rate limits)
    if (res.status >= 200 && res.status < 300) {
      const contentType = res.headers.get("content-type") ?? "";
      if (/text\/html|application\/json|text\/plain/i.test(contentType) || !contentType) {
        const text = (await res.text()).slice(0, 24_000);
        // Strip script/style blocks so JS bundles don't false-match error strings
        const visible = text.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ");
        for (const pattern of CLOSED_PHRASES) {
          if (pattern.test(visible)) {
            return { live: false, status: res.status, reason: "Employer page says this posting is closed" };
          }
        }
      }
    }

    return { live: true };
  } catch {
    // Network blip or timeout -> fail open so we never drop a live job
    return { live: true, reason: "probe timed out or errored (fail-open)" };
  } finally {
    clearTimeout(timer);
  }
}
