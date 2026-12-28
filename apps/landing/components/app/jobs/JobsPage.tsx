"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type JobListItem, type PicksStatus, type SearchPreferences } from "@/lib/api";
import { JOBS_MAX, JOBS_STEP, readJobsView, writeJobsView, type JobsView } from "@/lib/jobs-url";
import { useScrollMemory } from "@/lib/scroll-memory";
import { useJobFeed } from "@/lib/use-job-feed";
import { usePolling } from "@/lib/use-polling";
import { ChevronDownIcon, LinkIcon, SlidersIcon } from "../Icons";
import { Search, Tabs } from "../ui/Bits";
import { Button, ButtonLink } from "../ui/Button";
import { Page } from "../ui/Page";
import { Empty, ErrorState, Loading } from "../ui/States";
import { useToast } from "../ui/Toast";
import { useJobActions } from "./actions";
import { AddJob } from "./AddJob";
import { GetReady } from "./GetReady";
import { FilterChips, filterCount, JobFilters, NO_FILTERS } from "./JobFilters";
import { JOB_GRID, JobCard, JobCardSkeleton } from "./JobCard";
import { JobPanel } from "./JobPanel";

const NO_PREFS: SearchPreferences = { from: "none", roles: [], places: [] };
/** What one request reads; the next "Show more" past it reads further. */
const CHUNK = 180;

