import { Hono, type Context } from "hono";
import { aiConfigured } from "@norinote/ai";
import { sql } from "@norinote/db";
import { MISSED_REASONS, type MissedJobsSummary, type MissedReason } from "@norinote/ingest";
import { safeEqual } from "@norinote/telegram";
import { authenticate } from "../auth/session.js";
import { HttpError, intParam } from "../http.js";
import type { ApiMetricsSnapshot } from "../metrics.js";
import { DEFERRED_STEPS } from "../profile-model.js";
import { clientIp, enforce } from "../security.js";
import type { AppEnv, Ctx } from "../types.js";

const rowsOf = <T>(res: unknown): T[] => {
  if (Array.isArray(res)) return res as T[];
  if (res && typeof res === "object" && "rows" in res) {
    const rows = (res as { rows?: unknown }).rows;
    if (Array.isArray(rows)) return rows as T[];
  }
  return [];
};

const isoOrNull = (v: string | Date | null | undefined): string | null =>
  v instanceof Date ? v.toISOString() : v ? String(v) : null;

export type OpsServiceStatus = "operational" | "degraded" | "down" | "off";

export type OpsService = {
  id: string;
  name: string;
  category: "core" | "ai" | "messaging" | "storage" | "data";
  status: OpsServiceStatus;
  latencyMs: number | null;
  detail: string;
};

export type OpsOverview = {
  generatedAt: string;
  windowDays: number;
  services: OpsService[];
  users: {
    total: number;
    verified: number;
    verifiedPct: number;
    onboarded: number;
    new24h: number;
    new7d: number;
    active7d: number;
    telegramLinked: number;
  };
  onboarding: {
    steps: Array<{
      step: string;
      label: string;
      reached: number;
      currentHere: number;
      pctOfTotal: number;
    }>;
  };
  outcomes: {
    submittedTotal: number;
    confirmedTotal: number;
    confirmationRatePct: number;
    replies: number;
    interviews: number;
    rejections: number;
    offers: number;
    interviewRatePer100: number;
    inboxByKind7d: Array<{ kind: string; count: number }>;
  };
  engagement: {
    shortlistReviewed7d: number;
    shortlistApplied7d: number;
    shortlistSkipped7d: number;
    applyRatePct: number;
    topSkipReasons: Array<{ reason: string; count: number }>;
    bookmarks7d: number;
    chatMessages7d: number;
    chatUndos7d: number;
    chatUndoRatePct: number;
    tailoredResumes7d: number;
    graphSources: { done: number; failed: number; pending: number };
  };
  applications: {
    total: number;
    last24h: number;
    fillSuccessRate7d: number | null;
    statusCounts: Record<string, number>;
    byAts: Array<{
      ats: string;
      total: number;
      submitted: number;
      failed: number;
      needsUser: number;
      successRate: number | null;
    }>;
  };
  applyHealth: {
    p50DurationSec: number | null;
    p95DurationSec: number | null;
    stuckCount: number;
    activeLocks: number;
    stuckRuns: Array<{
      id: string;
      status: string;
      atsType: string;
      companyName: string;
      jobTitle: string;
      stuckMinutes: number;
    }>;
    pauseReasons7d: Array<{ reason: string; count: number }>;
  };
  inventory: {
    openUsJobs: number;
    newJobs24h: number;
    activeCompanies: number;
    failingCompanies: number;
    missingDescPct7d: number;
    specsTotal1h: number;
    specsRuleBased1h: number;
    inboundMessages24h: number;
    lastInboundAt: string | null;
    topFailingBoards: Array<{
      name: string;
      atsType: string;
      errorStreak: number;
      lastError: string;
    }>;
  };
  /** The last missed-jobs check that worked, and the error of a later one that did not. Null before the first. */
  missedJobs: {
    ranAt: string | null;
    error: string | null;
    fileUpdatedAt: string | null;
    days: number;
    jobs: number;
    foundPct: number;
    supportedPct: number | null;
    reasons: Array<{ label: string; jobs: number }>;
    systems: Array<{ system: string; jobs: number; sampled: number; foundPct: number | null; mainReason: string | null }>;
    companies: Array<{ name: string; system: string; reason: string }>;
  } | null;
  telegramOutbox: {
    sent7d: number;
    pending: number;
    failed7d: number;
    skipped7d: number;
    deliveryRatePct: number | null;
    recentFailures: Array<{
      id: string;
      kind: string;
      error: string;
      attempts: number;
      createdAt: string;
    }>;
  };
  ai: {
    configured: boolean;
    tokens24h: number;
    tokens7d: number;
    promptTokens7d: number;
    completionTokens7d: number;
    cachedTokens7d: number;
    cacheHitRatePct: number;
    calls7d: number;
    usd24h: number;
    usd7d: number;
    projectedMonthlyUsd: number;
    costPerSubmittedApp: number | null;
    byModel: Array<{
      model: string;
      calls: number;
      promptTokens: number;
      completionTokens: number;
      cachedTokens: number;
      tokens: number;
      usd: number;
    }>;
    dailyBreakdown: Array<{
      date: string;
      calls: number;
      promptTokens: number;
      completionTokens: number;
      cachedTokens: number;
      tokens: number;
      usd: number;
      models: Array<{
        model: string;
        calls: number;
        promptTokens: number;
        completionTokens: number;
        cachedTokens: number;
        tokens: number;
        usd: number;
      }>;
    }>;
  };
  dailySeries: Array<{
    date: string;
    submitted: number;
    failed: number;
    needsUser: number;
    signups: number;
    tokens: number;
    usd: number;
  }>;
  recentErrors: Array<{
    id: string;
    atsType: string;
    companyName: string;
    jobTitle: string;
    error: string;
    updatedAt: string;
  }>;
  apiTelemetry: ApiMetricsSnapshot;
  workerFreshness: Array<{
    id: string;
    label: string;
    lastAt: string | null;
    staleAfterMin: number;
    status: "fresh" | "stale" | "idle";
  }>;
  security: {
    production: boolean;
    trustProxy: boolean;
    allowRealSubmit: boolean;
    opsTokenConfigured: boolean;
    inboundSecretConfigured: boolean;
    resendConfigured: boolean;
    telegramConfigured: boolean;
    s3Configured: boolean;
  };
};

