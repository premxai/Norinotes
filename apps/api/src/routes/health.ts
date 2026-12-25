import { Hono } from "hono";
import { aiConfigured } from "@norinote/ai";
import { sql } from "@norinote/db";
import { collectionStalled } from "@norinote/ingest";
import { safeEqual } from "@norinote/telegram";
import { clientIp, enforce } from "../security.js";
import type { AppEnv, Ctx } from "../types.js";

/** Jobs read in the last hour; when at least this many and nearly all came from the rule-based fallback, the AI is down. */
const MIN_RECENT_SPECS = 5;
const RULE_BASED_SHARE_DOWN = 0.8;
/** The AI and worker answers are kept this long in production. */
const HEALTH_CACHE_MS = 30_000;
/** A database that takes longer than this counts as down, so one stuck query cannot hold the answer for good. */
const WORKER_CHECK_TIMEOUT_MS = 10_000;

export function healthRoutes(ctx: Ctx): Hono<AppEnv> {
  const r = new Hono<AppEnv>();
  let aiCache: { at: number; total: number; ruleBased: number } | null = null;
  // The platform's check (it restarts machines that fail it): the database only.
  r.get("/", async (c) => {
    try {
      await ctx.db.execute(sql`select 1`);
      return c.json({ ok: true, time: ctx.now().toISOString() });
    } catch {
      return c.json({ ok: false }, 503);
    }
  });
  // For an uptime monitor: is the worker reading jobs with the AI, or only with the rule-based fallback (no key, an expired
  // key, no credit)? Rate-limited and short-cached in production so public probes cannot amplify DB load.
  // If OPS_TOKEN is set, detailed internal counts require matching `x-ops-token`.
  r.get("/ai", async (c) => {
    enforce(ctx.limiter, `health-ai:${clientIp(c, ctx.config)}`, 30, 60_000, "Too many health checks. Try again in a minute.");
    if (!aiConfigured()) return c.json({ ok: false, configured: false, time: ctx.now().toISOString() }, 503);
    const nowMs = ctx.now().getTime();
    let total: number;
    let ruleBased: number;
    if (ctx.config.production && aiCache && nowMs - aiCache.at < HEALTH_CACHE_MS) {
      total = aiCache.total;
      ruleBased = aiCache.ruleBased;
    } else {
      const since = new Date(nowMs - 3_600_000).toISOString();
      const res = (await ctx.db.execute(sql`SELECT count(*)::int AS total, count(*) FILTER (WHERE version = 0)::int AS rule_based
        FROM job_specs WHERE created_at >= ${since}::timestamptz`)) as unknown as { rows?: Array<{ total: number; rule_based: number }> } & Array<{ total: number; rule_based: number }>;
      const row = (res.rows ?? res)[0] ?? { total: 0, rule_based: 0 };
      total = row.total;
      ruleBased = row.rule_based;
      if (ctx.config.production) aiCache = { at: nowMs, total, ruleBased };
    }
    const down = total >= MIN_RECENT_SPECS && ruleBased / total >= RULE_BASED_SHARE_DOWN;
    const opsToken = process.env.OPS_TOKEN?.trim();
    const showDetails = !opsToken || safeEqual(c.req.header("x-ops-token") ?? "", opsToken);
    return c.json(
      showDetails
        ? { ok: !down, configured: true, recentSpecs: total, ruleBased, time: ctx.now().toISOString() }
        : { ok: !down, configured: true, time: ctx.now().toISOString() },
      down ? 503 : 200
    );
  });
  // For an uptime monitor: is the worker alive and reading job boards? A dead worker cannot say so itself. Public, so it
  // says yes or no only, and however many callers there are, the database gets one query at a time, at most every 30 seconds.
  let workerCache: { at: number; ok: boolean } | null = null;
  let workerCheck: Promise<boolean> | null = null;
  r.get("/worker", async (c) => {
    enforce(ctx.limiter, `health-worker:${clientIp(c, ctx.config)}`, 30, 60_000, "Too many health checks. Try again in a minute.");
    const now = ctx.now();
    if (!ctx.config.production || !workerCache || now.getTime() - workerCache.at >= HEALTH_CACHE_MS) {
      workerCheck ??= Promise.race([
        collectionStalled(ctx.db, now).then((stalled) => !stalled, () => false),
        new Promise<boolean>((resolve) => { setTimeout(() => resolve(false), WORKER_CHECK_TIMEOUT_MS).unref(); }),
      ]).then((ok) => {
        workerCache = { at: ctx.now().getTime(), ok };
        workerCheck = null;
        return ok;
      });
      const ok = await workerCheck;
      return c.json({ ok }, ok ? 200 : 503);
    }
    return c.json({ ok: workerCache.ok }, workerCache.ok ? 200 : 503);
  });
  return r;
}
