"use client";

import { ChromeButton, ChromeFill, SENDING_NEEDS } from "./ChromeFill";
import Link from "next/link";
import { useState } from "react";
import { api, type QueueEntry, type QueueFeed } from "@/lib/api";
import { usePolling } from "@/lib/use-polling";
import { usePanel } from "./AppShell";
import { CompanyLogo } from "./CompanyLogo";

const button = "inline-flex min-h-9 items-center justify-center rounded-lg border border-line bg-surface px-3 text-[13px] font-medium text-ink no-underline hover:bg-tint disabled:opacity-50";
const primary = "min-h-9 rounded-lg bg-ink px-5 text-[13px] font-semibold text-bg hover:opacity-90 disabled:opacity-50";

function Autopilot({ feed, refresh }: { feed: QueueFeed; refresh: () => Promise<void> }) {
  const { calibration, dailyCap, autopilot } = feed;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function toggle() {
    setBusy(true);
    const res = await api.saveNoriSettings({ paused: !autopilot.paused });
    setError(res.ok ? "" : res.error);
    await refresh();
    setBusy(false);
  }

  return (
    <section aria-label="Autopilot" className="flex flex-wrap items-center gap-4 rounded-xl border border-line bg-surface p-5">
      <div className="min-w-48 flex-1">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <span className={`size-2 rounded-full ${autopilot.paused || !autopilot.enabled ? "bg-ink-2" : calibration.unlocked ? "bg-success" : "bg-info"}`} />
          {!calibration.unlocked ? `Calibration ${calibration.used}/${calibration.target}` : `Auto Apply ${autopilot.enabled && !autopilot.paused ? "ON" : "OFF"}`}
          {autopilot.paused && " · Paused"}
        </div>
        {!calibration.unlocked && (
          <>
            <progress aria-label="Submitted applications" value={calibration.used} max={calibration.target} className="mt-2 block h-1.5 w-full max-w-sm accent-info" />
            <p className="mt-2 text-[13px] text-ink-2">Approve each application until {calibration.target} have been submitted. Then Auto Apply can get strong matches ready by itself, on an active schedule. You still send each one.</p>
          </>
        )}
        {autopilot.paused && <p className="mt-2 text-[13px] text-ink-2">While paused, Nori prepares only what you ask for.</p>}
        {error && <p role="alert" className="mt-2 text-danger">{error}</p>}
      </div>
      <span className="text-[13px] text-ink-2">Daily cap <strong className="ml-1 font-mono text-ink">{dailyCap.used}/{dailyCap.limit}</strong></span>
      <div className="flex gap-2">
        <Link href="/nori" className={button}>Schedule &amp; limits</Link>
        <button className={button} disabled={busy} onClick={() => void toggle()}>{autopilot.paused ? "Resume" : "Pause"}</button>
      </div>
    </section>
  );
}

/** Applications ready to go: Start opens them as filled tabs in this Chrome, and the person sends each one. */
function Ready({ ready, refresh }: { ready: QueueFeed["ready"]; refresh: () => Promise<void> }) {
  if (!ready.length) return null;
  const names = ready.slice(0, 3).map((r) => `${r.title} at ${r.companyName}`).join(", ");
  return (
    <section aria-label="Ready to send" className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-5 text-[13px] text-ink-2">
      <h2 className="text-lg font-semibold tracking-tight text-ink">Ready to send <span className="font-mono text-sm font-normal text-ink-2">{ready.length}</span></h2>
      <p>{names}{ready.length > 3 && ` and ${ready.length - 3} more`}</p>
      <p>Start opens up to 5 of them in this browser with the form filled in. Check each one and press Submit yourself; the next ones open as you send them.</p>
      <ChromeButton id={ready.map((r) => r.id).join(",")} onNews={() => void refresh()} className={primary}>Start</ChromeButton>
      <p>{SENDING_NEEDS}</p>
    </section>
  );
}

function Answers({ jobId }: { jobId: string }) {
  const { data, error } = usePolling(jobId, () => api.jobPreview(jobId), 120_000);
  if (!data) return <p>{error ?? "Loading answers…"}</p>;
  if (!data.available) return <p>{data.reason}</p>;
  return (
    <dl className="grid max-h-60 gap-2 overflow-y-auto">
      {data.questions.map((q) => (
        <div key={q.key}>
          <dt className="font-medium text-ink">{q.label}</dt>
          <dd>{q.answer ?? (q.status === "skip" ? "Skipped" : "Needs your answer")}</dd>
        </div>
      ))}
    </dl>
  );
}

