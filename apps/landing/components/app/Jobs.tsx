"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  SKIP_REASON_LABELS,
  type Application,
  type AppStatus,
  type Job,
  type JobCompany,
  type JobListItem,
  type JobPay,
  type JobPreview,
  type Match,
  type Requirements,
  type SkipReason,
} from "@/lib/api";
import { usePolling } from "@/lib/use-polling";
import { useJobFeed } from "@/lib/use-job-feed";
import { safeHref } from "@/lib/safe-url";
import { usePanel } from "./AppShell";
import { CompanyLogo } from "./CompanyLogo";
import {
  BookmarkIcon,
  CheckIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  MapPinIcon,
  SearchIcon,
  SparklesIcon,
  XIcon,
} from "./Icons";
import { statusLabel } from "./LivePanel";
import { StatusChip, type ChipTone } from "./v2/StatusChip";

type Tab = "discover" | "picks" | "all" | "saved" | "applied";
type DTab = "overview" | "insights" | "preview" | "company";

const PAGE_SIZE = 9;
const MOVING: AppStatus[] = ["queued", "preparing", "applying", "awaiting_code"];
const TONE: Record<AppStatus, ChipTone> = {
  queued: "waiting",
  preparing: "working",
  prepared: "waiting",
  applying: "working",
  awaiting_code: "waiting",
  needs_user: "needs",
  ready_to_finish: "needs",
  submitted: "done",
  failed: "bad",
};

const ATS_LABEL: Record<string, string> = {
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  workday: "Workday",
};

function atsName(t?: string) {
  if (!t) return null;
  return ATS_LABEL[t.toLowerCase()] ?? t.charAt(0).toUpperCase() + t.slice(1);
}

function payText(pay: JobPay | null | undefined) {
  if (!pay || (pay.min === null && pay.max === null)) return null;
  const sym = pay.currency === "USD" ? "$" : pay.currency === "EUR" ? "€" : pay.currency === "GBP" ? "£" : `${pay.currency} `;
  const one = (n: number) => (pay.period === "year" && n >= 1000 ? `${sym}${Math.round(n / 1000)}k` : `${sym}${n.toLocaleString()}`);
  if (pay.min !== null && pay.max !== null && pay.min !== pay.max) return `${one(pay.min)} – ${one(pay.max)}`;
  if (pay.min !== null) return `From ${one(pay.min)}`;
  return `Up to ${one(pay.max!)}`;
}

function ago(job: Job) {
  const iso = job.postedAt ?? job.firstSeenAt ?? null;
  if (!iso) return null;
  const h = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 3_600_000));
  if (h < 1) return "Just now";
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

type CardTriage = { verdict: "apply" | "stretch" | "skip"; label: "Apply" | "Stretch" | "Skip" | "Review"; reason: string };

function priorityLabel(item: { required: boolean; priority?: string }) {
  return item.required ? "Required" : item.priority === "preferred" ? "Preferred" : "Priority unknown";
}

/** Cheap client-side triage verdict (Apply / Stretch / Skip) with 1-line reason before full fit eval. */
function cardTriage(item: JobListItem): CardTriage {
  const iso = item.job.postedAt ?? item.job.firstSeenAt ?? null;
  const ageDays = iso ? Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86_400_000)) : null;
  const fit = item.match?.score ?? null;
  const reasons = item.match?.explanation.reasons ?? [];
  const gap = reasons.find((r) => r.startsWith("Gap:")) ?? null;
  const top = reasons[0] ?? null;

  if (ageDays != null && ageDays > 45) {
    return { verdict: "skip", label: "Skip", reason: `Posted ${ageDays}d ago — likely filled` };
  }
  if (fit != null && fit < 0.55) {
    return { verdict: "stretch", label: "Review", reason: gap ? `Low match (${Math.round(fit * 100)}%) · ${gap}` : `Low match (${Math.round(fit * 100)}%)` };
  }
  const freshTag = ageDays != null && ageDays <= 7 ? (ageDays === 0 ? "Posted today" : `Posted ${ageDays}d ago`) : null;
  if (fit != null && fit >= 0.75 && !gap) {
    return { verdict: "apply", label: "Apply", reason: top ?? (freshTag ? `${Math.round(fit * 100)}% fit · ${freshTag}` : `${Math.round(fit * 100)}% fit`) };
  }
  if (fit == null && (ageDays == null || ageDays <= 14)) {
    return { verdict: "apply", label: "Apply", reason: freshTag ?? "Not scored yet" };
  }
  if (gap) return { verdict: "stretch", label: "Stretch", reason: gap };
  if (fit != null) return { verdict: "stretch", label: "Stretch", reason: top ?? `${Math.round(fit * 100)}% fit — borderline match` };
  return { verdict: "stretch", label: "Stretch", reason: ageDays != null ? `Posted ${ageDays}d ago — check if still active` : "Review requirements" };
}

type FeedSalaryBench = {
  totalJobs: number;
  sampleSize: number;
  disclosingPct: number;
  p25: number | null;
  median: number | null;
  p90: number | null;
};

