/**
 * Real-batch apply fill-rate and step-drop-off report (P2).
 * Reads `applications`, `jobs`, and `run_events` only — writes nothing and prints no PII (no emails, names, answers,
 * or full URLs). Works on both Postgres and PGlite.
 */
import { sql, type Db } from "@norinote/db";

export type ApplyHealthOptions = {
  /** Window in days (0 = all time). Default 30. */
  days?: number;
  /** Optional ATS filter (e.g. ["greenhouse"]). Empty = all systems. */
  ats?: readonly string[];
  /** Number of recent applications to include in the tail table. Default 20. */
  recentLimit?: number;
};

export type ApplyFunnelRow = {
  atsType: string;
  total: number;
  prepared: number;
  closedBeforeRun: number;
  formRead: number;
  applyStarted: number;
  filled: number;
  validationRetried: number;
  submitClicked: number;
  submitted: number;
  confirmed: number;
  /** filled / applyStarted (null when applyStarted = 0). */
  fillRate: number | null;
  /** submitted / submitClicked (null when submitClicked = 0). */
  submitRate: number | null;
  /** confirmed / submitted (null when submitted = 0). */
  confirmRate: number | null;
};

export type StatusRow = {
  atsType: string;
  status: string;
  count: number;
};

export type DropOffRow = {
  atsType: string;
  status: string;
  reason: string;
  count: number;
};

export type EventSignalRow = {
  atsType: string;
  step: string;
  level: string;
  events: number;
  applications: number;
};

export type TimingRow = {
  atsType: string;
  metric: string;
  samples: number;
  p50Ms: number;
  p90Ms: number;
};

export type RecentAppRow = {
  id: string;
  atsType: string;
  status: string;
  attempts: number;
  pendingQuestions: number;
  filledFields: number;
  submitted: boolean;
  confirmed: boolean;
  day: string;
  reason: string;
};

export type ApplyHealthReport = {
  generatedAt: string;
  days: number;
  ats: string[];
  funnel: ApplyFunnelRow[];
  statuses: StatusRow[];
  dropOffs: DropOffRow[];
  signals: EventSignalRow[];
  timings: TimingRow[];
  recent: RecentAppRow[];
};

const rowsOf = async <T extends Record<string, unknown>>(db: Db, q: ReturnType<typeof sql>): Promise<T[]> => {
  const res = (await db.execute(q)) as unknown as { rows?: T[] } & T[];
  return res.rows ?? res;
};

export function rate(num: number, den: number): number | null {
  return den > 0 ? Math.round((num / den) * 1000) / 1000 : null;
}

export function percentile(sorted: readonly number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return Math.round(sorted[idx]!);
}

/** Collapse variable counts or URLs in application error messages so identical drop-off causes group together. */
export function normalizeReason(error: string | null | undefined, status: string): string {
  const raw = (error ?? "").trim();
  if (!raw) return status === "submitted" ? "(submitted)" : `(no error, status=${status})`;
  return raw
    .replace(/https?:\/\/\S+/g, "<url>")
    .replace(/\b\d+\s+question\(s\)|\b\d+\s+questions?\b/gi, "N question(s)")
    .replace(/\b\d+\s+required\s+questions?\b/gi, "N required question(s)")
    .replace(/\s+/g, " ")
    .slice(0, 90);
}

const SIGNAL_STEPS = [
  "still_open", "prepare_form_warn", "field_error", "field_pending", "validation", "validation_error",
  "captcha", "verification", "code_missing", "needs_user", "unsupported_form", "submit_unconfirmed", "apply_retry", "error",
];

type RawApp = {
  id: string;
  ats_type: string;
  status: string;
  attempts: number;
  error: string | null;
  prepared: boolean;
  submitted: boolean;
  confirmed: boolean;
  pending_q: number;
  day: string;
};

type RawEvent = {
  application_id: string;
  ats_type: string;
  step: string;
  level: string;
  data: Record<string, unknown> | null;
};

