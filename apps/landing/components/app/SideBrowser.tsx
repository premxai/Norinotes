"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, type ApplicationRow } from "@/lib/api";
import { usePolling } from "@/lib/use-polling";
import { rejectedSubmission, sendsFromChrome } from "@/lib/app-state";
import { CodeBox, LocalFinish } from "./LivePanel";
import { Address, HandOff, useLiveFrame } from "./WatchNori";
import { MonitorIcon, XIcon } from "./Icons";

const primary = "rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-on-accent disabled:opacity-50";
const secondary = "rounded-lg border border-line bg-surface px-3 py-2 text-sm font-medium text-ink hover:bg-tint";

type Batch = { ids: string[]; index: number; baseline: Record<string, string>; started: number };

export function useSideBrowser(closePanel: () => void, refresh: () => Promise<void>, open: boolean, setOpen: (open: boolean) => void) {
  const [batch, setBatch] = useState<Batch | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  function show() {
    closePanel();
    setOpen(true);
  }
  function watch(id: string) {
    show();
    setError("");
    setBatch((current) => current?.ids.includes(id) ? current : { ids: [id], index: 0, baseline: {}, started: Date.now() });
  }
  const activeFinish = batch && batch.baseline[batch.ids[0]!] ? batch.ids[batch.index] : null;
  async function finish(ids?: string[]) {
    show();
    if (sending.current || activeFinish) return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      const rows = await api.applications();
      if (!rows.ok) return setError(rows.error);
      const baseline = Object.fromEntries(rows.data.map(({ application: a }) => [a.id, a.updatedAt]));
      const r = await api.finish(ids);
      if (!r.ok) return setError(r.error);
      setBatch({ ids: r.data.applicationIds, index: 0, baseline, started: Date.now() });
      void refresh();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  const advance = useCallback(() => {
    setBatch((current) => current && current.index + 1 < current.ids.length
      ? { ...current, index: current.index + 1, started: Date.now() } : null);
    void refresh();
  }, [refresh]);
  return { open, show, close: () => setOpen(false), watch, batch, activeFinish, advance, finish, error, busy };
}

type Browser = ReturnType<typeof useSideBrowser>;

export function BrowserBadge({ browser, count }: { browser: Browser; count: number }) {
  return <button type="button" aria-expanded={browser.open} onClick={browser.open ? browser.close : browser.show}
    className="inline-flex items-center gap-2 rounded-full border border-line bg-accent-tint px-3 py-1.5 text-[12px] font-semibold text-ink hover:border-accent">
    <MonitorIcon size={14} />Needs 1 Tap ({count})
  </button>;
}

function PassiveFrame({ id }: { id: string }) {
  const url = useLiveFrame(id, true, true, 1000);
  return <div className="grid aspect-[64/45] max-h-[calc(100svh-15.5rem)] w-full place-items-center overflow-hidden rounded-xl border border-line bg-surface-2">
    {/* eslint-disable-next-line @next/next/no-img-element -- private frame blob */}
    {url ? <img src={url} draggable={false} alt="Nori filling the employer’s page" className="pointer-events-none size-full min-h-0 object-contain" /> : "Opening the employer’s page…"}
  </div>;
}

function Run({ browser, batch, id }: { browser: Browser; batch: Batch; id: string }) {
  const { data, refresh, error } = usePolling("side:" + id, () => api.application(id), 1000);
  const a = data?.application;
  const handoff = a?.status === "applying" && a.receipt?.handoff;
  const [message, setMessage] = useState("");
  const [seen, setSeen] = useState(false);
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setExpired(true), Math.max(0, batch.started + 90_000 - Date.now()));
    return () => clearTimeout(t);
  }, [batch.started]);
  const waiting = !expired && a?.status === "ready_to_finish" && batch.baseline[id] === a.updatedAt && !seen;
  const finished = a && !waiting && a.status !== "applying" && a.status !== "awaiting_code";
  const { advance } = browser;
  const next = batch.index + 1 < batch.ids.length;
  useEffect(() => {
    if (handoff) {
      const frame = requestAnimationFrame(() => setMessage(""));
      return () => cancelAnimationFrame(frame);
    }
    if (a?.status === "applying" && !seen) {
      const frame = requestAnimationFrame(() => setSeen(true));
      return () => cancelAnimationFrame(frame);
    }
  }, [a?.status, seen, handoff]);
  useEffect(() => {
    if (!finished) return;
    const t = setTimeout(advance, 1800);
    return () => clearTimeout(t);
  }, [advance, finished]);
  async function take() {
    setMessage("Pausing at the next safe step…");
    const result = await api.takeControl(id);
    if (!result.ok) setMessage(result.error);
    void refresh();
  }
  const url = a?.receipt?.currentUrl;
  return <>
    <h3 className="text-base font-semibold">{batch.index + 1} of {batch.ids.length} • {data?.job.companyName ?? "Loading…"}</h3>
    {error && <p role="alert">{error}</p>}
    {handoff ? <HandOff key={handoff.since} id={id} handoff={handoff} onGone={refresh} /> : <>
      <div className="flex items-center justify-between gap-2">
        {a?.status === "applying" && a.receipt?.canControl === true && !a.receipt.submitClicked &&
          <>
            <button type="button" onClick={() => void take()} className={primary}>Take Control</button>
            <button type="button" className={secondary} onClick={async () => {
              const r = await api.liveInput(id, { kind: "cancel" });
              setMessage(r.ok ? "Skipping…" : r.error);
              void refresh();
            }}>Skip</button>
          </>}
        {(!next || finished) && <button type="button" className={secondary} onClick={advance}>{finished ? "Close" : "Back to list"}</button>}
      </div>
      <Address url={typeof url === "string" ? url : ""} />
      <div role="status" className="rounded-lg bg-accent-tint px-3 py-2 font-semibold">
        {a?.status === "submitted" ? next ? "Submitted! Loading next…" : "Submitted!" :
          finished ? (a.error || "Nori stopped. Check Applications for details.") :
          a?.status === "awaiting_code" ? "Your turn — enter the email code" :
          waiting ? "Starting a fresh browser…" : message || "Nori is filling…"}
      </div>
      {data && (rejectedSubmission(data.application, data.job) || (data.application.status === "ready_to_finish" && !waiting && sendsFromChrome(data.application, data.job))) && <LocalFinish row={data} onNews={() => void refresh()} />}
      {a?.status === "applying" && <PassiveFrame id={id} />}
      {a?.status === "awaiting_code" && <CodeBox id={id} refresh={refresh} onGone={setMessage} />}
    </>}
  </>;
}