export function JobsPage() {
  const params = useSearchParams();
  const router = useRouter();
  const query = params.toString();
  // The address is the only memory of what is shown, so Back, refresh and a shared link all agree with it.
  const view = useMemo(() => readJobsView(query), [query]);
  const opened = useRef(false);
  const go = useCallback((patch: Partial<JobsView>, push = false) => {
    const next = { ...readJobsView(location.search), ...patch };
    const url = `${location.pathname}${writeJobsView(next, location.search)}`;
    if (push) history.pushState(null, "", url);
    else history.replaceState(null, "", url);
  }, []);
  useEffect(() => {
    if (new URLSearchParams(location.search).get("tab") === "applied") router.replace("/tracker");
  }, [router]);

  // Typing shows at once; the address, and with it the search, follows when they pause.
  const [text, setText] = useState(view.search);
  const [seen, setSeen] = useState(view.search);
  if (seen !== view.search) {
    setSeen(view.search);
    if (text.trim() !== view.search) setText(view.search);
  }
  const typing = text.trim() !== view.search;
  useEffect(() => {
    if (!typing) return;
    const t = setTimeout(() => go({ search: text.trim(), show: JOBS_STEP }), 300);
    return () => clearTimeout(t);
  }, [text, typing, go]);

  const [filtering, setFiltering] = useState(false);
  const [adding, setAdding] = useState(false);
  const actions = useJobActions();
  const say = useToast();

  const all = view.tab === "all";
  const prefsRes = usePolling(view.tab === "saved" ? null : "job-preferences", api.jobPreferences, 600_000);
  const status = usePolling("picks-status", api.picksStatus, 300_000);
  const savedFeed = useJobFeed("saved", CHUNK);
  const prefs = prefsRes.data ?? NO_PREFS;
  // A typed search covers every open job unless they keep it to their own roles and places.
  const scoped = all && (!view.search || view.within);
  const limit = Math.min(JOBS_MAX, Math.max(CHUNK, Math.ceil((view.show + JOBS_STEP) / CHUNK) * CHUNK));
  const picks = useJobFeed(view.tab === "picks" ? "discover" : null, PICKS_MOST);
  const every = useJobFeed(all ? "new" : null, limit, {
    sort: view.sort === "fit" ? "best" : "new",
    q: view.search || undefined,
    maxAgeHours: view.age || undefined,
    remote: view.mode === "remote",
    onsite: view.mode === "onsite",
    roles: scoped ? (view.roles ?? "mine") : undefined,
    places: scoped || view.places ? (view.places ?? "mine") : undefined,
  });
  const feed = all ? every : view.tab === "saved" ? savedFeed : picks;

  // Best Picks and Saved are short and already here, so they are narrowed on the page.
  const rows = (feed.data ?? []).filter((item) => (view.tab === "saved" ? actions.isSaved(item) : !actions.isHidden(item.job.id)) && (all || within(item, view)));
  if (!all && view.sort === "newest") rows.sort((a, b) => posted(b) - posted(a));
  const shown = rows.slice(0, view.show);
  const more = rows.length > view.show || (all && (feed.data?.length ?? 0) >= limit && limit < JOBS_MAX);
  const filters = filterCount(view);
  const narrowed = filters > 0 || !!view.search;
  const loading = feed.loading || (typing && all);
  useScrollMemory(!feed.loading);

  const at = rows.findIndex((r) => r.job.id === view.job);
  const open = (id: string) => {
    opened.current = true;
    go({ job: id }, true);
  };
  const close = () => {
    // Opened from this page: Back is the same as closing. Opened from a link: there is nothing behind it.
    if (opened.current) history.back();
    else go({ job: null });
    opened.current = false;
  };
  const step = (by: 1 | -1) => {
    const next = rows[at + by];
    if (next) go({ job: next.job.id, ...(at + by >= view.show ? { show: view.show + JOBS_STEP } : {}) });
  };

  const tabs = { picks: "Best Picks", all: "All Jobs", saved: "Saved" } as const;
  const home = view.tab === "picks" ? prefsRes.data?.places.find((p) => !/^remote/i.test(p)) : undefined;
  const quick = [
    { id: "every", label: `All${status.data?.total ? ` ${picks.data?.length ?? status.data.total}` : ""}`, use: NO_FILTERS, on: filters === 0 },
    { id: "today", label: "New today", use: { ...NO_FILTERS, age: 24 as const }, on: filters === 1 && view.age === 24 },
    { id: "remote", label: "Remote", use: { ...NO_FILTERS, mode: "remote" as const }, on: filters === 1 && view.mode === "remote" },
    ...(home ? [{ id: "home", label: home.split(",")[0]!, use: { ...NO_FILTERS, places: [home] }, on: filters === 1 && view.places?.length === 1 && view.places[0] === home }] : []),
  ];
  const line = <Line view={view} found={rows.length} capped={all && rows.length >= limit} loading={loading} prefs={prefs} status={status.data} close={!!rows[0]?.closeMatch} />;
  const empty = !shown.length && !loading && !narrowed;

  return (
    <Page
      title={tabs[view.tab]}
      actions={
        view.tab === "saved" && empty ? undefined : (
          <>
            <Search
              label={view.tab === "saved" ? "Search saved jobs" : view.tab === "all" ? "Search jobs" : "Search these jobs"}
              placeholder={view.tab === "saved" ? "Search saved jobs" : view.tab === "all" ? "Job, skill or company" : "Search these jobs"}
              maxLength={100}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") go({ search: text.trim(), show: JOBS_STEP });
              }}
              onClear={() => {
                setText("");
                go({ search: "", show: JOBS_STEP });
              }}
              className={`min-w-0 flex-1 tablet:flex-none ${all ? "tablet:w-75" : "tablet:w-55"}`}
            />
            {view.tab !== "saved" && (
              <Button aria-haspopup="dialog" onClick={() => setFiltering(true)} aria-label={filters ? `Filters, ${filters} in use` : "Filters"}>
                <SlidersIcon size={16} className="text-ink-2" />
                <span className="max-tablet:sr-only">Filters</span>
                {filters > 0 && <span className="grid size-4.5 place-items-center rounded-full bg-accent text-[0.6875rem] text-on-accent">{filters}</span>}
              </Button>
            )}
            {all && (
              <Button aria-haspopup="dialog" onClick={() => setAdding(true)} className="max-tablet:w-full">
                <LinkIcon size={16} className="text-ink-2" />
                Add a job link
              </Button>
            )}
            {view.tab === "picks" && <GetReady items={rows.filter((x) => !x.applicationStatus && !actions.applicationFor(x.job.id))} />}
          </>
        )
      }
    >
      {!empty && (
        <div className="flex flex-col gap-2.5">
          {view.tab === "picks" && (
            <Tabs label="Show" current={quick.find((q) => q.on)?.id ?? ""} onChange={(id) => go({ ...quick.find((q) => q.id === id)!.use, show: JOBS_STEP })} tabs={quick} />
          )}
          {all && (
            <div className="flex items-start justify-between gap-4">
              <FilterChips view={scoped ? view : { ...view, roles: [], places: view.places ?? [] }} prefs={prefs} onChange={(f) => go({ ...f, show: JOBS_STEP })} />
              <button type="button" onClick={() => go({ sort: view.sort === "fit" ? "newest" : "fit", show: JOBS_STEP })} aria-label={`${view.sort === "fit" ? "Best fit first" : "Newest first"}. Change the order`} className="relative ml-auto flex min-h-6.5 flex-none items-center gap-1 text-sm text-ink-2 after:absolute after:-inset-2 hover:text-ink">
                {view.sort === "fit" ? "Best fit first" : "Newest first"}
                <ChevronDownIcon size={14} />
              </button>
            </div>
          )}
          {view.tab === "picks" && !quick.some((q) => q.on) && <FilterChips view={view} prefs={prefs} onChange={(f) => go({ ...f, show: JOBS_STEP })} />}
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 empty:hidden">
            <p role="status" className="max-w-[80ch] text-sm text-ink-2 empty:hidden">
              {line}
            </p>
            {all && view.search && (prefs.roles.length > 0 || prefs.places.length > 0) && (
              <button type="button" className="link text-sm" onClick={() => go({ within: !view.within, show: JOBS_STEP })}>
                {view.within ? "Search every job" : "Only my roles and places"}
              </button>
            )}
          </div>
        </div>
      )}

      {feed.error && !feed.data ? (
        <ErrorState what="the jobs" error={feed.error} retry={feed.refresh} />
      ) : loading && !shown.length ? (
        <div className={JOB_GRID}>
          <Loading what="jobs" />
          {Array.from({ length: 6 }, (_, i) => (
            <JobCardSkeleton key={i} />
          ))}
        </div>
      ) : !shown.length ? (
        <NoJobs view={view} prefs={prefs} narrowed={narrowed} noRole={status.data?.rolesFrom === "none"} go={go} />
      ) : (
        <>
          <section aria-label="Jobs" aria-busy={loading || undefined} className={`${JOB_GRID} ${loading ? "opacity-60" : ""}`}>
            {shown.map((item) => (
              <JobCard key={item.job.id} item={item} actions={actions} onOpen={() => open(item.job.id)} />
            ))}
          </section>
          {more && (
            <div className="flex flex-col items-center gap-2 pt-3">
              <Button onClick={() => go({ show: view.show + JOBS_STEP })} className="min-w-44">
                Show more
              </Button>
              <p className="text-sm text-ink-2 tabular-nums">
                {shown.length} of {rows.length}
                {all && rows.length >= limit ? "+" : ""}
              </p>
            </div>
          )}
          {!more && !all && view.tab === "picks" && (picks.data?.length ?? 0) >= PICKS_MOST && (
            <p className="pt-3 text-center text-sm text-ink-2">
              These are the best {PICKS_MOST} right now.{" "}
              <Link href="/jobs?tab=all" className="link">
                See every job
              </Link>
            </p>
          )}
        </>
      )}

      {filtering && (
        <JobFilters
          view={view}
          prefs={prefs}
          onClose={() => setFiltering(false)}
          onUse={(f) => {
            setFiltering(false);
            go({ ...f, show: JOBS_STEP });
          }}
        />
      )}
      {adding && (
        <AddJob
          onClose={() => setAdding(false)}
          onAdded={(job) => {
            setAdding(false);
            void actions.save(job, true).then(() => savedFeed.refresh());
            say("Added, and saved to your list.");
            open(job.id);
          }}
        />
      )}
      {view.job && <JobPanel id={view.job} item={rows[at] ?? null} at={at} total={rows.length} onStep={step} onClose={close} actions={actions} />}
    </Page>
  );
}