function MatchCard({ entry, refresh, capped, paused }: { paused: boolean; entry: QueueEntry; refresh: () => Promise<void>; capped: boolean }) {
  const { job, jobId, application } = entry;
  const { openApplication, unverified } = usePanel();
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const inProgress = entry.status === "applied" && application;
  async function act(action: "send" | "skip" | "review") {
    setError("");
    setBusy(true);
    if (action === "skip") {
      const r = await api.dismiss(jobId);
      if (r.ok) await refresh();
      else setError(r.error);
    } else {
      const r = action === "send" ? await api.applyAndSend(jobId) : await api.apply(jobId);
      if (r.ok) openApplication(r.data.id);
      else setError(r.error);
    }
    setBusy(false);
  }
  return (
    <article className="rounded-xl border border-line bg-surface p-4">
      <div className="flex items-start gap-3">
        <CompanyLogo name={job.companyName ?? ""} url={job.companyLogoUrl} />
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] leading-5 font-semibold">
            <Link href={`/jobs?job=${jobId}`} className="text-ink no-underline hover:underline">{job.title}</Link>
          </h3>
          <p className="mt-1 text-[13px] text-ink-2">{[job.companyName, entry.locationNames?.join(" / ") || job.location, job.atsType].filter(Boolean).join(" · ")}</p>
        </div>
        <span className="rounded-md bg-success-tint px-2 py-1 font-mono text-xs font-semibold text-success">{Math.round(entry.fit * 100)}% fit</span>
      </div>
      {inProgress ? (
        <>
          <Link className="mt-3 inline-block text-[13px] font-medium text-info" href={`/applications/${inProgress.id}`}>
            {inProgress.status === "submitted" ? "Submitted today" : inProgress.status.replaceAll("_", " ")} · View application →
          </Link>
          <ChromeFill application={inProgress} job={job} />
        </>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            {entry.matched.slice(0, 4).map((skill, i) => <span className="rounded-md bg-tint px-2 py-1" key={i}>{skill}</span>)}
          </div>
          <p className="mt-2 text-[13px] text-ink-2">
            {entry.laneReason ?? (entry.lane === "auto" ? "Eligible for Auto Apply" : "Needs your review")}
            {entry.missing[0] && ` · Missing: ${entry.missing[0]}`}
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button type="button" aria-expanded={expanded} className="mr-auto py-2 text-[13px] font-medium text-info" onClick={() => setExpanded(!expanded)}>
              Review PDF &amp; Answers {expanded ? "−" : "+"}
            </button>
            <button className={button} disabled={busy} onClick={() => void act("skip")}>Skip</button>
            {paused ? (
              <button className={primary} disabled={busy} onClick={() => void act("review")}>Prepare for review</button>
            ) : (
              <button className={primary} disabled={busy || unverified || capped} onClick={() => void act("send")}>{capped ? "At daily cap" : "Apply"}</button>
            )}
          </div>
          {expanded && (
            <div className="mt-3 space-y-3 border-t border-line pt-3 text-[13px] text-ink-2">
              <p>Prepare a tailored PDF for review in Applications. Nothing is sent until you press Submit yourself.</p>
              {!paused && <button className={button} disabled={busy} onClick={() => void act("review")}>Prepare for review</button>}
              <Answers jobId={jobId} />
            </div>
          )}
          {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
        </>
      )}
    </article>
  );
}

export function Queue() {
  const { data, error, refresh } = usePolling("queue", api.queue, 30_000);
  return (
    <main id="main" className="mx-auto flex w-full max-w-[1180px] flex-col gap-6 px-4 py-6 tablet:px-6 laptop:px-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[24px] font-semibold tracking-tight">Queue</h1>
        <Link href="/jobs" className={button}>Explore / Search →</Link>
      </header>
      {error && <p role="alert" className="text-sm text-danger">{error} <button onClick={() => void refresh()} className="underline">Retry</button></p>}
      {!data && !error && <p role="status">Loading your queue…</p>}
      {data && (
        <>
          <Autopilot feed={data} refresh={refresh} />
          <Ready ready={data.ready} refresh={refresh} />
          {([
            ["A", "Auto Apply", data.laneA, "Eligible matches (80%+), work in progress and today’s submissions."],
            ["B", "Quick Review", data.laneB, data.autopilot.paused ? "Prepare a draft without approving a send." : "Apply gets it ready for you to send from your own Chrome. Review first to check your PDF and answers."],
          ] as const).map(([key, title, entries, hint]) => (
            <section key={key} aria-label={title}>
              <div className="flex items-center gap-2">
                <span className="rounded-md bg-tint px-2 py-1 text-xs font-medium text-ink-2">Lane {key}</span>
                <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
                <span className="font-mono text-sm text-ink-2">{entries.length}</span>
              </div>
              <p className="mt-1 mb-3 text-[13px] text-ink-2">{hint}</p>
              {entries.length ? (
                <div className="grid items-start gap-3 laptop:grid-cols-2">
                  {entries.map((entry) => <MatchCard key={entry.id} entry={entry} refresh={refresh} paused={data.autopilot.paused} capped={data.dailyCap.used >= data.dailyCap.limit} />)}
                </div>
              ) : (
                <p className="rounded-xl border border-dashed border-line p-5 text-center text-sm text-ink-2">
                  {key === "A" ? (data.calibration.unlocked ? "No auto matches right now." : "Strong matches go to Quick Review during calibration.") : "You’re caught up. New matches will appear here."}
                </p>
              )}
            </section>
          ))}
        </>
      )}
    </main>
  );
}
