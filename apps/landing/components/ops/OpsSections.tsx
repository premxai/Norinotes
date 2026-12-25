"use client";

import { useState } from "react";
import type { OpsOverview } from "@/lib/api";
import { AtsReliabilityPanel } from "./OpsCharts";
import { fmtAgo, fmtDurationSec, fmtExact, fmtNum, fmtUptime, humanizeReason, statusMeta, type Palette } from "./ops-theme";

/** Section 3: Funnel, Onboarding Drop-off, Matching Engagement & Real Employer Outcomes. */
export function FunnelOutcomesSection({ data, p }: { data: OpsOverview; p: Palette }) {
  const { onboarding, outcomes, engagement, users } = data;
  const maxInbox = Math.max(...outcomes.inboxByKind7d.map((x) => x.count), 1);
  const maxSkip = Math.max(...engagement.topSkipReasons.map((x) => x.count), 1);
  const totalGraph = Math.max(1, engagement.graphSources.done + engagement.graphSources.failed + engagement.graphSources.pending);

  return (
    <div className="space-y-5">
      {/* Employer Outcomes Hero Lattice */}
      <section className="rounded-[8px] border p-5" style={{ backgroundColor: p.card, borderColor: p.border }}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold tracking-[-0.01em]" style={{ color: p.ink }}>
              Employer Outcomes &amp; Real-World Conversion
            </h2>
            <p className="mt-0.5 text-[12px]" style={{ color: p.muted }}>
              Submitted applications through confirmation emails, replies, interviews &amp; offers
            </p>
          </div>
          <span
            className="rounded-[5px] border px-2 py-0.5 font-mono text-[11px]"
            style={{ borderColor: p.border, backgroundColor: p.bg, color: p.sage }}
          >
            {outcomes.interviewRatePer100.toFixed(2)} interviews / 100 apps
          </span>
        </div>

        <div
          className="mt-4 grid grid-cols-2 divide-y rounded-[6px] border tablet:grid-cols-6 tablet:divide-x tablet:divide-y-0"
          style={{ borderColor: p.border, backgroundColor: p.bg }}
        >
          {[
            { label: "Submitted", val: fmtExact(outcomes.submittedTotal), sub: "all-time sent", color: p.ink },
            { label: "Confirmed Receipt", val: fmtExact(outcomes.confirmedTotal), sub: `${outcomes.confirmationRatePct}% confirmed`, color: p.blue },
            { label: "Employer Replies", val: fmtExact(outcomes.replies), sub: "inbox + manual", color: p.blue },
            { label: "Interviews", val: fmtExact(outcomes.interviews), sub: `${outcomes.interviewRatePer100}% of sent`, color: p.sage },
            { label: "Offers", val: fmtExact(outcomes.offers), sub: "logged offers", color: p.sage },
            { label: "Rejections", val: fmtExact(outcomes.rejections), sub: "closed loops", color: p.terracotta },
          ].map((c) => (
            <div key={c.label} className="px-3.5 py-3" style={{ borderColor: p.border }}>
              <div className="text-[11px]" style={{ color: p.muted }}>
                {c.label}
              </div>
              <div className="mt-1 font-mono text-[18px] font-semibold tabular-nums" style={{ color: c.color }}>
                {c.val}
              </div>
              <div className="mt-0.5 text-[11px]" style={{ color: p.muted }}>
                {c.sub}
              </div>
            </div>
          ))}
        </div>

        {/* Owned Inbox 7D Classification */}
        <div className="mt-4 border-t pt-4" style={{ borderColor: p.border }}>
          <div className="flex items-center justify-between text-[12px]">
            <span className="font-medium" style={{ color: p.secondary }}>
              Owned Inbox Auto-Classification (7D)
            </span>
            <span className="font-mono text-[11px]" style={{ color: p.muted }}>
              {fmtExact(outcomes.inboxByKind7d.reduce((s, r) => s + r.count, 0))} emails classified
            </span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2.5 tablet:grid-cols-3 laptop:grid-cols-6">
            {outcomes.inboxByKind7d.map((item) => {
              const pct = Math.round((item.count / maxInbox) * 100);
              const tone =
                item.kind === "interview"
                  ? p.sage
                  : item.kind === "confirmation" || item.kind === "reply"
                    ? p.blue
                    : item.kind === "code"
                      ? p.ochre
                      : item.kind === "rejection"
                        ? p.terracotta
                        : p.stone;
              return (
                <div key={item.kind} className="rounded-[6px] border px-3 py-2" style={{ backgroundColor: p.bg, borderColor: p.border }}>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="capitalize" style={{ color: p.secondary }}>
                      {item.kind}
                    </span>
                    <span className="font-mono font-semibold tabular-nums" style={{ color: p.ink }}>
                      {fmtExact(item.count)}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-[2px]" style={{ backgroundColor: p.raised }}>
                    <div className="h-full rounded-[2px]" style={{ width: `${Math.max(pct, 4)}%`, backgroundColor: tone }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Onboarding Waterfall + Matching & Engagement */}
      <div className="grid grid-cols-1 gap-5 laptop:grid-cols-12">
        {/* Onboarding Drop-off */}
        <section className="rounded-[8px] border p-5 laptop:col-span-7" style={{ backgroundColor: p.card, borderColor: p.border }}>
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold tracking-[-0.01em]" style={{ color: p.ink }}>
                Onboarding Drop-Off Funnel
              </h2>
              <p className="mt-0.5 text-[12px]" style={{ color: p.muted }}>
                Where users progress vs pause between Resume Upload and Done
              </p>
            </div>
            <span className="font-mono text-[11px]" style={{ color: p.muted }}>
              {users.total > 0 ? `${Math.round((users.onboarded / users.total) * 100)}% completion` : "—"}
            </span>
          </div>

          <div className="mt-4 space-y-3">
            {onboarding.steps.map((s, idx) => {
              const prevReached = idx > 0 ? (onboarding.steps[idx - 1]?.reached ?? s.reached) : s.reached;
              const drop = idx > 0 ? Math.max(0, prevReached - s.reached) : 0;
              const isDone = s.step === "done";
              return (
                <div key={s.step}>
                  <div className="flex items-center justify-between gap-2 text-[12px]">
                    <div className="flex items-center gap-2">
                      <span className="font-medium" style={{ color: isDone ? p.sage : p.ink }}>
                        {s.label}
                      </span>
                      {!isDone && s.currentHere > 0 && (
                        <span className="rounded px-1.5 py-0.5 font-mono text-[10px]" style={{ backgroundColor: p.raised, color: p.muted }}>
                          {s.currentHere} paused here
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2.5 font-mono tabular-nums">
                      {drop > 0 && (
                        <span className="text-[11px]" style={{ color: p.terracotta }}>
                          -{drop}
                        </span>
                      )}
                      <span className="font-semibold" style={{ color: p.ink }}>
                        {fmtExact(s.reached)}
                      </span>
                      <span className="w-9 text-right text-[11px]" style={{ color: p.muted }}>
                        {s.pctOfTotal}%
                      </span>
                    </div>
                  </div>
                  <div className="mt-1.5 h-2 w-full overflow-hidden rounded-[2px]" style={{ backgroundColor: p.raised }}>
                    <div
                      className="h-full rounded-[2px]"
                      style={{ width: `${Math.max(s.pctOfTotal, 2)}%`, backgroundColor: isDone ? p.sage : p.blue }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Matching Quality, Nori Chat & Graph Imports */}
        <section className="rounded-[8px] border p-5 laptop:col-span-5" style={{ backgroundColor: p.card, borderColor: p.border }}>
          <h2 className="text-[14px] font-semibold tracking-[-0.01em]" style={{ color: p.ink }}>
            Matching Quality &amp; Product Engagement (7D)
          </h2>
          <p className="mt-0.5 text-[12px]" style={{ color: p.muted }}>
            Shortlist Apply vs Skip signals, Nori chat quality &amp; career graph sync
          </p>

          {/* Apply vs Skip stacked bar */}
          <div className="mt-4 rounded-[6px] border p-3.5" style={{ backgroundColor: p.bg, borderColor: p.border }}>
            <div className="flex items-baseline justify-between">
              <span className="text-[12px] font-medium" style={{ color: p.secondary }}>
                Shortlist Apply Rate
              </span>
              <span className="font-mono text-[15px] font-semibold tabular-nums" style={{ color: p.sage }}>
                {engagement.applyRatePct}%
              </span>
            </div>
            <div className="mt-2 flex h-2.5 w-full overflow-hidden rounded-[3px]" style={{ backgroundColor: p.raised }}>
              <div style={{ width: `${engagement.applyRatePct}%`, backgroundColor: p.sage }} />
              <div style={{ width: `${Math.max(0, 100 - engagement.applyRatePct)}%`, backgroundColor: p.stone }} />
            </div>
            <div className="mt-1.5 flex justify-between font-mono text-[11px]" style={{ color: p.muted }}>
              <span style={{ color: p.sage }}>{fmtExact(engagement.shortlistApplied7d)} applied</span>
              <span>{fmtExact(engagement.shortlistSkipped7d)} skipped</span>
            </div>

            {engagement.topSkipReasons.length > 0 && (
              <div className="mt-3 space-y-1.5 border-t pt-3" style={{ borderColor: p.border }}>
                <div className="text-[11px]" style={{ color: p.muted }}>
                  Top Skip Reasons (7D)
                </div>
                {engagement.topSkipReasons.map((r) => (
                  <div key={r.reason} className="flex items-center gap-2 text-[11px]">
                    <span className="w-24 truncate" style={{ color: p.secondary }}>
                      {humanizeReason(r.reason)}
                    </span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-[2px]" style={{ backgroundColor: p.raised }}>
                      <div style={{ width: `${Math.round((r.count / maxSkip) * 100)}%`, backgroundColor: p.ochre }} className="h-full" />
                    </div>
                    <span className="w-9 text-right font-mono tabular-nums" style={{ color: p.ink }}>
                      {r.count}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 4 engagement metrics */}
          <div className="mt-3 grid grid-cols-2 gap-2.5">
            {[
              { label: "Tailored Resumes", val: fmtExact(engagement.tailoredResumes7d), sub: "PDFs built (7d)" },
              { label: "Saved Bookmarks", val: fmtExact(engagement.bookmarks7d), sub: "jobs saved (7d)" },
              {
                label: "Nori Chat Turns",
                val: fmtExact(engagement.chatMessages7d),
                sub: `${engagement.chatUndoRatePct}% undo rate (${engagement.chatUndos7d})`,
              },
              {
                label: "Graph Sources",
                val: `${Math.round((engagement.graphSources.done / totalGraph) * 100)}%`,
                sub: `${engagement.graphSources.done} ok · ${engagement.graphSources.failed} fail`,
              },
            ].map((item) => (
              <div key={item.label} className="rounded-[6px] border px-3 py-2.5" style={{ backgroundColor: p.bg, borderColor: p.border }}>
                <div className="text-[11px]" style={{ color: p.muted }}>
                  {item.label}
                </div>
                <div className="mt-0.5 font-mono text-[15px] font-semibold tabular-nums" style={{ color: p.ink }}>
                  {item.val}
                </div>
                <div className="mt-0.5 text-[11px]" style={{ color: p.muted }}>
                  {item.sub}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

/** Section 4: Apply Pipeline Latency, Stuck Runs, Captcha/Pause Reasons, ATS SLOs & Error Stream. */
export function ApplyAtsSection({ data, p }: { data: OpsOverview; p: Palette }) {
  const [atsFilter, setAtsFilter] = useState<string>("all");
  const { applyHealth, applications, recentErrors } = data;
  const filteredErrors = recentErrors.filter((e) => atsFilter === "all" || e.atsType === atsFilter);
  const maxPause = Math.max(...applyHealth.pauseReasons7d.map((r) => r.count), 1);

  return (
    <div className="space-y-5">
      {/* Top 4 Apply Health KPIs */}
      <section
        className="grid grid-cols-2 divide-y rounded-[8px] border tablet:grid-cols-4 tablet:divide-x tablet:divide-y-0"
        style={{ backgroundColor: p.card, borderColor: p.border }}
      >
        {[
          { label: "Apply Duration p50", val: fmtDurationSec(applyHealth.p50DurationSec), sub: "median queued → submitted", color: p.ink },
          { label: "Apply Duration p95", val: fmtDurationSec(applyHealth.p95DurationSec), sub: "tail latency (7d)", color: p.blue },
          {
            label: "Stuck Runs (>15m)",
            val: String(applyHealth.stuckCount),
            sub: applyHealth.stuckCount > 0 ? "needs inspection" : "all runners moving",
            color: applyHealth.stuckCount > 0 ? p.terracotta : p.sage,
          },
          { label: "Active Apply Locks", val: String(applyHealth.activeLocks), sub: "company/user leases held", color: p.ink },
        ].map((c) => (
          <div key={c.label} className="p-4" style={{ borderColor: p.border }}>
            <div className="text-[11px]" style={{ color: p.muted }}>
              {c.label}
            </div>
            <div className="mt-1 font-mono text-[22px] font-semibold tabular-nums" style={{ color: c.color }}>
              {c.val}
            </div>
            <div className="mt-1 text-[11px]" style={{ color: p.muted }}>
              {c.sub}
            </div>
          </div>
        ))}
      </section>

      {/* ATS SLO Reliability + Pause/Captcha Reasons & Queue States */}
      <div className="grid grid-cols-1 gap-5 laptop:grid-cols-12">
        <div className="laptop:col-span-6">
          <AtsReliabilityPanel byAts={applications.byAts} p={p} />
        </div>

        <section className="rounded-[8px] border p-5 laptop:col-span-6" style={{ backgroundColor: p.card, borderColor: p.border }}>
          <h2 className="text-[14px] font-semibold tracking-[-0.01em]" style={{ color: p.ink }}>
            Captcha &amp; User-Handoff Reasons (7D)
          </h2>
          <p className="mt-0.5 text-[12px]" style={{ color: p.muted }}>
            Why automated runs pause and request human completion
          </p>

          <div className="mt-4 space-y-2.5">
            {applyHealth.pauseReasons7d.length === 0 ? (
              <div className="rounded-[6px] border py-6 text-center text-[12px]" style={{ borderColor: p.border, backgroundColor: p.bg, color: p.muted }}>
                No paused runs recorded in the last 7 days.
              </div>
            ) : (
              applyHealth.pauseReasons7d.map((item) => (
                <div key={item.reason} className="flex items-center gap-3 text-[12px]">
                  <span className="w-36 truncate font-mono text-[11px]" style={{ color: p.secondary }}>
                    {humanizeReason(item.reason)}
                  </span>
                  <div className="h-2 flex-1 overflow-hidden rounded-[2px]" style={{ backgroundColor: p.raised }}>
                    <div className="h-full rounded-[2px]" style={{ width: `${Math.round((item.count / maxPause) * 100)}%`, backgroundColor: p.ochre }} />
                  </div>
                  <span className="w-10 text-right font-mono text-[12px] font-semibold tabular-nums" style={{ color: p.ink }}>
                    {item.count}
                  </span>
                </div>
              ))
            )}
          </div>

          <div className="mt-5 border-t pt-4" style={{ borderColor: p.border }}>
            <div className="text-[11px] font-medium" style={{ color: p.muted }}>
              Live Application Pipeline States
            </div>
            <div className="mt-2.5 grid grid-cols-4 gap-2">
              {[
                ["Queued", applications.statusCounts.queued ?? 0, p.blue],
                ["Applying", applications.statusCounts.applying ?? 0, p.blue],
                ["2FA Code", applications.statusCounts.awaiting_code ?? 0, p.ochre],
                ["Needs User", applications.statusCounts.needs_user ?? 0, p.ochre],
                ["Send from Chrome", applications.statusCounts.ready_to_finish ?? 0, p.stone],
                ["Submitted", applications.statusCounts.submitted ?? 0, p.sage],
                ["Failed", applications.statusCounts.failed ?? 0, p.terracotta],
                ["Preparing", applications.statusCounts.preparing ?? 0, p.secondary],
              ].map(([label, val, color]) => (
                <div key={String(label)} className="rounded-[6px] border px-2.5 py-2" style={{ backgroundColor: p.bg, borderColor: p.border }}>
                  <div className="text-[11px]" style={{ color: p.muted }}>
                    {label}
                  </div>
                  <div className="mt-0.5 font-mono text-[14px] font-semibold tabular-nums" style={{ color: String(color) }}>
                    {fmtExact(Number(val))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Stuck Runs Watchlist */}
      {applyHealth.stuckRuns.length > 0 && (
        <section className="rounded-[8px] border p-5" style={{ backgroundColor: p.card, borderColor: p.terracotta }}>
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold" style={{ color: p.terracotta }}>
                Stuck Runs Watchlist ({applyHealth.stuckRuns.length})
              </h2>
              <p className="mt-0.5 text-[12px]" style={{ color: p.muted }}>
                Applications in applying / preparing / awaiting_code without progress for over 15 minutes
              </p>
            </div>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-left text-[12px]">
              <thead>
                <tr className="border-b text-[11px]" style={{ borderColor: p.border, color: p.muted }}>
                  <th className="py-1.5 pr-3">Status</th>
                  <th className="px-2 py-1.5">ATS</th>
                  <th className="px-2 py-1.5">Company &amp; Role</th>
                  <th className="py-1.5 pl-2 text-right">Stuck For</th>
                </tr>
              </thead>
              <tbody>
                {applyHealth.stuckRuns.map((s) => (
                  <tr key={s.id} className="border-b last:border-b-0" style={{ borderColor: p.grid }}>
                    <td className="py-2 pr-3 font-mono text-[11px]" style={{ color: p.ochre }}>
                      {s.status}
                    </td>
                    <td className="px-2 py-2 font-mono text-[11px] uppercase" style={{ color: p.secondary }}>
                      {s.atsType}
                    </td>
                    <td className="px-2 py-2">
                      <span className="font-medium" style={{ color: p.ink }}>
                        {s.companyName}
                      </span>
                      <span style={{ color: p.muted }}> · {s.jobTitle}</span>
                    </td>
                    <td className="py-2 pl-2 text-right font-mono font-semibold tabular-nums" style={{ color: p.terracotta }}>
                      {s.stuckMinutes}m
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Sanitized Apply Failures Table */}
      <section className="rounded-[8px] border p-5" style={{ backgroundColor: p.card, borderColor: p.border }}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[14px] font-semibold tracking-[-0.01em]" style={{ color: p.ink }}>
              Recent Apply Failures &amp; Incidents
            </h2>
            <p className="mt-0.5 text-[12px]" style={{ color: p.muted }}>
              Sanitized failure stream (zero user PII)
            </p>
          </div>
          <div className="flex flex-wrap gap-1 text-[11px]">
            {["all", "greenhouse", "ashby", "lever", "workday"].map((ats) => (
              <button
                key={ats}
                type="button"
                onClick={() => setAtsFilter(ats)}
                className="cursor-pointer rounded-[5px] border px-2.5 py-1 font-medium capitalize"
                style={{
                  borderColor: atsFilter === ats ? p.borderStrong : p.border,
                  backgroundColor: atsFilter === ats ? p.hover : p.bg,
                  color: atsFilter === ats ? p.ink : p.muted,
                }}
              >
                {ats}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          {filteredErrors.length === 0 ? (
            <div className="rounded-[6px] border py-8 text-center text-[13px]" style={{ borderColor: p.border, backgroundColor: p.bg, color: p.muted }}>
              No recent failures for this filter.
            </div>
          ) : (
            <table className="w-full min-w-[640px] border-collapse text-left text-[12px]">
              <thead>
                <tr className="border-b text-[11px] font-medium" style={{ borderColor: p.border, color: p.muted }}>
                  <th className="py-2 pr-3">ATS</th>
                  <th className="px-2 py-2">Company &amp; Role</th>
                  <th className="px-2 py-2">Failure Reason</th>
                  <th className="py-2 pl-2 text-right">When</th>
                </tr>
              </thead>
              <tbody>
                {filteredErrors.map((err) => (
                  <tr key={err.id} className="border-b last:border-b-0" style={{ borderColor: p.grid }}>
                    <td className="py-2.5 pr-3">
                      <span
                        className="rounded-[4px] px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase"
                        style={{ backgroundColor: p.terracottaSoft, color: p.terracotta }}
                      >
                        {err.atsType}
                      </span>
                    </td>
                    <td className="px-2 py-2.5 whitespace-nowrap">
                      <span className="font-medium" style={{ color: p.ink }}>
                        {err.companyName}
                      </span>
                      <span style={{ color: p.muted }}> · {err.jobTitle}</span>
                    </td>
                    <td className="px-2 py-2.5 font-mono text-[11px]" style={{ color: p.secondary }}>
                      {err.error}
                    </td>
                    <td className="py-2.5 pl-2 text-right font-mono text-[11px] whitespace-nowrap" style={{ color: p.muted }}>
                      {fmtAgo(err.updatedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}

/** Section 5: Live API Telemetry, Worker Heartbeats, Services Matrix, Telegram Outbox, Scraper Boards & Security. */
/** The weekly missed-jobs check: how much of a public job file Nori has, and why it lacks the rest. */
function MissedJobs({ missed, p }: { missed: NonNullable<OpsOverview["missedJobs"]>; p: Palette }) {
  const box = { backgroundColor: p.bg, borderColor: p.border };
  return (
    <section className="rounded-[8px] border p-5" style={{ backgroundColor: p.card, borderColor: p.border }}>
      <h2 className="text-[14px] font-semibold tracking-[-0.01em]" style={{ color: p.ink }}>
        Missed Jobs
      </h2>
      <p className="mt-0.5 text-[12px]" style={{ color: p.muted }}>
        {missed.ranAt
          ? `${fmtExact(missed.jobs)} US jobs posted in ${missed.days} days, from a public file · checked ${fmtAgo(missed.ranAt)}`
          : "No check has worked yet"}
      </p>
      {missed.error && (
        <p className="mt-2 text-[12px]" style={{ color: p.ochre }}>
          The last check failed: {missed.error}
        </p>
      )}
      {missed.ranAt && (
        <>
          <p className="mt-3 text-[13px]" style={{ color: p.ink }}>
            Nori has about <strong>{missed.foundPct}%</strong> of them
            {missed.supportedPct !== null && <>, and <strong>{missed.supportedPct}%</strong> of those on the job systems it reads</>}.
          </p>
          <div className="mt-4 grid grid-cols-1 items-start gap-6 laptop:grid-cols-2">
            <table className="w-full text-left text-[12px]" style={{ color: p.ink }}>
              <caption className="pb-1 text-left text-[11px]" style={{ color: p.muted }}>Why the others are missing (estimate)</caption>
              <tbody>
                {missed.reasons.map((r) => (
                  <tr key={r.label} className="border-t" style={{ borderColor: p.border }}>
                    <td className="py-1.5">{r.label}</td>
                    <td className="py-1.5 text-right font-mono tabular-nums">{fmtNum(r.jobs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <table className="w-full text-left text-[12px]" style={{ color: p.ink }}>
              <caption className="pb-1 text-left text-[11px]" style={{ color: p.muted }}>Largest job systems</caption>
              <thead>
                <tr style={{ color: p.muted }}>
                  <th scope="col" className="py-1.5 font-normal">System</th>
                  <th scope="col" className="py-1.5 text-right font-normal">Jobs</th>
                  <th scope="col" className="py-1.5 pl-4 text-right font-normal">Nori has</th>
                  <th scope="col" className="py-1.5 pl-4 font-normal">Main reason missing</th>
                </tr>
              </thead>
              <tbody>
                {missed.systems.map((s) => (
                  <tr key={s.system} className="border-t" style={{ borderColor: p.border }}>
                    <td className="py-1.5 font-mono">{s.system}</td>
                    <td className="py-1.5 pl-3 text-right font-mono tabular-nums">{fmtNum(s.jobs)}</td>
                    <td className="py-1.5 pl-4 text-right font-mono tabular-nums">{s.foundPct === null ? "—" : `${s.foundPct}%`}</td>
                    <td className="py-1.5 pl-4" style={{ color: p.muted }}>{s.mainReason ?? "None missing"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {missed.companies.length > 0 && (
            <p className="mt-4 rounded-[6px] border px-3 py-2 text-[12px]" style={{ ...box, color: p.muted }}>
              Seen missing in the sample: {missed.companies.map((c) => `${c.name} (${c.system}: ${c.reason.toLowerCase()})`).join(", ")}
            </p>
          )}
        </>
      )}
    </section>
  );
}

export function InfraApiSection({ data, p }: { data: OpsOverview; p: Palette }) {
  const { apiTelemetry: apiM, workerFreshness, services, telegramOutbox, inventory, security } = data;
  const totalReq = Math.max(1, apiM.requests1h);
  const okPct = (apiM.status2xx / totalReq) * 100;
  const err4xxPct = (apiM.status4xx / totalReq) * 100;
  const err5xxPct = (apiM.status5xx / totalReq) * 100;

  return (
    <div className="space-y-5">
      {/* Live API HTTP Telemetry & Route Latency */}
      <section className="rounded-[8px] border p-5" style={{ backgroundColor: p.card, borderColor: p.border }}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold tracking-[-0.01em]" style={{ color: p.ink }}>
              Live API HTTP Telemetry (Rolling 1H)
            </h2>
            <p className="mt-0.5 text-[12px]" style={{ color: p.muted }}>
              In-process latency percentiles, status codes &amp; rate-limit triggers across routes
            </p>
          </div>
          <span className="font-mono text-[11px]" style={{ color: p.muted }}>
            Process uptime {fmtUptime(apiM.uptimeSec)}
          </span>
        </div>

        <div
          className="mt-4 grid grid-cols-2 divide-y rounded-[6px] border tablet:grid-cols-6 tablet:divide-x tablet:divide-y-0"
          style={{ borderColor: p.border, backgroundColor: p.bg }}
        >
          {[
            { label: "Requests (1H)", val: fmtNum(apiM.requests1h), sub: `${(apiM.requests1h / 60).toFixed(1)} req/min`, color: p.ink },
            { label: "Latency p50", val: `${apiM.p50Ms}ms`, sub: "median", color: p.sage },
            { label: "Latency p95", val: `${apiM.p95Ms}ms`, sub: "95th percentile", color: p.blue },
            { label: "Latency p99", val: `${apiM.p99Ms}ms`, sub: "tail spike", color: apiM.p99Ms > 800 ? p.ochre : p.secondary },
            { label: "5xx Error Rate", val: `${apiM.errorRate5xxPct}%`, sub: `${apiM.status5xx} server errs`, color: apiM.status5xx > 0 ? p.terracotta : p.sage },
            { label: "429 Rate Limits", val: fmtExact(apiM.status429), sub: `${apiM.status4xx} total 4xx`, color: apiM.status429 > 20 ? p.ochre : p.secondary },
          ].map((c) => (
            <div key={c.label} className="px-3.5 py-2.5" style={{ borderColor: p.border }}>
              <div className="text-[11px]" style={{ color: p.muted }}>
                {c.label}
              </div>
              <div className="mt-0.5 font-mono text-[16px] font-semibold tabular-nums" style={{ color: c.color }}>
                {c.val}
              </div>
              <div className="mt-0.5 text-[11px]" style={{ color: p.muted }}>
                {c.sub}
              </div>
            </div>
          ))}
        </div>

        {/* Status code distribution bar */}
        <div className="mt-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span style={{ color: p.secondary }}>HTTP Status Distribution</span>
            <div className="flex items-center gap-3 font-mono tabular-nums" style={{ color: p.muted }}>
              <span style={{ color: p.sage }}>2xx {okPct.toFixed(1)}%</span>
              <span style={{ color: p.ochre }}>4xx {err4xxPct.toFixed(1)}%</span>
              <span style={{ color: p.terracotta }}>5xx {err5xxPct.toFixed(2)}%</span>
            </div>
          </div>
          <div className="mt-1.5 flex h-2 w-full overflow-hidden rounded-[3px]" style={{ backgroundColor: p.raised }}>
            <div style={{ width: `${okPct}%`, backgroundColor: p.sage }} />
            <div style={{ width: `${err4xxPct}%`, backgroundColor: p.ochre }} />
            <div style={{ width: `${err5xxPct}%`, backgroundColor: p.terracotta }} />
          </div>
        </div>

        {/* Per-route latency table */}
        {apiM.topRoutes.length > 0 && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-left text-[12px]">
              <thead>
                <tr className="border-b text-[11px] font-medium" style={{ borderColor: p.border, color: p.muted }}>
                  <th className="py-1.5 pr-3">Route</th>
                  <th className="px-2 py-1.5 text-right">Requests</th>
                  <th className="px-2 py-1.5 text-right">p50</th>
                  <th className="px-2 py-1.5 text-right">p95</th>
                  <th className="px-2 py-1.5 text-right">429</th>
                  <th className="py-1.5 pl-2 text-right">5xx</th>
                </tr>
              </thead>
              <tbody>
                {apiM.topRoutes.map((r) => (
                  <tr key={r.route} className="border-b last:border-b-0" style={{ borderColor: p.grid }}>
                    <td className="py-2 pr-3 font-mono text-[11px] font-medium" style={{ color: p.ink }}>
                      {r.route}
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums" style={{ color: p.secondary }}>
                      {fmtExact(r.requests)}
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums" style={{ color: p.secondary }}>
                      {r.p50Ms}ms
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums" style={{ color: r.p95Ms > 300 ? p.ochre : p.secondary }}>
                      {r.p95Ms}ms
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums" style={{ color: r.rate429 > 0 ? p.ochre : p.muted }}>
                      {r.rate429}
                    </td>
                    <td className="py-2 pl-2 text-right font-mono font-semibold tabular-nums" style={{ color: r.errors5xx > 0 ? p.terracotta : p.muted }}>
                      {r.errors5xx}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Worker Heartbeats + Third-Party Services */}
      <div className="grid grid-cols-1 gap-5 laptop:grid-cols-12">
        {/* Worker Heartbeat Freshness */}
        <section className="rounded-[8px] border p-5 laptop:col-span-5" style={{ backgroundColor: p.card, borderColor: p.border }}>
          <h2 className="text-[14px] font-semibold tracking-[-0.01em]" style={{ color: p.ink }}>
            Worker &amp; Pipeline Heartbeats
          </h2>
          <p className="mt-0.5 text-[12px]" style={{ color: p.muted }}>
            Last recorded database activity per background pipeline
          </p>
          <div className="mt-4 divide-y rounded-[6px] border" style={{ borderColor: p.border, backgroundColor: p.bg }}>
            {workerFreshness.map((w) => {
              const tone = w.status === "fresh" ? p.sage : w.status === "stale" ? p.terracotta : p.muted;
              const bg = w.status === "fresh" ? p.sageSoft : w.status === "stale" ? p.terracottaSoft : p.raised;
              return (
                <div key={w.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5" style={{ borderColor: p.border }}>
                  <div>
                    <div className="text-[12px] font-medium" style={{ color: p.ink }}>
                      {w.label}
                    </div>
                    <div className="font-mono text-[11px]" style={{ color: p.muted }}>
                      Last activity: {fmtAgo(w.lastAt)} · SLA &lt;{w.staleAfterMin}m
                    </div>
                  </div>
                  <span className="rounded-[4px] px-2 py-0.5 font-mono text-[10px] font-medium uppercase" style={{ backgroundColor: bg, color: tone }}>
                    {w.status}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        {/* Telegram Outbox + Scraper Health */}
        <section className="rounded-[8px] border p-5 laptop:col-span-7" style={{ backgroundColor: p.card, borderColor: p.border }}>
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold tracking-[-0.01em]" style={{ color: p.ink }}>
                Telegram Outbox &amp; Scraper Health
              </h2>
              <p className="mt-0.5 text-[12px]" style={{ color: p.muted }}>
                Notification delivery reliability &amp; job board crawl error streaks
              </p>
            </div>
            <span className="font-mono text-[11px]" style={{ color: inventory.missingDescPct7d > 5 ? p.ochre : p.sage }}>
              {inventory.missingDescPct7d}% empty descriptions (7d)
            </span>
          </div>

          <div className="mt-4 grid grid-cols-4 gap-2">
            {[
              { label: "TG Sent (7D)", val: fmtExact(telegramOutbox.sent7d), color: p.sage },
              { label: "TG Pending", val: fmtExact(telegramOutbox.pending), color: p.blue },
              { label: "TG Failed", val: fmtExact(telegramOutbox.failed7d), color: telegramOutbox.failed7d > 0 ? p.terracotta : p.muted },
              { label: "Delivery %", val: telegramOutbox.deliveryRatePct !== null ? `${telegramOutbox.deliveryRatePct}%` : "—", color: p.ink },
            ].map((k) => (
              <div key={k.label} className="rounded-[6px] border px-3 py-2" style={{ backgroundColor: p.bg, borderColor: p.border }}>
                <div className="text-[11px]" style={{ color: p.muted }}>
                  {k.label}
                </div>
                <div className="mt-0.5 font-mono text-[15px] font-semibold tabular-nums" style={{ color: k.color }}>
                  {k.val}
                </div>
              </div>
            ))}
          </div>

          {inventory.topFailingBoards.length > 0 && (
            <div className="mt-4">
              <div className="text-[11px] font-medium" style={{ color: p.muted }}>
                Top Failing Company Boards (error_streak ≥ 3)
              </div>
              <div className="mt-2 divide-y rounded-[6px] border" style={{ borderColor: p.border, backgroundColor: p.bg }}>
                {inventory.topFailingBoards.map((b) => (
                  <div key={`${b.atsType}-${b.name}`} className="flex items-center justify-between gap-3 px-3 py-2 text-[12px]" style={{ borderColor: p.border }}>
                    <div className="min-w-0">
                      <span className="font-medium" style={{ color: p.ink }}>
                        {b.name}
                      </span>
                      <span className="ml-1.5 font-mono text-[10px] uppercase" style={{ color: p.muted }}>
                        {b.atsType}
                      </span>
                      <div className="truncate font-mono text-[11px]" style={{ color: p.muted }}>
                        {b.lastError}
                      </div>
                    </div>
                    <span className="shrink-0 rounded-[4px] px-1.5 py-0.5 font-mono text-[10px] font-semibold" style={{ backgroundColor: p.ochreSoft, color: p.ochre }}>
                      {b.errorStreak}× fail
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {data.missedJobs && <MissedJobs missed={data.missedJobs} p={p} />}

      {/* Third-Party & Core Service Status */}
      <section className="rounded-[8px] border p-5" style={{ backgroundColor: p.card, borderColor: p.border }}>
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold tracking-[-0.01em]" style={{ color: p.ink }}>
              Third-Party &amp; Core Service Status
            </h2>
            <p className="mt-0.5 text-[12px]" style={{ color: p.muted }}>
              Live connectivity, fallback rates &amp; throughput across all 8 dependencies
            </p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-2.5 tablet:grid-cols-2 laptop:grid-cols-4">
          {services.map((svc) => {
            const st = statusMeta(svc.status, p);
            return (
              <div key={svc.id} className="rounded-[6px] border p-3.5" style={{ backgroundColor: p.bg, borderColor: p.border }}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: st.color }} />
                    <span className="truncate text-[13px] font-medium" style={{ color: p.ink }}>
                      {svc.name}
                    </span>
                  </div>
                  <span className="shrink-0 rounded-[4px] px-1.5 py-0.5 font-mono text-[10px] font-medium" style={{ backgroundColor: st.bg, color: st.color }}>
                    {st.label}
                  </span>
                </div>
                <div className="mt-2 truncate font-mono text-[11px]" style={{ color: p.muted }}>
                  {svc.detail}
                </div>
                <div className="mt-3 flex items-center gap-[2px]" aria-hidden="true">
                  {Array.from({ length: 20 }, (_, idx) => (
                    <span
                      key={idx}
                      className="h-2 flex-1 rounded-[1px]"
                      style={{
                        backgroundColor:
                          svc.status === "operational" ? p.sage : svc.status === "degraded" && idx > 15 ? p.ochre : svc.status === "down" ? p.terracotta : p.borderStrong,
                        opacity: svc.status === "operational" ? 0.55 + (idx / 20) * 0.45 : 0.75,
                      }}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Security & Launch Posture */}
      <section className="rounded-[8px] border p-5" style={{ backgroundColor: p.card, borderColor: p.border }}>
        <h2 className="text-[14px] font-semibold tracking-[-0.01em]" style={{ color: p.ink }}>
          Security &amp; Launch Posture
        </h2>
        <p className="mt-0.5 text-[12px]" style={{ color: p.muted }}>
          Live runtime flags and defense-in-depth protections
        </p>
        <div className="mt-4 grid grid-cols-1 gap-2.5 tablet:grid-cols-2">
          {[
            ["TRUST_PROXY (IP rate limits)", security.trustProxy, "Prevents proxy IP spoofing"],
            ["OPS_TOKEN / Admin Gate", security.opsTokenConfigured, "Protects /api/ops & /health/ai details"],
            ["Inbound Email HMAC Secret", security.inboundSecretConfigured, "Verifies Cloudflare/Postmark webhooks"],
            ["Resend Transactional Mail", security.resendConfigured, "Email verification & reply forwarding"],
            ["Telegram Webhook Channel", security.telegramConfigured, "Signed callbacks & daily digests"],
            ["S3 Artifact Sync", security.s3Configured, "Cross-process PDF & receipt storage"],
            ["ALLOW_REAL_SUBMIT", security.allowRealSubmit, security.allowRealSubmit ? "Live employer submissions ON" : "Dry-run mode"],
          ].map(([label, ok, desc]) => (
            <div key={String(label)} className="flex items-center justify-between gap-3 rounded-[6px] border px-3.5 py-2.5" style={{ borderColor: p.border, backgroundColor: p.bg }}>
              <div className="min-w-0">
                <div className="text-[12px] font-medium" style={{ color: p.ink }}>
                  {label}
                </div>
                <div className="truncate font-mono text-[11px]" style={{ color: p.muted }}>
                  {desc}
                </div>
              </div>
              <span
                className="shrink-0 rounded-[4px] px-2 py-0.5 font-mono text-[10px] font-medium"
                style={{ backgroundColor: ok ? p.sageSoft : p.ochreSoft, color: ok ? p.sage : p.ochre }}
              >
                {ok ? "ENABLED" : "MISSING"}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