export async function buildApplyHealthReport(db: Db, opts: ApplyHealthOptions = {}): Promise<ApplyHealthReport> {
  const days = opts.days ?? 30;
  const ats = (opts.ats ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean);
  const recentLimit = opts.recentLimit ?? 20;

  const since = days > 0 ? new Date(Date.now() - days * 86_400_000).toISOString() : null;
  const whereTime = since ? sql`a.created_at >= ${since}::timestamptz` : sql`true`;
  const whereAts = ats.length ? sql`j.ats_type = ANY(string_to_array(${ats.join(",")}, ','))` : sql`true`;

  const apps = await rowsOf<RawApp>(db, sql`
    SELECT a.id::text AS id, j.ats_type, a.status, a.attempts::int AS attempts, a.error,
      a.prepared_at IS NOT NULL AS prepared,
      a.submitted_at IS NOT NULL AS submitted,
      a.confirmed_at IS NOT NULL AS confirmed,
      jsonb_array_length(coalesce(a.pending_questions, '[]'::jsonb))::int AS pending_q,
      to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day
    FROM applications a
    JOIN jobs j ON j.id = a.job_id
    WHERE ${whereTime} AND ${whereAts}
    ORDER BY a.created_at DESC
  `);

  const events = apps.length
    ? await rowsOf<RawEvent>(db, sql`
        SELECT e.application_id::text AS application_id, j.ats_type, e.step, e.level, e.data
        FROM run_events e
        JOIN applications a ON a.id = e.application_id
        JOIN jobs j ON j.id = a.job_id
        WHERE ${whereTime} AND ${whereAts}
      `)
    : [];

  const eventsByApp = new Map<string, RawEvent[]>();
  for (const ev of events) {
    const list = eventsByApp.get(ev.application_id);
    if (list) list.push(ev);
    else eventsByApp.set(ev.application_id, [ev]);
  }

  // ---- Funnel & statuses -------------------------------------------------------------------------------------------
  const funnelMap = new Map<string, ApplyFunnelRow>();
  const ensureFunnel = (atsType: string): ApplyFunnelRow => {
    let row = funnelMap.get(atsType);
    if (!row) {
      row = {
        atsType, total: 0, prepared: 0, closedBeforeRun: 0, formRead: 0, applyStarted: 0, filled: 0,
        validationRetried: 0, submitClicked: 0, submitted: 0, confirmed: 0,
        fillRate: null, submitRate: null, confirmRate: null,
      };
      funnelMap.set(atsType, row);
    }
    return row;
  };

  const statusCounts = new Map<string, StatusRow>();
  const dropOffCounts = new Map<string, DropOffRow>();
  const filledCountByApp = new Map<string, number>();

  for (const app of apps) {
    const f = ensureFunnel(app.ats_type);
    const evs = eventsByApp.get(app.id) ?? [];
    const steps = new Set(evs.map((e) => e.step));
    const filledFields = evs.filter((e) => e.step === "field_filled").length;
    filledCountByApp.set(app.id, filledFields);

    f.total++;
    if (app.prepared || steps.has("status:prepared")) f.prepared++;
    if (evs.some((e) => e.step === "still_open" && e.data?.state === "closed")) f.closedBeforeRun++;
    if (steps.has("prepare_form") || steps.has("discovered")) f.formRead++;
    if (steps.has("apply_start") || steps.has("status:applying") || app.attempts > 0) f.applyStarted++;
    if (steps.has("timing") || steps.has("workday_ready") || steps.has("submit") || steps.has("submitted") || app.submitted) f.filled++;
    if (steps.has("validation")) f.validationRetried++;
    if (steps.has("submit") || steps.has("submitted") || app.submitted) f.submitClicked++;
    if (app.submitted || app.status === "submitted" || steps.has("submitted")) f.submitted++;
    if (app.confirmed) f.confirmed++;

    const sk = `${app.ats_type}|${app.status}`;
    const sr = statusCounts.get(sk);
    if (sr) sr.count++;
    else statusCounts.set(sk, { atsType: app.ats_type, status: app.status, count: 1 });

    if (app.status !== "submitted") {
      const reason = normalizeReason(app.error, app.status);
      const dk = `${app.ats_type}|${app.status}|${reason}`;
      const dr = dropOffCounts.get(dk);
      if (dr) dr.count++;
      else dropOffCounts.set(dk, { atsType: app.ats_type, status: app.status, reason, count: 1 });
    }
  }

  const funnel = [...funnelMap.values()]
    .map((f) => ({
      ...f,
      fillRate: rate(f.filled, f.applyStarted),
      submitRate: rate(f.submitted, f.submitClicked),
      confirmRate: rate(f.confirmed, f.submitted),
    }))
    .sort((a, b) => b.total - a.total);

  const statuses = [...statusCounts.values()].sort((a, b) => a.atsType.localeCompare(b.atsType) || b.count - a.count);
  const dropOffs = [...dropOffCounts.values()]
    .sort((a, b) => b.count - a.count || a.atsType.localeCompare(b.atsType) || a.status.localeCompare(b.status) || a.reason.localeCompare(b.reason))
    .slice(0, 25);

  // ---- Event signals -----------------------------------------------------------------------------------------------
  const signalSet = new Set(SIGNAL_STEPS);
  const sigMap = new Map<string, { atsType: string; step: string; level: string; events: number; apps: Set<string> }>();
  for (const ev of events) {
    if (!signalSet.has(ev.step)) continue;
    const key = `${ev.ats_type}|${ev.step}|${ev.level}`;
    let entry = sigMap.get(key);
    if (!entry) {
      entry = { atsType: ev.ats_type, step: ev.step, level: ev.level, events: 0, apps: new Set() };
      sigMap.set(key, entry);
    }
    entry.events++;
    entry.apps.add(ev.application_id);
  }
  const signals: EventSignalRow[] = [...sigMap.values()]
    .map((s) => ({ atsType: s.atsType, step: s.step, level: s.level, events: s.events, applications: s.apps.size }))
    .sort((a, b) => b.applications - a.applications || b.events - a.events);

  // ---- Step timings ------------------------------------------------------------------------------------------------
  const timingBuckets = new Map<string, number[]>();
  const pushTiming = (atsType: string, metric: string, val: unknown) => {
    if (typeof val !== "number" || !Number.isFinite(val) || val < 0) return;
    const k = `${atsType}|${metric}`;
    const arr = timingBuckets.get(k);
    if (arr) arr.push(val);
    else timingBuckets.set(k, [val]);
  };
  for (const ev of events) {
    const d = ev.data;
    if (!d) continue;
    if (ev.step === "prepare_form" && typeof d.timings === "object" && d.timings !== null) {
      const t = d.timings as Record<string, unknown>;
      pushTiming(ev.ats_type, "prepare.schemaMs", t.schemaMs);
      pushTiming(ev.ats_type, "prepare.planMs", t.planMs);
      pushTiming(ev.ats_type, "prepare.totalMs", t.totalMs);
    } else if (ev.step === "timing") {
      pushTiming(ev.ats_type, "fill.readyMs", d.readyMs);
      pushTiming(ev.ats_type, "fill.navigateMs", d.navigateMs);
    } else if (ev.step === "submitted") {
      pushTiming(ev.ats_type, "submit.submitMs", d.submitMs);
    }
  }
  const timings: TimingRow[] = [...timingBuckets.entries()]
    .map(([k, vals]) => {
      const [atsType, metric] = k.split("|");
      const sorted = [...vals].sort((a, b) => a - b);
      return { atsType: atsType!, metric: metric!, samples: sorted.length, p50Ms: percentile(sorted, 0.5), p90Ms: percentile(sorted, 0.9) };
    })
    .sort((a, b) => a.atsType.localeCompare(b.atsType) || a.metric.localeCompare(b.metric));

  // ---- Recent tail -------------------------------------------------------------------------------------------------
  const recent: RecentAppRow[] = apps.slice(0, recentLimit).map((a) => ({
    id: a.id.slice(0, 8),
    atsType: a.ats_type,
    status: a.status,
    attempts: a.attempts,
    pendingQuestions: a.pending_q,
    filledFields: filledCountByApp.get(a.id) ?? 0,
    submitted: a.submitted,
    confirmed: a.confirmed,
    day: a.day,
    reason: a.status === "submitted" ? "" : normalizeReason(a.error, a.status),
  }));

  return { generatedAt: new Date().toISOString(), days, ats, funnel, statuses, dropOffs, signals, timings, recent };
}