async function requireOperator(ctx: Ctx, c: Context<AppEnv>): Promise<void> {
  const opsToken = process.env.OPS_TOKEN?.trim();
  const givenToken = c.req.header("x-ops-token")?.trim() ?? "";
  if (opsToken && givenToken && safeEqual(givenToken, opsToken)) return;

  const user = await authenticate(ctx, c);
  const admins = (process.env.OPS_ADMIN_IDS ?? "").split(",").map((s) => s.trim());
  if (!admins.includes(user.id)) throw new HttpError(403, "Operator access required");
  if (!user.emailVerifiedAt) throw new HttpError(403, "Confirm your email first, then reload this page or use an operator token.");
}

const STEP_LABELS: Record<string, string> = {
  resume: "1. Resume Upload",
  contact: "2. Contact Info",
  preferences: "3. Job Preferences",
  done: "Completed",
};

type MissedRow = { ran_at: string | Date; summary: MissedJobsSummary | null; error: string | null };

/** `rows`: the newest check, and the newest one that worked. */
function missedJobsView(rows: MissedRow[]): OpsOverview["missedJobs"] {
  if (!rows.length) return null;
  const good = rows.find((r) => r.summary);
  const s = good?.summary;
  const label = (reason: string) => MISSED_REASONS[reason as MissedReason] ?? reason;
  return {
    ranAt: good ? new Date(good.ran_at).toISOString() : null,
    error: rows.find((r) => !r.summary && (!good || new Date(r.ran_at) > new Date(good.ran_at)))?.error ?? null,
    fileUpdatedAt: s?.fileUpdatedAt ?? null, days: s?.days ?? 7, jobs: s?.jobs ?? 0, foundPct: s?.foundPct ?? 0, supportedPct: s?.supportedPct ?? null,
    reasons: Object.entries(s?.reasons ?? {}).sort((a, b) => b[1] - a[1]).map(([reason, jobs]) => ({ label: label(reason), jobs })),
    systems: (s?.systems ?? []).slice(0, 12).map((x) => {
      const main = Object.entries(x.reasons).sort((a, b) => b[1] - a[1])[0];
      return { system: x.system, jobs: x.jobs, sampled: x.sampled, foundPct: x.sampled ? Math.round((x.found / x.sampled) * 100) : null, mainReason: main ? label(main[0]) : null };
    }),
    companies: (s?.companies ?? []).slice(0, 10).map((x) => ({ name: x.name, system: x.system, reason: label(x.reason) })),
  };
}