export function SideBrowser({ browser, rows }: { browser: Browser; rows: ApplicationRow[] }) {
  const { batch } = browser;
  const rejected = rows.filter(({ application, job }) => rejectedSubmission(application, job));
  const ready = rows.filter(({ application: a, job }) => a.status === "ready_to_finish" && !sendsFromChrome(a, job));
  const live = rows.filter(({ application: a }) => a.status === "applying");
  // The employer's page is 1280 wide: over the app at almost its full width it can be read; as a column beside it, not.
  return <aside aria-label="Side Browser" data-employer-page={batch ? "" : undefined} className={`fixed inset-y-0 right-0 z-50 flex h-svh w-full flex-col gap-3 overflow-y-auto border-l border-line bg-surface p-4 text-sm text-ink shadow-e2 ${
    batch ? "max-w-[min(1400px,96vw)] max-tablet:max-w-none" : "max-w-[640px] min-[1200px]:sticky min-[1200px]:top-0 min-[1200px]:z-20 min-[1200px]:max-w-none min-[1200px]:shadow-none"}`}>
    <header className="flex items-center justify-between border-b border-line pb-3">
      <h2 className="flex items-center gap-2 font-semibold"><MonitorIcon size={16} />Side Browser</h2>
      <button type="button" aria-label="Collapse Side Browser" onClick={browser.close} className="rounded-lg p-2 hover:bg-tint"><XIcon size={16} /></button>
    </header>
    {browser.error && <p role="alert">{browser.error}</p>}
    {batch ? <Run key={batch.ids[batch.index]} browser={browser} batch={batch} id={batch.ids[batch.index]!} /> : <>
      {!!ready.length && <div className="flex flex-col gap-3 rounded-xl bg-accent-tint p-4">
        <strong>One step left</strong>
        <p>Start a fresh browser to solve a CAPTCHA or sign in. Nori fills the rest.</p>
        <button className={primary} disabled={browser.busy} onClick={() => void browser.finish()} type="button">
          {browser.busy ? "Opening…" : ready.length === 1 ? "Finish" : "Finish next " + Math.min(ready.length, 5)}
        </button>
      </div>}
      {[...live, ...ready].map(({ application: a, job }) => <div key={a.id} className="flex items-center justify-between gap-2 border-b border-line pb-3">
        <div><strong>{job.companyName}</strong><p className="text-ink-2">{job.title}</p></div>
        <button className={secondary} disabled={browser.busy} type="button" onClick={() => a.status === "applying" ? browser.watch(a.id) : void browser.finish([a.id])}>
          {a.status === "applying" ? a.receipt?.handoff ? "Your turn" : "Watch" : "Finish"}
        </button>
      </div>)}
      {rejected.map((row) => <LocalFinish key={row.application.id} row={row} />)}
      {!ready.length && !live.length && !rejected.length && <p>No applications need a browser right now.</p>}
    </>}
  </aside>;
}
