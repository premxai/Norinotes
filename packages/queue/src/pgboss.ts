import { PgBoss, type SendOptions } from "pg-boss";
import { QUEUE_CONFIG, JOBS, isJobName, payloadSchemas, type JobName } from "./jobs.js";
import type { EnqueueOptions, Handler, QueueAdapter, StopOptions, WorkOptions } from "./types.js";

/** The slice of PgBoss this adapter uses; lets tests inject a stand-in. */
export type BossLike = Pick<PgBoss, "start" | "stop" | "createQueue" | "updateQueue" | "send" | "work" | "schedule" | "on">;

/**
 * How long a finished job stays in pg-boss's table (its default is 7 days). Nothing reads older ones: the longest dedupe
 * window is an hour. Every job carries the setting it was sent with, so jobs from before this go after their 7 days.
 */
export const FINISHED_KEEP_SECONDS = 24 * 3600;

/**
 * PgBoss settings. pg-boss keeps its own connection pool next to the app's (packages/db), so both count against the
 * database's connection limit (Supabase's pooler allows a fixed number of clients). QUEUE_POOL_MAX sets its size
 * (default 10, pg-boss's own default).
 */
export function bossOptions(connectionString: string, env: Record<string, string | undefined> = process.env) {
  const max = Number.parseInt(env.QUEUE_POOL_MAX ?? "", 10);
  return { connectionString, application_name: "norinote-queue", max: Number.isInteger(max) && max > 0 ? max : 10 };
}

export class PgBossQueue implements QueueAdapter {
  readonly kind = "pgboss" as const;
  private boss: BossLike | null = null;

  constructor(
    private readonly connectionString: string,
    private readonly makeBoss: (connectionString: string) => BossLike = (cs) => new PgBoss(bossOptions(cs) as ConstructorParameters<typeof PgBoss>[0]),
  ) {}

  private get b(): BossLike {
    if (!this.boss) throw new Error("Queue is not started. Call startQueue() first.");
    return this.boss;
  }

  async start(): Promise<void> {
    if (this.boss) return;
    const boss = this.makeBoss(this.connectionString);
    boss.on("error", (err) => console.warn(`[queue] ${err.message}`));
    await boss.start();
    // pg-boss needs every queue created before send or work; createQueue is idempotent.
    for (const name of Object.values(JOBS)) {
      const cfg = QUEUE_CONFIG[name];
      await boss.createQueue(name, {
        retryLimit: cfg.retryLimit, retryDelay: cfg.retryDelaySeconds, retryBackoff: true, expireInSeconds: cfg.expireSeconds, deleteAfterSeconds: FINISHED_KEEP_SECONDS,
      });
      // createQueue leaves a queue that exists as it is.
      await boss.updateQueue(name, { deleteAfterSeconds: FINISHED_KEEP_SECONDS });
    }
    this.boss = boss;
  }

  async stop(opts: StopOptions = {}): Promise<void> {
    const boss = this.boss;
    if (!boss) return;
    // Running jobs finish first (up to 30 s) with the pool still open, so `beforeClose` and those jobs can still enqueue.
    try {
      await boss.stop({ graceful: true, timeout: 30_000, close: false });
      await opts.beforeClose?.();
    } finally {
      this.boss = null;
      await boss.stop({ close: true });
    }
  }

  async enqueue<N extends JobName>(name: N, payload: unknown, opts: EnqueueOptions = {}): Promise<string | null> {
    if (!isJobName(name)) throw new Error(`Unknown queue "${name}"`);
    const data = payloadSchemas[name].parse(payload);
    const o: SendOptions = {};
    if (opts.delaySeconds !== undefined) o.startAfter = opts.delaySeconds;
    if (opts.priority !== undefined) o.priority = opts.priority;
    if (opts.retryLimit !== undefined) o.retryLimit = opts.retryLimit;
    if (opts.retryDelaySeconds !== undefined) o.retryDelay = opts.retryDelaySeconds;
    if (opts.dedupeKey && opts.dedupeSeconds) { o.singletonKey = opts.dedupeKey; o.singletonSeconds = opts.dedupeSeconds; }
    return this.b.send(name, data as object, o);
  }

  async work<N extends JobName>(name: N, handler: Handler<N>, opts: WorkOptions = {}): Promise<void> {
    if (!isJobName(name)) throw new Error(`Unknown queue "${name}"`);
    const concurrency = Math.max(1, opts.concurrency ?? QUEUE_CONFIG[name].concurrency);
    // One job per handler call; `concurrency` handlers run at once.
    await this.b.work(name, { batchSize: 1, includeMetadata: true, localConcurrency: concurrency, pollingIntervalSeconds: 2 }, async (jobs) => {
      for (const job of jobs) {
        const payload = payloadSchemas[name].parse(job.data);
        await handler(payload as never, { id: job.id, attempt: job.retryCount + 1, finalAttempt: job.retryCount >= job.retryLimit });
      }
    });
  }

  async schedule<N extends JobName>(name: N, cron: string, payload: unknown): Promise<void> {
    if (!isJobName(name)) throw new Error(`Unknown queue "${name}"`);
    await this.b.schedule(name, cron, payloadSchemas[name].parse(payload) as object, { tz: "UTC" });
  }
}
