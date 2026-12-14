import { describe, expect, it } from "vitest";
import { BudgetExceededError, BudgetGuard, CostCeilingError } from "./budget.js";

describe("BudgetGuard (cost controls & idempotency)", () => {
  it("enforces per-call cost ceiling and session budget ledger", async () => {
    const guard = new BudgetGuard({ maxCostPerCall: 2, sessionBudget: 3 });

    await expect(
      guard.run({ provider: "firecrawl", operation: "crawl", cost: 5 }, async () => "nope"),
    ).rejects.toThrow(CostCeilingError);
    expect(guard.spentCredits).toBe(0);

    const first = await guard.run({ provider: "firecrawl", operation: "scrape", cost: 2 }, async () => "ok1");
    expect(first).toEqual({ value: "ok1", cached: false });
    expect(guard.spentCredits).toBe(2);
    expect(guard.remainingCredits).toBe(1);

    await expect(
      guard.run({ provider: "firecrawl", operation: "scrape", cost: 2 }, async () => "nope2"),
    ).rejects.toThrow(BudgetExceededError);
    expect(guard.spentCredits).toBe(2);
  });

  it("deduplicates repeated calls with the same idempotency key at zero extra cost", async () => {
    const guard = new BudgetGuard({ maxCostPerCall: 1, sessionBudget: 5 });
    let calls = 0;

    const a = await guard.run(
      { provider: "firecrawl", operation: "scrape", cost: 1, idempotencyKey: "scrape:https://acme.com/jobs/1" },
      async () => { calls++; return "markdown-body"; },
    );
    const b = await guard.run(
      { provider: "firecrawl", operation: "scrape", cost: 1, idempotencyKey: "scrape:https://acme.com/jobs/1" },
      async () => { calls++; return "should-not-run"; },
    );

    expect(calls).toBe(1);
    expect(a).toEqual({ value: "markdown-body", cached: false });
    expect(b).toEqual({ value: "markdown-body", cached: true });
    expect(guard.spentCredits).toBe(1);
    expect(guard.entries).toHaveLength(2);
    expect(guard.entries[1]!.cached).toBe(true);
  });
});