/** The server stops here (`PICKS_LIMIT`), so a full list is the best ones and not all there are. */
const PICKS_MOST = 50;
const posted = ({ job }: JobListItem) => Date.parse(job.postedAt ?? job.firstSeenAt ?? "") || 0;

function within({ job, locationNames }: JobListItem, view: JobsView): boolean {
  if (view.mode === "remote" && !job.remote) return false;
  if (view.mode === "onsite" && job.remote && job.workplace !== "hybrid") return false;
  if (view.age && view.tab !== "saved" && Date.now() - posted({ job } as JobListItem) > view.age * 3_600_000) return false;
  const where = [job.location, ...(locationNames ?? [])].join(" ").toLowerCase();
  if (view.places?.length && !view.places.some((p) => (/^remote/i.test(p) ? !!job.remote : where.includes(p.toLowerCase())))) return false;
  const words = view.search.toLowerCase().split(/[\s,]+/).filter(Boolean);
  const text = `${job.title} ${job.companyName} ${where}`.toLowerCase();
  return words.every((w) => text.includes(w));
}

/** The one line over the cards: what this list is and how much of it there is. */
function Line({ view, found, capped, loading, prefs, status, close }: { view: JobsView; found: number; capped: boolean; loading: boolean; prefs: SearchPreferences; status: PicksStatus | null; close: boolean }) {
  if (loading && !found) return <>Looking for jobs…</>;
  const n = `${found.toLocaleString("en-US")}${capped ? "+" : ""} ${found === 1 ? "job" : "jobs"}`;
  if (view.tab === "saved") return null;
  if (view.tab === "all") {
    if (!found) return null;
    if (close) return <>Nothing matches “{view.search}” exactly. These are the closest.</>;
    if (view.search && !view.within) return <>{n} for “{view.search}”, from every open job in the last 3 weeks.</>;
    return (
      <>
        {n} from the last 3 weeks.{" "}
        {view.roles === null && prefs.from === "none" && (
          <>
            You have not chosen a role yet, so this is every open job. <Link href="/settings/search" className="link">Choose your roles</Link>
          </>
        )}
        {view.roles === null && prefs.from === "resume" && (
          <>
            Nori took the role from your resume. <Link href="/settings/search" className="link">Choose your roles</Link>
          </>
        )}
      </>
    );
  }
  // Best Picks says how many there are on its first choice; only what is not plain from that is said here.
  if (!found || status?.rolesFrom !== "resume" || view.search) return null;
  return (
    <>
      Nori took the role from your resume. <Link href="/settings/search" className="link">Choose your roles</Link>
    </>
  );
}

