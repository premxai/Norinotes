"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, type OpsOverview } from "@/lib/api";
import { AiSpendStudio, AtsReliabilityPanel, HairlineSpark, TelemetryPanel } from "./OpsCharts";
import { ApplyAtsSection, FunnelOutcomesSection, InfraApiSection } from "./OpsSections";
import { fmtAgo, fmtDurationSec, fmtExact, fmtNum, fmtUsd, GRAPHITE, PAPER, statusMeta, type Palette } from "./ops-theme";

const TOKEN_STORAGE_KEY = "norinote-ops-token";
const SIDEBAR_STORAGE_KEY = "norinote-ops-sidebar-collapsed";

type SectionId = "overview" | "spend" | "funnel" | "apply" | "infra";

function NavIcon({ id }: { id: SectionId }) {
  const cls = "h-4 w-4 shrink-0";
  if (id === "overview") {
    return (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={cls} aria-hidden="true">
        <rect x="2" y="2" width="5" height="5" rx="1" />
        <rect x="9" y="2" width="5" height="5" rx="1" />
        <rect x="2" y="9" width="5" height="5" rx="1" />
        <rect x="9" y="9" width="5" height="5" rx="1" />
      </svg>
    );
  }
  if (id === "spend") {
    return (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={cls} aria-hidden="true">
        <path d="M2.5 13V8.5M6.2 13V5.5M9.8 13V7M13.5 13V3" strokeLinecap="round" />
      </svg>
    );
  }
  if (id === "funnel") {
    return (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={cls} aria-hidden="true">
        <path d="M2 3h12M4 8h8M6.5 13h3" strokeLinecap="round" />
      </svg>
    );
  }
  if (id === "apply") {
    return (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={cls} aria-hidden="true">
        <circle cx="8" cy="8" r="5.5" />
        <path d="M5.5 8.2 7.2 10l3.4-3.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={cls} aria-hidden="true">
      <rect x="2" y="2.5" width="12" height="4" rx="1" />
      <rect x="2" y="9.5" width="12" height="4" rx="1" />
      <circle cx="4.5" cy="4.5" r="0.6" fill="currentColor" />
      <circle cx="4.5" cy="11.5" r="0.6" fill="currentColor" />
    </svg>
  );
}

const SECTION_META: Record<SectionId, { title: string; subtitle: string }> = {
  overview: { title: "Executive Overview", subtitle: "End-to-end health, active alerts & cross-system pulse" },
  spend: { title: "AI Spend & Tokens", subtitle: "Daily model spend, prompt cache efficiency & click-to-drilldown breakdown" },
  funnel: { title: "Funnel & Outcomes", subtitle: "Onboarding drop-off, matching engagement & employer interviews" },
  apply: { title: "Apply Pipeline & ATS", subtitle: "ATS SLO reliability, apply latency, stuck runs & failure log" },
  infra: { title: "Infrastructure & API", subtitle: "Live HTTP latency, worker heartbeats, Telegram outbox & security" },
};

/** Compact Executive Overview combining alerts, KPI lattice, telemetry & drill-in summary cards. */
function OverviewSection({
  data,
  p,
  onNavigate,
}: {
  data: OpsOverview;
  p: Palette;
  onNavigate: (s: SectionId) => void;
}) {
  const healthyCount = data.services.filter((s) => s.status === "operational").length;
  const totalServices = data.services.length;
  const staleWorkers = data.workerFreshness.filter((w) => w.status === "stale");
  const hasAlerts = data.applyHealth.stuckCount > 0 || staleWorkers.length > 0 || data.apiTelemetry.status5xx > 0;

  return (
    <div className="space-y-5">
      {/* Live Alert Strip when anything needs operator attention */}
      {hasAlerts && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border px-4 py-2.5 text-[12px]"
          style={{ borderColor: p.borderStrong, backgroundColor: p.card }}
        >
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold" style={{ color: p.ochre }}>
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.ochre }} />
              ACTIVE WATCH
            </span>
            {data.applyHealth.stuckCount > 0 && (
              <button type="button" onClick={() => onNavigate("apply")} className="cursor-pointer underline underline-offset-2" style={{ color: p.terracotta }}>
                {data.applyHealth.stuckCount} stuck apply run{data.applyHealth.stuckCount === 1 ? "" : "s"} (&gt;15m)
              </button>
            )}
            {data.apiTelemetry.status5xx > 0 && (
              <button type="button" onClick={() => onNavigate("infra")} className="cursor-pointer underline underline-offset-2" style={{ color: p.ochre }}>
                {data.apiTelemetry.status5xx} API 5xx ({data.apiTelemetry.errorRate5xxPct}%) in last 1h
              </button>
            )}
            {staleWorkers.length > 0 && (
              <button type="button" onClick={() => onNavigate("infra")} className="cursor-pointer underline underline-offset-2" style={{ color: p.terracotta }}>
                {staleWorkers.length} stale worker{staleWorkers.length === 1 ? "" : "s"}
              </button>
            )}
          </div>
          <span className="font-mono text-[11px]" style={{ color: p.muted }}>
            Click item to inspect
          </span>
        </div>
      )}

      {/* 5-Cell KPI Lattice */}
      <section
        className="grid grid-cols-1 divide-y overflow-hidden rounded-[8px] border tablet:grid-cols-2 laptop:grid-cols-5 laptop:divide-x laptop:divide-y-0"
        style={{ backgroundColor: p.card, borderColor: p.border }}
      >
        {/* Services */}
        <button type="button" onClick={() => onNavigate("infra")} className="cursor-pointer p-4 text-left" style={{ borderColor: p.border }}>
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium" style={{ color: p.muted }}>
              Services Healthy ↗
            </span>
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: healthyCount === totalServices ? p.sage : p.ochre }} />
          </div>
          <div className="mt-2.5 flex items-end justify-between gap-2">
            <div>
              <div className="font-mono text-[22px] font-semibold leading-none tabular-nums" style={{ color: p.ink }}>
                {healthyCount}
                <span className="text-[13px] font-normal" style={{ color: p.muted }}>
                  /{totalServices}
                </span>
              </div>
              <div className="mt-1.5 font-mono text-[11px]" style={{ color: p.muted }}>
                API p95 {data.apiTelemetry.p95Ms}ms
              </div>
            </div>
            <HairlineSpark values={data.dailySeries.map((d) => Math.max(1, d.submitted))} color={p.sage} />
          </div>
        </button>

        {/* Fill Rate */}
        <button type="button" onClick={() => onNavigate("apply")} className="cursor-pointer p-4 text-left" style={{ borderColor: p.border }}>
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium" style={{ color: p.muted }}>
              7D Fill Rate ↗
            </span>
            <span className="font-mono text-[11px] tabular-nums" style={{ color: p.sage }}>
              +{data.applications.last24h}/24h
            </span>
          </div>
          <div className="mt-2.5 flex items-end justify-between gap-2">
            <div>
              <div className="font-mono text-[22px] font-semibold leading-none tabular-nums" style={{ color: p.ink }}>
                {data.applications.fillSuccessRate7d !== null ? `${data.applications.fillSuccessRate7d}%` : "—"}
              </div>
              <div className="mt-1.5 font-mono text-[11px]" style={{ color: p.muted }}>
                p50 {fmtDurationSec(data.applyHealth.p50DurationSec)} · {fmtNum(data.applications.total)} apps
              </div>
            </div>
            <HairlineSpark
              values={data.dailySeries.map((d) => (d.submitted + d.failed > 0 ? Math.round((d.submitted / (d.submitted + d.failed)) * 100) : 0))}
              color={p.blue}
            />
          </div>
        </button>

        {/* Users & Outcomes */}
        <button type="button" onClick={() => onNavigate("funnel")} className="cursor-pointer p-4 text-left" style={{ borderColor: p.border }}>
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium" style={{ color: p.muted }}>
              Users &amp; Interviews ↗
            </span>
            <span className="font-mono text-[11px] tabular-nums" style={{ color: p.blue }}>
              +{data.users.new24h} today
            </span>
          </div>
          <div className="mt-2.5 flex items-end justify-between gap-2">
            <div>
              <div className="font-mono text-[22px] font-semibold leading-none tabular-nums" style={{ color: p.ink }}>
                {fmtNum(data.users.total)}
              </div>
              <div className="mt-1.5 font-mono text-[11px]" style={{ color: p.muted }}>
                {data.outcomes.interviews} interviews · {data.outcomes.offers} offers
              </div>
            </div>
            <HairlineSpark values={data.dailySeries.map((d) => d.signups)} color={p.blue} />
          </div>
        </button>

        {/* AI Spend */}
        <button type="button" onClick={() => onNavigate("spend")} className="cursor-pointer p-4 text-left" style={{ borderColor: p.border }}>
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium" style={{ color: p.muted }}>
              AI Spend (7D) ↗
            </span>
            <span className="font-mono text-[11px] tabular-nums" style={{ color: p.ochre }}>
              {fmtUsd(data.ai.usd24h)} today
            </span>
          </div>
          <div className="mt-2.5 flex items-end justify-between gap-2">
            <div>
              <div className="font-mono text-[22px] font-semibold leading-none tabular-nums" style={{ color: p.ink }}>
                {fmtUsd(data.ai.usd7d)}
              </div>
              <div className="mt-1.5 font-mono text-[11px]" style={{ color: p.muted }}>
                {data.ai.cacheHitRatePct}% cache · ~{fmtUsd(data.ai.projectedMonthlyUsd)}/mo
              </div>
            </div>
            <HairlineSpark values={data.dailySeries.map((d) => Math.round(d.usd * 100))} color={p.ochre} />
          </div>
        </button>

        {/* Job Inventory */}
        <button type="button" onClick={() => onNavigate("infra")} className="cursor-pointer p-4 text-left" style={{ borderColor: p.border }}>
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium" style={{ color: p.muted }}>
              Open US Jobs ↗
            </span>
            <span className="font-mono text-[11px] tabular-nums" style={{ color: data.inventory.failingCompanies > 0 ? p.ochre : p.sage }}>
              {data.inventory.failingCompanies} failing
            </span>
          </div>
          <div className="mt-2.5 flex items-end justify-between gap-2">
            <div>
              <div className="font-mono text-[22px] font-semibold leading-none tabular-nums" style={{ color: p.ink }}>
                {fmtNum(data.inventory.openUsJobs)}
              </div>
              <div className="mt-1.5 font-mono text-[11px]" style={{ color: p.muted }}>
                +{fmtNum(data.inventory.newJobs24h)}/24h · {data.inventory.missingDescPct7d}% empty
              </div>
            </div>
            <HairlineSpark values={data.dailySeries.map((d) => d.submitted + d.needsUser)} color={p.stone} />
          </div>
        </button>
      </section>

      {/* Main Telemetry + ATS Reliability */}
      <div className="grid grid-cols-1 gap-5 laptop:grid-cols-12">
        <div className="laptop:col-span-8">
          <TelemetryPanel series={data.dailySeries} p={p} />
        </div>
        <div className="laptop:col-span-4">
          <AtsReliabilityPanel byAts={data.applications.byAts} p={p} />
        </div>
      </div>

      {/* 3 Categorized Summary Jump Cards */}
      <div className="grid grid-cols-1 gap-5 laptop:grid-cols-3">
        {/* Spend Pulse */}
        <section className="rounded-[8px] border p-4" style={{ backgroundColor: p.card, borderColor: p.border }}>
          <div className="flex items-center justify-between">
            <h3 className="text-[13px] font-semibold" style={{ color: p.ink }}>
              AI Spend Top Drivers (7D)
            </h3>
            <button type="button" onClick={() => onNavigate("spend")} className="cursor-pointer text-[11px] font-medium underline underline-offset-2" style={{ color: p.blue }}>
              Open Studio →
            </button>
          </div>
          <div className="mt-3 space-y-2">
            {data.ai.byModel.slice(0, 4).map((m) => (
              <div key={m.model} className="flex items-center justify-between text-[12px]">
                <span className="truncate font-mono text-[11px]" style={{ color: p.secondary }}>
                  {m.model}
                </span>
                <span className="ml-2 shrink-0 font-mono text-[12px] font-semibold tabular-nums" style={{ color: p.ink }}>
                  {fmtUsd(m.usd)}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Funnel & Outcomes Pulse */}
        <section className="rounded-[8px] border p-4" style={{ backgroundColor: p.card, borderColor: p.border }}>
          <div className="flex items-center justify-between">
            <h3 className="text-[13px] font-semibold" style={{ color: p.ink }}>
              Funnel &amp; Outcomes Pulse
            </h3>
            <button type="button" onClick={() => onNavigate("funnel")} className="cursor-pointer text-[11px] font-medium underline underline-offset-2" style={{ color: p.blue }}>
              Full Funnel →
            </button>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 text-[12px]">
            {[
              ["Onboarded", `${Math.round((data.users.onboarded / Math.max(1, data.users.total)) * 100)}%`],
              ["Apply Rate (7D)", `${data.engagement.applyRatePct}%`],
              ["Confirmed", `${data.outcomes.confirmationRatePct}%`],
              ["Interviews", fmtExact(data.outcomes.interviews)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-[5px] border px-2.5 py-1.5" style={{ backgroundColor: p.bg, borderColor: p.border }}>
                <div className="text-[10px]" style={{ color: p.muted }}>
                  {k}
                </div>
                <div className="font-mono text-[13px] font-semibold tabular-nums" style={{ color: p.ink }}>
                  {v}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Infra & Services Pulse */}
        <section className="rounded-[8px] border p-4" style={{ backgroundColor: p.card, borderColor: p.border }}>
          <div className="flex items-center justify-between">
            <h3 className="text-[13px] font-semibold" style={{ color: p.ink }}>
              Services &amp; Workers
            </h3>
            <button type="button" onClick={() => onNavigate("infra")} className="cursor-pointer text-[11px] font-medium underline underline-offset-2" style={{ color: p.blue }}>
              Infra &amp; API →
            </button>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-1.5 text-[11px]">
            {data.services.slice(0, 6).map((svc) => {
              const st = statusMeta(svc.status, p);
              return (
                <div key={svc.id} className="flex items-center gap-1.5 truncate rounded-[4px] border px-2 py-1" style={{ backgroundColor: p.bg, borderColor: p.border }}>
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: st.color }} />
                  <span className="truncate" style={{ color: p.secondary }}>
                    {svc.name.replace(" + pgvector", "")}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}

export function OpsDashboard() {
  const [section, setSection] = useState<SectionId>("overview");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [days, setDays] = useState<7 | 14 | 30>(14);
  const [theme, setTheme] = useState<"graphite" | "paper">("graphite");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [data, setData] = useState<OpsOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsToken, setNeedsToken] = useState(false);
  const [tokenInput, setTokenInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const p: Palette = theme === "graphite" ? GRAPHITE : PAPER;

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        if (localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1") setSidebarCollapsed(true);
      } catch {
        /* ignore */
      }
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const load = useCallback(async (windowDays: 7 | 14 | 30, overrideToken?: string) => {
    const savedToken = overrideToken ?? (typeof window !== "undefined" ? sessionStorage.getItem(TOKEN_STORAGE_KEY) ?? undefined : undefined);
    setLoading(true);
    const res = await api.opsOverview(windowDays, savedToken);
    setLoading(false);
    if (res.ok) {
      setData(res.data);
      setError(null);
      setNeedsToken(false);
      setLastUpdated(new Date());
      return;
    }
    if (res.status === 401 || res.status === 403) {
      setNeedsToken(true);
      setError(res.error);
      return;
    }
    setError(res.error);
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => load(days));
  }, [days, load]);

  useEffect(() => {
    if (!autoRefresh || needsToken) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void load(days);
    }, 15_000);
    return () => clearInterval(id);
  }, [autoRefresh, days, load, needsToken]);

  const submitToken = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = tokenInput.trim();
    if (!cleaned) return;
    sessionStorage.setItem(TOKEN_STORAGE_KEY, cleaned);
    void load(days, cleaned);
  };

  if (needsToken && !data) {
    return (
      <main id="main" className="flex min-h-screen items-center justify-center px-4 py-12" style={{ backgroundColor: p.bg, color: p.ink }}>
        <form onSubmit={submitToken} className="w-full max-w-[400px] rounded-[8px] border p-6" style={{ backgroundColor: p.card, borderColor: p.border }}>
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-[6px] border font-mono text-[12px] font-semibold" style={{ backgroundColor: p.raised, borderColor: p.borderStrong, color: p.ink }}>
              N/
            </div>
            <div>
              <h1 className="text-[15px] font-semibold" style={{ color: p.ink }}>
                Nori Ops Control
              </h1>
              <p className="text-[12px]" style={{ color: p.muted }}>
                Restricted operator telemetry
              </p>
            </div>
          </div>
          <p className="mt-4 text-[13px] leading-relaxed" style={{ color: p.secondary }}>
            Sign in with an admin account listed in <code className="font-mono text-[12px]" style={{ color: p.ink }}>OPS_ADMIN_EMAILS</code> or enter your{" "}
            <code className="font-mono text-[12px]" style={{ color: p.ink }}>OPS_TOKEN</code>.
          </p>
          <label className="mt-4 block text-[11px] font-medium" style={{ color: p.muted }} htmlFor="ops-token-input">
            Operator Token
          </label>
          <input
            id="ops-token-input"
            type="password"
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            placeholder="Paste OPS_TOKEN..."
            className="mt-1.5 w-full rounded-[6px] border px-3 py-2 font-mono text-[13px] outline-none"
            style={{ backgroundColor: p.bg, borderColor: p.borderStrong, color: p.ink }}
          />
          {error && (
            <p className="mt-2 text-[12px]" style={{ color: p.terracotta }}>
              {error}
            </p>
          )}
          <button type="submit" className="mt-4 w-full cursor-pointer rounded-[6px] py-2 text-[13px] font-medium" style={{ backgroundColor: p.ink, color: p.bg }}>
            Unlock Telemetry
          </button>
        </form>
      </main>
    );
  }

  const stuckBadge = data?.applyHealth.stuckCount ?? 0;
  const infraAlertBadge = (data?.apiTelemetry.status5xx ?? 0) + (data?.workerFreshness.filter((w) => w.status === "stale").length ?? 0);

  const navItems: Array<{ id: SectionId; label: string; badge?: number; badgeColor?: string }> = [
    { id: "overview", label: "Overview" },
    { id: "spend", label: "AI & Spend" },
    { id: "funnel", label: "Funnel & Outcomes" },
    { id: "apply", label: "Apply & ATS", badge: stuckBadge > 0 ? stuckBadge : undefined, badgeColor: p.terracotta },
    { id: "infra", label: "Infra & API", badge: infraAlertBadge > 0 ? infraAlertBadge : undefined, badgeColor: p.ochre },
  ];

  const meta = SECTION_META[section];

  return (
    <div className="flex min-h-screen antialiased" style={{ backgroundColor: p.bg, color: p.ink }}>
      {/* Collapsible Left Sidebar (Desktop / Laptop) */}
      <aside
        className="hidden shrink-0 flex-col border-r transition-[width] duration-150 laptop:flex"
        style={{
          width: sidebarCollapsed ? "60px" : "228px",
          backgroundColor: p.sidebar,
          borderColor: p.border,
        }}
        aria-label="Operator Sections"
      >
        {/* Brand + Collapse Toggle */}
        <div
          className="flex h-[57px] items-center justify-between border-b px-3"
          style={{ borderColor: p.border }}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <div
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] border font-mono text-[11px] font-semibold"
              style={{ backgroundColor: p.raised, borderColor: p.borderStrong, color: p.ink }}
            >
              N/
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="truncate text-[13px] font-semibold tracking-[-0.01em]" style={{ color: p.ink }}>
                  Ops Control
                </div>
                <div className="flex items-center gap-1 font-mono text-[10px]" style={{ color: p.sage }}>
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: p.sage }} />
                  LIVE
                </div>
              </div>
            )}
          </div>
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={toggleSidebar}
              className="cursor-pointer rounded-[5px] border p-1 transition-colors"
              style={{ borderColor: p.border, backgroundColor: p.card, color: p.muted }}
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
            >
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-3.5 w-3.5">
                <path d="M10 3.5 5.5 8 10 12.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          )}
        </div>

        {/* Section Nav Links */}
        <nav className="flex-1 space-y-1 p-2">
          {sidebarCollapsed && (
            <button
              type="button"
              onClick={toggleSidebar}
              className="mb-2 flex w-full cursor-pointer items-center justify-center rounded-[5px] border py-1.5"
              style={{ borderColor: p.border, backgroundColor: p.card, color: p.muted }}
              title="Expand sidebar"
              aria-label="Expand sidebar"
            >
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-3.5 w-3.5">
                <path d="M6 3.5 10.5 8 6 12.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          )}

          {!sidebarCollapsed && (
            <div className="px-2.5 pt-2 pb-1 font-mono text-[10px] font-medium uppercase tracking-wider" style={{ color: p.muted }}>
              Telemetry
            </div>
          )}

          {navItems.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                title={sidebarCollapsed ? item.label : undefined}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[6px] px-2.5 py-2 text-[13px] font-medium transition-colors"
                style={{
                  backgroundColor: active ? p.raised : "transparent",
                  color: active ? p.ink : p.secondary,
                  boxShadow: active ? `inset 0 0 0 1px ${p.border}` : "none",
                }}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <NavIcon id={item.id} />
                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                </span>
                {!sidebarCollapsed && item.badge !== undefined && (
                  <span
                    className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                    style={{
                      backgroundColor: item.badgeColor === p.terracotta ? p.terracottaSoft : p.ochreSoft,
                      color: item.badgeColor,
                    }}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Footer quick link */}
        <div className="border-t p-2.5" style={{ borderColor: p.border }}>
          <Link
            href="/overview"
            title="Back to User App"
            className="flex items-center justify-center gap-2 rounded-[6px] border px-2.5 py-1.5 text-[12px] font-medium"
            style={{ borderColor: p.border, backgroundColor: p.card, color: p.secondary }}
          >
            {sidebarCollapsed ? "↗" : "User App ↗"}
          </Link>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Utility Header */}
        <header
          className="sticky top-0 z-20 border-b backdrop-blur-md"
          style={{
            borderColor: p.border,
            backgroundColor: p.dark ? "rgba(9,9,11,0.90)" : "rgba(250,250,249,0.92)",
          }}
        >
          <div className="mx-auto flex max-w-[1320px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 tablet:px-6">
            <div>
              <h1 className="text-[15px] font-semibold tracking-[-0.01em]" style={{ color: p.ink }}>
                {meta.title}
              </h1>
              <p className="font-mono text-[11px]" style={{ color: p.muted }}>
                {meta.subtitle} · {lastUpdated ? `Synced ${fmtAgo(lastUpdated.toISOString())}` : "Syncing…"}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-[6px] border p-0.5 text-[11px] font-medium" style={{ borderColor: p.border, backgroundColor: p.raised }}>
                {([7, 14, 30] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDays(d)}
                    className="cursor-pointer rounded-[4px] px-2.5 py-1 font-mono"
                    style={{
                      backgroundColor: days === d ? p.card : "transparent",
                      color: days === d ? p.ink : p.muted,
                      boxShadow: days === d ? `0 0 0 1px ${p.border}` : "none",
                    }}
                  >
                    {d}D
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setAutoRefresh((v) => !v)}
                className="cursor-pointer rounded-[6px] border px-2.5 py-1.5 font-mono text-[11px]"
                style={{ borderColor: p.border, backgroundColor: p.card, color: autoRefresh ? p.sage : p.muted }}
              >
                Auto 15s: {autoRefresh ? "ON" : "OFF"}
              </button>

              <button
                type="button"
                onClick={() => setTheme((t) => (t === "graphite" ? "paper" : "graphite"))}
                className="cursor-pointer rounded-[6px] border px-2.5 py-1.5 text-[11px] font-medium"
                style={{ borderColor: p.border, backgroundColor: p.card, color: p.secondary }}
              >
                {p.dark ? "Paper" : "Graphite"}
              </button>

              <button
                type="button"
                onClick={() => void load(days)}
                disabled={loading}
                className="cursor-pointer rounded-[6px] px-3 py-1.5 text-[11px] font-medium disabled:opacity-60"
                style={{ backgroundColor: p.ink, color: p.bg }}
              >
                {loading ? "Syncing…" : "Refresh"}
              </button>
            </div>
          </div>

          {/* Mobile / Tablet Section Switcher Strip */}
          <div className="flex items-center gap-1 overflow-x-auto border-t px-4 py-2 laptop:hidden" style={{ borderColor: p.border }}>
            {navItems.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-[5px] border px-2.5 py-1 text-[12px] font-medium"
                  style={{
                    borderColor: active ? p.borderStrong : p.border,
                    backgroundColor: active ? p.raised : p.card,
                    color: active ? p.ink : p.secondary,
                  }}
                >
                  {item.label}
                  {item.badge !== undefined && (
                    <span className="font-mono text-[10px]" style={{ color: item.badgeColor }}>
                      ({item.badge})
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </header>

        {/* Active Section Body */}
        <main id="main" className="mx-auto w-full max-w-[1320px] flex-1 px-4 py-5 tablet:px-6">
          {error && !needsToken && (
            <div className="mb-4 rounded-[6px] border px-4 py-2.5 text-[13px]" style={{ borderColor: p.terracotta, backgroundColor: p.terracottaSoft, color: p.terracotta }}>
              Failed to refresh telemetry: {error}
            </div>
          )}

          {!data ? (
            <div className="grid grid-cols-1 gap-4 tablet:grid-cols-3">
              {[1, 2, 3, 4, 5, 6].map((k) => (
                <div key={k} className="h-32 animate-pulse rounded-[8px] border" style={{ borderColor: p.border, backgroundColor: p.card }} />
              ))}
            </div>
          ) : section === "overview" ? (
            <OverviewSection data={data} p={p} onNavigate={setSection} />
          ) : section === "spend" ? (
            <AiSpendStudio ai={data.ai} p={p} />
          ) : section === "funnel" ? (
            <FunnelOutcomesSection data={data} p={p} />
          ) : section === "apply" ? (
            <ApplyAtsSection data={data} p={p} />
          ) : (
            <InfraApiSection data={data} p={p} />
          )}
        </main>
      </div>
    </div>
  );
}
