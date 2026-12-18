"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  api,
  type Aggressiveness,
  type Batch,
  type NeedsItem,
  type NoriDecision,
  type NoriMessage,
  type NoriSchedule,
  type NoriSettings,
} from "@/lib/api";
import { usePolling } from "@/lib/use-polling";
import { usePanel } from "./AppShell";
import {
  CheckIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  SendIcon,
  SparklesIcon,
  XIcon,
} from "./Icons";
import { StatusChip } from "./v2/StatusChip";

function clockOf(iso: string) {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

export function NoriV2() {
  const { open, openApplication } = usePanel();

  const settingsRes = usePolling("nori-settings", api.noriSettings, 30_000);
  const scheduleRes = usePolling("nori-schedule", api.noriSchedule, 60_000);
  const batchesRes = usePolling("nori-batches", api.batches, 10_000);
  const needsRes = usePolling("nori-needs-you", api.needsYou, 15_000);
  const decisionsRes = usePolling("nori-decisions", api.noriDecisions, 60_000);
  const statusRes = usePolling("agent-status", api.agentStatus, 30_000);

  const [messages, setMessages] = useState<NoriMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [sendingChat, setSendingChat] = useState(false);
  const [skipDraft, setSkipDraft] = useState("");
  const [batchBusy, setBatchBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [inlineAns, setInlineAns] = useState<Record<string, string>>({});
  const [resolvedNeeds, setResolvedNeeds] = useState<Set<string>>(new Set());
  const [handledDecisions, setHandledDecisions] = useState<Record<string, "sent" | "skipped">>({});

  const loadChat = useCallback(async () => {
    const r = await api.noriChat();
    if (r.ok) setMessages(r.data.messages);
  }, []);

  useEffect(() => {
    void Promise.resolve().then(loadChat);
  }, [loadChat]);

  const settings: NoriSettings = settingsRes.data?.settings ?? {
    spacingMinutes: 5,
    minFit: 0.82,
    aggressiveness: "balanced",
    skipCompanies: [],
    dailyLimit: 20,
    paused: false,
  };
  const schedule: NoriSchedule | null = scheduleRes.data?.schedule ?? null;
  const activeBatch: Batch | null =
    batchesRes.data?.batches.find((b) => b.status === "running") ?? batchesRes.data?.batches[0] ?? null;
  const needsList: NeedsItem[] = (needsRes.data?.items ?? []).filter((n) => !resolvedNeeds.has(n.applicationId));
  const askDecisions: NoriDecision[] = (decisionsRes.data?.decisions ?? []).filter((d) => d.action === "ask");
  const usedToday = statusRes.data?.usedToday ?? 0;

  async function patchSettings(patch: Partial<NoriSettings>) {
    const r = await api.saveNoriSettings(patch);
    if (r.ok) {
      void settingsRes.refresh();
      void statusRes.refresh();
    } else {
      setNotice(r.error);
    }
  }

  async function startRecommendedBatch() {
    setBatchBusy(true);
    setNotice(null);
    const r = await api.applyRecommended(10);
    setBatchBusy(false);
    if (!r.ok) return setNotice(r.error);
    setNotice(`Started batch with ${r.data.added} recommended roles.`);
    void batchesRes.refresh();
    void statusRes.refresh();
  }

  async function stopRunningBatch(id: string) {
    setBatchBusy(true);
    await api.stopBatch(id);
    setBatchBusy(false);
    void batchesRes.refresh();
  }

  async function sendChat(text: string) {
    const clean = text.trim();
    if (!clean || sendingChat) return;
    setChatInput("");
    setSendingChat(true);
    const r = await api.sendNori(clean);
    setSendingChat(false);
    if (!r.ok) return setNotice(r.error);
    setMessages((prev) => [...prev, r.data.message, r.data.reply]);
    void settingsRes.refresh();
    void batchesRes.refresh();
    void scheduleRes.refresh();
  }

  async function undoAction(undoId: string) {
    const r = await api.undoNori(undoId);
    if (r.ok) {
      setNotice(r.data.summary || "Undid last change.");
      void settingsRes.refresh();
      void loadChat();
    }
  }

  async function answerNeed(item: NeedsItem) {
    const val = (inlineAns[item.applicationId] ?? "").trim();
    if (!val) return;
    const detail = await api.application(item.applicationId);
    const q = detail.ok ? detail.data.application.pendingQuestions[0] : null;
    await api.answer(item.applicationId, { [q?.id ?? "answer"]: val });
    setResolvedNeeds((prev) => new Set(prev).add(item.applicationId));
    void needsRes.refresh();
  }

  async function finishNeed(appId: string) {
    const r = await api.finish([appId]);
    if (r.ok) {
      setResolvedNeeds((prev) => new Set(prev).add(appId));
      open({ kind: "apps", ids: r.data.applicationIds, index: 0 });
    }
  }

  return (
    <main id="main" className="mx-auto flex w-full max-w-[1320px] flex-col gap-5 px-4 py-5 tablet:px-6 laptop:px-8 laptop:py-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-ink">Auto-Apply & Nori Copilot</h1>
            <StatusChip tone={settings.paused ? "waiting" : "good"}>
              {settings.paused ? "Paused" : `Live · ${usedToday}/${settings.dailyLimit} today`}
            </StatusChip>
          </div>
          <p className="mt-0.5 text-[13px] text-ink-2">
            Direct Nori in plain English, monitor live batches, unblock parked apps, and tune guardrails.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void patchSettings({ paused: !settings.paused })}
            className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-line bg-surface px-3 text-[13px] font-medium text-ink hover:bg-tint"
          >
            {settings.paused ? <PlayIcon size={13} /> : <PauseIcon size={13} />}
            {settings.paused ? "Resume Nori" : "Pause all"}
          </button>
          <button
            type="button"
            disabled={batchBusy || settings.paused}
            onClick={() => void startRecommendedBatch()}
            className="inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-accent px-3.5 text-[13px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50"
          >
            <SparklesIcon size={13} />
            {batchBusy ? "Starting…" : "Apply for me"}
          </button>
        </div>
      </div>

      {notice && (
        <div className="flex items-center justify-between rounded-[8px] border border-info/25 bg-info-tint px-3 py-2 text-[13px] text-info">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)}>
            <XIcon size={13} />
          </button>
        </div>
      )}

      {/* Active Batch Strip */}
      {activeBatch && (
        <section className="flex flex-col gap-2.5 rounded-[10px] border border-line bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <StatusChip tone={activeBatch.status === "running" ? "working" : "done"} busy={activeBatch.status === "running"}>
                {activeBatch.status === "running" ? "Batch running" : activeBatch.status}
              </StatusChip>
              <span className="text-[13px] font-medium text-ink">
                <span className="font-mono font-semibold tabular-nums">{activeBatch.counts.sent}</span> of{" "}
                <span className="font-mono tabular-nums">{activeBatch.counts.total}</span> sent ·{" "}
                {activeBatch.counts.working} applying now · {settings.spacingMinutes}m spacing
              </span>
            </div>
            {activeBatch.status === "running" && (
              <button
                type="button"
                onClick={() => void stopRunningBatch(activeBatch.id)}
                className="h-7 rounded-[6px] border border-line bg-bg px-2.5 text-[12px] font-medium text-ink hover:bg-tint"
              >
                Stop batch
              </button>
            )}
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-tint">
            <div
              className="h-full rounded-full bg-info transition-all duration-300"
              style={{
                width: `${Math.min(100, Math.round(((activeBatch.counts.sent + activeBatch.counts.working * 0.5) / Math.max(1, activeBatch.counts.total)) * 100))}%`,
              }}
            />
          </div>
        </section>
      )}

      {/* Main 2-Column Split */}
      <div className="grid grid-cols-1 gap-5 desktop:grid-cols-[minmax(0,1.4fr)_340px]">
        {/* Left: Chat + Needs You + Your Call */}
        <div className="flex flex-col gap-5">
          {/* Nori Copilot Command Chat */}
          <section className="flex flex-col overflow-hidden rounded-[10px] border border-line bg-surface">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <div>
                <h2 className="text-[15px] font-semibold text-ink">Nori Copilot</h2>
                <p className="text-[12px] text-ink-2">Every rule change Nori makes shows an instant Undo button.</p>
              </div>
              <span className="font-mono text-[12px] text-ink-2">Instant undo</span>
            </div>

            <div className="flex max-h-[300px] flex-col gap-2.5 overflow-y-auto p-4">
              {messages.length === 0 ? (
                <p className="text-[13px] text-ink-2">Ask Nori to adjust your daily cap, skip a company, pause autopilot, or update your lanes.</p>
              ) : (
                messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-col gap-1.5 rounded-[8px] px-3.5 py-2.5 text-[13px] ${
                      m.role === "user"
                        ? "ml-auto max-w-[85%] bg-ink text-bg"
                        : "mr-auto max-w-[92%] border border-line bg-bg text-ink"
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-[12px] font-semibold opacity-70">{m.role === "user" ? "You" : "Nori"}</span>
                      <span className="font-mono text-[12px] opacity-60">{clockOf(m.createdAt)}</span>
                    </div>
                    <p className="leading-relaxed">{m.text}</p>
                    {m.actions.length > 0 && (
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 border-t border-line/60 pt-1.5">
                        {m.actions.map((act, idx) => (
                          <div key={idx} className="inline-flex items-center gap-2 rounded-full bg-surface px-2.5 py-0.5 text-[12px] text-ink">
                            <CheckIcon size={11} className="text-success" />
                            <span>{act.summary}</span>
                            {act.undoId && (
                              <button
                                type="button"
                                onClick={() => void undoAction(act.undoId!)}
                                className="font-semibold text-info underline underline-offset-2"
                              >
                                Undo
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="flex flex-col gap-2 border-t border-line bg-bg/60 p-3">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void sendChat(chatInput)}
                  placeholder="Tell Nori: 'Raise daily cap to 25', 'Pause autopilot', 'Skip consulting'..."
                  className="h-8 flex-1 rounded-[7px] border border-line bg-surface px-3 text-[13px] text-ink placeholder:text-ink-2/70 focus:border-accent focus:outline-none"
                />
                <button
                  type="button"
                  disabled={sendingChat || !chatInput.trim()}
                  onClick={() => void sendChat(chatInput)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-accent px-3 text-[13px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50"
                >
                  <SendIcon size={13} />
                  Send
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {["Raise daily cap to 25", "Pause autopilot", "Resume autopilot", "Skip Amazon"].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => void sendChat(preset)}
                    className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-[12px] text-ink-2 transition-colors hover:border-line-strong hover:text-ink"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Parked Applications Needing User */}
          <section className="flex flex-col gap-2.5">
            <h2 className="text-[12px] font-semibold tracking-[0.07em] text-ink-2 uppercase">
              Needs your input ({needsList.length})
            </h2>
            {needsList.length === 0 ? (
              <div className="rounded-[10px] border border-line bg-surface px-4 py-3 text-[13px] text-ink-2">
                No parked applications right now — Nori is running unblocked.
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {needsList.map((item) => (
                  <div key={item.applicationId} className="flex flex-col gap-2.5 rounded-[10px] border border-line bg-surface p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[15px] font-semibold text-ink">
                          {item.company} · {item.title}
                        </p>
                        <p className="mt-0.5 text-[12px] text-ink-2">{item.reason}</p>
                      </div>
                      <StatusChip tone="needs">{item.needs}</StatusChip>
                    </div>
                    {item.needs === "questions" ? (
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={inlineAns[item.applicationId] ?? ""}
                          onChange={(e) => setInlineAns((p) => ({ ...p, [item.applicationId]: e.target.value }))}
                          placeholder="Type answer (remembered in Answer Bank)..."
                          className="h-8 flex-1 rounded-[7px] border border-line bg-bg px-2.5 text-[13px] text-ink"
                        />
                        <button
                          type="button"
                          onClick={() => void answerNeed(item)}
                          className="h-8 rounded-[7px] bg-accent px-3 text-[12px] font-medium text-on-accent"
                        >
                          Answer & Resume
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void finishNeed(item.applicationId)}
                          className="h-8 rounded-[7px] bg-accent px-3 text-[12px] font-medium text-on-accent"
                        >
                          Finish in Live Browser
                        </button>
                        <Link
                          href={`/applications/${item.applicationId}`}
                          className="inline-flex h-8 items-center rounded-[7px] border border-line px-3 text-[12px] font-medium text-ink no-underline hover:bg-tint"
                        >
                          Open run log
                        </Link>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Your Call Decisions */}
          {askDecisions.length > 0 && (
            <section className="flex flex-col gap-2.5">
              <h2 className="text-[12px] font-semibold tracking-[0.07em] text-ink-2 uppercase">
                Your call before sending ({askDecisions.length})
              </h2>
              <div className="divide-y divide-line overflow-hidden rounded-[10px] border border-line bg-surface">
                {askDecisions.map((d) => {
                  const state = handledDecisions[d.jobId];
                  return (
                    <div key={d.jobId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-semibold text-ink">{d.company}</span>
                          <span className="rounded-full bg-info-tint px-2 py-0.5 font-mono text-[12px] font-semibold text-info tabular-nums">
                            {Math.round(d.fit * 100)}%
                          </span>
                        </div>
                        <p className="text-[13px] text-ink">{d.title}</p>
                        {d.reasons[0] && <p className="text-[12px] text-ink-2">{d.reasons[0]}</p>}
                      </div>
                      <div className="flex items-center gap-2">
                        {state ? (
                          <StatusChip tone={state === "sent" ? "done" : "neutral"}>
                            {state === "sent" ? "Queued" : "Skipped"}
                          </StatusChip>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                setHandledDecisions((p) => ({ ...p, [d.jobId]: "sent" }));
                                const result = await api.apply(d.jobId);
                                if (!result.ok) {
                                  setHandledDecisions((prev) => {
                                    const next = { ...prev };
                                    delete next[d.jobId];
                                    return next;
                                  });
                                  return setNotice(result.error);
                                }
                                openApplication(result.data.id);
                              }}
                              className="h-7 rounded-[6px] bg-accent px-2.5 text-[12px] font-medium text-on-accent"
                            >
                              Apply
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                setHandledDecisions((p) => ({ ...p, [d.jobId]: "skipped" }));
                                await api.dismiss(d.jobId);
                              }}
                              className="h-7 rounded-[6px] border border-line px-2.5 text-[12px] text-ink-2 hover:text-ink"
                            >
                              Skip
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>

        {/* Right Rail: Guardrails, Schedule, Skip Companies */}
        <aside className="flex flex-col gap-4">
          <section className="flex flex-col gap-3.5 rounded-[10px] border border-line bg-surface p-4">
            <h2 className="text-[15px] font-semibold text-ink">Autopilot guardrails</h2>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-ink-2">Daily limit</span>
                <span className="font-mono font-semibold text-ink">{settings.dailyLimit} / day</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[10, 15, 20, 25, 40].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => void patchSettings({ dailyLimit: n })}
                    className={`h-7 rounded-[6px] px-2.5 font-mono text-[12px] font-medium tabular-nums ${
                      settings.dailyLimit === n ? "bg-ink text-bg" : "bg-bg text-ink-2 hover:text-ink"
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1.5 border-t border-line pt-3">
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-ink-2">Spacing between sends</span>
                <span className="font-mono font-semibold text-ink">{settings.spacingMinutes} min</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[3, 5, 10, 15].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => void patchSettings({ spacingMinutes: m })}
                    className={`h-7 rounded-[6px] px-2.5 font-mono text-[12px] font-medium tabular-nums ${
                      settings.spacingMinutes === m ? "bg-ink text-bg" : "bg-bg text-ink-2 hover:text-ink"
                    }`}
                  >
                    {m}m
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1.5 border-t border-line pt-3">
              <span className="text-[12px] text-ink-2">Selectivity</span>
              <div className="grid grid-cols-3 gap-1 rounded-[7px] border border-line bg-bg p-0.5">
                {(["cautious", "balanced", "wide"] as Aggressiveness[]).map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() => void patchSettings({ aggressiveness: a })}
                    className={`h-7 rounded-[5px] text-[12px] font-medium capitalize transition-colors ${
                      settings.aggressiveness === a ? "bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.06)]" : "text-ink-2 hover:text-ink"
                    }`}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="flex flex-col gap-2.5 rounded-[10px] border border-line bg-surface p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-ink">Schedule</h2>
              <span className={`font-mono text-[12px] ${schedule?.enabled && !schedule.paused ? "text-success" : "text-ink-2"}`}>
                {schedule?.enabled && !schedule.paused ? "Active" : "Off"}
              </span>
            </div>
            <p className="text-[13px] text-ink-2">
              {schedule
                ? `${schedule.days.map((d) => d.charAt(0).toUpperCase() + d.slice(1)).join(", ")} at ${schedule.time}`
                : "Ask Nori in chat to set a weekly autopilot schedule."}
            </p>
            {schedule?.nextRunOn && (
              <p className="font-mono text-[12px] text-ink-2">Next run: {schedule.nextRunOn}</p>
            )}
          </section>

          <section className="flex flex-col gap-2.5 rounded-[10px] border border-line bg-surface p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-ink">Skip companies</h2>
              <span className="font-mono text-[12px] text-ink-2">{settings.skipCompanies.length}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {settings.skipCompanies.length === 0 ? (
                <span className="text-[12px] text-ink-2">None blocked</span>
              ) : (
                settings.skipCompanies.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => void patchSettings({ skipCompanies: settings.skipCompanies.filter((x) => x !== c) })}
                    className="inline-flex items-center gap-1 rounded-full border border-line bg-bg px-2.5 py-0.5 text-[12px] text-ink hover:border-danger hover:text-danger"
                  >
                    {c}
                    <XIcon size={11} />
                  </button>
                ))
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={skipDraft}
                onChange={(e) => setSkipDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && skipDraft.trim()) {
                    void patchSettings({ skipCompanies: [...settings.skipCompanies, skipDraft.trim()] });
                    setSkipDraft("");
                  }
                }}
                placeholder="Add company to skip..."
                className="h-7 flex-1 rounded-[6px] border border-line bg-bg px-2.5 text-[12px] text-ink"
              />
              <button
                type="button"
                onClick={() => {
                  if (!skipDraft.trim()) return;
                  void patchSettings({ skipCompanies: [...settings.skipCompanies, skipDraft.trim()] });
                  setSkipDraft("");
                }}
                className="grid size-7 place-items-center rounded-[6px] border border-line bg-bg text-ink hover:bg-tint"
                aria-label="Add company"
              >
                <PlusIcon size={13} />
              </button>
            </div>
          </section>
        </aside>
      </div>
    </main>
  );
}
