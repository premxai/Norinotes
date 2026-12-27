import type { Context } from "hono";
import type { Db } from "@norinote/db";
import type { LiveInputBus } from "@norinote/apply";
import type { addJobByUrl, addPageJob, discoverCompany, fillJobDescription } from "@norinote/ingest";
import type { FileStore } from "@norinote/shared/files";
import type { EnqueueOptions, JobName, PayloadInput } from "@norinote/queue";
import type { ApiConfig } from "./config.js";
import { HttpError } from "./http.js";
import type { Mailer } from "./mailer.js";
import type { ApiMetrics } from "./metrics.js";
import type { OperatorAlert } from "@norinote/telegram";
import { enforce, type RateLimiter } from "./security.js";

export type EnqueueFn = <N extends JobName>(name: N, payload: PayloadInput<N>, opts?: EnqueueOptions) => Promise<string | null>;

/** What `createApp` needs. Tests pass PGlite and a recording queue; `index.ts` passes the real ones. */
export type ApiDeps = {
  db: Db;
  enqueue: EnqueueFn;
  config: ApiConfig;
  mailer?: Mailer;
  now?: () => Date;
  /** Replaces ingest.addJobByUrl (tests: no network). */
  addJob?: typeof addJobByUrl;
  /** Replaces ingest.addPageJob (tests: no network). */
  addPage?: typeof addPageJob;
  /** Replaces ingest.fillJobDescription (tests: no network). */
  fillDescription?: typeof fillJobDescription;
  /** Replaces ingest.discoverCompany (tests: no network). */
  discoverCompany?: typeof discoverCompany;
  log?: (line: string) => void;
  /** Tells the operator when requests keep failing (server-errors.ts). Unset = log only. */
  alert?: OperatorAlert | null;
  limiter?: RateLimiter;
  metrics?: ApiMetrics;
  /** Object storage for generated files, read when the file is not on this machine. Default: from S3_* (none if unset). */
  files?: FileStore | null;
  /** Telegram transport overrides (tests: a fake Bot API through `fetch`, no per-chat delay). */
  telegram?: TelegramOverrides;
  /**
   * Where the person's clicks and keys go during Finish (POST /api/applications/:id/live/input), for the worker holding
   * the page. Default: the in-process bus (API and worker in one process); `startApi` passes Postgres LISTEN/NOTIFY.
   */
  liveInputs?: LiveInputBus;
  /** fetch for reading a job's form in the Review preview (tests: a fake Greenhouse). Default: global fetch. */
  authFetch?: typeof fetch;
  previewFetch?: typeof fetch;
};

export type TelegramOverrides = { fetch?: typeof fetch; perChatIntervalMs?: number };

/** `ApiDeps` with every default filled in; what route modules receive. */
export type Ctx = Required<Omit<ApiDeps, "alert" | "limiter" | "metrics" | "telegram">> & { limiter: RateLimiter; metrics: ApiMetrics; telegram?: TelegramOverrides };

export type SessionUser = { id: string; email: string; emailVerifiedAt: Date | null; createdAt: Date };

export type AppEnv = { Variables: { user: SessionUser; sessionId: string; accessToken: string } };
export type AppContext = Context<AppEnv>;

/** Queues a job and swallows failure: for follow-up work (rebuild a shortlist) that must not fail the user's request. */
export async function enqueueSoft<N extends JobName>(ctx: Ctx, name: N, payload: PayloadInput<N>, opts?: EnqueueOptions): Promise<string | null> {
  try {
    return await ctx.enqueue(name, payload, opts);
  } catch (err) {
    ctx.log(`[api] could not queue ${name}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/** Queues a job the request depends on (an approved application must run): a failure is a 503, not silence. */
export async function enqueueRequired<N extends JobName>(ctx: Ctx, name: N, payload: PayloadInput<N>, opts?: EnqueueOptions): Promise<string | null> {
  try {
    return await ctx.enqueue(name, payload, opts);
  } catch (err) {
    ctx.log(`[api] could not queue ${name}: ${err instanceof Error ? err.message : String(err)}`);
    throw new HttpError(503, "Could not queue that right now. Try again in a moment.");
  }
}

/** Per-user rate limit (costly calls). */
export const limitUser = (ctx: Ctx, bucket: string, userId: string, max: number, windowMs: number, message: string) =>
  enforce(ctx.limiter, `${bucket}:${userId}`, max, windowMs, message);
