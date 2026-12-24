"use client";

import Link from "next/link";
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
  type SearchPreferences,
  type SkipReason,
} from "@/lib/api";
import { useJobFeed } from "@/lib/use-job-feed";
import { usePolling } from "@/lib/use-polling";
import { JOB_AGES, JOB_FITS, JOB_SOURCES, readJobsView, writeJobsView, type JobsView } from "@/lib/jobs-url";
import { safeHref } from "@/lib/safe-url";
import { allPlaces, shortPlace } from "@/lib/places";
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
import { PickReasons, PicksNote, SearchFilters, WiderSearch, type SearchScope } from "./JobsSearch";
import { statusLabel } from "./LivePanel";
import { StatusChip, type ChipTone } from "./v2/StatusChip";

type DTab = "overview" | "insights" | "preview" | "company";

const PAGE_SIZE = 9;
/** The jobs one list reads at first. All Jobs can go on, up to the most the server gives. */
const LIST_LIMIT = 180;
const MAX_LIST = 600;
const NO_PREFERENCES: SearchPreferences = { from: "none", roles: [], places: [] };
const TABS = [["picks", "Best Picks"], ["all", "All Jobs"], ["saved", "Saved"], ["applied", "Applied"]] as const;
const AGE_LABEL = { 24: "Last 24 hours", 72: "Last 3 days", 168: "Last 7 days" } as const;
const SELECT = "h-8 max-w-full rounded-[7px] border border-line bg-bg px-2 text-[12px] font-medium text-ink";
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
  workable: "Workable",
  rippling: "Rippling",
};

function atsName(t?: string) {
  if (!t) return null;
  return ATS_LABEL[t.toLowerCase()] ?? t.charAt(0).toUpperCase() + t.slice(1);
}

function payText(pay: JobPay | null | undefined) {
  if (!pay || (pay.min === null && pay.max === null)) return null;
  const sym = pay.currency === "USD" ? "$" : pay.currency === "EUR" ? "€" : pay.currency === "GBP" ? "£" : `${pay.currency} `;
  const one = (n: number) => (pay.period === "year" && n >= 1000 ? `${sym}${Math.round(n / 1000)}k` : `${sym}${n.toLocaleString()}`);
  const per = pay.period === "year" ? "" : ` / ${pay.period}`;
  if (pay.min !== null && pay.max !== null) return `${pay.min === pay.max ? one(pay.min) : `${one(pay.min)} – ${one(pay.max)}`}${per}`;
  if (pay.min !== null) return `From ${one(pay.min)}${per}`;
  return `Up to ${one(pay.max!)}${per}`;
}

/** What a card says when the listing names no place. */
const noPlace = (job: Job) => (job.remote ? "Remote (US)" : "Location not listed");

function ago(job: Job) {
  const iso = job.postedAt ?? job.firstSeenAt ?? null;
  if (!iso) return null;
  const h = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 3_600_000));
  if (h < 1) return "Just now";
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

const EMPTY: Record<JobsView["tab"], [string, string]> = {
  picks: ["No picks right now", "Nothing posted in the last 7 days fits your roles, level and places closely. Nori won't fill the list with jobs that don't."],
  all: ["No open jobs right now", "New jobs are added through the day. Check back soon."],
  saved: ["No saved jobs yet", "Save a job with its bookmark and it stays here, even after it closes."],
  applied: ["No applications yet", "Jobs you apply to appear here."],
};