function NoJobs({ view, prefs, narrowed, noRole, go }: { view: JobsView; prefs: SearchPreferences; narrowed: boolean; noRole: boolean; go: (patch: Partial<JobsView>, push?: boolean) => void }) {
  const clear = { ...NO_FILTERS, search: "", show: JOBS_STEP };
  if (view.tab === "all") {
    const roles = view.roles ?? prefs.roles;
    const places = view.places ?? prefs.places;
    const everything = { ...clear, roles: [], places: [] };
    if (view.search)
      return (
        <Empty nori="search" title={`Nothing for “${view.search}”`} action={
          <>
            {view.within && <Button look="main" onClick={() => go({ within: false })}>Search every job</Button>}
            <Button look={view.within ? "outline" : "main"} onClick={() => go(clear)}>Clear the search</Button>
          </>
        }>
          Try a shorter word, or the name of a company.
        </Empty>
      );
    return (
      <Empty nori="search" title={`No open jobs${roles.length ? ` for ${either(roles)}` : ""}${places.length ? ` in ${either(places)}` : ""}`} action={
        <>
          {places.length > 0 && <Button look="main" onClick={() => go({ places: [], show: JOBS_STEP })}>Look in every place</Button>}
          <Button look={places.length ? "outline" : "main"} onClick={() => go(everything)}>Show every job</Button>
        </>
      }>
        New jobs come in through the day, so look again soon.
      </Empty>
    );
  }
  if (narrowed)
    return (
      <Empty nori="search" title="Nothing here matches" action={
        <>
          {view.search && <Button look="main" onClick={() => go({ ...clear, tab: "all", search: view.search }, true)}>Search all jobs</Button>}
          <Button look={view.search ? "outline" : "main"} onClick={() => go(clear)}>Clear the filters</Button>
        </>
      }>
        {view.search ? <>There is no “{view.search}” in {view.tab === "picks" ? "your Best Picks" : "your saved jobs"}.</> : "Try fewer filters."}
      </Empty>
    );
  if (view.tab === "saved")
    return (
      <Empty nori="idle" title="Keep the ones you like" action={<Button look="main" onClick={() => go({ tab: "picks" }, true)}>See your Best Picks</Button>}>
        Press the bookmark on a job and it waits for you here.
      </Empty>
    );
  if (noRole)
    return (
      <Empty nori="point-right" title="Tell Nori what you are looking for" action={<ButtonLink look="main" href="/settings/search">Choose your roles</ButtonLink>}>
        Then your Best Picks show up here.
      </Empty>
    );
  return (
    <Empty nori="search" title="No picks right now" action={
      <>
        <Button look="main" onClick={() => go({ tab: "all" }, true)}>See All Jobs</Button>
        <ButtonLink href="/settings/search">Change your search</ButtonLink>
      </>
    }>
      Nothing from the last 7 days fits you closely, and Nori does not fill the list with jobs that do not.
    </Empty>
  );
}
const either = (items: string[]) => (items.length < 3 ? items.join(" or ") : `${items.slice(0, 2).join(", ")} or ${items.length - 2} more`);
