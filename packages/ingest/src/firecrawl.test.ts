import { describe, expect, it } from "vitest";
import { createFirecrawlClient } from "./firecrawl.js";

describe("createFirecrawlClient", () => {
  it("fails gracefully when FIRECRAWL_API_KEY is unset", async () => {
    const client = createFirecrawlClient({ apiKey: undefined });
    expect(client.enabled).toBe(false);
    expect(await client.scrapeMarkdown("https://acme.com/jobs/1")).toMatchObject({ ok: false });
    expect(await client.checkLivenessFallback("https://acme.com/jobs/1")).toMatchObject({ live: true });
  });

  it("scrapes markdown under budget + idempotency and detects closed JS-rendered postings", async () => {
    let hits = 0;
    const fakeFetch: typeof fetch = async (_url, init) => {
      hits++;
      const body = JSON.parse(String(init?.body ?? "{}")) as { url: string };
      if (body.url.includes("closed")) {
        return new Response(
          JSON.stringify({ success: true, data: { markdown: "Sorry, this job is no longer available.", metadata: { statusCode: 200 } } }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ success: true, data: { markdown: "# Senior Backend Engineer\n$180k - $210k", metadata: { title: "Acme Careers", statusCode: 200 } } }),
        { status: 200 },
      );
    };

    const client = createFirecrawlClient({ apiKey: "fc-test", sessionCreditBudget: 2, fetch: fakeFetch });
    const first = await client.scrapeMarkdown("https://acme.com/jobs/123");
    const second = await client.scrapeMarkdown("https://acme.com/jobs/123#apply"); // same normalized URL -> cached!
    expect(first).toMatchObject({ ok: true, cached: false, title: "Acme Careers" });
    expect(second).toMatchObject({ ok: true, cached: true });
    expect(hits).toBe(1);
    expect(client.budget.spentCredits).toBe(1);

    const closed = await client.checkLivenessFallback("https://acme.com/jobs/closed");
    expect(closed.live).toBe(false);
    expect(client.budget.spentCredits).toBe(2);

    // Budget exhausted -> fails gracefully without burning extra credits
    const overBudget = await client.scrapeMarkdown("https://acme.com/jobs/999");
    expect(overBudget.ok).toBe(false);
    expect(hits).toBe(2);
  });
});