export function opsRoutes(ctx: Ctx): Hono<AppEnv> {
  const r = new Hono<AppEnv>();

  r.get("/overview", async (c) => {
    enforce(ctx.limiter, `ops:${clientIp(c, ctx.config)}`, 60, 60_000, "Too many operator requests");
    await requireOperator(ctx, c);

    const days = intParam(c.req.query("days"), 14, 7, 30);
    const now = ctx.now();
    const nowIso = now.toISOString();
    const since15m = new Date(now.getTime() - 15 * 60_000).toISOString();
    const since1h = new Date(now.getTime() - 3_600_000).toISOString();
    const since24h = new Date(now.getTime() - 86_400_000).toISOString();
    const since7d = new Date(now.getTime() - 7 * 86_400_000).toISOString();
    const sinceWindow = new Date(now.getTime() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
    const dayToday = nowIso.slice(0, 10);
    const day7d = since7d.slice(0, 10);

    const dbT0 = Date.now();
    await ctx.db.execute(sql`SELECT 1`);
    const dbLatencyMs = Date.now() - dbT0;

    const [
      userStatsRes,
      onboardingStepRes,
      tgLinkedRes,
      appStatusRes,
      app24hRes,
      atsRes,
      invJobsRes,
      invCompRes,
      failingBoardsRes,
      specs1hRes,
      inboxRes,
      inboxKindRes,
      sysLlmRes,
      userLlmRes,
      dailyAppsRes,
      dailyUsersRes,
      dailyLlmRes,
      recentErrRes,
      outcomesRes,
      confirmedAppsRes,
      shortlistRes,
      skipReasonRes,
      engagementCountsRes,
      graphSourcesRes,
      applyDurRes,
      stuckRunsRes,
      activeLocksRes,
      pauseReasonsRes,
      tgOutboxRes,
      tgFailRes,
      freshnessRes,
      missedRes,
    ] = await Promise.all([
      ctx.db.execute(sql`
        SELECT
          count(*)::int AS total,
          count(*) FILTER (WHERE email_verified_at IS NOT NULL)::int AS verified,
          count(*) FILTER (WHERE created_at >= ${since24h}::timestamptz)::int AS new_24h,
          count(*) FILTER (WHERE created_at >= ${since7d}::timestamptz)::int AS new_7d,
          (SELECT count(*)::int FROM profiles WHERE preferences->'onboarding'->>'completedAt' IS NOT NULL) AS onboarded,
          (SELECT count(DISTINCT user_id)::int FROM auth.sessions WHERE updated_at >= ${since7d}::timestamptz) AS active_7d
        FROM users
      `),
      ctx.db.execute(sql`
        SELECT
          COALESCE(preferences->'onboarding'->>'step', 'resume') AS step,
          count(*)::int AS c
        FROM profiles
        GROUP BY 1
      `),
      ctx.db.execute(sql`SELECT count(*)::int AS c FROM channels WHERE kind = 'telegram'`),
      ctx.db.execute(sql`SELECT status, count(*)::int AS c FROM applications GROUP BY status`),
      ctx.db.execute(sql`SELECT count(*)::int AS c FROM applications WHERE created_at >= ${since24h}::timestamptz`),
      ctx.db.execute(sql`
        SELECT
          COALESCE(j.ats_type, 'other') AS ats,
          count(*)::int AS total,
          count(*) FILTER (WHERE a.status = 'submitted')::int AS submitted,
          count(*) FILTER (WHERE a.status = 'failed')::int AS failed,
          count(*) FILTER (WHERE a.status IN ('needs_user', 'ready_to_finish', 'awaiting_code'))::int AS needs_user
        FROM applications a
        INNER JOIN jobs j ON j.id = a.job_id
        WHERE a.created_at >= ${since7d}::timestamptz
        GROUP BY COALESCE(j.ats_type, 'other')
        ORDER BY count(*) DESC
      `),
      ctx.db.execute(sql`
        SELECT
          count(*) FILTER (WHERE closed_at IS NULL AND us = true)::int AS open_us,
          count(*) FILTER (WHERE first_seen_at >= ${since24h}::timestamptz)::int AS new_24h,
          count(*) FILTER (WHERE closed_at IS NULL AND us = true AND first_seen_at >= ${since7d}::timestamptz)::int AS fresh_7d,
          count(*) FILTER (WHERE closed_at IS NULL AND us = true AND first_seen_at >= ${since7d}::timestamptz AND description_text = '')::int AS missing_desc_7d
        FROM jobs
      `),
      ctx.db.execute(sql`
        SELECT
          count(*) FILTER (WHERE status = 'active' AND blocked = false)::int AS active,
          count(*) FILTER (WHERE error_streak >= 3)::int AS failing
        FROM companies
      `),
      ctx.db.execute(sql`
        SELECT name, ats_type, error_streak, COALESCE(status_reason, 'Repeated poll failure') AS last_error
        FROM companies
        WHERE error_streak >= 3
        ORDER BY error_streak DESC, name ASC
        LIMIT 6
      `),
      ctx.db.execute(sql`
        SELECT
          count(*)::int AS total,
          count(*) FILTER (WHERE version = 0)::int AS rule_based
        FROM job_specs WHERE created_at >= ${since1h}::timestamptz
      `),
      ctx.db.execute(sql`
        SELECT
          count(*) FILTER (WHERE received_at >= ${since24h}::timestamptz)::int AS count_24h,
          max(received_at) AS last_at
        FROM inbox_messages
      `),
      ctx.db.execute(sql`
        SELECT kind, count(*)::int AS c
        FROM inbox_messages
        WHERE received_at >= ${since7d}::timestamptz
        GROUP BY kind
        ORDER BY count(*) DESC
      `),
      ctx.db.execute(sql`
        SELECT
          model,
          COALESCE(sum(calls), 0)::int AS calls,
          COALESCE(sum(prompt_tokens), 0)::bigint AS prompt_tokens,
          COALESCE(sum(completion_tokens), 0)::bigint AS completion_tokens,
          COALESCE(sum(cached_tokens), 0)::bigint AS cached_tokens,
          COALESCE(sum(prompt_tokens + completion_tokens), 0)::bigint AS tokens,
          COALESCE(sum(cost_micros), 0)::bigint AS cost_micros,
          COALESCE(sum(prompt_tokens + completion_tokens) FILTER (WHERE day = ${dayToday}::date), 0)::bigint AS tokens_24h,
          COALESCE(sum(cost_micros) FILTER (WHERE day = ${dayToday}::date), 0)::bigint AS cost_24h
        FROM system_llm_usage
        WHERE day >= ${day7d}::date
        GROUP BY model
      `),
      ctx.db.execute(sql`
        SELECT
          COALESCE(sum(calls), 0)::int AS calls,
          COALESCE(sum(prompt_tokens), 0)::bigint AS prompt_tokens,
          COALESCE(sum(completion_tokens), 0)::bigint AS completion_tokens,
          COALESCE(sum(prompt_tokens + completion_tokens), 0)::bigint AS tokens,
          COALESCE(sum(cost_micros), 0)::bigint AS cost_micros,
          COALESCE(sum(prompt_tokens + completion_tokens) FILTER (WHERE day = ${dayToday}::date), 0)::bigint AS tokens_24h,
          COALESCE(sum(cost_micros) FILTER (WHERE day = ${dayToday}::date), 0)::bigint AS cost_24h
        FROM llm_usage
        WHERE day >= ${day7d}::date
      `),
      ctx.db.execute(sql`
        SELECT
          to_char(date_trunc('day', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
          count(*) FILTER (WHERE status = 'submitted')::int AS submitted,
          count(*) FILTER (WHERE status = 'failed')::int AS failed,
          count(*) FILTER (WHERE status IN ('needs_user', 'ready_to_finish', 'awaiting_code'))::int AS needs_user
        FROM applications
        WHERE created_at >= ${sinceWindow}::date
        GROUP BY 1
      `),
      ctx.db.execute(sql`
        SELECT
          to_char(date_trunc('day', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
          count(*)::int AS signups
        FROM users
        WHERE created_at >= ${sinceWindow}::date
        GROUP BY 1
      `),
      ctx.db.execute(sql`
        SELECT
          to_char(day, 'YYYY-MM-DD') AS day,
          model,
          COALESCE(sum(calls), 0)::int AS calls,
          COALESCE(sum(prompt_tokens), 0)::bigint AS prompt_tokens,
          COALESCE(sum(completion_tokens), 0)::bigint AS completion_tokens,
          COALESCE(sum(cached_tokens), 0)::bigint AS cached_tokens,
          COALESCE(sum(prompt_tokens + completion_tokens), 0)::bigint AS tokens,
          COALESCE(sum(cost_micros), 0)::bigint AS cost_micros
        FROM (
          SELECT day, model, calls, prompt_tokens::bigint, completion_tokens::bigint, cached_tokens::bigint, cost_micros::bigint
          FROM system_llm_usage WHERE day >= ${sinceWindow}::date
          UNION ALL
          SELECT day, 'user-sessions (tailor/chat/graph)' AS model, calls, prompt_tokens::bigint, completion_tokens::bigint, 0::bigint AS cached_tokens, cost_micros::bigint
          FROM llm_usage WHERE day >= ${sinceWindow}::date
        ) t
        GROUP BY day, model
      `),
      ctx.db.execute(sql`
        SELECT
          a.id,
          COALESCE(j.ats_type, 'other') AS ats_type,
          c.name AS company_name,
          j.title AS job_title,
          COALESCE(a.error, 'Unknown apply error') AS error,
          a.updated_at
        FROM applications a
        INNER JOIN jobs j ON j.id = a.job_id
        INNER JOIN companies c ON c.id = j.company_id
        WHERE a.status = 'failed'
        ORDER BY a.updated_at DESC
        LIMIT 12
      `),
      ctx.db.execute(sql`
        SELECT kind, count(*)::int AS c
        FROM outcomes
        WHERE deleted_at IS NULL
        GROUP BY kind
      `),
      ctx.db.execute(sql`
        SELECT
          count(*) FILTER (WHERE status = 'submitted')::int AS submitted,
          count(*) FILTER (WHERE status = 'submitted' AND confirmed_at IS NOT NULL)::int AS confirmed
        FROM applications
      `),
      ctx.db.execute(sql`
        SELECT
          count(*) FILTER (WHERE status = 'applied')::int AS applied,
          count(*) FILTER (WHERE status = 'dismissed')::int AS dismissed
        FROM shortlist
        WHERE created_at >= ${since7d}::timestamptz OR dismissed_at >= ${since7d}::timestamptz
      `),
      ctx.db.execute(sql`
        SELECT skip_reason AS reason, count(*)::int AS c
        FROM shortlist
        WHERE skip_reason IS NOT NULL AND (dismissed_at >= ${since7d}::timestamptz OR created_at >= ${since7d}::timestamptz)
        GROUP BY skip_reason
        ORDER BY count(*) DESC
        LIMIT 5
      `),
      ctx.db.execute(sql`
        SELECT
          (SELECT count(*)::int FROM job_bookmarks WHERE created_at >= ${since7d}::timestamptz) AS bookmarks_7d,
          (SELECT count(*)::int FROM nori_chat_messages WHERE role = 'user' AND created_at >= ${since7d}::timestamptz) AS chat_7d,
          (SELECT count(*)::int FROM nori_chat_undo WHERE undone_at IS NOT NULL AND created_at >= ${since7d}::timestamptz) AS undos_7d,
          (SELECT count(*)::int FROM nori_chat_undo WHERE created_at >= ${since7d}::timestamptz) AS actions_7d,
          (SELECT count(*)::int FROM resumes WHERE created_at >= ${since7d}::timestamptz) AS resumes_7d
      `),
      ctx.db.execute(sql`
        SELECT
          count(*) FILTER (WHERE status = 'done')::int AS done,
          count(*) FILTER (WHERE status = 'failed')::int AS failed,
          count(*) FILTER (WHERE status IN ('pending', 'reading'))::int AS pending
        FROM graph_sources
      `),
      ctx.db.execute(sql`
        SELECT
          percentile_cont(0.50) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (submitted_at - COALESCE(approved_at, created_at)))) AS p50,
          percentile_cont(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (submitted_at - COALESCE(approved_at, created_at)))) AS p95
        FROM applications
        WHERE status = 'submitted'
          AND submitted_at IS NOT NULL
          AND submitted_at >= ${since7d}::timestamptz
          AND submitted_at >= COALESCE(approved_at, created_at)
      `),
      ctx.db.execute(sql`
        SELECT
          a.id,
          a.status,
          COALESCE(j.ats_type, 'other') AS ats_type,
          c.name AS company_name,
          j.title AS job_title,
          GREATEST(1, FLOOR(EXTRACT(EPOCH FROM (${nowIso}::timestamptz - a.updated_at)) / 60))::int AS stuck_min
        FROM applications a
        INNER JOIN jobs j ON j.id = a.job_id
        INNER JOIN companies c ON c.id = j.company_id
        WHERE a.status IN ('applying', 'preparing', 'awaiting_code')
          AND a.updated_at < ${since15m}::timestamptz
        ORDER BY a.updated_at ASC
        LIMIT 8
      `),
      ctx.db.execute(sql`
        SELECT count(*)::int AS c
        FROM apply_locks
        WHERE held_until > ${nowIso}::timestamptz OR free_at > ${nowIso}::timestamptz
      `),
      ctx.db.execute(sql`
        SELECT
          COALESCE(data->>'kind', data->>'reason', 'manual_handoff') AS reason,
          count(*)::int AS c
        FROM outcome_events
        WHERE kind = 'captcha_needs_you' AND at >= ${since7d}::timestamptz
        GROUP BY 1
        ORDER BY count(*) DESC
        LIMIT 6
      `),
      ctx.db.execute(sql`
        SELECT
          count(*) FILTER (WHERE status = 'sent' AND created_at >= ${since7d}::timestamptz)::int AS sent_7d,
          count(*) FILTER (WHERE status = 'pending')::int AS pending,
          count(*) FILTER (WHERE status = 'failed' AND created_at >= ${since7d}::timestamptz)::int AS failed_7d,
          count(*) FILTER (WHERE status = 'skipped' AND created_at >= ${since7d}::timestamptz)::int AS skipped_7d
        FROM channel_messages
      `),
      ctx.db.execute(sql`
        SELECT id, kind, COALESCE(error, 'Telegram send failed') AS error, attempts, created_at
        FROM channel_messages
        WHERE status = 'failed'
        ORDER BY created_at DESC
        LIMIT 5
      `),
      ctx.db.execute(sql`
        SELECT
          (SELECT max(first_seen_at) FROM jobs) AS last_job_scraped,
          (SELECT max(created_at) FROM job_specs) AS last_spec_extracted,
          (SELECT max(ts) FROM run_events) AS last_apply_event,
          (SELECT max(sent_at) FROM channel_messages WHERE status = 'sent') AS last_tg_sent,
          (SELECT max(received_at) FROM inbox_messages) AS last_inbound
      `),
      ctx.db.execute(sql`
        (SELECT ran_at, summary, error FROM missed_job_checks ORDER BY ran_at DESC, id DESC LIMIT 1)
        UNION ALL
        (SELECT ran_at, summary, error FROM missed_job_checks WHERE summary IS NOT NULL ORDER BY ran_at DESC, id DESC LIMIT 1)
      `),
    ]);

    const u = rowsOf<{ total: number; verified: number; new_24h: number; new_7d: number; onboarded: number; active_7d: number }>(userStatsRes)[0] ?? {
      total: 0, verified: 0, new_24h: 0, new_7d: 0, onboarded: 0, active_7d: 0,
    };
    const tgLinked = rowsOf<{ c: number }>(tgLinkedRes)[0]?.c ?? 0;

    // Older progress values resume at search, not three extra funnel stages.
    const stepOrder = ["resume", "contact", "preferences", "done"] as const;
    const rawStepCounts = new Map<string, number>();
    let profilesTotal = 0;
    for (const row of rowsOf<{ step: string; c: number }>(onboardingStepRes)) {
      const step = DEFERRED_STEPS.some((s) => s === row.step) ? "preferences" : row.step;
      const key = stepOrder.find((s) => s === step) ?? "resume";
      rawStepCounts.set(key, (rawStepCounts.get(key) ?? 0) + row.c);
      profilesTotal += row.c;
    }
    const usersWithoutProfile = Math.max(0, u.total - profilesTotal);
    rawStepCounts.set("resume", (rawStepCounts.get("resume") ?? 0) + usersWithoutProfile);
    const totalForSteps = Math.max(u.total, 1);
    const onboardingSteps = stepOrder.map((step, idx) => {
      let reached = 0;
      for (let j = idx; j < stepOrder.length; j++) {
        reached += rawStepCounts.get(stepOrder[j] ?? "") ?? 0;
      }
      return {
        step,
        label: STEP_LABELS[step] ?? step,
        reached,
        currentHere: rawStepCounts.get(step) ?? 0,
        pctOfTotal: Math.round((reached / totalForSteps) * 100),
      };
    });

    const statusCounts: Record<string, number> = {};
    let totalApps = 0;
    for (const r of rowsOf<{ status: string; c: number }>(appStatusRes)) {
      statusCounts[r.status] = r.c;
      totalApps += r.c;
    }
    const last24hApps = rowsOf<{ c: number }>(app24hRes)[0]?.c ?? 0;

    const byAts = rowsOf<{ ats: string; total: number; submitted: number; failed: number; needs_user: number }>(atsRes).map((row) => {
      const terminal = row.submitted + row.failed;
      return {
        ats: row.ats,
        total: row.total,
        submitted: row.submitted,
        failed: row.failed,
        needsUser: row.needs_user,
        successRate: terminal > 0 ? Math.round((row.submitted / terminal) * 100) : null,
      };
    });
    const sub7d = byAts.reduce((s, r) => s + r.submitted, 0);
    const fail7d = byAts.reduce((s, r) => s + r.failed, 0);
    const fillSuccessRate7d = sub7d + fail7d > 0 ? Math.round((sub7d / (sub7d + fail7d)) * 100) : null;

    const invJ = rowsOf<{ open_us: number; new_24h: number; fresh_7d: number; missing_desc_7d: number }>(invJobsRes)[0] ?? {
      open_us: 0, new_24h: 0, fresh_7d: 0, missing_desc_7d: 0,
    };
    const missingDescPct7d = invJ.fresh_7d > 0 ? Number(((invJ.missing_desc_7d / invJ.fresh_7d) * 100).toFixed(1)) : 0;
    const invC = rowsOf<{ active: number; failing: number }>(invCompRes)[0] ?? { active: 0, failing: 0 };
    const topFailingBoards = rowsOf<{ name: string; ats_type: string; error_streak: number; last_error: string }>(failingBoardsRes).map((b) => ({
      name: b.name,
      atsType: b.ats_type,
      errorStreak: b.error_streak,
      lastError: b.last_error.slice(0, 140),
    }));
    const sp1h = rowsOf<{ total: number; rule_based: number }>(specs1hRes)[0] ?? { total: 0, rule_based: 0 };
    const inb = rowsOf<{ count_24h: number; last_at: string | Date | null }>(inboxRes)[0] ?? { count_24h: 0, last_at: null };
    const inboxByKind7d = rowsOf<{ kind: string; c: number }>(inboxKindRes).map((x) => ({ kind: x.kind, count: x.c }));

    // Outcomes
    const outMap = new Map(rowsOf<{ kind: string; c: number }>(outcomesRes).map((x) => [x.kind, x.c]));
    const conf = rowsOf<{ submitted: number; confirmed: number }>(confirmedAppsRes)[0] ?? { submitted: 0, confirmed: 0 };
    const replies = outMap.get("reply") ?? 0;
    const interviews = outMap.get("interview") ?? 0;
    const rejections = outMap.get("rejection") ?? 0;
    const offers = outMap.get("offer") ?? 0;

    // Engagement
    const sl = rowsOf<{ applied: number; dismissed: number }>(shortlistRes)[0] ?? { applied: 0, dismissed: 0 };
    const slReviewed = sl.applied + sl.dismissed;
    const eng = rowsOf<{ bookmarks_7d: number; chat_7d: number; undos_7d: number; actions_7d: number; resumes_7d: number }>(engagementCountsRes)[0] ?? {
      bookmarks_7d: 0, chat_7d: 0, undos_7d: 0, actions_7d: 0, resumes_7d: 0,
    };
    const gs = rowsOf<{ done: number; failed: number; pending: number }>(graphSourcesRes)[0] ?? { done: 0, failed: 0, pending: 0 };

    // Apply health
    const dur = rowsOf<{ p50: number | null; p95: number | null }>(applyDurRes)[0] ?? { p50: null, p95: null };
    const stuckRuns = rowsOf<{ id: string; status: string; ats_type: string; company_name: string; job_title: string; stuck_min: number }>(stuckRunsRes).map((s) => ({
      id: s.id,
      status: s.status,
      atsType: s.ats_type,
      companyName: s.company_name,
      jobTitle: s.job_title,
      stuckMinutes: s.stuck_min,
    }));
    const activeLocks = rowsOf<{ c: number }>(activeLocksRes)[0]?.c ?? 0;
    const pauseReasons7d = rowsOf<{ reason: string; c: number }>(pauseReasonsRes).map((r) => ({ reason: r.reason, count: r.c }));

    // Telegram outbox
    const tgo = rowsOf<{ sent_7d: number; pending: number; failed_7d: number; skipped_7d: number }>(tgOutboxRes)[0] ?? {
      sent_7d: 0, pending: 0, failed_7d: 0, skipped_7d: 0,
    };
    const tgAttempted = tgo.sent_7d + tgo.failed_7d;
    const tgRecentFailures = rowsOf<{ id: string; kind: string; error: string; attempts: number; created_at: string | Date }>(tgFailRes).map((f) => ({
      id: f.id,
      kind: f.kind,
      error: f.error.slice(0, 140),
      attempts: f.attempts,
      createdAt: isoOrNull(f.created_at) ?? nowIso,
    }));

    // AI Spend & Tokens
    const sysRows = rowsOf<{
      model: string;
      calls: number;
      prompt_tokens: string | number;
      completion_tokens: string | number;
      cached_tokens: string | number;
      tokens: string | number;
      cost_micros: string | number;
      tokens_24h: string | number;
      cost_24h: string | number;
    }>(sysLlmRes);
    const usrRow = rowsOf<{
      calls: number;
      prompt_tokens: string | number;
      completion_tokens: string | number;
      tokens: string | number;
      cost_micros: string | number;
      tokens_24h: string | number;
      cost_24h: string | number;
    }>(userLlmRes)[0];

    const byModel: OpsOverview["ai"]["byModel"] = sysRows.map((m) => ({
      model: m.model,
      calls: Number(m.calls),
      promptTokens: Number(m.prompt_tokens),
      completionTokens: Number(m.completion_tokens),
      cachedTokens: Number(m.cached_tokens),
      tokens: Number(m.tokens),
      usd: Number((Number(m.cost_micros) / 1_000_000).toFixed(4)),
    }));
    if (usrRow && Number(usrRow.tokens) > 0) {
      byModel.push({
        model: "user-sessions (tailor/chat/graph)",
        calls: Number(usrRow.calls),
        promptTokens: Number(usrRow.prompt_tokens),
        completionTokens: Number(usrRow.completion_tokens),
        cachedTokens: 0,
        tokens: Number(usrRow.tokens),
        usd: Number((Number(usrRow.cost_micros) / 1_000_000).toFixed(4)),
      });
    }
    byModel.sort((a, b) => b.usd - a.usd || b.tokens - a.tokens);

    const tokens7d = byModel.reduce((s, m) => s + m.tokens, 0);
    const promptTokens7d = byModel.reduce((s, m) => s + m.promptTokens, 0);
    const completionTokens7d = byModel.reduce((s, m) => s + m.completionTokens, 0);
    const cachedTokens7d = byModel.reduce((s, m) => s + m.cachedTokens, 0);
    const cacheHitRatePct = promptTokens7d > 0 ? Number(((cachedTokens7d / promptTokens7d) * 100).toFixed(1)) : 0;
    const calls7d = byModel.reduce((s, m) => s + m.calls, 0);
    const usd7d = Number(byModel.reduce((s, m) => s + m.usd, 0).toFixed(4));
    const projectedMonthlyUsd = Number(((usd7d / 7) * 30).toFixed(2));
    const costPerSubmittedApp = sub7d > 0 ? Number((usd7d / sub7d).toFixed(4)) : null;
    const tokens24h = sysRows.reduce((s, m) => s + Number(m.tokens_24h), 0) + Number(usrRow?.tokens_24h ?? 0);
    const usd24h = Number(
      ((sysRows.reduce((s, m) => s + Number(m.cost_24h), 0) + Number(usrRow?.cost_24h ?? 0)) / 1_000_000).toFixed(4)
    );

    const appMap = new Map(rowsOf<{ day: string; submitted: number; failed: number; needs_user: number }>(dailyAppsRes).map((x) => [x.day, x]));
    const usrMap = new Map(rowsOf<{ day: string; signups: number }>(dailyUsersRes).map((x) => [x.day, x.signups]));
    type DailyLlmModelRow = {
      day: string;
      model: string;
      calls: number;
      prompt_tokens: string | number;
      completion_tokens: string | number;
      cached_tokens: string | number;
      tokens: string | number;
      cost_micros: string | number;
    };
    const llmDayModels = new Map<string, OpsOverview["ai"]["dailyBreakdown"][number]["models"]>();
    for (const row of rowsOf<DailyLlmModelRow>(dailyLlmRes)) {
      const list = llmDayModels.get(row.day) ?? [];
      list.push({
        model: row.model,
        calls: Number(row.calls),
        promptTokens: Number(row.prompt_tokens),
        completionTokens: Number(row.completion_tokens),
        cachedTokens: Number(row.cached_tokens),
        tokens: Number(row.tokens),
        usd: Number((Number(row.cost_micros) / 1_000_000).toFixed(4)),
      });
      llmDayModels.set(row.day, list);
    }

    const dailySeries: OpsOverview["dailySeries"] = [];
    const dailyBreakdown: OpsOverview["ai"]["dailyBreakdown"] = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86_400_000).toISOString().slice(0, 10);
      const a = appMap.get(d);
      const models = (llmDayModels.get(d) ?? []).sort((x, y) => y.usd - x.usd || y.tokens - x.tokens);
      const dayCalls = models.reduce((s, m) => s + m.calls, 0);
      const dayPrompt = models.reduce((s, m) => s + m.promptTokens, 0);
      const dayCompletion = models.reduce((s, m) => s + m.completionTokens, 0);
      const dayCached = models.reduce((s, m) => s + m.cachedTokens, 0);
      const dayTokens = models.reduce((s, m) => s + m.tokens, 0);
      const dayUsd = Number(models.reduce((s, m) => s + m.usd, 0).toFixed(4));
      dailySeries.push({
        date: d,
        submitted: a?.submitted ?? 0,
        failed: a?.failed ?? 0,
        needsUser: a?.needs_user ?? 0,
        signups: usrMap.get(d) ?? 0,
        tokens: dayTokens,
        usd: dayUsd,
      });
      dailyBreakdown.push({
        date: d,
        calls: dayCalls,
        promptTokens: dayPrompt,
        completionTokens: dayCompletion,
        cachedTokens: dayCached,
        tokens: dayTokens,
        usd: dayUsd,
        models,
      });
    }

    // Worker freshness derived from real DB heartbeats
    const fr = rowsOf<{
      last_job_scraped: string | Date | null;
      last_spec_extracted: string | Date | null;
      last_apply_event: string | Date | null;
      last_tg_sent: string | Date | null;
      last_inbound: string | Date | null;
    }>(freshnessRes)[0];

    const checkFresh = (id: string, label: string, raw: string | Date | null | undefined, staleAfterMin: number) => {
      const lastAt = isoOrNull(raw);
      if (!lastAt) return { id, label, lastAt: null, staleAfterMin, status: "idle" as const };
      const ageMin = (now.getTime() - Date.parse(lastAt)) / 60_000;
      return { id, label, lastAt, staleAfterMin, status: ageMin <= staleAfterMin ? ("fresh" as const) : ("stale" as const) };
    };

    const workerFreshness: OpsOverview["workerFreshness"] = [
      checkFresh("scraper", "Job Board Scraper", fr?.last_job_scraped, 180),
      checkFresh("specs", "Spec Extractor (understand.job)", fr?.last_spec_extracted, 180),
      checkFresh("apply", "Playwright Apply Runner", fr?.last_apply_event, 60),
      checkFresh("telegram", "Telegram Outbox Sender", fr?.last_tg_sent, 180),
      checkFresh("inbound", "Inbound Mail Classifier", fr?.last_inbound, 360),
    ];

    const aiIsConfigured = aiConfigured();
    const aiDown = sp1h.total >= 5 && sp1h.rule_based / sp1h.total >= 0.8;
    const resendOk = Boolean(ctx.config.resendApiKey && ctx.config.mailFrom);
    const inboundOk = Boolean(ctx.config.inboundEmailDomain && ctx.config.inboundWebhookSecret);
    const tgOk = Boolean(ctx.config.telegramBotToken && ctx.config.sessionSecret);
    const s3Ok = ctx.files !== null;
    const brandfetchOk = Boolean(ctx.config.brandfetchClientId);
    const queuedApps = (statusCounts.queued ?? 0) + (statusCounts.preparing ?? 0) + (statusCounts.applying ?? 0);

    const services: OpsService[] = [
      { id: "postgres", name: "PostgreSQL + pgvector", category: "core", status: "operational", latencyMs: dbLatencyMs, detail: `${dbLatencyMs}ms ping · ${invJ.open_us} open US jobs` },
      {
        id: "openai",
        name: "OpenAI Models",
        category: "ai",
        status: !aiIsConfigured ? "off" : aiDown ? "down" : sp1h.rule_based > 0 ? "degraded" : "operational",
        latencyMs: null,
        detail: !aiIsConfigured ? "OPENAI_API_KEY unset" : aiDown ? `${sp1h.rule_based}/${sp1h.total} rule-based fallback` : `$${usd24h.toFixed(2)} today · ${sp1h.total} specs/1h`,
      },
      {
        id: "playwright",
        name: "Playwright Apply Pool",
        category: "core",
        status: stuckRuns.length > 0 || (fillSuccessRate7d !== null && fillSuccessRate7d < 70) ? "degraded" : "operational",
        latencyMs: null,
        detail: `${queuedApps} active · ${stuckRuns.length > 0 ? `${stuckRuns.length} stuck` : fillSuccessRate7d !== null ? `${fillSuccessRate7d}% 7d fill rate` : "idle"}`,
      },
      { id: "resend", name: "Resend Email", category: "messaging", status: resendOk ? "operational" : "off", latencyMs: null, detail: resendOk ? "Reply forwarding active" : "RESEND_API_KEY unset" },
      {
        id: "inbound",
        name: "Cloudflare Inbound",
        category: "messaging",
        status: inboundOk ? "operational" : "off",
        latencyMs: null,
        detail: inboundOk ? `${inb.count_24h} msgs / 24h` : "Inbound secret/domain unset",
      },
      {
        id: "telegram",
        name: "Telegram Bot",
        category: "messaging",
        status: !tgOk ? "off" : tgo.failed_7d > 5 ? "degraded" : "operational",
        latencyMs: null,
        detail: tgOk ? `@${ctx.config.telegramBotUsername ?? "bot"} · ${tgLinked} linked` : "TELEGRAM_BOT_TOKEN unset",
      },
      { id: "s3", name: "S3 Artifact Storage", category: "storage", status: s3Ok ? "operational" : "off", latencyMs: null, detail: s3Ok ? "PDFs & receipts synced" : "Local disk only" },
      { id: "brandfetch", name: "Brandfetch Logos", category: "data", status: brandfetchOk ? "operational" : "off", latencyMs: null, detail: brandfetchOk ? "CDN enabled" : "Letter tiles fallback" },
    ];

    const recentErrors = rowsOf<{ id: string; ats_type: string; company_name: string; job_title: string; error: string; updated_at: string | Date }>(recentErrRes).map((e) => ({
      id: e.id,
      atsType: e.ats_type,
      companyName: e.company_name,
      jobTitle: e.job_title,
      error: e.error.slice(0, 220),
      updatedAt: isoOrNull(e.updated_at) ?? nowIso,
    }));

    const payload: OpsOverview = {
      generatedAt: nowIso,
      windowDays: days,
      services,
      users: {
        total: u.total,
        verified: u.verified,
        verifiedPct: u.total > 0 ? Math.round((u.verified / u.total) * 100) : 0,
        onboarded: u.onboarded,
        new24h: u.new_24h,
        new7d: u.new_7d,
        active7d: u.active_7d,
        telegramLinked: tgLinked,
      },
      onboarding: { steps: onboardingSteps },
      outcomes: {
        submittedTotal: conf.submitted,
        confirmedTotal: conf.confirmed,
        confirmationRatePct: conf.submitted > 0 ? Number(((conf.confirmed / conf.submitted) * 100).toFixed(1)) : 0,
        replies,
        interviews,
        rejections,
        offers,
        interviewRatePer100: conf.submitted > 0 ? Number(((interviews / conf.submitted) * 100).toFixed(2)) : 0,
        inboxByKind7d,
      },
      engagement: {
        shortlistReviewed7d: slReviewed,
        shortlistApplied7d: sl.applied,
        shortlistSkipped7d: sl.dismissed,
        applyRatePct: slReviewed > 0 ? Number(((sl.applied / slReviewed) * 100).toFixed(1)) : 0,
        topSkipReasons: rowsOf<{ reason: string; c: number }>(skipReasonRes).map((r) => ({ reason: r.reason, count: r.c })),
        bookmarks7d: eng.bookmarks_7d,
        chatMessages7d: eng.chat_7d,
        chatUndos7d: eng.undos_7d,
        chatUndoRatePct: eng.actions_7d > 0 ? Number(((eng.undos_7d / eng.actions_7d) * 100).toFixed(1)) : 0,
        tailoredResumes7d: eng.resumes_7d,
        graphSources: gs,
      },
      applications: {
        total: totalApps,
        last24h: last24hApps,
        fillSuccessRate7d,
        statusCounts,
        byAts,
      },
      applyHealth: {
        p50DurationSec: dur.p50 !== null ? Math.round(Number(dur.p50)) : null,
        p95DurationSec: dur.p95 !== null ? Math.round(Number(dur.p95)) : null,
        stuckCount: stuckRuns.length,
        activeLocks,
        stuckRuns,
        pauseReasons7d,
      },
      inventory: {
        openUsJobs: invJ.open_us,
        newJobs24h: invJ.new_24h,
        activeCompanies: invC.active,
        failingCompanies: invC.failing,
        missingDescPct7d,
        specsTotal1h: sp1h.total,
        specsRuleBased1h: sp1h.rule_based,
        inboundMessages24h: inb.count_24h,
        lastInboundAt: isoOrNull(inb.last_at),
        topFailingBoards,
      },
      missedJobs: missedJobsView(rowsOf(missedRes)),
      telegramOutbox: {
        sent7d: tgo.sent_7d,
        pending: tgo.pending,
        failed7d: tgo.failed_7d,
        skipped7d: tgo.skipped_7d,
        deliveryRatePct: tgAttempted > 0 ? Number(((tgo.sent_7d / tgAttempted) * 100).toFixed(1)) : null,
        recentFailures: tgRecentFailures,
      },
      ai: {
        configured: aiIsConfigured,
        tokens24h,
        tokens7d,
        promptTokens7d,
        completionTokens7d,
        cachedTokens7d,
        cacheHitRatePct,
        calls7d,
        usd24h,
        usd7d,
        projectedMonthlyUsd,
        costPerSubmittedApp,
        byModel,
        dailyBreakdown,
      },
      dailySeries,
      recentErrors,
      apiTelemetry: ctx.metrics.snapshot(now.getTime()),
      workerFreshness,
      security: {
        production: ctx.config.production,
        trustProxy: ctx.config.trustProxy,
        allowRealSubmit: ctx.config.allowRealSubmit,
        opsTokenConfigured: Boolean(process.env.OPS_TOKEN?.trim()),
        inboundSecretConfigured: Boolean(ctx.config.inboundWebhookSecret),
        resendConfigured: resendOk,
        telegramConfigured: tgOk,
        s3Configured: s3Ok,
      },
    };

    return c.json(payload);
  });

  return r;
}
