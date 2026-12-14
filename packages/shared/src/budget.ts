/**
 * Cost controls for paid enrichment & LLM calls:
 * - Per-call cost ceiling (rejects any single call exceeding `maxCostPerCall`)
 * - Session / window budget ledger (blocks calls once `sessionBudget` is exhausted)
 * - Idempotency key deduplication (prevents double-billing on retries or duplicate worker jobs)
 */

export class CostCeilingError extends Error {
  constructor(
    public readonly cost: number,
    public readonly ceiling: number,
    public readonly operation: string,
  ) {
    super(`${operation}: estimated cost ${cost} exceeds per-call ceiling ${ceiling}`);
    this.name = "CostCeilingError";
  }
}

export class BudgetExceededError extends Error {
  constructor(
    public readonly cost: number,
    public readonly remaining: number,
    public readonly operation: string,
  ) {
    super(`${operation}: cost ${cost} exceeds remaining session budget ${remaining}`);
    this.name = "BudgetExceededError";
  }
}

export type BudgetLedgerEntry = {
  at: string;
  provider: string;
  operation: string;
  idempotencyKey?: string;
  cost: number;
  cached: boolean;
};

export type BudgetGuardOptions = {
  /** Maximum credits/units allowed for any single call. */
  maxCostPerCall: number;
  /** Maximum total credits/units allowed in this session/window. */
  sessionBudget: number;
  /** TTL for idempotency cache entries in ms (default 24h). */
  idempotencyTtlMs?: number;
  now?: () => Date;
};

export class BudgetGuard {
  private spent = 0;
  private readonly ledger: BudgetLedgerEntry[] = [];
  private readonly cache = new Map<string, { value: unknown; expiresAt: number }>();
  private readonly ttlMs: number;
  private readonly now: () => Date;

  constructor(private readonly opts: BudgetGuardOptions) {
    this.ttlMs = opts.idempotencyTtlMs ?? 24 * 60 * 60_000;
    this.now = opts.now ?? (() => new Date());
  }

  get spentCredits(): number {
    return this.spent;
  }

  get remainingCredits(): number {
    return Math.max(0, this.opts.sessionBudget - this.spent);
  }

  get entries(): readonly BudgetLedgerEntry[] {
    return this.ledger;
  }

  /**
   * Executes a paid call under per-call ceiling, session budget, and optional idempotency key.
   * If `idempotencyKey` was already completed within TTL, returns the cached result at 0 cost.
   */
  async run<T>(
    meta: { provider: string; operation: string; cost: number; idempotencyKey?: string },
    fn: () => Promise<T>,
  ): Promise<{ value: T; cached: boolean }> {
    const nowDate = this.now();
    const nowMs = nowDate.getTime();

    if (meta.idempotencyKey) {
      const hit = this.cache.get(meta.idempotencyKey);
      if (hit && hit.expiresAt > nowMs) {
        this.ledger.push({
          at: nowDate.toISOString(),
          provider: meta.provider,
          operation: meta.operation,
          idempotencyKey: meta.idempotencyKey,
          cost: 0,
          cached: true,
        });
        return { value: hit.value as T, cached: true };
      }
    }

    if (meta.cost > this.opts.maxCostPerCall) {
      throw new CostCeilingError(meta.cost, this.opts.maxCostPerCall, meta.operation);
    }
    if (this.spent + meta.cost > this.opts.sessionBudget) {
      throw new BudgetExceededError(meta.cost, this.remainingCredits, meta.operation);
    }

    // Reserve budget before running to prevent concurrent overshoot
    this.spent += meta.cost;
    try {
      const value = await fn();
      if (meta.idempotencyKey) {
        if (this.cache.size > 2000) this.cache.clear();
        this.cache.set(meta.idempotencyKey, { value, expiresAt: nowMs + this.ttlMs });
      }
      this.ledger.push({
        at: nowDate.toISOString(),
        provider: meta.provider,
        operation: meta.operation,
        idempotencyKey: meta.idempotencyKey,
        cost: meta.cost,
        cached: false,
      });
      return { value, cached: false };
    } catch (err) {
      // Release reserved budget if the upstream call failed before succeeding
      this.spent = Math.max(0, this.spent - meta.cost);
      throw err;
    }
  }
}
