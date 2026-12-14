"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  api,
  type CalibrationReport,
  type Flow,
  type FlowNode,
  type FollowUpsResponse,
  type OutcomeStats,
  type OutcomeSummary,
  type PipelinePatternsReport,
  type StoriesResponse,
} from "@/lib/api";
import { usePolling } from "@/lib/use-polling";

type Days = 7 | 30 | 90 | null;
const PERIODS: [Days, string][] = [
  [7, "7D"],
  [30, "30D"],
  [90, "90D"],
  [null, "All"],
];

const ORDER = [
  "started",
  "sent",
  "needs_you",
  "in_progress",
  "cancelled",
  "failed",
  "interview",
  "replied",
  "waiting",
  "silent",
  "rejected",
  "offer",
  "interviewing",
  "rejected_after_interview",
];
const rank = (id: string) => (ORDER.indexOf(id) + 1 || ORDER.length + 1) - 1;

const TONE: Record<string, string> = {
  started: "var(--color-ink-2)",
  sent: "var(--color-info)",
  interview: "var(--color-success)",
  replied: "#38bdf8",
  offer: "var(--color-success)",
  interviewing: "var(--color-success)",
  rejected: "var(--color-danger)",
  rejected_after_interview: "var(--color-danger)",
  needs_you: "var(--color-needs)",
  failed: "var(--color-warning)",
};
const tone = (id: string) => TONE[id] ?? "var(--color-line-strong)";

const SHOW: Record<string, string> = {
  sent: "applied",
  waiting: "applied",
  needs_you: "in-progress",
  in_progress: "in-progress",
  interview: "applied",
  replied: "applied",
  offer: "applied",
  interviewing: "applied",
  cancelled: "closed",
  failed: "closed",
  rejected: "closed",
  rejected_after_interview: "closed",
  silent: "closed",
};

const W = 940;
const H = 320;
const NODE = 12;
const GAP = 16;

type Placed = FlowNode & { x: number; y: number; h: number };

function layoutFlow(flow: Flow) {
  const stages = [...new Set(flow.nodes.map((n) => n.stage))].sort();
  const columns = stages.map((s) => flow.nodes.filter((n) => n.stage === s).sort((a, b) => rank(a.id) - rank(b.id)));
  const most = Math.max(1, ...columns.map((c) => c.length));
  const k = (H - GAP * (most - 1)) / Math.max(1, flow.total);
  const placed = new Map<string, Placed>();
  columns.forEach((col, i) => {
    const x = stages.length === 1 ? 0 : ((W - NODE) * i) / (stages.length - 1);
    let y = 0;
    for (const n of col) {
      const h = Math.max(6, n.count * k);
      placed.set(n.id, { ...n, x, y, h });
      y += h + GAP;
    }
  });
  const out = new Map<string, number>();
  const into = new Map<string, number>();
  const bands = [...flow.links]
    .sort((a, b) => rank(a.source) - rank(b.source) || rank(a.target) - rank(b.target))
    .flatMap((l) => {
      const s = placed.get(l.source);
      const t = placed.get(l.target);
      if (!s || !t) return [];
      const ws = Math.max(2, (l.value / s.count) * s.h);
      const wt = Math.max(2, (l.value / t.count) * t.h);
      const sy = s.y + (out.get(s.id) ?? 0);
      const ty = t.y + (into.get(t.id) ?? 0);
      out.set(s.id, (out.get(s.id) ?? 0) + ws);
      into.set(t.id, (into.get(t.id) ?? 0) + wt);
      const x0 = s.x + NODE;
      const x1 = t.x;
      const mx = (x0 + x1) / 2;
      const d = `M${x0},${sy} C${mx},${sy} ${mx},${ty} ${x1},${ty} L${x1},${ty + wt} C${mx},${ty + wt} ${mx},${sy + ws} ${x0},${sy + ws} Z`;
      return [{ ...l, d, color: tone(l.target) }];
    });
  const height = Math.max(...[...placed.values()].map((n) => n.y + n.h), 60);
  return { nodes: [...placed.values()], bands, lastX: placed.size ? Math.max(...[...placed.values()].map((n) => n.x)) : 0, height };
}