function computeSalaryBenchmarks(rows: readonly JobListItem[]): FeedSalaryBench {
  const mids: number[] = [];
  for (const r of rows) {
    const p = r.job.pay;
    if (!p || p.currency.toUpperCase() !== "USD") continue;
    const lo = p.min ?? p.max;
    const hi = p.max ?? p.min;
    if (lo == null || hi == null || lo <= 0 || hi <= 0) continue;
    const mult = p.period === "hour" ? 2080 : p.period === "month" ? 12 : 1;
    const mid = Math.round(((lo + hi) / 2) * mult);
    if (mid >= 15_000 && mid <= 2_000_000) mids.push(mid);
  }
  mids.sort((a, b) => a - b);
  const pct = (q: number) => {
    if (mids.length === 0) return null;
    if (mids.length === 1) return mids[0]!;
    const idx = (mids.length - 1) * q;
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    return Math.round(mids[lo]! * (1 - (idx - lo)) + mids[hi]! * (idx - lo));
  };
  return {
    totalJobs: rows.length,
    sampleSize: mids.length,
    disclosingPct: rows.length > 0 ? Math.round((mids.length / rows.length) * 100) : 0,
    p25: pct(0.25),
    median: pct(0.5),
    p90: pct(0.9),
  };
}

export function Jobs() {
  const { openApplication, applications: appsRes } = usePanel();
  const topRef = useRef<HTMLDivElement | null>(null);

  // View tabs, filters, pagination
  const [tab, setTab] = useState<Tab>("picks");
  const [search, setSearch] = useState("");
  const [workMode, setWorkMode] = useState<"all" | "remote" | "onsite">("all");
  const [picksFit, setPicksFit] = useState<number | null>(null);
  const [browseFit, setBrowseFit] = useState<number | null>(null);
  const [selectedFit, setMinFit] = tab === "picks" ? [picksFit, setPicksFit] as const : [browseFit, setBrowseFit] as const;
  const minFit = selectedFit ?? 0;
  const anyPicks = tab === "picks" && selectedFit === 0;
  const [atsFilter, setAtsFilter] = useState<"all" | "greenhouse" | "ashby" | "lever">("all");
  const [sortBy, setSortBy] = useState<"fit" | "newest">("fit");
  const [pageNum, setPageNum] = useState(1);

  // Right slide-over drawer state
  const [drawerJobId, setDrawerJobId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DTab>("overview");
  const [dismissOpen, setDismissOpen] = useState(false);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());
  const [savedOverrides, setSavedOverrides] = useState<Record<string, boolean>>({});
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  // Open drawer automatically if ?job=... is in URL
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const id = new URLSearchParams(window.location.search).get("job");
      if (id) setDrawerJobId(id);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  // Debounce server search query so Postgres trigram search fires cleanly across the full index
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  // Reset to page 1 when filters or tabs change
  const filters = JSON.stringify([tab, search, workMode, selectedFit, atsFilter, sortBy]);
  const [previousFilters, setPreviousFilters] = useState(filters);
  if (filters !== previousFilters) {
    setPreviousFilters(filters);
    setPageNum(1);
  }

  const queryView = tab === "applied" ? null : tab === "saved" ? "saved" : tab === "all" ? "new" : tab === "discover" ? "discover" : "best";
  const serverSort = sortBy === "fit" ? "best" : "new";
  const serverMinScore = minFit > 0 ? minFit / 100 : anyPicks ? 0 : undefined;
  const filtered = debouncedSearch || workMode !== "all" || anyPicks || minFit > 0 || atsFilter !== "all" || sortBy !== "fit";
  const jobsRes = useJobFeed(queryView, 180, filtered ? {
    sort: serverSort,
    q: debouncedSearch || undefined,
    minScore: serverMinScore,
    remote: workMode === "remote",
    onsite: workMode === "onsite",
    ats: atsFilter === "all" ? undefined : atsFilter,
  } : undefined);
  const summary = usePolling("jobs-summary", api.jobsSummary, 300_000);
  const feed = tab === "applied" ? appsRes : jobsRes;
  const updating = feed.loading || (tab !== "applied" && search.trim() !== debouncedSearch);

  const appByJob = useMemo(() => {
    const map = new Map<string, Application>();
    for (const r of appsRes.data ?? []) if (!map.has(r.application.jobId)) map.set(r.application.jobId, r.application);
    return map;
  }, [appsRes.data]);

  const rows = useMemo(() => {
    let base: JobListItem[] = [];
    if (tab === "applied") {
      base = (appsRes.data ?? []).map((r) => ({
        job: r.job,
        match: null,
        applicationStatus: r.application.status,
        saved: false,
      }));
    } else {
      base = jobsRes.data ?? [];
    }

    const q = search.trim().toLowerCase();
    return base
      .filter((item) => {
        if (dismissedIds.has(item.job.id)) return false;
        if (workMode === "remote" && !item.job.remote) return false;
        if (workMode === "onsite" && item.job.remote) return false;
        const pct = item.match ? Math.round(item.match.score * 100) : null;
        if (minFit > 0 && (pct === null || pct < minFit)) return false;
        if (atsFilter !== "all" && (item.job.atsType ?? "").toLowerCase() !== atsFilter) return false;
        if (q) {
          const hay = `${item.job.companyName} ${item.job.title} ${item.job.location ?? ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "fit") return (b.match?.score ?? 0) - (a.match?.score ?? 0);
        return Date.parse(b.job.postedAt ?? "") - Date.parse(a.job.postedAt ?? "");
      });
  }, [tab, appsRes.data, jobsRes.data, dismissedIds, workMode, minFit, atsFilter, search, sortBy]);

  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safePage = Math.min(pageNum, totalPages);
  const startIdx = (safePage - 1) * PAGE_SIZE;
  const pageRows = rows.slice(startIdx, startIdx + PAGE_SIZE);

  const activeItem = drawerJobId ? rows.find((r) => r.job.id === drawerJobId) ?? null : null;
  const activeIdx = drawerJobId ? rows.findIndex((r) => r.job.id === drawerJobId) : -1;

  // Escape closes drawer, ArrowLeft / ArrowRight step through jobs while drawer is open
  useEffect(() => {
    if (!drawerJobId) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "Escape") {
        setDrawerJobId(null);
        setDismissOpen(false);
      } else if ((e.key === "ArrowRight" || e.key === "j") && activeIdx >= 0 && activeIdx < rows.length - 1) {
        e.preventDefault();
        setDrawerJobId(rows[activeIdx + 1]!.job.id);
        setDismissOpen(false);
      } else if ((e.key === "ArrowLeft" || e.key === "k") && activeIdx > 0) {
        e.preventDefault();
        setDrawerJobId(rows[activeIdx - 1]!.job.id);
        setDismissOpen(false);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [drawerJobId, activeIdx, rows]);

  // Fetch full job detail + form preview when drawer opens
  const [detail, setDetail] = useState<{
    job: Job & { requirements?: Requirements | null; saved?: boolean; company?: JobCompany };
    match: Match | null;
  } | null>(null);
  const [preview, setPreview] = useState<JobPreview | null>(null);

  const [detailId, setDetailId] = useState(drawerJobId);
  if (detailId !== drawerJobId) {
    setDetailId(drawerJobId);
    setDetail(null);
    setPreview(null);
  }

  useEffect(() => {
    if (!drawerJobId) return;
    let live = true;
    void api.jobDetail(drawerJobId).then((r) => {
      if (live && r.ok) setDetail(r.data);
    });
    return () => {
      live = false;
    };
  }, [drawerJobId]);

  useEffect(() => {
    if (!drawerJobId || detailTab !== "preview") return;
    let live = true;
    void api.jobPreview(drawerJobId).then((r) => {
      if (live && r.ok) setPreview(r.data);
    });
    return () => {
      live = false;
    };
  }, [drawerJobId, detailTab]);

  async function applyNow(jobId: string) {
    setApplyingId(jobId);
    setActionMsg(null);
    const r = await api.apply(jobId);
    setApplyingId(null);
    if (!r.ok) return setActionMsg(r.error);
    openApplication(r.data.id);
  }

  async function toggleSave(jobId: string, currentlySaved: boolean) {
    const next = !currentlySaved;
    setSavedOverrides((prev) => ({ ...prev, [jobId]: next }));
    await api.saveJob(jobId, next);
  }

  async function dismissJob(jobId: string, reason?: SkipReason) {
    setDismissOpen(false);
    setDrawerJobId(null);
    const result = await api.dismiss(jobId, reason);
    if (!result.ok) return setActionMsg(result.error);
    setDismissedIds((prev) => new Set(prev).add(jobId));
  }

  function goToPage(p: number) {
    setPageNum(Math.max(1, Math.min(totalPages, p)));
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const hasFilters = Boolean(search.trim()) || workMode !== "all" || anyPicks || minFit > 0 || atsFilter !== "all";
  const drawerJob = detail?.job ?? activeItem?.job ?? null;
  const drawerMatch = activeItem?.match ?? detail?.match ?? null;
  const drawerApp = drawerJobId ? appByJob.get(drawerJobId) ?? null : null;
  const drawerSaved = drawerJobId
    ? (savedOverrides[drawerJobId] ?? detail?.job.saved ?? activeItem?.saved ?? false)
    : false;

  const pages: (number | "ellipsis")[] = [];
  if (totalPages <= 7) {
    for (let p = 1; p <= totalPages; p++) pages.push(p);
  } else {
    pages.push(1);
    if (safePage > 3) pages.push("ellipsis");
    for (let p = Math.max(2, safePage - 1); p <= Math.min(totalPages - 1, safePage + 1); p++) pages.push(p);
    if (safePage < totalPages - 2) pages.push("ellipsis");
    pages.push(totalPages);
  }
  return (
    <main id="main" ref={topRef} className="mx-auto flex w-full max-w-[1360px] flex-col gap-5 px-4 pt-5 pb-24 tablet:px-6 laptop:px-8 laptop:pt-6">
      {/* Header + Primary Mode Switcher (Nori's Picks vs All Jobs) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[22px] leading-[1.2] font-semibold tracking-[-0.02em] text-ink">Jobs</h1>
            {summary.data && (
              <span className="rounded-full bg-tint px-2.5 py-0.5 font-mono text-[12px] text-ink-2 tabular-nums">
                {summary.data.open.toLocaleString()} open · {summary.data.newToday} new today
              </span>
            )}
          </div>
          <p className="mt-1 text-[13px] text-ink-2">
            {tab === "picks"
              ? "Recommended uses your search settings. Choose Any fit to remove the minimum score."
              : tab === "discover"
              ? "Additional roles based on your titles or past duties. Exploring them never triggers an automatic application."
              : tab === "all"
                ? "All open US roles indexed across Greenhouse, Ashby, and Lever."
                : tab === "saved"
                  ? "Roles you bookmarked to review or apply to later."
                  : "Roles you have already started or submitted applications for."}
          </p>
        </div>

        <div role="tablist" aria-label="Job sections" className="inline-flex flex-wrap rounded-[8px] border border-line bg-surface p-0.5">
          {(
            [
              ["picks", "Nori's Picks"],
              ["discover", "Explore more"],
              ["all", "All Jobs"],
              ["saved", "Saved"],
              ["applied", "Applied"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-[6px] px-3 text-[13px] font-medium transition-colors ${
                tab === id ? "bg-tint text-ink" : "text-ink-2 hover:text-ink"
              }`}
            >
              {id === "picks" && <SparklesIcon size={13} className={tab === "picks" ? "text-info" : "text-ink-2"} />}
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Faceted Filter Bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-line bg-surface p-3">
        <div className="relative min-w-[200px] flex-1">
          <SearchIcon size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search company, role, city…"
            className="h-8 w-full rounded-[7px] border border-line bg-bg pr-3 pl-8 text-[13px] text-ink placeholder:text-ink-2/70 focus:border-accent focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["all", "Any mode"],
              ["remote", "Remote"],
              ["onsite", "Hybrid / Onsite"],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => setWorkMode(m)}
              className={`h-8 rounded-[7px] px-2.5 text-[12px] font-medium transition-colors ${
                workMode === m ? "bg-ink text-bg" : "bg-bg text-ink-2 hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}

          <span className="mx-0.5 h-4 w-px bg-line" aria-hidden="true" />

          {(tab === "picks" ? [null, 0, 60, 80, 85, 90] : [0, 60, 80, 85, 90]).map((v) => (
            <button
              key={v ?? "recommended"}
              type="button"
              aria-pressed={(tab === "picks" ? selectedFit : minFit) === v}
              onClick={() => setMinFit(v)}
              className={`h-8 rounded-[7px] px-2.5 font-mono text-[12px] font-medium tabular-nums transition-colors ${
                (tab === "picks" ? selectedFit : minFit) === v ? "bg-info-tint text-info" : "bg-bg text-ink-2 hover:text-ink"
              }`}
            >
              {v === null ? "Recommended" : v === 0 ? "Any fit" : `${v}%+`}
            </button>
          ))}

          <span className="mx-0.5 h-4 w-px bg-line" aria-hidden="true" />

          {(["all", "greenhouse", "ashby", "lever"] as const).map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => setAtsFilter(a)}
              className={`h-8 rounded-[7px] px-2.5 text-[12px] font-medium transition-colors ${
                atsFilter === a ? "bg-tint text-ink" : "bg-bg text-ink-2 hover:text-ink"
              }`}
            >
              {a === "all" ? "All ATS" : atsName(a)}
            </button>
          ))}

          <span className="mx-0.5 h-4 w-px bg-line" aria-hidden="true" />

          <button
            type="button"
            onClick={() => setSortBy((s) => (s === "fit" ? "newest" : "fit"))}
            className="h-8 rounded-[7px] border border-line bg-bg px-2.5 text-[12px] font-medium text-ink hover:bg-tint"
          >
            Sort: {sortBy === "fit" ? "Best match" : "Newest"}
          </button>

          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setWorkMode("all");
                setMinFit(null);
                setAtsFilter("all");
              }}
              className="h-8 rounded-[7px] px-2 text-[12px] font-medium text-info hover:underline"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {actionMsg && (
        <div className="flex items-center justify-between rounded-[8px] border border-danger/30 bg-danger-tint px-3 py-2 text-[13px] text-danger">
          <span>{actionMsg}</span>
          <button type="button" onClick={() => setActionMsg(null)} aria-label="Dismiss">
            <XIcon size={14} />
          </button>
        </div>
      )}

      {/* Salary Benchmarks Strip (p25 / Median / p90, sample size, % disclosing) */}
      {rows.length > 0 && (() => {
        const b = computeSalaryBenchmarks(rows);
        const fmtK = (n: number | null) => (n != null ? `$${Math.round(n / 1000)}k` : "—");
        return (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[9px] border border-line bg-surface px-3.5 py-2 text-[12px]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="font-medium text-ink">Salary data</span>
              {b.sampleSize > 0 ? (
                <>
                  <span className="text-ink-2">
                    p25 <strong className="font-mono text-ink tabular-nums">{fmtK(b.p25)}</strong>
                  </span>
                  <span className="text-ink-2">
                    Median <strong className="font-mono text-info tabular-nums">{fmtK(b.median)}</strong>
                  </span>
                  <span className="text-ink-2">
                    p90 <strong className="font-mono text-ink tabular-nums">{fmtK(b.p90)}</strong>
                  </span>
                </>
              ) : (
                <span className="text-ink-2">No USD salary ranges disclosed in this view</span>
              )}
            </div>
            <span className="font-mono text-[11px] text-ink-2 tabular-nums">
              {b.disclosingPct}% disclosing · n={b.sampleSize}/{b.totalJobs}
            </span>
          </div>
        );
      })()}

      {/* Side-by-Side Responsive Job Card Grid */}
      {(updating || jobsRes.matching) && !feed.error && (
        <div role="status">
          <StatusChip tone="working" busy>
            {updating ? "Loading jobs…" : "Checking for personal picks…"}
          </StatusChip>
        </div>
      )}
      {feed.error && !pageRows.length && (tab === "applied" || search.trim() === debouncedSearch) ? (
        <div role="alert" className="rounded-[10px] border border-line bg-surface p-5 text-center">
          Couldn’t load jobs. <button className="text-info underline" onClick={() => void feed.refresh()}>Retry</button>
        </div>
      ) : updating && !pageRows.length ? (
        <div className="grid grid-cols-1 gap-3.5 tablet:grid-cols-2 desktop:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-[200px] animate-pulse rounded-[10px] border border-line bg-surface" />
          ))}
        </div>
      ) : pageRows.length === 0 ? (
        <div className="rounded-[10px] border border-line bg-surface p-10 text-center">
          <p className="text-[15px] font-semibold text-ink">
            No jobs match these filters
          </p>
          <p className="mt-1 text-[13px] text-ink-2">Try widening your fit floor, work mode, or switching to All Jobs.</p>
          <div className="mt-4 flex items-center justify-center gap-2">
            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setWorkMode("all");
                  setMinFit(null);
                  setAtsFilter("all");
                }}
                className="h-8 rounded-[7px] border border-line bg-bg px-3 text-[13px] font-medium text-ink hover:bg-tint"
              >
                Reset filters
              </button>
            )}
            {tab !== "all" && (
              <button
                type="button"
                onClick={() => setTab("all")}
                className="h-8 rounded-[7px] bg-accent px-3 text-[13px] font-medium text-on-accent hover:bg-accent-hover"
              >
                Browse All Jobs
              </button>
            )}
          </div>
        </div>
      ) : (
        <section aria-label="Job cards" className="grid grid-cols-1 gap-3.5 tablet:grid-cols-2 desktop:grid-cols-3">
          {pageRows.map((item) => {
            const isSelected = drawerJobId === item.job.id;
            const fitPct = item.match ? Math.round(item.match.score * 100) : null;
            const app = appByJob.get(item.job.id);
            const saved = savedOverrides[item.job.id] ?? item.saved ?? false;
            const place = item.job.location ?? item.locationNames?.[0] ?? (item.job.remote ? "Remote (US)" : "United States");
            const extraLocs = Math.max(0, (item.locations ?? item.locationNames?.length ?? 1) - 1);
            const pay = payText(item.job.pay);
            const triage = cardTriage(item);

            return (
              <article
                key={item.job.id}
                onClick={() => {
                  setDrawerJobId(item.job.id);
                  setDetailTab("overview");
                  setDismissOpen(false);
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setDrawerJobId(item.job.id);
                    setDetailTab("overview");
                    setDismissOpen(false);
                  }
                }}
                className={`group flex cursor-pointer flex-col justify-between rounded-[10px] border bg-surface p-4 text-left transition-all ${
                  isSelected
                    ? "border-accent ring-1 ring-accent"
                    : "border-line hover:border-line-strong"
                }`}
              >
                <div>
                  {/* Card Top: Logo + Company + Fit + Bookmark */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <CompanyLogo name={item.job.companyName} url={item.job.companyLogoUrl} box="size-9 rounded-[8px] text-[13px]" />
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-ink">{item.job.companyName}</p>
                        <p className="text-[12px] text-ink-2">
                          {[atsName(item.job.atsType), ago(item.job)].filter(Boolean).join(" · ")}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-none items-center gap-1.5">
                      {fitPct !== null && (
                        <span
                          className={`rounded-full px-2 py-0.5 font-mono text-[12px] font-semibold tabular-nums ${
                            fitPct >= 88 ? "bg-info-tint text-info" : "bg-tint text-ink-2"
                          }`}
                        >
                          {fitPct}%
                        </span>
                      )}
                      <button
                        type="button"
                        aria-label={saved ? "Unsave job" : "Save job"}
                        onClick={(e) => {
                          e.stopPropagation();
                          void toggleSave(item.job.id, saved);
                        }}
                        className={`grid size-7 place-items-center rounded-[6px] transition-colors ${
                          saved ? "bg-info-tint text-info" : "text-ink-2 hover:bg-tint hover:text-ink"
                        }`}
                      >
                        <BookmarkIcon size={14} filled={saved} />
                      </button>
                    </div>
                  </div>

                  {/* Role Title */}
                  <h2 className="mt-3 line-clamp-2 text-[15px] leading-[1.35] font-semibold tracking-[-0.015em] text-ink group-hover:text-info">
                    {item.job.title}
                  </h2>

                  {/* Location + Salary + Remote chips */}
                  <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-ink-2">
                    <span className="inline-flex min-w-0 items-center gap-1">
                      <MapPinIcon size={13} />
                      <span className="truncate">
                        {place}
                        {extraLocs > 0 ? ` +${extraLocs}` : ""}
                      </span>
                    </span>
                    {pay && <span className="font-mono text-[12px] font-medium text-ink">{pay}</span>}
                  </div>

                  <div className="mt-2.5 flex items-center gap-2 rounded-[6px] bg-bg px-2.5 py-1.5 text-[12px]">
                    <span
                      className={`flex-none rounded-full px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase ${
                        triage.verdict === "apply"
                          ? "bg-success-tint text-success"
                          : triage.verdict === "skip"
                            ? "bg-tint text-ink-3"
                            : "bg-tint text-ink-2"
                      }`}
                    >
                      {triage.label}
                    </span>
                    <span className="min-w-0 truncate text-ink-2">{triage.reason}</span>
                  </div>
                </div>

                {/* Card Footer CTAs */}
                <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3">
                  <span className="inline-flex items-center gap-1 text-[12px] font-medium text-ink-2 group-hover:text-ink">
                    Details
                    <ChevronRightIcon size={13} />
                  </span>

                  {app ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openApplication(app.id);
                      }}
                    >
                      <StatusChip tone={TONE[app.status]} busy={MOVING.includes(app.status)}>
                        {statusLabel(app)}
                      </StatusChip>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={applyingId === item.job.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        void applyNow(item.job.id);
                      }}
                      className="h-7 rounded-[6px] bg-accent px-3 text-[12px] font-medium text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-50"
                    >
                      {applyingId === item.job.id ? "Starting…" : "Apply"}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      )}

      {/* Multi-Page Pagination Bar */}
      {rows.length > 0 && (
        <nav
          aria-label="Pagination"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-line bg-surface px-4 py-2.5 laptop:pr-32"
        >
          <p className="font-mono text-[12px] text-ink-2 tabular-nums">
            Showing {startIdx + 1}–{Math.min(startIdx + PAGE_SIZE, rows.length)} of {rows.length} jobs
          </p>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => goToPage(safePage - 1)}
              className="h-8 rounded-[7px] border border-line bg-bg px-3 text-[13px] font-medium text-ink transition-colors hover:bg-tint disabled:opacity-40"
            >
              Previous
            </button>

            {pages.map((p, idx) =>
                p === "ellipsis" ? (
                  <span key={`e-${idx}`} className="px-1 font-mono text-[12px] text-ink-2">
                    …
                  </span>
                ) : (
                  <button
                    key={p}
                    type="button"
                    aria-current={p === safePage ? "page" : undefined}
                    onClick={() => goToPage(p)}
                    className={`grid h-8 min-w-8 place-items-center rounded-[7px] px-2 font-mono text-[12px] font-medium tabular-nums transition-colors ${
                      p === safePage ? "bg-ink text-bg" : "border border-line bg-bg text-ink-2 hover:bg-tint hover:text-ink"
                    }`}
                  >
                    {p}
                  </button>
                )
              )}

            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => goToPage(safePage + 1)}
              className="h-8 rounded-[7px] border border-line bg-bg px-3 text-[13px] font-medium text-ink transition-colors hover:bg-tint disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </nav>
      )}

      {/* =========================================================================================================== */}
      {/* RIGHT SLIDE-OVER JOB DETAIL SIDEBAR                                                                         */}
      {/* =========================================================================================================== */}
      {drawerJobId && drawerJob && (
        <div className="fixed inset-0 z-[60] flex justify-end">
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-ink/25 backdrop-blur-[1px]"
            onClick={() => {
              setDrawerJobId(null);
              setDismissOpen(false);
            }}
            aria-hidden="true"
          />

          {/* Slide-over panel */}
          <aside
            role="dialog"
            aria-label={`${drawerJob.title} at ${drawerJob.companyName}`}
            className="relative z-[61] flex h-full w-full max-w-[560px] flex-col border-l border-line bg-surface shadow-e2"
          >
            {/* Drawer Top Utility Bar */}
            <div className="flex items-center justify-between gap-2 border-b border-line bg-surface-2 px-4 py-2.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={activeIdx <= 0}
                  onClick={() => {
                    if (activeIdx > 0) {
                      setDrawerJobId(rows[activeIdx - 1]!.job.id);
                      setDismissOpen(false);
                    }
                  }}
                  className="h-7 rounded-[6px] border border-line bg-surface px-2.5 text-[12px] font-medium text-ink hover:bg-tint disabled:opacity-40"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={activeIdx < 0 || activeIdx >= rows.length - 1}
                  onClick={() => {
                    if (activeIdx >= 0 && activeIdx < rows.length - 1) {
                      setDrawerJobId(rows[activeIdx + 1]!.job.id);
                      setDismissOpen(false);
                    }
                  }}
                  className="h-7 rounded-[6px] border border-line bg-surface px-2.5 text-[12px] font-medium text-ink hover:bg-tint disabled:opacity-40"
                >
                  Next
                </button>
                {activeIdx >= 0 && (
                  <span className="ml-1 font-mono text-[12px] text-ink-2 tabular-nums">
                    {activeIdx + 1} / {rows.length}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  setDrawerJobId(null);
                  setDismissOpen(false);
                }}
                aria-label="Close job details"
                className="grid size-7 place-items-center rounded-[6px] text-ink-2 hover:bg-tint hover:text-ink"
              >
                <XIcon size={16} />
              </button>
            </div>

            {/* Sticky Role Header + CTAs */}
            <div className="flex flex-col gap-3.5 border-b border-line p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <CompanyLogo name={drawerJob.companyName} url={drawerJob.companyLogoUrl} box="size-11 rounded-[9px] text-[15px]" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-ink-2">
                      <span className="font-semibold text-ink">{drawerJob.companyName}</span>
                      {atsName(drawerJob.atsType) && (
                        <span className="rounded-[4px] border border-line bg-bg px-1.5 py-0.5 font-mono text-[12px]">
                          {atsName(drawerJob.atsType)}
                        </span>
                      )}
                      {ago(drawerJob) && <span>· {ago(drawerJob)}</span>}
                    </div>
                    <h2 className="mt-1 text-[18px] leading-[1.25] font-semibold tracking-[-0.02em] text-ink">
                      {drawerJob.title}
                    </h2>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2">
                      <span className="inline-flex items-center gap-1">
                        <MapPinIcon size={13} />
                        {(activeItem?.locationNames?.length ? activeItem.locationNames.join(" · ") : drawerJob.location) ?? "Remote (US)"}
                      </span>
                      {payText(drawerJob.pay) && (
                        <span className="font-mono text-[12px] font-medium text-ink">
                          {payText(drawerJob.pay)} / {drawerJob.pay?.period ?? "year"}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {drawerMatch && (
                  <span className="flex-none rounded-full bg-info-tint px-2.5 py-1 font-mono text-[12px] font-semibold text-info tabular-nums">
                    {Math.round(drawerMatch.score * 100)}% match
                  </span>
                )}
              </div>

              {/* Clickable Action CTAs */}
              <div className="flex flex-wrap items-center gap-2">
                {drawerApp ? (
                  <button
                    type="button"
                    onClick={() => openApplication(drawerApp.id)}
                    className="cursor-pointer"
                  >
                    <StatusChip tone={TONE[drawerApp.status]} busy={MOVING.includes(drawerApp.status)}>
                      {statusLabel(drawerApp)} — Open live
                    </StatusChip>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={applyingId === drawerJob.id}
                    onClick={() => void applyNow(drawerJob.id)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[7px] bg-accent px-4 text-[13px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50"
                  >
                    <SparklesIcon size={14} />
                    {applyingId === drawerJob.id ? "Preparing…" : "Apply with Nori"}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void toggleSave(drawerJob.id, drawerSaved)}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-[7px] border px-3 text-[13px] font-medium transition-colors ${
                    drawerSaved ? "border-info/40 bg-info-tint text-info" : "border-line bg-bg text-ink hover:bg-tint"
                  }`}
                >
                  <BookmarkIcon size={14} filled={drawerSaved} />
                  {drawerSaved ? "Saved" : "Save"}
                </button>

                {drawerMatch && (
                  <button
                    type="button"
                    onClick={() => setDismissOpen((o) => !o)}
                    className="h-9 rounded-[7px] border border-line bg-bg px-3 text-[13px] font-medium text-ink-2 hover:bg-tint hover:text-ink"
                  >
                    Skip
                  </button>
                )}

                {safeHref(drawerJob.applyUrl) && (
                  <a
                    href={safeHref(drawerJob.applyUrl)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ml-auto inline-flex h-9 items-center gap-1 text-[13px] font-medium text-ink-2 no-underline hover:text-ink"
                  >
                    Original post
                    <ExternalLinkIcon size={13} />
                  </a>
                )}
              </div>

              {drawerMatch && dismissOpen && (
                <div className="flex flex-wrap items-center gap-1.5 rounded-[8px] border border-line bg-bg p-2.5">
                  <span className="mr-1 text-[12px] text-ink-2">Why skip?</span>
                  {(Object.entries(SKIP_REASON_LABELS) as [SkipReason, string][]).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => void dismissJob(drawerJob.id, key)}
                      className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-[12px] text-ink hover:border-accent"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

              {/* Drawer Detail Tabs */}
              <div className="-mb-5 flex gap-5 border-t border-line pt-2.5">
                {(
                  [
                    ["overview", "Overview"],
                    ["insights", "Fit Breakdown"],
                    ["preview", "Form Preview"],
                    ["company", "Company"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setDetailTab(id)}
                    className={`border-b-2 pb-2.5 text-[13px] font-medium transition-colors ${
                      detailTab === id ? "border-accent text-ink" : "border-transparent text-ink-2 hover:text-ink"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Drawer Scrollable Content */}
            <div className="flex-1 overflow-y-auto p-5">
              {detailTab === "overview" && (
                <div className="flex flex-col gap-4">
                  {drawerMatch && drawerMatch.explanation.reasons.length > 0 && (
                    <div className="rounded-[8px] border border-line bg-bg p-3.5">
                      <p className="text-[12px] font-semibold tracking-[0.06em] text-ink-2 uppercase">Why Nori picked this</p>
                      <ul className="mt-2 flex flex-col gap-1.5 text-[13px] text-ink">
                        {drawerMatch.explanation.reasons.map((r) => (
                          <li key={r} className="flex items-start gap-2">
                            <CheckIcon size={14} className="mt-0.5 text-info" />
                            <span>{r}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div>
                    <p className="text-[12px] font-semibold tracking-[0.06em] text-ink-2 uppercase">Role description</p>
                    <p className="mt-2 text-[14px] leading-relaxed whitespace-pre-line text-ink">
                      {drawerJob.descriptionText || detail?.job.requirements?.summary || "Open the original posting to read the complete role description."}
                    </p>
                  </div>
                </div>
              )}

              {detailTab === "insights" && (
                <div className="flex flex-col gap-4">
                  <div>
                    <p className="text-[12px] font-semibold tracking-[0.06em] text-ink-2 uppercase">Evidence from your profile</p>
                    <div className="mt-2 flex flex-col gap-2">
                      {(drawerMatch?.explanation.matched ?? []).map((m) => (
                        <div key={m.requirement} className="rounded-[8px] border border-line bg-bg p-3">
                          <p className="text-[14px] font-medium text-ink">{m.requirement} · {priorityLabel(m)}</p>
                          <p className="mt-0.5 text-[13px] text-info">{m.label}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                  {(drawerMatch?.explanation.missing ?? []).length > 0 && (
                    <div>
                      <p className="text-[12px] font-semibold tracking-[0.06em] text-ink-2 uppercase">Not confirmed in your profile</p>
                      <div className="mt-2 flex flex-col gap-1.5">
                        {drawerMatch!.explanation.missing.map((g) => (
                          <div key={g.requirement} className="rounded-[8px] border border-line bg-peach-tint/40 px-3 py-2 text-[13px] text-ink">
                            {g.requirement} · {priorityLabel(g)}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {detailTab === "preview" && (
                <div className="flex flex-col gap-3">
                  {!preview ? (
                    <p className="text-[13px] text-ink-2">Inspecting employer form fields…</p>
                  ) : !preview.available ? (
                    <p className="text-[14px] text-ink-2">{preview.reason}</p>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-line bg-bg px-3 py-2 text-[13px]">
                        <span>
                          <strong className="font-mono text-info">{preview.counts.ready}</strong> of{" "}
                          <strong className="font-mono">{preview.counts.total}</strong> fields pre-filled automatically
                        </span>
                        <span className="font-mono text-[12px] text-ink-2">{preview.counts.ask} to review</span>
                      </div>
                      <div className="divide-y divide-line overflow-hidden rounded-[8px] border border-line">
                        {preview.questions.map((q) => (
                          <div key={q.key} className="flex items-start justify-between gap-3 bg-surface px-3.5 py-2.5 text-[13px]">
                            <div className="min-w-0">
                              <p className="font-medium text-ink">{q.label}</p>
                              <p className="mt-0.5 truncate text-[12px] text-ink-2">
                                {q.answer ?? "Nori will ask you before submitting"}
                              </p>
                            </div>
                            <StatusChip tone={q.status === "ready" ? "done" : q.status === "ask" ? "needs" : "neutral"}>
                              {q.source ?? q.status}
                            </StatusChip>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}

              {detailTab === "company" && (
                <div className="rounded-[8px] border border-line bg-bg p-4">
                  <p className="text-[15px] font-semibold text-ink">{detail?.job.company?.name ?? drawerJob.companyName}</p>
                  {detail?.job.company?.size && <p className="mt-0.5 text-[13px] text-ink-2">{detail.job.company.size}</p>}
                  <p className="mt-2.5 text-[14px] leading-relaxed text-ink-2">
                    {detail?.job.company?.about ?? "Employer profile details appear here as Nori indexes the company."}
                  </p>
                  {safeHref(detail?.job.company?.website) && (
                    <a
                      href={safeHref(detail?.job.company?.website)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-3 inline-flex items-center gap-1 text-[13px] font-medium text-info hover:underline"
                    >
                      {detail!.job.company!.website}
                      <ExternalLinkIcon size={13} />
                    </a>
                  )}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </main>
  );
}