type CardTriage = { verdict: "unscored" | "apply" | "stretch" | "skip"; label: "Unscored" | "Apply" | "Stretch" | "Skip"; reason: string };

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
    return { verdict: "skip", label: "Skip", reason: gap ? `Low match (${Math.round(fit * 100)}%) · ${gap}` : `Low match (${Math.round(fit * 100)}%)` };
  }
  const freshTag = ageDays != null && ageDays <= 7 ? (ageDays === 0 ? "Posted today" : `Posted ${ageDays}d ago`) : null;
  if (fit != null && fit >= 0.75 && !gap) {
    return { verdict: "apply", label: "Apply", reason: top ?? (freshTag ? `${Math.round(fit * 100)}% fit · ${freshTag}` : `${Math.round(fit * 100)}% fit`) };
  }
  if (fit == null) return { verdict: "unscored", label: "Unscored", reason: freshTag ?? "Review requirements" };
  return { verdict: "stretch", label: "Stretch", reason: gap ?? top ?? `${Math.round(fit * 100)}% fit — borderline match` };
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
  const drawerRef = useRef<HTMLDialogElement | null>(null);

  // View tabs, filters, pagination
  // The address is read once (AppShell renders the page only in the browser) and kept in step below.
  const [first] = useState(() => readJobsView(typeof window === "undefined" ? "" : window.location.search));
  const [tab, setTab] = useState(first.tab);
  const [search, setSearch] = useState(first.search);
  const [place, setPlace] = useState(first.place);
  const [roles, setRoles] = useState(first.roles);
  const [chosenPlaces, setChosenPlaces] = useState(first.places);
  const [within, setWithin] = useState(first.within);
  const [limit, setLimit] = useState(LIST_LIMIT);
  const [workMode, setWorkMode] = useState(first.mode);
  const [age, setAge] = useState(first.age);
  const [fitFilter, setMinFit] = useState(first.fit);
  const minFit = tab === "picks" ? 0 : fitFilter;
  const [atsFilter, setAtsFilter] = useState(first.source);
  const [sortBy, setSortBy] = useState(first.sort);
  const [pageNum, setPageNum] = useState(first.page);

  // Right slide-over drawer state
  const [drawerJobId, setDrawerJobId] = useState(first.job);
  const [detailTab, setDetailTab] = useState<DTab>("overview");
  const [dismissOpen, setDismissOpen] = useState(false);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());
  const [savedOverrides, setSavedOverrides] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const [adding, setAdding] = useState(false);
  const [retrying, setRetrying] = useState(false);
  async function addUrl(url: string) {
    setAdding(true);
    const res = await api.addJobUrl(url.trim());
    setAdding(false);
    if (!res.ok) return setActionMsg(res.error);
    setActionMsg(null);
    setDetailTab("overview");
    setDrawerJobId(res.data.job.id);
    void feed.refresh();
  }

  // Opening a job adds a history entry, so Back closes it; everything else edits the current one.
  const pushed = useRef(false);
  const shown = useRef(first.job);
  useEffect(() => {
    const query = writeJobsView({ tab, search, place, roles, places: chosenPlaces, within, mode: workMode, age, fit: fitFilter, source: atsFilter, sort: sortBy, page: pageNum, job: drawerJobId }, window.location.search);
    const opening = !!drawerJobId && !shown.current;
    shown.current = drawerJobId;
    if (query === window.location.search) return;
    const url = `${window.location.pathname}${query}`;
    if (opening) {
      pushed.current = true;
      window.history.pushState(null, "", url);
    } else window.history.replaceState(null, "", url);
  }, [tab, search, place, roles, chosenPlaces, within, workMode, age, fitFilter, atsFilter, sortBy, pageNum, drawerJobId]);

  useEffect(() => {
    const onPop = () => {
      if (window.location.pathname !== "/jobs") return;
      const view: JobsView = readJobsView(window.location.search);
      pushed.current = false;
      shown.current = view.job;
      setDrawerJobId(view.job);
      setDismissOpen(false);
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);

  function closeJob() {
    setDismissOpen(false);
    if (pushed.current) {
      pushed.current = false;
      window.history.back();
    }
    setDrawerJobId(null);
  }

  function clearFilters() {
    setSearch("");
    setPlace("");
    setWorkMode("all");
    setAge(0);
    setMinFit(0);
    setAtsFilter("all");
  }

  // The most common places, offered while typing one.
  const [places, setPlaces] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void api.jobLocations().then((r) => {
      if (live && r.ok) setPlaces(r.data.locations.map((l) => l.name));
    });
    return () => {
      live = false;
    };
  }, []);

  // Debounce server search query so Postgres trigram search fires cleanly across the full index
  const [debouncedSearch, setDebouncedSearch] = useState(first.search.trim());
  const [debouncedPlace, setDebouncedPlace] = useState(first.place.trim());
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setDebouncedPlace(place.trim());
    }, 250);
    return () => clearTimeout(t);
  }, [search, place]);
  const typing = search.trim() !== debouncedSearch || place.trim() !== debouncedPlace;

  // Reset to page 1 when filters or tabs change
  const filters = JSON.stringify([tab, search, place, roles, chosenPlaces, within, age, workMode, minFit, atsFilter, sortBy]);
  const [previousFilters, setPreviousFilters] = useState(filters);
  if (filters !== previousFilters) {
    setPreviousFilters(filters);
    setPageNum(1);
    setLimit(LIST_LIMIT);
  }

  const queryView = tab === "applied" ? null : tab === "all" ? "new" : tab === "picks" ? "discover" : tab;
  const serverSort = sortBy === "fit" ? "best" : "new";
  const serverMinScore = minFit > 0 ? minFit / 100 : undefined;
  // Saved and Applied list everything of the person's, whatever its age.
  const dated = tab === "picks" || tab === "all";
  const maxAgeHours = dated && age ? age : undefined;
  // All Jobs opens on the person's own roles and places. A typed search covers every job unless they ask otherwise,
  // and a typed place stands in for theirs.
  const prefsRes = usePolling(tab === "all" ? "job-preferences" : null, api.jobPreferences, 600_000);
  const scope: SearchScope = { prefs: prefsRes.data ?? NO_PREFERENCES, roles, places: chosenPlaces, setRoles, setPlaces: setChosenPlaces };
  const scoped = tab === "all" && (!debouncedSearch || within);
  const roleParam = scoped ? roles ?? "mine" : undefined;
  const placeParam = scoped && !debouncedPlace ? chosenPlaces ?? "mine" : undefined;
  const scopeActive = scoped && ((roles ?? scope.prefs.roles).length > 0 || (!debouncedPlace && (chosenPlaces ?? scope.prefs.places).length > 0));
  const statusRes = usePolling(tab === "picks" ? "picks-status" : null, api.picksStatus, 120_000);
  const filtered = tab === "all" || debouncedSearch || debouncedPlace || maxAgeHours || workMode !== "all" || minFit > 0 || atsFilter !== "all" || sortBy !== "fit";
  const jobsRes = useJobFeed(queryView, tab === "all" ? limit : LIST_LIMIT, filtered ? {
    sort: serverSort,
    q: debouncedSearch || undefined,
    location: debouncedPlace || undefined,
    maxAgeHours,
    minScore: serverMinScore,
    remote: workMode === "remote",
    onsite: workMode === "onsite",
    ats: atsFilter === "all" ? undefined : atsFilter,
    roles: roleParam,
    places: placeParam,
  } : undefined);
  const feed = tab === "applied" ? appsRes : jobsRes;
  const updating = feed.loading || (tab !== "applied" && typing);

  const appByJob = useMemo(() => {
    const map = new Map<string, Application>();
    for (const r of appsRes.data ?? []) if (!map.has(r.application.jobId)) map.set(r.application.jobId, r.application);
    return map;
  }, [appsRes.data]);

  const rows = useMemo(() => {
    // The application feed includes pending jobs beyond the latest 200.
    const base: JobListItem[] = tab === "applied" ? (appsRes.data ?? []).map((r) => ({
      job: r.job, match: r.match ?? null, saved: r.saved, applicationStatus: r.application.status,
    })) : jobsRes.data ?? [];
    const words = search.toLowerCase().split(/[\s,]+/).filter(Boolean);
    const near = place.trim().toLowerCase();
    const visible = base.filter((item) => {
      if (tab === "saved") return savedOverrides[item.job.id] !== false;
      if (tab !== "applied") return !dismissedIds.has(item.job.id);
      const { job } = item;
      if (workMode === "remote" && !job.remote) return false;
      if (workMode === "onsite" && job.remote) return false;
      if (minFit && (item.match?.score ?? 0) < minFit / 100) return false;
      if (atsFilter !== "all" && job.atsType?.toLowerCase() !== atsFilter) return false;
      if (near && !(job.location ?? "").toLowerCase().includes(near)) return false;
      const text = `${job.companyName} ${job.title} ${job.location ?? ""}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
    // Picks can rank jobs without stored match scores. Preserve the server's order.
    if (tab === "picks" || visible[0]?.closeMatch) return visible;
    return visible.sort((a, b) => {
      if (sortBy === "fit") return (b.match?.score ?? 0) - (a.match?.score ?? 0);
      return Date.parse(b.job.postedAt ?? b.job.firstSeenAt ?? "") - Date.parse(a.job.postedAt ?? a.job.firstSeenAt ?? "");
    });
  }, [tab, appsRes.data, jobsRes.data, dismissedIds, savedOverrides, sortBy, search, place, workMode, minFit, atsFilter]);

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
        closeJob();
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
  const [detailError, setDetailError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  const [description, setDescription] = useState<{ state: "ready" | "gone" | "unavailable"; descriptionText?: string } | null>(null);

  const [detailId, setDetailId] = useState(drawerJobId);
  if (detailId !== drawerJobId) {
    setDetailId(drawerJobId);
    setDetail(null);
    setDetailError(null);
    setPreview(null);
    setDescription(null);
  }

  // Jobs are listed without their text until somebody opens one: then it is read from the employer's posting.
  const needsText = detail?.job.id === drawerJobId && !detail?.job.descriptionText?.trim();
  useEffect(() => {
    if (!drawerJobId || !needsText) return;
    let live = true;
    void api.jobDescription(drawerJobId).then((r) => {
      if (live) setDescription(r.ok ? r.data : { state: "unavailable" });
    });
    return () => {
      live = false;
    };
  }, [drawerJobId, needsText]);

  useEffect(() => {
    if (!drawerJobId) return;
    let live = true;
    void api.jobDetail(drawerJobId).then((r) => {
      if (!live) return;
      if (r.ok) setDetail(r.data);
      else setDetailError(r.error);
    });
    return () => {
      live = false;
    };
  }, [drawerJobId, retry]);

  useEffect(() => {
    if (!drawerJobId || detailTab !== "preview") return;
    let live = true;
    void api.jobPreview(drawerJobId).then((r) => {
      if (live) setPreview(r.ok ? r.data : { available: false, ats: null, reason: r.error });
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
    if (saving.has(jobId)) return;
    setActionMsg(null);
    setSaving((prev) => new Set(prev).add(jobId));
    const result = await api.saveJob(jobId, !currentlySaved);
    setSaving((prev) => {
      const next = new Set(prev);
      next.delete(jobId);
      return next;
    });
    if (!result.ok) return setActionMsg(result.error);
    setSavedOverrides((prev) => ({ ...prev, [jobId]: result.data.saved }));
    void feed.refresh();
  }

  async function dismissJob(jobId: string, reason?: SkipReason) {
    setActionMsg(null);
    closeJob();
    const result = await api.dismiss(jobId, reason);
    if (!result.ok) return setActionMsg(result.error);
    setDismissedIds((prev) => new Set(prev).add(jobId));
  }

  function goToPage(p: number) {
    setPageNum(Math.max(1, Math.min(totalPages, p)));
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const canLoadMore = tab === "all" && rows.length >= limit && limit < MAX_LIST;
  const hasFilters = Boolean(search.trim() || place.trim() || maxAgeHours) || workMode !== "all" || minFit > 0 || atsFilter !== "all";
  const needsRole = tab === "picks" && statusRes.data?.rolesFrom === "none";
  const drawerJob = detail?.job ?? activeItem?.job ?? null;
  const drawerOpen = !!drawerJobId && !!drawerJob;
  useEffect(() => {
    const drawer = drawerRef.current;
    if (!drawerOpen || !drawer) return;
    const opener = document.activeElement;
    drawer.showModal();
    return () => {
      drawer.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [drawerOpen]);
  const drawerMatch = detail?.match ?? activeItem?.match ?? null;
  const canSkip = !activeItem?.applicationStatus && (!!drawerMatch || (tab === "picks" && !!activeItem));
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
  const alerts = (
    <>
      {actionMsg && (
        <div role="alert" className="fixed inset-x-4 bottom-20 z-[70] mx-auto flex max-w-lg items-center justify-between rounded-[8px] border border-danger/30 bg-danger-tint px-3 py-2 text-[13px] text-danger">
          <span>{actionMsg}</span>
          <button type="button" onClick={() => setActionMsg(null)} aria-label="Dismiss">
            <XIcon size={14} />
          </button>
        </div>
      )}
      {drawerJobId && detailError && (
        <div role="alert" className="fixed inset-x-4 top-16 z-[70] mx-auto flex max-w-lg items-center gap-3 rounded-lg border border-line bg-surface p-3 text-sm text-ink">
          <span>Couldn’t load job details. {detailError}</span>
          <button type="button" onClick={() => { setDetailError(null); setRetry((n) => n + 1); }}>Retry</button>
          <button type="button" onClick={closeJob}>Close</button>
        </div>
      )}
    </>
  );
  return (
    <main id="main" ref={topRef} className="mx-auto flex w-full max-w-[1360px] flex-col gap-5 px-4 pt-5 pb-24 tablet:px-6 laptop:px-8 laptop:pt-6">
      {/* Header + Primary Mode Switcher (Best Picks vs All Jobs) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/queue" className="text-[13px] text-info">← Queue</Link>
          <h1 className="text-[22px] leading-[1.2] font-semibold tracking-[-0.02em] text-ink">Explore jobs</h1>
          <p className="mt-1 text-[13px] text-ink-2">
            {tab === "picks"
              ? "A short list of new jobs that fit your roles, skills, level and places."
              : tab === "all"
                ? "Every open US job from the last 3 weeks. It starts with your roles and places; search or clear them to see the rest."
                : tab === "saved"
                  ? "Roles you bookmarked to review or apply to later."
                  : "Roles you have already started or submitted applications for."}
          </p>
        </div>

        <div role="tablist" aria-label="Job sections" className="inline-flex flex-wrap rounded-[8px] border border-line bg-surface p-0.5">
          {TABS.map(([id, label], i) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              tabIndex={tab === id ? 0 : -1}
              onKeyDown={(e) => {
                const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                if (!step) return;
                e.preventDefault();
                const to = (i + step + TABS.length) % TABS.length;
                setTab(TABS[to]![0]);
                (e.currentTarget.parentElement?.children[to] as HTMLElement | undefined)?.focus();
              }}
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

      <form className="flex flex-wrap gap-2" onSubmit={(event) => {
        event.preventDefault();
        void addUrl(String(new FormData(event.currentTarget).get("url")));
      }}>
        <input name="url" type="url" required aria-label="Paste job URL" placeholder="Paste job URL"
          className="h-10 min-w-40 flex-1 rounded-lg border border-line bg-surface px-3 text-sm text-ink" />
        <button disabled={adding} className="rounded-lg bg-ink px-4 text-sm font-medium text-bg disabled:opacity-50">{adding ? "Adding…" : "Add job"}</button>
      </form>

      {/* Faceted Filter Bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-line bg-surface p-3">
        <div className="relative min-w-[200px] flex-1">
          <SearchIcon size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-2" />
          <input
            type="search"
            maxLength={100}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search jobs"
            placeholder="Job title, skill or company"
            className="h-8 w-full rounded-[7px] border border-line bg-bg pr-3 pl-8 text-[13px] text-ink placeholder:text-ink-2/70 focus:border-accent focus:outline-none"
          />
        </div>
        <div className="relative min-w-[160px] flex-1 tablet:max-w-[260px]">
          <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-2"><MapPinIcon size={14} /></span>
          <input
            type="search"
            maxLength={100}
            list="job-places"
            value={place}
            onChange={(e) => setPlace(e.target.value)}
            aria-label="Location"
            placeholder="City or state"
            className="h-8 w-full rounded-[7px] border border-line bg-bg pr-3 pl-8 text-[13px] text-ink placeholder:text-ink-2/70 focus:border-accent focus:outline-none"
          />
          <datalist id="job-places">{places.map((name) => <option key={name} value={name} />)}</datalist>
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
              aria-pressed={workMode === m}
              onClick={() => setWorkMode(m)}
              className={`h-8 rounded-[7px] px-2.5 text-[12px] font-medium transition-colors ${
                workMode === m ? "bg-ink text-bg" : "bg-bg text-ink-2 hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}

          <span className="mx-0.5 h-4 w-px bg-line" aria-hidden="true" />

          {dated && (
            <select aria-label="Date posted" value={age} onChange={(e) => setAge(Number(e.target.value) as JobsView["age"])} className={SELECT}>
              <option value={0}>Any date</option>
              {JOB_AGES.filter((hours) => tab === "all" || hours < 168 || hours === age).map((hours) => <option key={hours} value={hours}>{AGE_LABEL[hours]}</option>)}
            </select>
          )}
          {tab !== "picks" && (
            <select aria-label="Match" value={fitFilter} onChange={(e) => setMinFit(Number(e.target.value) as JobsView["fit"])} className={SELECT}>
              <option value={0}>Any match</option>
              {JOB_FITS.map((v) => <option key={v} value={v}>{v}% match or more</option>)}
            </select>
          )}
          <select aria-label="Job system" value={atsFilter} onChange={(e) => setAtsFilter(e.target.value as JobsView["source"])} className={SELECT}>
            <option value="all">Any job system</option>
            {JOB_SOURCES.map((a) => <option key={a} value={a}>{atsName(a)}</option>)}
          </select>
          <select aria-label="Sort" value={sortBy} onChange={(e) => setSortBy(e.target.value as JobsView["sort"])} className={SELECT}>
            <option value="fit">Best match first</option>
            <option value="newest">Newest first</option>
          </select>

          {hasFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="h-8 rounded-[7px] px-2 text-[12px] font-medium text-info hover:underline"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {tab === "all" && prefsRes.data && (
        <SearchFilters scope={scope} searching={!!search.trim()} within={within} setWithin={setWithin} placeTyped={!!place.trim()} />
      )}
      {tab === "picks" && statusRes.data && !hasFilters && !(feed.error && !rows.length) && <PicksNote status={statusRes.data} />}

      {!drawerOpen && alerts}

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
      {updating && !feed.error && (
        <div role="status">
          <StatusChip tone="working" busy>
            Loading jobs…
          </StatusChip>
        </div>
      )}
      {feed.error && !pageRows.length && (tab === "applied" || !typing) ? (
        <div role="alert" className="rounded-[10px] border border-line bg-surface p-5 text-center">
          Couldn’t load jobs. <button type="button" disabled={retrying} className="text-info underline disabled:opacity-50" onClick={() => {
            setRetrying(true);
            void feed.refresh().finally(() => setRetrying(false));
          }}>{retrying ? "Retrying…" : "Retry"}</button>
        </div>
      ) : updating && !pageRows.length ? (
        <div className="grid grid-cols-1 gap-3.5 tablet:grid-cols-2 desktop:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-[200px] animate-pulse rounded-[10px] border border-line bg-surface" />
          ))}
        </div>
      ) : pageRows.length === 0 ? (
        <div className="rounded-[10px] border border-line bg-surface p-6 text-center tablet:p-10">
          {tab === "all" && scopeActive && !hasFilters ? <WiderSearch scope={scope} /> : (
            <>
              <p className="text-[15px] font-semibold text-ink">
                {hasFilters ? "No jobs match these filters" : needsRole ? "Choose a role to get picks" : EMPTY[tab][0]}
              </p>
              <p className="mt-1 text-[13px] text-ink-2">
                {hasFilters ? "Try fewer words, another place or a wider date." : needsRole ? "Nori compares new jobs with the roles you want and what you have done." : EMPTY[tab][1]}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {hasFilters && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="h-8 rounded-[7px] border border-line bg-bg px-3 text-[13px] font-medium text-ink hover:bg-tint"
                  >
                    Reset filters
                  </button>
                )}
                {hasFilters && scopeActive && (
                  <button
                    type="button"
                    onClick={() => { setRoles([]); setChosenPlaces([]); }}
                    className="h-8 rounded-[7px] border border-line bg-bg px-3 text-[13px] font-medium text-ink hover:bg-tint"
                  >
                    Look in every role and place
                  </button>
                )}
                {needsRole && !hasFilters && (
                  <Link href="/settings/search" className="inline-flex h-8 items-center rounded-[7px] border border-line bg-bg px-3 text-[13px] font-medium text-ink no-underline hover:bg-tint">
                    Choose your roles
                  </Link>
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
            </>
          )}
        </div>
      ) : (
        <>
        {pageRows[0]?.closeMatch && (
          <p className="text-[13px] text-ink-2">Nothing matches “{debouncedSearch}” exactly. These are the closest spellings.</p>
        )}
        <section aria-label="Job cards" className="grid grid-cols-1 gap-3.5 tablet:grid-cols-2 desktop:grid-cols-3">
          {pageRows.map((item) => {
            const isSelected = drawerJobId === item.job.id;
            // Best Picks says why in words; the detailed score waits until a job is opened.
            const fitPct = item.match && !item.pick ? Math.round(item.match.score * 100) : null;
            const app = appByJob.get(item.job.id);
            const saved = savedOverrides[item.job.id] ?? item.saved ?? false;
            const groupedPlaces = tab === "picks" ? shortPlace(item.locationNames) : null;
            const place = groupedPlaces ?? shortPlace(item.job.location ?? item.locationNames?.[0]) ?? noPlace(item.job);
            const extraLocs = groupedPlaces ? 0 : Math.max(0, (item.locations ?? item.locationNames?.length ?? 1) - 1);
            const pay = payText(item.job.pay);
            const triage = cardTriage(item);

            return (
              <article
                key={item.job.id}
                onClick={(e) => {
                  // The title is the control; focus comes back to it when the job closes.
                  e.currentTarget.querySelector<HTMLElement>("h2 button")?.focus({ preventScroll: true });
                  setDrawerJobId(item.job.id);
                  setDetailTab("overview");
                  setDismissOpen(false);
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
                        aria-label={`${saved ? "Unsave" : "Save"} ${item.job.title}`}
                        aria-pressed={saved}
                        disabled={saving.has(item.job.id)}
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
                    <button type="button" aria-haspopup="dialog" className="text-left">{item.job.title}</button>
                  </h2>

                  {/* Location + Salary + Remote chips */}
                  <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-ink-2">
                    <span className="inline-flex min-w-0 items-center gap-1">
                      <MapPinIcon size={13} />
                      <span className={groupedPlaces ? "break-words" : "truncate"}>
                        {place}
                        {extraLocs > 0 ? ` +${extraLocs}` : ""}
                      </span>
                    </span>
                    {pay && <span className="font-mono text-[12px] font-medium text-ink">{pay}</span>}
                  </div>

                  {item.pick && <PickReasons pick={item.pick} />}
                  {!item.pick && triage.verdict !== "unscored" && (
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
                  )}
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
                      disabled={!!item.job.closedAt || !!item.applicationStatus || applyingId === item.job.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        void applyNow(item.job.id);
                      }}
                      className="h-7 rounded-[6px] bg-accent px-3 text-[12px] font-medium text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-50"
                    >
                      {item.applicationStatus ? "Applied" : item.job.closedAt ? "Closed" : applyingId === item.job.id ? "Starting…" : "Apply"}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </section>
        </>
      )}

      {/* Multi-Page Pagination Bar */}
      {rows.length > 0 && (
        <nav
          aria-label="Pagination"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-line bg-surface px-4 py-2.5 laptop:pr-32"
        >
          <p className="font-mono text-[12px] text-ink-2 tabular-nums">
            Showing {startIdx + 1}–{Math.min(startIdx + PAGE_SIZE, rows.length)} of {rows.length >= (tab === "all" ? limit : LIST_LIMIT) ? `the first ${rows.length}` : rows.length} {rows.length === 1 ? "job" : "jobs"}
            {canLoadMore
              ? <button type="button" onClick={() => setLimit(Math.min(MAX_LIST, limit + LIST_LIMIT))} className="ml-2 font-sans font-medium text-info hover:underline">Load more</button>
              : rows.length >= (tab === "all" ? limit : LIST_LIMIT) && <span className="block font-sans">Search or filter to see others.</span>}
          </p>

          <div className="flex flex-wrap items-center gap-1.5">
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
                    aria-label={`Page ${p}`}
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
      {drawerOpen && (
        <dialog
          ref={drawerRef}
          aria-label={`${drawerJob.title} at ${drawerJob.companyName}`}
          onCancel={closeJob}
          className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none justify-end bg-transparent p-0 text-ink open:flex backdrop:bg-transparent"
        >
          {alerts}
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-ink/25 backdrop-blur-[1px]"
            onClick={closeJob}
            aria-hidden="true"
          />

          {/* Slide-over panel */}
          <aside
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
                onClick={closeJob}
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
                        {allPlaces(activeItem?.locationNames?.length ? activeItem.locationNames : [drawerJob.location]) ?? noPlace(drawerJob)}
                      </span>
                      {payText(drawerJob.pay) && (
                        <span className="font-mono text-[12px] font-medium text-ink">
                          {payText(drawerJob.pay)}{drawerJob.pay?.period === "year" ? " / year" : ""}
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
                    disabled={!!drawerJob.closedAt || !!activeItem?.applicationStatus || applyingId === drawerJob.id}
                    onClick={() => void applyNow(drawerJob.id)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[7px] bg-accent px-4 text-[13px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50"
                  >
                    <SparklesIcon size={14} />
                    {activeItem?.applicationStatus ? "Applied" : drawerJob.closedAt ? "Closed" : applyingId === drawerJob.id ? "Preparing…" : "Apply with Nori"}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void toggleSave(drawerJob.id, drawerSaved)}
                  disabled={saving.has(drawerJob.id)}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-[7px] border px-3 text-[13px] font-medium transition-colors ${
                    drawerSaved ? "border-info/40 bg-info-tint text-info" : "border-line bg-bg text-ink hover:bg-tint"
                  }`}
                >
                  <BookmarkIcon size={14} filled={drawerSaved} />
                  {drawerSaved ? "Saved" : "Save"}
                </button>

                {canSkip && (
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

              {drawerJob.closedAt && (
                <p className="rounded-[8px] border border-line bg-bg px-3 py-2 text-[13px] text-ink">The employer has closed this job. It no longer takes applications.</p>
              )}

              {canSkip && dismissOpen && (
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
                    aria-pressed={detailTab === id}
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
                  {activeItem?.pick && (
                    <div>
                      <p className="text-[12px] font-semibold tracking-[0.06em] text-ink-2 uppercase">Why it is in your picks</p>
                      <PickReasons pick={activeItem.pick} />
                    </div>
                  )}
                  {drawerMatch && drawerMatch.explanation.reasons.length > 0 && (
                    <div className="rounded-[8px] border border-line bg-bg p-3.5">
                      <p className="text-[12px] font-semibold tracking-[0.06em] text-ink-2 uppercase">{activeItem?.pick ? "What the detailed score found" : "Why Nori picked this"}</p>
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
                    {drawerJob.descriptionText?.trim() || description?.descriptionText ? (
                      <p className="mt-2 text-[14px] leading-relaxed whitespace-pre-line text-ink">
                        {drawerJob.descriptionText?.trim() || description?.descriptionText}
                      </p>
                    ) : (
                      <>
                        {detail?.job.requirements?.summary && (
                          <p className="mt-2 text-[14px] leading-relaxed whitespace-pre-line text-ink">{detail.job.requirements.summary}</p>
                        )}
                        <p role="status" className="mt-2 text-[14px] leading-relaxed text-ink-2">
                          {!description && !detailError
                            ? "Loading the description from the employer…"
                            : description?.state === "gone"
                              ? "This job is no longer on the employer's site. It may have closed."
                              : "The description could not be loaded. Open the original posting to read it."}
                        </p>
                      </>
                    )}
                  </div>
                </div>
              )}

              {detailTab === "insights" && (
                <div className="flex flex-col gap-4">
                  <div>
                    <p className="text-[12px] font-semibold tracking-[0.06em] text-ink-2 uppercase">Matched from your Career Graph</p>
                    <div className="mt-2 flex flex-col gap-2">
                      {(drawerMatch?.explanation.matched ?? []).map((m) => (
                        <div key={m.requirement} className="rounded-[8px] border border-line bg-bg p-3">
                          <p className="text-[14px] font-medium text-ink">{m.requirement}</p>
                          <p className="mt-0.5 text-[13px] text-info">{m.label}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                  {(drawerMatch?.explanation.missing ?? []).length > 0 && (
                    <div>
                      <p className="text-[12px] font-semibold tracking-[0.06em] text-ink-2 uppercase">Gaps to note</p>
                      <div className="mt-2 flex flex-col gap-1.5">
                        {drawerMatch!.explanation.missing.map((g) => (
                          <div key={g.requirement} className="rounded-[8px] border border-line bg-peach-tint/40 px-3 py-2 text-[13px] text-ink">
                            {g.requirement} {g.required ? "(required)" : "(nice to have)"}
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
        </dialog>
      )}
    </main>
  );
}