function InteractiveSankey({ flow }: { flow: Flow }) {
  const router = useRouter();
  const [lit, setLit] = useState<string | null>(null);
  const { nodes, bands, lastX, height } = layoutFlow(flow);
  const hoveredNode = lit ? nodes.find((n) => n.id === lit) : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-2">
        <span>
          {hoveredNode ? (
            <>
              <strong className="font-semibold text-ink">{hoveredNode.label}</strong> ·{" "}
              <span className="font-mono text-ink tabular-nums">{hoveredNode.count}</span> applications (
              <span className="font-mono tabular-nums">{Math.round((hoveredNode.count / Math.max(1, flow.total)) * 100)}%</span> of total)
            </>
          ) : (
            "Hover any stage to trace flow · Click a stage to filter Applications"
          )}
        </span>
        <span className="font-mono text-[12px] tabular-nums">{flow.total} total</span>
      </div>

      <div className="-mx-1 overflow-x-auto px-1 pb-1">
        <svg viewBox={`-6 -10 ${W + 12} ${height + 20}`} className="block w-full min-w-[640px]" role="img" aria-label="Application stage flow chart">
          <g>
            {bands.map((b) => {
              const active = lit === null || lit === b.source || lit === b.target;
              return (
                <path
                  key={`${b.source}-${b.target}`}
                  d={b.d}
                  fill={b.color}
                  opacity={lit === null ? 0.24 : active ? 0.58 : 0.08}
                  className="transition-opacity duration-150"
                />
              );
            })}
          </g>
          {nodes.map((n) => {
            const show = SHOW[n.id];
            const href = show ? `/applications?show=${show}` : "/applications";
            const right = n.x < lastX;
            const active = lit === null || lit === n.id || bands.some((b) => (b.source === lit && b.target === n.id) || (b.target === lit && b.source === n.id));
            return (
              <a
                key={n.id}
                href={href}
                onClick={(e) => {
                  e.preventDefault();
                  router.push(href);
                }}
                onMouseEnter={() => setLit(n.id)}
                onMouseLeave={() => setLit(null)}
                className="cursor-pointer outline-none"
                style={{ opacity: active ? 1 : 0.35 }}
              >
                <rect x={n.x} y={n.y} width={NODE} height={n.h} rx={3} fill={tone(n.id)} />
                <text
                  x={right ? n.x + NODE + 8 : n.x - 8}
                  y={n.y + n.h / 2}
                  dominantBaseline="middle"
                  textAnchor={right ? "start" : "end"}
                  className="fill-ink text-[13px] [paint-order:stroke] [stroke:var(--color-surface)] [stroke-width:3.5px]"
                >
                  <tspan className="font-mono font-semibold">{n.count}</tspan> {n.label}
                </text>
              </a>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

function BreakdownCard({ title, subtitle, rows }: { title: string; subtitle: string; rows: OutcomeStats[] }) {
  const [hover, setHover] = useState<string | null>(null);
  return (
    <section className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-4">
      <div>
        <h3 className="text-[15px] font-semibold text-ink">{title}</h3>
        <p className="mt-0.5 text-[12px] text-ink-2">{subtitle}</p>
      </div>
      {rows.length === 0 ? (
        <p className="py-4 text-[13px] text-ink-2">Not enough data yet.</p>
      ) : (
        <div className="flex flex-col gap-3">
          {rows.map((r) => {
            const respPct = r.responseRate != null ? Math.round(r.responseRate * 100) : Math.round((r.responses / Math.max(1, r.applications)) * 100);
            const intPct = r.interviewRate != null ? Math.round(r.interviewRate * 100) : Math.round((r.interviews / Math.max(1, r.applications)) * 100);
            const lit = hover === null || hover === r.key;
            return (
              <div
                key={r.key}
                onMouseEnter={() => setHover(r.key)}
                onMouseLeave={() => setHover(null)}
                className="flex flex-col gap-1.5 transition-opacity"
                style={{ opacity: lit ? 1 : 0.45 }}
              >
                <div className="flex items-baseline justify-between gap-2 text-[13px]">
                  <span className="truncate font-medium text-ink">{r.key}</span>
                  <span className="flex flex-none items-center gap-2 font-mono text-[12px] tabular-nums">
                    <span className="text-ink-2">{r.applications} sent</span>
                    <span className="font-semibold text-info">{respPct}% reply</span>
                    {r.interviews > 0 && <span className="font-semibold text-success">{intPct}% int</span>}
                  </span>
                </div>
                <div className="relative h-2 w-full overflow-hidden rounded-full bg-tint">
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-info/55 transition-all duration-200"
                    style={{ width: `${Math.max(respPct > 0 ? 6 : 0, respPct)}%` }}
                  />
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-success transition-all duration-200"
                    style={{ width: `${Math.max(intPct > 0 ? 4 : 0, intPct)}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function Tracker() {
  const [days, setDays] = useState<Days>(30);
  const flow = usePolling(`flow-${days ?? "all"}`, () => api.flow(days), 60_000);
  const summary = usePolling("outcomes-summary", api.summary, 120_000);
  const calibration = usePolling<CalibrationReport>("outcomes-calibration", api.calibration, 120_000);
  const patterns = usePolling<PipelinePatternsReport>("outcomes-patterns", api.patterns, 120_000);
  const followups = usePolling<FollowUpsResponse>("outcomes-followups", api.followups, 120_000);
  const stories = usePolling<StoriesResponse>("outcomes-stories", api.stories, 300_000);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const overall: OutcomeStats | undefined = summary.data?.overall;

  return (
    <main id="main" className="mx-auto flex w-full max-w-[1280px] flex-col gap-5 px-4 py-5 tablet:px-6 laptop:px-8 laptop:py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-ink">Pipeline Analytics</h1>
          <p className="mt-0.5 text-[13px] text-ink-2">
            Interactive stage flow, conversion rates by fit band, ATS board, and role family.
          </p>
        </div>

        <div role="group" aria-label="Time window" className="inline-flex rounded-[7px] border border-line bg-surface p-0.5">
          {PERIODS.map(([val, label]) => (
            <button
              key={label}
              type="button"
              onClick={() => setDays(val)}
              className={`rounded-[5px] px-2.5 py-1 font-mono text-[12px] font-medium transition-colors ${
                days === val ? "bg-tint text-ink" : "text-ink-2 hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Top Outcome Metrics */}
      <div className="grid grid-cols-2 gap-3 laptop:grid-cols-4">
        {[
          { label: "Submitted", value: String(overall?.applications ?? flow.data?.total ?? 0), sub: `${overall?.pending ?? 0} awaiting reply` },
          {
            label: "Response rate",
            value: overall?.responseRate != null ? `${Math.round(overall.responseRate * 100)}%` : "—",
            sub: `${overall?.responses ?? 0} total replies`,
          },
          {
            label: "Interview rate",
            value: overall?.interviewRate != null ? `${Math.round(overall.interviewRate * 100)}%` : "—",
            sub: `${overall?.interviews ?? 0} interviews · ${overall?.offers ?? 0} offers`,
          },
          {
            label: "Median reply time",
            value: overall?.medianDaysToFirstReply != null ? `${overall.medianDaysToFirstReply.toFixed(1)}d` : "—",
            sub: "From submit to first reply",
          },
        ].map((m) => (
          <div key={m.label} className="rounded-[10px] border border-line bg-surface p-3.5">
            <p className="text-[12px] font-medium text-ink-2">{m.label}</p>
            <p className="mt-1.5 font-mono text-[22px] font-semibold tracking-[-0.02em] text-ink tabular-nums">{m.value}</p>
            <p className="mt-1 text-[12px] text-ink-2">{m.sub}</p>
          </div>
        ))}
      </div>

      {/* Interactive Sankey Card */}
      <section className="rounded-[10px] border border-line bg-surface p-4">
        <h2 className="mb-2 text-[15px] font-semibold text-ink">Application flow</h2>
        {!flow.data ? (
          <div className="h-[280px] animate-pulse rounded-[8px] bg-tint/50" />
        ) : flow.data.nodes.length === 0 ? (
          <p className="py-12 text-center text-[13px] text-ink-2">Apply to a few jobs to see your live pipeline flow here.</p>
        ) : (
          <InteractiveSankey flow={flow.data} />
        )}
      </section>

      {/* Interactive Breakdown Charts */}
      <div className="grid grid-cols-1 gap-4 laptop:grid-cols-3">
        <BreakdownCard
          title="Performance by fit score"
          subtitle="Reply (blue) vs interview (green) rates"
          rows={summary.data?.byFitBand ?? []}
        />
        <BreakdownCard
          title="Performance by ATS board"
          subtitle="Response rate across hiring platforms"
          rows={summary.data?.bySystem ?? []}
        />
        <BreakdownCard
          title="Performance by role family"
          subtitle="Where your Career Graph converts strongest"
          rows={summary.data?.byRoleFamily ?? []}
        />
      </div>

      {/* Empirical Fit Score Calibration Report */}
      {calibration.data && (
        <section className="rounded-[10px] border border-line bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[15px] font-semibold text-ink">Fit score calibration</h3>
              <p className="mt-0.5 text-[12px] text-ink-2">{calibration.data.summary}</p>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 font-mono text-[12px] font-medium ${
                calibration.data.verdict === "predictive"
                  ? "bg-success-tint text-success"
                  : calibration.data.verdict === "inverted"
                    ? "bg-danger-tint text-danger"
                    : "bg-tint text-ink-2"
              }`}
            >
              {calibration.data.verdict === "predictive"
                ? `Predictive · +${calibration.data.liftPoints ?? 0} pts`
                : calibration.data.verdict === "inverted"
                  ? `Inverted · ${calibration.data.liftPoints ?? 0} pts`
                  : calibration.data.verdict === "flat"
                    ? "Flat signal"
                    : `${calibration.data.totalScored}/${calibration.data.minSample} scored`}
            </span>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2.5 tablet:grid-cols-4">
            {calibration.data.bands.map((b) => (
              <div key={b.id} className="rounded-[8px] border border-line bg-bg px-3 py-2.5">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-mono font-semibold text-ink">{b.label}</span>
                  <span className="font-mono text-ink-2 tabular-nums">{b.sent} sent</span>
                </div>
                <div className="mt-2 flex items-baseline justify-between text-[12px]">
                  <span className="text-ink-2">Reply</span>
                  <span className="font-mono font-semibold text-info tabular-nums">
                    {b.replyRate != null ? `${Math.round(b.replyRate * 100)}%` : `${b.replies}`}
                  </span>
                </div>
                <div className="mt-0.5 flex items-baseline justify-between text-[12px]">
                  <span className="text-ink-2">Interview</span>
                  <span className="font-mono font-semibold text-success tabular-nums">
                    {b.interviewRate != null ? `${Math.round(b.interviewRate * 100)}%` : `${b.interviews}`}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Pipeline Signals: ATS Advance Rates, Rejection Patterns, Ghost Exposure & Salary Gap */}
      {patterns.data && (
        <div className="grid grid-cols-1 gap-4 laptop:grid-cols-2">
          {/* ATS Advance Rate & Rejection Patterns */}
          <section className="rounded-[10px] border border-line bg-surface p-4">
            <h3 className="text-[15px] font-semibold text-ink">Advance rate by ATS &amp; rejection patterns</h3>
            <p className="mt-0.5 text-[12px] text-ink-2">
              Interview advance rate per board and where rejections cluster.
            </p>
            {patterns.data.byAts.length === 0 ? (
              <p className="py-6 text-[13px] text-ink-2">Submit a few applications to unlock ATS advance rates.</p>
            ) : (
              <div className="mt-3 space-y-2">
                {patterns.data.byAts.slice(0, 5).map((row) => (
                  <div key={row.ats} className="flex items-center justify-between rounded-[7px] border border-line bg-bg px-3 py-2 text-[12px]">
                    <span className="font-medium capitalize text-ink">{row.ats}</span>
                    <div className="flex items-center gap-3 font-mono tabular-nums">
                      <span className="text-ink-2">{row.sent} sent</span>
                      <span className="text-info">{row.replyRate != null ? `${Math.round(row.replyRate * 100)}% reply` : `${row.replies} reply`}</span>
                      <span className="text-success">{row.advanceRate != null ? `${Math.round(row.advanceRate * 100)}% adv` : `${row.interviews} int`}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {patterns.data.rejectionPatterns.length > 0 && (
              <div className="mt-3 border-t border-line pt-3">
                <p className="text-[12px] font-medium text-ink-2">Top rejection clusters</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {patterns.data.rejectionPatterns.slice(0, 4).map((p) => (
                    <span key={`${p.dimension}-${p.label}`} className="rounded-full border border-line bg-bg px-2.5 py-0.5 font-mono text-[11px] text-ink">
                      {p.label} · {Math.round(p.rejectionRate * 100)}% ({p.rejections}/{p.sent})
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Ghost/Repost Exposure & Salary Gap */}
          <section className="rounded-[10px] border border-line bg-surface p-4">
            <h3 className="text-[15px] font-semibold text-ink">Ghost exposure &amp; salary gap</h3>
            <p className="mt-0.5 text-[12px] text-ink-2">
              Pipeline share lost to ghost/closed listings and pay alignment vs. your target.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2.5">
              <div className="rounded-[8px] border border-line bg-bg p-3">
                <p className="text-[12px] text-ink-2">Ghost / dead exposure</p>
                <p className="mt-1 font-mono text-[20px] font-semibold text-ink tabular-nums">
                  {patterns.data.ghostExposure.wastedPct != null ? `${patterns.data.ghostExposure.wastedPct}%` : "—"}
                </p>
                <p className="mt-0.5 text-[11px] text-ink-2">
                  {patterns.data.ghostExposure.repostedGhost} reposted 3× · {patterns.data.ghostExposure.silentlyClosed} closed silently
                </p>
              </div>

              <div className="rounded-[8px] border border-line bg-bg p-3">
                <p className="text-[12px] text-ink-2">Salary vs. target</p>
                <p className="mt-1 font-mono text-[20px] font-semibold text-ink tabular-nums">
                  {patterns.data.salaryGap.gapPct != null
                    ? `${patterns.data.salaryGap.gapPct >= 0 ? "+" : ""}${patterns.data.salaryGap.gapPct}%`
                    : patterns.data.salaryGap.medianMidpoint != null
                      ? `$${Math.round(patterns.data.salaryGap.medianMidpoint / 1000)}k`
                      : "—"}
                </p>
                <p className="mt-0.5 text-[11px] text-ink-2">
                  {patterns.data.salaryGap.disclosedPct != null
                    ? `${patterns.data.salaryGap.disclosedPct}% disclosing (${patterns.data.salaryGap.disclosed}/${patterns.data.salaryGap.totalJobs})`
                    : "No disclosed ranges yet"}
                </p>
              </div>
            </div>
            {patterns.data.salaryGap.targetAnnualUsd != null && patterns.data.salaryGap.disclosed > 0 && (
              <p className="mt-2.5 text-[12px] text-ink-2">
                Target ${Math.round(patterns.data.salaryGap.targetAnnualUsd / 1000)}k:{" "}
                <span className="font-mono text-ink">{patterns.data.salaryGap.aboveTarget}</span> above ·{" "}
                <span className="font-mono text-ink">{patterns.data.salaryGap.inRange}</span> in range ·{" "}
                <span className="font-mono text-ink">{patterns.data.salaryGap.belowTarget}</span> below
              </p>
            )}
          </section>
        </div>
      )}

      {/* Follow-Up Cadence & Company Red-Flag Detector */}
      {followups.data && (followups.data.followUps.length > 0 || followups.data.redFlags.length > 0) && (
        <div className="grid grid-cols-1 gap-4 laptop:grid-cols-2">
          <section className="rounded-[10px] border border-line bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[15px] font-semibold text-ink">Follow-up cadence</h3>
                <p className="mt-0.5 text-[12px] text-ink-2">
                  Silent applications due for a 7d check-in, 14d follow-up, or 24d close-the-loop note.
                </p>
              </div>
              <span className="rounded-full bg-tint px-2 py-0.5 font-mono text-[11px] font-medium text-ink-2 tabular-nums">
                {followups.data.followUps.length} due
              </span>
            </div>
            {followups.data.followUps.length === 0 ? (
              <p className="py-5 text-[13px] text-ink-2">No silent applications due for follow-up today.</p>
            ) : (
              <div className="mt-3 space-y-2">
                {followups.data.followUps.slice(0, 5).map((item) => (
                  <div key={item.applicationId} className="rounded-[8px] border border-line bg-bg p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-ink">{item.companyName} · {item.title}</p>
                        <p className="font-mono text-[11px] text-ink-2">{item.actionLabel}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(item.draft);
                          setCopiedId(item.applicationId);
                          setTimeout(() => setCopiedId((cur) => (cur === item.applicationId ? null : cur)), 2000);
                        }}
                        className="flex-none rounded-[6px] border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:border-line-strong"
                      >
                        {copiedId === item.applicationId ? "Copied" : "Copy draft"}
                      </button>
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-[12px] text-ink-2">{item.draft}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-[10px] border border-line bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[15px] font-semibold text-ink">Company red-flag detector</h3>
                <p className="mt-0.5 text-[12px] text-ink-2">
                  Employers showing ghost repost churn, silent closures, or near-zero reply rates.
                </p>
              </div>
              <span className="rounded-full bg-tint px-2 py-0.5 font-mono text-[11px] font-medium text-ink-2 tabular-nums">
                {followups.data.redFlags.length} flagged
              </span>
            </div>
            {followups.data.redFlags.length === 0 ? (
              <p className="py-5 text-[13px] text-ink-2">No company red flags detected in your application history.</p>
            ) : (
              <div className="mt-3 space-y-2">
                {followups.data.redFlags.slice(0, 5).map((rf) => (
                  <div key={rf.companyName} className="rounded-[8px] border border-line bg-bg px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-ink">{rf.companyName}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                          rf.severity === "high" ? "bg-danger-tint text-danger" : "bg-tint text-ink-2"
                        }`}
                      >
                        {rf.severity}
                      </span>
                    </div>
                    <p className="mt-1 text-[12px] text-ink-2">{rf.flags.join(" · ")}</p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* STAR Interview Story Bank (grounded in Career Graph) */}
      {stories.data && stories.data.stories.length > 0 && (
        <section className="rounded-[10px] border border-line bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[15px] font-semibold text-ink">Interview story bank</h3>
              <p className="mt-0.5 text-[12px] text-ink-2">
                STAR stories extracted directly from your Career Graph — zero fabricated metrics.
              </p>
            </div>
            <span className="rounded-full bg-tint px-2.5 py-0.5 font-mono text-[11px] font-medium text-ink-2 tabular-nums">
              {stories.data.stories.length} stories
            </span>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 tablet:grid-cols-2 laptop:grid-cols-3">
            {stories.data.stories.slice(0, 6).map((s) => (
              <article key={s.id} className="flex flex-col justify-between rounded-[8px] border border-line bg-bg p-3">
                <div>
                  <p className="text-[13px] font-semibold text-ink">{s.title}</p>
                  {s.company && <p className="text-[12px] text-ink-2">{s.company}</p>}
                  <div className="mt-2 flex flex-wrap gap-1">
                    {s.competencies.map((c) => (
                      <span key={c} className="rounded-full bg-info-tint px-2 py-0.5 text-[10px] font-medium text-info">
                        {c}
                      </span>
                    ))}
                  </div>
                  <p className="mt-2 line-clamp-3 text-[12px] text-ink-2">{s.action}</p>
                </div>
                {s.metrics.length > 0 && (
                  <p className="mt-2 border-t border-line pt-2 font-mono text-[11px] text-success">
                    {s.metrics.join(" · ")}
                  </p>
                )}
              </article>
            ))}
          </div>
        </section>
      )}

      {/* Outcome Learning Signal */}
      {summary.data?.learning?.active && summary.data.learning.nudges.length > 0 && (
        <section className="rounded-[10px] border border-line bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[15px] font-semibold text-ink">Matcher outcome learning</h3>
              <p className="mt-0.5 text-[12px] text-ink-2">
                Nori adjusts match rankings automatically based on which roles earn replies.
              </p>
            </div>
            <span className="rounded-full bg-success-tint px-2.5 py-0.5 font-mono text-[12px] font-medium text-success">
              Active · {summary.data.learning.resolved} resolved
            </span>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {summary.data.learning.nudges.map((n) => (
              <div key={`${n.dimension}-${n.value}`} className="flex items-center gap-2 rounded-[7px] border border-line bg-bg px-3 py-1.5 text-[12px]">
                <span className="text-ink-2">{n.dimension}:</span>
                <span className="font-medium text-ink">{n.value}</span>
                <span className="font-mono font-semibold text-success">+{Math.round(n.delta * 100)}%</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
