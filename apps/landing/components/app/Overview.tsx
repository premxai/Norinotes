"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { FormError } from "@/components/auth/fields";
import { api, type Application, type AppStatus, type JobListItem } from "@/lib/api";
import { usePolling } from "@/lib/use-polling";
import { useJobFeed } from "@/lib/use-job-feed";
import { usePanel } from "./AppShell";
import { CompanyLogo } from "./CompanyLogo";
import {
  ArrowRightIcon,
  BriefcaseIcon,
  ChartIcon,
  CheckIcon,
  LayersIcon,
  MapPinIcon,
  SparklesIcon,
} from "./Icons";
import { statusLabel, waitsOnYou } from "./LivePanel";
import { StatusChip, type ChipTone } from "./v2/StatusChip";

const WAITING: AppStatus[] = ["prepared", "needs_user", "ready_to_finish"];
const MOVING: AppStatus[] = ["queued", "preparing", "applying", "awaiting_code"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function ago(iso: string | null) {
  if (!iso) return null;
  const h = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 3_600_000));
  if (h < 1) return "just now";
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

function greeting(now: Date) {
  const h = now.getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

function payLabel(job: JobListItem["job"]) {
  const pay = job.pay;
  if (!pay || (pay.min === null && pay.max === null)) return null;
  const sym = pay.currency === "USD" ? "$" : pay.currency === "EUR" ? "€" : pay.currency === "GBP" ? "£" : `${pay.currency} `;
  const fmt = (n: number) => (pay.period === "year" && n >= 1000 ? `${sym}${Math.round(n / 1000)}k` : `${sym}${n.toLocaleString()}`);
  if (pay.min !== null && pay.max !== null) return `${fmt(pay.min)} – ${fmt(pay.max)}`;
  return pay.min !== null ? `From ${fmt(pay.min)}` : `Up to ${fmt(pay.max!)}`;
}

function appTone(a: Application): { tone: ChipTone; busy: boolean } {
  if (a.status === "failed") return { tone: a.error === "Cancelled by you" ? "neutral" : "bad", busy: false };
  if (a.status === "submitted") return { tone: "done", busy: false };
  if (a.status === "needs_user" || a.status === "ready_to_finish") return { tone: "needs", busy: false };
  if (a.status === "prepared" || a.status === "awaiting_code") return { tone: "waiting", busy: false };
  return { tone: "working", busy: true };
}

function toLocalDate(d: string) {
  const [y = 2026, m = 1, day = 1] = d.split("-").map(Number);
  return new Date(y, m - 1, day);
}

// ---- GitHub-style Apply Activity Heatmap (Linear Overview) ----------------------------------------------------------

const HEAT_LEVELS = ["var(--color-line)", "#BFDBFE", "#93C5FD", "#60A5FA", "#2563EB"] as const;

function heatColor(sent: number, peak: number) {
  if (sent <= 0 || peak <= 0) return HEAT_LEVELS[0];
  const t = sent / peak;
  if (t < 0.25) return HEAT_LEVELS[1];
  if (t < 0.5) return HEAT_LEVELS[2];
  if (t < 0.75) return HEAT_LEVELS[3];
  return HEAT_LEVELS[4];
}

/** Build Mon→Sun columns for the last `weekCount` weeks (GitHub contribution graph). */
function buildHeatWeeks(days: { date: string; sent: number }[], weekCount = 41) {
  const byDate = new Map(days.map((d) => [d.date, d.sent]));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  // End on this week's Sunday so columns align Mon–Sun
  const end = new Date(today);
  const day = end.getDay(); // 0 Sun … 6 Sat
  const toSunday = day === 0 ? 0 : 7 - day;
  end.setDate(end.getDate() + toSunday);

  const start = new Date(end);
  start.setDate(start.getDate() - (weekCount * 7 - 1)); // Monday of first week

  // Pad from Monday
  while (start.getDay() !== 1) start.setDate(start.getDate() - 1);

  const weeks: { date: string; sent: number }[][] = [];
  const cursor = new Date(start);
  for (let w = 0; w < weekCount; w++) {
    const col: { date: string; sent: number }[] = [];
    for (let d = 0; d < 7; d++) {
      const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}-${String(cursor.getDate()).padStart(2, "0")}`;
      col.push({ date: key, sent: byDate.get(key) ?? 0 });
      cursor.setDate(cursor.getDate() + 1);
    }
    weeks.push(col);
  }
  return weeks;
}

function VelocityChart({ days }: { days: { date: string; sent: number }[] }) {
  const [hover, setHover] = useState<{ date: string; sent: number } | null>(null);
  const weeks = useMemo(() => buildHeatWeeks(days, 41), [days]);
  const peak = useMemo(() => Math.max(1, ...weeks.flat().map((d) => d.sent)), [weeks]);
  const total = useMemo(() => weeks.flat().reduce((s, d) => s + d.sent, 0), [weeks]);

  const tip = hover
    ? (() => {
        const dt = toLocalDate(hover.date);
        return `${hover.sent} sent · ${WEEKDAYS[dt.getDay()]} ${MONTHS[dt.getMonth()]} ${dt.getDate()}`;
      })()
    : `${total} applications · last 41 weeks`;

  return (
    <section className="flex flex-col rounded-[10px] border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold text-ink">Apply activity</h2>
        <p className="text-[12px] text-ink-2">{tip}</p>
      </div>

      <div className="mt-4 flex items-start gap-2">
        <div className="flex h-[102px] w-[22px] flex-none flex-col justify-between py-px text-[10px] leading-3 text-ink-2">
          <span>Mon</span>
          <span>Wed</span>
          <span>Fri</span>
        </div>
        <div className="flex min-w-0 flex-1 gap-[3px] overflow-x-auto">
          {weeks.map((col, wi) => (
            <div key={wi} className="flex flex-none flex-col gap-[3px]">
              {col.map((cell) => (
                <button
                  key={cell.date}
                  type="button"
                  title={`${cell.date}: ${cell.sent} sent`}
                  onMouseEnter={() => setHover(cell)}
                  onMouseLeave={() => setHover(null)}
                  className="size-3 rounded-[2px] transition-transform hover:scale-125"
                  style={{ background: heatColor(cell.sent, peak) }}
                />
              ))}
            </div>
          ))}
        </div>
      </div>

      <div className="mt-3 flex items-center justify-end gap-1.5 text-[10px] text-ink-2">
        <span>Less</span>
        {HEAT_LEVELS.map((c) => (
          <span key={c} className="inline-block size-[11px] rounded-[2px]" style={{ background: c }} />
        ))}
        <span>More</span>
      </div>
    </section>
  );
}

// ---- Simple Conversion Funnel (Linear Overview) ---------------------------------------------------------------------

function PipelineFunnel({
  total,
  submitted,
  replied,
  interviews,
  offers,
}: {
  total: number;
  submitted: number;
  replied: number;
  interviews: number;
  offers: number;
}) {
  const applied = Math.max(total, submitted);
  const base = Math.max(1, applied);
  const stages = [
    { id: "applied", label: "Applied", count: applied, color: "#2563EB", href: "/applications" },
    { id: "submitted", label: "Submitted", count: submitted, color: "#3B82F6", href: "/applications?show=applied" },
    { id: "replied", label: "Replied", count: replied, color: "#38BDF8", href: "/inbox" },
    { id: "interview", label: "Interview", count: interviews, color: "#059669", href: "/tracker" },
    { id: "offer", label: "Offer", count: offers, color: "#BFDBFE", href: "/tracker" },
  ];

  return (
    <section className="flex flex-col rounded-[10px] border border-line bg-surface p-4">
      <h2 className="text-[15px] font-semibold text-ink">Conversion funnel</h2>

      <div className="mt-4 flex flex-1 flex-col justify-center gap-3">
        {stages.map((st) => {
          const widthPct =
            st.count <= 0 ? 2 : Math.max(6, Math.round((st.count / base) * 100));
          return (
            <Link key={st.id} href={st.href} className="flex items-center gap-3 no-underline">
              <span className="w-[72px] flex-none text-[12px] text-ink-2">{st.label}</span>
              <div className="flex min-w-0 flex-1 items-center">
                <div className="h-[18px] rounded-[4px]" style={{ width: `${widthPct}%`, background: st.color }} />
              </div>
              <span className="w-6 flex-none text-right font-mono text-[12px] font-semibold text-ink tabular-nums">
                {st.count}
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

// ---- First-Run Getting Started Checklist ---------------------------------------------------------------------------

const CHECKLIST_DISMISSED_KEY = "norinote-overview-checklist-dismissed";

function GettingStartedChecklist({
  hasResume,
  emailVerified,
  userEmail,
  telegramConfigured,
  telegramLinked,
  botUsername,
  hasApplied,
}: {
  hasResume: boolean;
  emailVerified: boolean;
  userEmail: string | null;
  telegramConfigured: boolean;
  telegramLinked: boolean;
  botUsername: string;
  hasApplied: boolean;
}) {
  const [dismissed, setDismissed] = useState(false);
  const [resent, setResent] = useState<string | null>(null);

  useEffect(() => {
    try {
      if (localStorage.getItem(CHECKLIST_DISMISSED_KEY) === "1") setDismissed(true);
    } catch {
      // ignore storage errors
    }
  }, []);

  const items = [
    {
      id: "resume",
      done: hasResume,
      title: "Resume & career graph ready",
      desc: hasResume ? "Nori uses your verified graph to tailor every resume." : "Upload your resume so Nori can score jobs and tailor applications.",
      href: "/graph",
      cta: hasResume ? "View graph" : "Add resume",
    },
    {
      id: "email",
      done: emailVerified,
      title: emailVerified ? "Email address confirmed" : "Confirm your email address",
      desc: emailVerified ? "Ready to submit applications on your behalf." : `Check ${userEmail ?? "your inbox"} to unlock live submissions.`,
      href: null as string | null,
      cta: null as string | null,
    },
    ...(telegramConfigured
      ? [
          {
            id: "telegram",
            done: telegramLinked,
            title: telegramLinked ? `Telegram connected (@${botUsername})` : `Connect Telegram (@${botUsername})`,
            desc: telegramLinked ? "Daily shortlists and custom question alerts are active." : "Approve matches and answer form questions in one tap.",
            href: "/settings/connections",
            cta: telegramLinked ? "Manage" : "Connect",
          },
        ]
      : []),
    {
      id: "first-app",
      done: hasApplied,
      title: "Approve your first tailored application",
      desc: hasApplied ? "Your pipeline is live and tracking employer replies." : "Pick a high-fit match below or browse open US roles.",
      href: "/jobs",
      cta: "Browse matches",
    },
  ];

  const completed = items.filter((i) => i.done).length;
  if (dismissed || completed === items.length) return null;

  function dismiss() {
    setDismissed(true);
    try {
      localStorage.setItem(CHECKLIST_DISMISSED_KEY, "1");
    } catch {
      // ignore
    }
  }

  const next = items.find((i) => !i.done) ?? null;
  const pct = Math.round((completed / Math.max(1, items.length)) * 100);

  return (
    <section
      aria-label="Getting started checklist"
      className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-line bg-surface px-4 py-2.5"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-[13px] font-semibold text-ink">Getting started</h2>
          <span className="font-mono text-[12px] font-medium text-ink-2 tabular-nums">
            {completed} of {items.length}
          </span>
        </div>
        <div className="h-1.5 w-[140px] max-w-full overflow-hidden rounded-full bg-tint">
          <div className="h-full rounded-full bg-info transition-all duration-300" style={{ width: `${pct}%` }} />
        </div>
        {next && (
          <p className="min-w-0 truncate text-[12px] text-ink-2">
            {next.id === "telegram" ? `Connect Telegram (@${botUsername})` : next.title}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2">
        {next?.id === "email" && (
          <button
            type="button"
            onClick={async () => {
              const r = await api.resendVerification();
              setResent(r.ok ? "Sent" : "Retry");
            }}
            className="rounded-[6px] border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-ink hover:bg-tint"
          >
            {resent ?? "Resend"}
          </button>
        )}
        {next?.href && next.cta && (
          <Link
            href={next.href}
            className="rounded-[6px] border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-ink no-underline hover:bg-tint"
          >
            {next.cta}
          </Link>
        )}
        <button
          type="button"
          onClick={dismiss}
          className="text-[12px] font-medium text-ink-2 transition-colors hover:text-ink"
        >
          Dismiss
        </button>
      </div>
    </section>
  );
}

// ---- Main Home / Overview Page --------------------------------------------------------------------------------------

export function Overview() {
  const router = useRouter();
  const { open, panel, setNeedsYou } = usePanel();

  const me = usePolling("me", api.me, 300_000);
  const status = usePolling("agent-status", api.agentStatus, 30_000);
  const best = useJobFeed("best", 10);
  const apps = usePolling("applications", api.applications, (rows) =>
    rows?.some((r) => MOVING.includes(r.application.status)) ? 4000 : 30_000
  );
  const needs = usePolling("needs-you", api.needsYou, 30_000);
  const summary = usePolling("outcomes-summary", api.summary, 120_000);
  const telegram = usePolling("overview-telegram", api.telegram, 300_000);
  const graph = usePolling("overview-graph", api.graph, 300_000);
  const tz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC";
  const activity = usePolling(`overview-activity-90-${tz}`, () => api.activity(90, tz), 300_000);

  const [busyJob, setBusyJob] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [inlineDraft, setInlineDraft] = useState<Record<string, string>>({});
  const [resolvedIds, setResolvedIds] = useState<Set<string>>(new Set());

  const refreshApps = apps.refresh;
  useEffect(() => {
    void refreshApps();
  }, [panel, refreshApps]);

  const byJob = useMemo(() => {
    const map = new Map<string, Application>();
    for (const r of apps.data ?? []) if (!map.has(r.application.jobId)) map.set(r.application.jobId, r.application);
    return map;
  }, [apps.data]);

  const anyWaiting = (apps.data ?? []).some((r) => WAITING.includes(r.application.status) && waitsOnYou(r.application));
  useEffect(() => setNeedsYou(anyWaiting), [anyWaiting, setNeedsYou]);

  const firstName = (me.data?.profile.fullName ?? me.data?.user.name ?? "").trim().split(/\s+/)[0] || "";
  const usedToday = status.data?.usedToday ?? 0;
  const dailyCap = status.data?.dailyCap ?? 20;
  const needsList = (needs.data?.items ?? []).filter((n) => !resolvedIds.has(n.applicationId));
  const overall = summary.data?.overall;

  const cards = useMemo(() => {
    const sent = (r: JobListItem) => byJob.get(r.job.id)?.status === "submitted" || r.applicationStatus === "submitted";
    return [...(best.data ?? [])].sort((a, b) => Number(sent(a)) - Number(sent(b))).slice(0, 4);
  }, [best.data, byJob]);

  async function applyJob(jobId: string) {
    setFailure(null);
    setBusyJob(jobId);
    const r = await api.apply(jobId);
    setBusyJob(null);
    if (!r.ok) return setFailure(r.error);
    void apps.refresh();
    open({ kind: "apps", ids: [r.data.id], index: 0 });
  }

  async function quickAnswer(appId: string) {
    const val = (inlineDraft[appId] ?? "").trim();
    if (!val) return;
    const detail = await api.application(appId);
    const q = detail.ok ? detail.data.application.pendingQuestions[0] : null;
    await api.answer(appId, { [q?.id ?? "answer"]: val });
    setResolvedIds((prev) => new Set(prev).add(appId));
    void apps.refresh();
    void needs.refresh();
  }

  async function quickFinish(appId: string) {
    const r = await api.finish([appId]);
    if (r.ok) {
      setResolvedIds((prev) => new Set(prev).add(appId));
      open({ kind: "apps", ids: r.data.applicationIds, index: 0 });
    }
  }

  return (
    <main id="main" className="mx-auto flex w-full max-w-[1280px] flex-col gap-5 px-4 py-5 tablet:px-6 laptop:px-8 laptop:py-6">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] leading-[1.2] font-semibold tracking-[-0.02em] text-ink">
            {greeting(new Date())}{firstName ? `, ${firstName}` : ""}
          </h1>
          <p className="mt-1 text-[13px] text-ink-2">
            Your daily search command center · live pipeline, velocity, and Nori&rsquo;s top picks.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/jobs"
            className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-line bg-surface px-3 text-[13px] font-medium text-ink no-underline transition-colors hover:bg-tint"
          >
            <BriefcaseIcon size={14} className="text-ink-2" />
            Browse jobs
          </Link>
          <Link
            href="/nori"
            className="inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-accent px-3 text-[13px] font-medium text-on-accent no-underline transition-colors hover:bg-accent-hover"
          >
            <SparklesIcon size={14} />
            Auto-Apply
          </Link>
        </div>
      </div>

      {failure && <FormError>{failure}</FormError>}

      {/* Dismissible First-Run Getting Started Checklist (auto-hides once all items are complete) */}
      {me.data && (
        <GettingStartedChecklist
          hasResume={Boolean(me.data.profile.rawResumeText) || (graph.data?.nodes.length ?? 0) > 0}
          emailVerified={Boolean(me.data.user.emailVerifiedAt)}
          userEmail={me.data.user.email}
          telegramConfigured={Boolean(telegram.data?.configured)}
          telegramLinked={Boolean(telegram.data?.linked)}
          botUsername={telegram.data?.botUsername ?? "Nori_Note_bot"}
          hasApplied={(apps.data?.length ?? 0) > 0 || (overall?.applications ?? 0) > 0}
        />
      )}

      {/* 4-Card KPI Strip */}
      <div className="grid grid-cols-2 gap-3 laptop:grid-cols-4">
        <div className="flex flex-col justify-between rounded-[10px] border border-line bg-surface p-3.5">
          <div className="flex items-center justify-between text-[12px] font-medium text-ink-2">
            <span>Sent today</span>
            <SparklesIcon size={14} className="text-info" />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 font-mono tabular-nums">
            <span className="text-[22px] font-semibold tracking-[-0.02em] text-ink">{usedToday}</span>
            <span className="text-[13px] text-ink-2">/ {dailyCap} cap</span>
          </div>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-tint">
            <div
              className="h-full rounded-full bg-info transition-all"
              style={{ width: `${Math.min(100, Math.round((usedToday / Math.max(1, dailyCap)) * 100))}%` }}
            />
          </div>
        </div>

        <Link
          href="/nori"
          className="flex flex-col justify-between rounded-[10px] border border-line bg-surface p-3.5 no-underline transition-colors hover:border-line-strong"
        >
          <div className="flex items-center justify-between text-[12px] font-medium text-ink-2">
            <span>Needs your input</span>
            <LayersIcon size={14} className={needsList.length > 0 ? "text-needs" : "text-info"} />
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
            <span className={`text-[22px] font-semibold tracking-[-0.02em] ${needsList.length > 0 ? "text-needs" : "text-ink"}`}>
              {needsList.length}
            </span>
            <span className="text-[12px] text-ink-2">{needsList.length === 0 ? "all clear" : "paused items"}</span>
          </div>
          <p className="mt-2 text-[12px] text-ink-2">
            {needsList.length > 0 ? "Quick answers & captcha finish" : "Autopilot running unblocked"}
          </p>
        </Link>

        <Link
          href="/tracker"
          className="flex flex-col justify-between rounded-[10px] border border-line bg-surface p-3.5 no-underline transition-colors hover:border-line-strong"
        >
          <div className="flex items-center justify-between text-[12px] font-medium text-ink-2">
            <span>Interviews & replies</span>
            <ChartIcon size={14} className="text-info" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-[22px] font-semibold tracking-[-0.02em] text-ink">{overall?.responses ?? 0}</span>
            <span className="rounded-full bg-info-tint px-1.5 py-0.5 text-[12px] font-medium text-info">
              {overall?.interviews ?? 0} interviews
            </span>
          </div>
          <p className="mt-2 text-[12px] text-ink-2">
            {overall?.offers ? `${overall.offers} offer active` : "Tracked via Private Inbox"}
          </p>
        </Link>

        <Link
          href="/tracker"
          className="flex flex-col justify-between rounded-[10px] border border-line bg-surface p-3.5 no-underline transition-colors hover:border-line-strong"
        >
          <div className="flex items-center justify-between text-[12px] font-medium text-ink-2">
            <span>Response rate</span>
            <CheckIcon size={14} className="text-info" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-[22px] font-semibold tracking-[-0.02em] text-ink">
              {overall?.responseRate != null ? `${Math.round(overall.responseRate * 100)}%` : "—"}
            </span>
            <span className="text-[12px] text-ink-2">
              {overall?.medianDaysToFirstReply != null ? `${overall.medianDaysToFirstReply.toFixed(1)}d median` : "building sample"}
            </span>
          </div>
          <p className="mt-2 text-[12px] text-ink-2">
            {overall?.applications ?? 0} applications tracked
          </p>
        </Link>
      </div>

      {/* Interactive Analytics Row: Velocity Chart + Conversion Funnel */}
      <div className="grid grid-cols-1 gap-4 desktop:grid-cols-[1.55fr_1fr]">
        <VelocityChart days={activity.data?.days ?? []} />
        <PipelineFunnel
          total={apps.data?.length ?? overall?.applications ?? 0}
          submitted={overall?.applications ?? apps.data?.filter((a) => a.application.status === "submitted").length ?? 0}
          replied={overall?.responses ?? 0}
          interviews={overall?.interviews ?? 0}
          offers={overall?.offers ?? 0}
        />
      </div>

      {/* Actionable Needs-You Strip (only shown when items need user) */}
      {needsList.length > 0 && (
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-[12px] font-semibold tracking-[0.07em] text-ink-2 uppercase">
              Needs your input ({needsList.length})
            </h2>
            <Link href="/nori" className="text-[12px] font-medium text-info no-underline hover:underline">
              View all in Auto-Apply
            </Link>
          </div>
          <div className="grid grid-cols-1 gap-3 laptop:grid-cols-2">
            {needsList.slice(0, 2).map((item) => (
              <div key={item.applicationId} className="flex flex-col gap-2.5 rounded-[10px] border border-line bg-surface p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-semibold text-ink">
                      {item.company} · {item.title}
                    </p>
                    <p className="mt-0.5 text-[12px] text-ink-2">{item.reason ?? "Paused waiting for your quick input"}</p>
                  </div>
                  <StatusChip tone="needs">{item.needs === "captcha" ? "Captcha" : item.needs === "questions" ? "Question" : item.needs}</StatusChip>
                </div>
                {item.needs === "questions" ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={inlineDraft[item.applicationId] ?? ""}
                      onChange={(e) => setInlineDraft((p) => ({ ...p, [item.applicationId]: e.target.value }))}
                      placeholder="Type your answer (saved to Answer Bank)..."
                      className="h-8 flex-1 rounded-[7px] border border-line bg-bg px-2.5 text-[13px] text-ink placeholder:text-ink-2/70 focus:border-accent focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void quickAnswer(item.applicationId)}
                      className="h-8 rounded-[7px] bg-accent px-3 text-[12px] font-medium text-on-accent hover:bg-accent-hover"
                    >
                      Save & Resume
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void quickFinish(item.applicationId)}
                      className="h-8 rounded-[7px] bg-accent px-3 text-[12px] font-medium text-on-accent hover:bg-accent-hover"
                    >
                      Finish in Live Browser
                    </button>
                    <Link
                      href={`/applications/${item.applicationId}`}
                      className="inline-flex h-8 items-center rounded-[7px] border border-line px-3 text-[12px] font-medium text-ink no-underline hover:bg-tint"
                    >
                      Inspect
                    </Link>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Recommended Top Matches (Crisp Linear Horizontal Cards) */}
      <section className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-[12px] font-semibold tracking-[0.06em] text-ink-2 uppercase">
            {best.preview ? "Recent openings" : "Nori’s picks"}
          </h2>
          <Link href="/jobs" className="inline-flex items-center gap-1 text-[13px] font-medium text-info no-underline hover:underline">
            View all jobs
            <ArrowRightIcon size={12} />
          </Link>
        </div>

        {best.matching && (
          <div role="status"><StatusChip tone="working" busy>Checking for personal picks…</StatusChip></div>
        )}
        {best.error && !cards.length ? (
          <div role="alert">Couldn’t load jobs. <button className="underline" onClick={() => void best.refresh()}>Retry</button></div>
        ) : best.loading && !cards.length ? (
          <div className="grid grid-cols-1 gap-3 laptop:grid-cols-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-[108px] animate-pulse rounded-[10px] border border-line bg-surface" />
            ))}
          </div>
        ) : cards.length === 0 ? (
          <div className="rounded-[10px] border border-line bg-surface p-5 text-[13px] text-ink-2">
            No recent openings right now.{" "}
            <Link href="/jobs" className="font-medium text-info underline">
              Browse all open US jobs
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 laptop:grid-cols-2">
            {cards.map((r) => {
              const app = byJob.get(r.job.id);
              const t = app ? appTone(app) : null;
              const fitPct = r.match ? Math.round(r.match.score * 100) : null;
              const pay = payLabel(r.job);
              const place = r.job.location ?? r.locationNames?.[0] ?? (r.job.remote ? "Remote (US)" : null);

              return (
                <article
                  key={r.job.id}
                  className="flex items-center justify-between gap-3 rounded-[10px] border border-line bg-surface p-3.5 transition-colors hover:border-line-strong"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <CompanyLogo name={r.job.companyName} url={r.job.companyLogoUrl} box="size-9 rounded-[8px] text-[13px]" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[12px] font-medium text-ink-2">{r.job.companyName}</span>
                        {r.job.postedAt && <span className="text-[12px] text-ink-2/80">· {ago(r.job.postedAt)}</span>}
                      </div>
                      <button
                        type="button"
                        onClick={() => router.push(`/jobs?job=${encodeURIComponent(r.job.id)}`)}
                        className="mt-0.5 block max-w-full truncate text-left text-[15px] font-semibold text-ink hover:text-info"
                      >
                        {r.job.title}
                      </button>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-ink-2">
                        {place && (
                          <span className="inline-flex items-center gap-1">
                            <MapPinIcon size={11} />
                            {place}
                          </span>
                        )}
                        {pay && <span className="font-mono">{pay}</span>}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-none flex-col items-end gap-2">
                    {fitPct !== null && (
                      <span className="rounded-full bg-info-tint px-2 py-0.5 font-mono text-[12px] font-semibold text-info tabular-nums">
                        {fitPct}% fit
                      </span>
                    )}
                    {app && t ? (
                      <button
                        type="button"
                        onClick={() => open({ kind: "apps", ids: [app.id], index: 0 })}
                        className="cursor-pointer"
                      >
                        <StatusChip tone={t.tone} busy={t.busy}>
                          {statusLabel(app)}
                        </StatusChip>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busyJob === r.job.id}
                        onClick={() => void applyJob(r.job.id)}
                        className="h-7 rounded-[6px] bg-accent px-2.5 text-[12px] font-medium text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-50"
                      >
                        {busyJob === r.job.id ? "Starting…" : "Apply"}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
