"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api, type ApplicationRow, type FollowUpItem } from "@/lib/api";
import { useDesk } from "@/lib/desk";
import { FROM_PEOPLE } from "@/lib/mail-read";
import { useScrollMemory } from "@/lib/scroll-memory";
import { sendsItself } from "@/lib/sending";
import { byUrgency, COLUMNS, isForChrome, stageNow, type Column, type Stage } from "@/lib/stage";
import { usePolling } from "@/lib/use-polling";
import { count, daysSince, on } from "@/lib/words";
import { ChevronDownIcon, MoreIcon } from "../Icons";
import { ChromeButton, usePlace } from "../send/ChromeSend";
import { SendButton } from "../send/SendButton";
import { Chip, Search, Segmented, Tile } from "../ui/Bits";
import { Button, ButtonLink, type Look } from "../ui/Button";
import { Menu, menuItem } from "../ui/Menu";
import { Page } from "../ui/Page";
import { Empty, ErrorState, Loading, Skeleton } from "../ui/States";
import { FollowUp, HAPPENED, useMark } from "./outcomes";

export type Row = ApplicationRow & { stage: Stage; /** When it last moved, to sort by. */ at: string };
/** Cards in a column before "Show more", and how many more that adds. */
const FIRST = 4;
const MORE = 10;
const LIST_STEP = 25;

const VIEWS = ["board", "list"] as const;
type Show = "all" | "needs" | Column;
const SHOWS: { id: Show; label: string }[] = [{ id: "all", label: "All" }, { id: "needs", label: "Needs you" }, ...COLUMNS.map(({ id, label }) => ({ id, label }))];
/** Addresses from the older Applications page. */
const OLD_SHOW: Record<string, Show> = { "needs-you": "needs", "in-progress": "ready", applied: "waiting", sent: "waiting", replied: "talks" };

function readView(p: URLSearchParams) {
  const show = p.get("show") ?? "";
  const known = SHOWS.some((s) => s.id === show) ? (show as Show) : (OLD_SHOW[show] ?? "all");
  const n = Number(p.get("n"));
  return { view: p.get("view") === "list" || (known !== "all" && p.get("view") !== "board") ? ("list" as const) : ("board" as const), show: known, search: (p.get("q") ?? "").slice(0, 100), n: Number.isInteger(n) && n > 0 ? n : LIST_STEP };
}

export function Tracker() {
  const params = useSearchParams();
  const v = readView(params);
  const { applications, outcomes, outcomesLoaded, unreadMail, sending } = useDesk();
  const [text, setText] = useState(v.search);
  const [writing, setWriting] = useState<FollowUpItem | null>(null);
  const quiet = usePolling("followups", api.followups, 600_000);
  const go = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(location.search);
    for (const [k, value] of Object.entries(patch)) if (value === null) p.delete(k);
      else p.set(k, value);
    history.replaceState(null, "", `${location.pathname}${p.size ? `?${p}` : ""}`);
  };
  useEffect(() => {
    if (text.trim() === new URLSearchParams(location.search).get("q")) return;
    const t = setTimeout(() => go({ q: text.trim() || null, n: null }), 250);
    return () => clearTimeout(t);
  }, [text]);
  useScrollMemory(!!applications.data);

  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const all: Row[] = (applications.data ?? []).map((r) => {
    const o = outcomes.get(r.application.id);
    return { ...r, stage: stageNow(r.application, r.job, sending.data, o), at: o?.outcomes.at(-1)?.at ?? r.application.submittedAt ?? r.application.updatedAt };
  });
  const found = words.length ? all.filter((r) => words.every((w) => `${r.job.title} ${r.job.companyName}`.toLowerCase().includes(w))) : all;
  const isOffer = (r: Row) => Number(r.stage.step === "offer");
  found.sort((a, b) => Number(b.stage.needs) - Number(a.stage.needs) || (a.stage.needs ? byUrgency(a.stage, b.stage) : 0) || isOffer(b) - isOffer(a) || b.at.localeCompare(a.at));
  const drafts = new Map((quiet.data?.followUps ?? []).map((f) => [f.applicationId, f]));
  // The one black button: an offer before anything else, then news they have not read, then what is ready to send
  // (several on the board: the button over them).
  const ready = found.filter((r) => r.stage.step === "send");
  const talks = found.filter((r) => r.stage.column === "talks");
  const lead = found.find(isOffer)?.application.id ?? unreadMail.map((m) => m.applicationId).find((id) => talks.some((r) => r.application.id === id)) ?? (ready.length === 1 || v.view === "list" ? ready[0]?.application.id : undefined) ?? null;
  const act = { drafts, write: setWriting, lead };

  const { data, error, refresh } = applications;
  return (
    <Page
      title="Tracker"
      grass
      actions={
        data?.length ? (
          <>
            <Search label="Find a job or employer" placeholder="Find a job or employer" maxLength={100} value={text} onChange={(e) => setText(e.target.value)} onClear={() => setText("")} className="min-w-0 flex-1 tablet:w-70 tablet:flex-none" />
            <Segmented label="Show as" value={v.view} onChange={(id) => go({ view: id === "list" ? "list" : null, show: null, n: null })} options={VIEWS.map((id) => ({ id, label: id === "board" ? "Board" : "List" }))} className="max-tablet:w-full" />
          </>
        ) : undefined
      }
    >
      {!data ? (
        error ? <ErrorState what="your applications" error={error} retry={refresh} /> : <BoardSkeleton />
      ) : !data.length ? (
        <Empty nori="point-right" title="Nothing to track yet" action={<ButtonLink look="main" href="/jobs">See your Best Picks</ButtonLink>}>
          Press Apply on a job, and you can follow it here from getting ready to the reply.
        </Empty>
      ) : (
        <>
          {!found.length ? (
            <Empty title={`Nothing for “${text.trim()}”`} action={<Button look="main" onClick={() => setText("")}>Clear the search</Button>}>
              Try the name of the company, or one word of the job.
            </Empty>
          ) : v.view === "board" ? (
            <Board rows={found} act={act} searching={words.length > 0} />
          ) : (
            <List rows={found} act={act} show={v.show} n={v.n} settled={outcomesLoaded} go={go} />
          )}
          <p className="pt-1 text-sm text-ink-2">
            <Link href="/tracker/results" className="link">
              See what gets replies
            </Link>
          </p>
        </>
      )}
      {writing && <FollowUp item={writing} onClose={() => setWriting(null)} />}
    </Page>
  );
}

type Act = { drafts: Map<string, FollowUpItem>; write: (item: FollowUpItem) => void; /** The application whose button is the main one. */ lead: string | null };

// ---- the board --------------------------------------------------------------------------------------------------------

/** On phones good news comes first; on wider screens the columns read left to right. */
const PHONE_ORDER: Record<Column, string> = { talks: "max-tablet:order-1", ready: "max-tablet:order-2", waiting: "max-tablet:order-3", closed: "max-tablet:order-4" };

function Board({ rows, act, searching }: { rows: Row[]; act: Act; searching: boolean }) {
  return (
    <div className="grid grid-cols-1 gap-3 tablet:grid-cols-2 tablet:gap-4 desktop:grid-cols-4">
      {COLUMNS.map((c) => (
        <BoardColumn key={c.id} column={c} rows={rows.filter((r) => r.stage.column === c.id)} act={act} searching={searching} />
      ))}
    </div>
  );
}

function BoardColumn({ column, rows, act, searching }: { column: (typeof COLUMNS)[number]; rows: Row[]; act: Act; searching: boolean }) {
  const [shown, setShown] = useState(FIRST);
  // Phones fold the columns; what is over starts closed.
  const [open, setOpen] = useState<boolean | null>(null);
  const isOpen = open ?? (searching ? rows.length > 0 : column.id !== "closed" && rows.length > 0);
  const { refresh } = useDesk().applications;
  const ready = column.id === "ready" ? rows.filter((r) => r.stage.step === "send") : [];
  const body = `column-${column.id}`;
  const heading = (
    <>
      <span>{column.label}</span>
      <span className="font-normal text-ink-2 tabular-nums">{rows.length}</span>
    </>
  );
  return (
    <section aria-labelledby={`${body}-title`} className={`flex min-w-0 flex-col rounded-card bg-soft p-2.5 tablet:min-h-80 ${PHONE_ORDER[column.id]}`}>
      <h2 id={`${body}-title`} className="text-md font-semibold text-ink">
        <button type="button" aria-expanded={isOpen} aria-controls={body} onClick={() => setOpen(!isOpen)} className="flex min-h-11 w-full items-center gap-2 rounded-input px-2 text-left tablet:hidden">
          {heading}
          <ChevronDownIcon size={20} className={`ml-auto text-ink-2 transition-transform ${isOpen ? "rotate-180" : ""}`} />
        </button>
        <span className="hidden min-h-10 items-center justify-between px-2 pb-1 tablet:flex">{heading}</span>
      </h2>
      <div id={body} className={`flex flex-col gap-2.5 ${isOpen ? "max-tablet:pt-1" : "max-tablet:hidden"}`}>
        {ready.length > 1 && <StartAll rows={ready} look={act.lead ? "outline" : "main"} onNews={() => void refresh()} />}
        {!rows.length && <p className="px-2 py-3 text-sm text-ink-2">{searching ? "Nothing here matches." : column.empty}</p>}
        <ul className="flex flex-col gap-2.5">
          {rows.slice(0, shown).map((r) => (
            <BoardCard key={r.application.id} row={r} act={act} />
          ))}
        </ul>
        {rows.length > shown && (
          <button type="button" onClick={() => setShown(shown + MORE)} className="link mx-auto my-3 text-sm">
            Show {Math.min(MORE, rows.length - shown)} more
          </button>
        )}
      </div>
    </section>
  );
}

/** Opens the ready ones in this Chrome, five at a time, each filled in its own tab. They press Submit on each, or Nori does. */
function StartAll({ rows, look, onNews }: { rows: Row[]; look: Look; onNews: () => void }) {
  const place = usePlace();
  const [said, setSaid] = useState("");
  const { sending } = useDesk();
  const itself = rows.filter((r) => sendsItself(sending.data, r.job)).map((r) => r.application.id);
  const { used = 0, waiting = 25 } = sending.data?.limits ?? {};
  // No more than fit in line: the server takes all of them or none.
  const now = itself.slice(0, Math.max(0, waiting - used));
  if (itself.length > 1 && !now.length)
    return <p className="px-2 pb-1 text-sm text-ink-2">{count(itself.length, "application")} ready. Nori sends the {waiting} in line first.</p>;
  if (itself.length > 1)
    return (
      <div className="flex flex-col gap-2.5 rounded-row bg-grass-soft p-3.5">
        <p className="text-sm text-ink">
          <strong className="font-semibold">{itself.length} are ready to send.</strong> Nori fills in each form in your Chrome and sends it.
        </p>
        <Button
          look={look}
          busyText="Starting…"
          className="w-full px-2"
          onClick={async () => {
            const r = await api.startSending(now);
            setSaid(r.ok ? "" : [r.error, r.detail].filter(Boolean).join(". ").replace("..", "."));
            await sending.refresh();
            onNews();
          }}
        >
          {now.length === itself.length ? `Send all ${now.length}` : now.length === 1 ? "Send the first one" : `Send the first ${now.length}`}
        </Button>
        {said && <p role="alert" className="text-sm font-medium text-danger">{said}</p>}
      </div>
    );
  if (place !== "chrome")
    return <p className="px-2 pb-1 text-sm text-ink-2">{count(rows.length, "application")} ready. You send them in Chrome on a computer.</p>;
  return (
    <div className="flex flex-col gap-2.5 rounded-row bg-grass-soft p-3.5">
      <p className="text-sm text-ink">
        <strong className="font-semibold">{rows.length} are ready to send.</strong> Nori opens {rows.length > 5 ? "five at a time" : "them"} in new tabs and fills them in. You press Submit on each.
      </p>
      <ChromeButton id={rows.map((r) => r.application.id).join(",")} look={look} onNews={onNews} onSay={setSaid} className="w-full px-2">
        Start
      </ChromeButton>
      {said && (
        <p role="status" className="text-sm text-ink">
          {said}
        </p>
      )}
    </div>
  );
}

/** The one thing to do about it, or null. */
function useAction(row: Row, act: Act) {
  const { inbox } = useDesk();
  const { application, job, stage } = row;
  const about = `${job.title} at ${job.companyName}`;
  if (stage.column === "talks") {
    // Their newest message, read or not; without one (they marked it by hand) the application itself.
    const mail = (Array.isArray(inbox.data) ? inbox.data : []).filter((m) => m.applicationId === application.id && FROM_PEOPLE.includes(m.kind)).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))[0];
    const look = act.lead === application.id ? "main" : "outline";
    return mail ? (
      <ButtonLink look={look} href={`/inbox/${mail.id}`} aria-label={`Read it: ${about}`} className="relative z-10 w-full">Read it</ButtonLink>
    ) : (
      <ButtonLink look={look} href={`/applications/${application.id}`} aria-label={`${stage.action}: ${about}`} className="relative z-10 w-full">{stage.action}</ButtonLink>
    );
  }
  const draft = stage.step === "quiet" ? act.drafts.get(application.id) : undefined;
  if (draft) return <Button onClick={() => act.write(draft)} aria-label={`Write a follow-up: ${about}`} className="relative z-10 w-full">Write a follow-up</Button>;
  if (isForChrome(stage)) return <SendButton row={row} look={act.lead === application.id ? "main" : "outline"} className="relative z-10 w-full px-3" />;
  if (stage.needs) return <ButtonLink href={`/applications/${application.id}`} aria-label={`${stage.action}: ${about}`} className="relative z-10 w-full">{stage.action}</ButtonLink>;
  return null;
}

const GOOD = { interview: "Interview", offer: "Offer", reply: "Reply" } as const;
const StageLine = ({ stage }: { stage: Stage }) => (stage.step in GOOD ? <Chip tone="good">{GOOD[stage.step as keyof typeof GOOD]}</Chip> : <span className="text-sm text-ink">{stage.line}</span>);

function BoardCard({ row, act }: { row: Row; act: Act }) {
  const { application, job, stage } = row;
  const action = useAction(row, act);
  return (
    <li className="relative flex flex-col gap-2.5 rounded-row border border-line bg-surface p-3.5 has-[h3_a:hover]:border-line-strong">
      <div className="flex items-start gap-3">
        <Tile name={job.companyName} url={job.companyLogoUrl} />
        <div className="min-w-0 flex-1">
          <h3 className="text-md leading-snug font-semibold">
            <Link href={`/applications/${application.id}`} className="line-clamp-2 text-ink no-underline [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-row focus-visible:outline-none focus-visible:after:outline-3 focus-visible:after:outline-offset-2 focus-visible:after:outline-ink">
              {job.title}
            </Link>
          </h3>
          <p className="truncate text-sm text-ink-2">{job.companyName}</p>
        </div>
      </div>
      <div className="flex min-h-7 items-center justify-between gap-2">
        <p>
          <StageLine stage={stage} />
        </p>
        {application.submittedAt && <Happened row={row} />}
      </div>
      {action}
    </li>
  );
}

function Happened({ row }: { row: Row }) {
  const mark = useMark();
  return (
    <div className="relative z-10 -my-2 -mr-2">
      <Menu align="right" label={`What happened with ${row.job.title} at ${row.job.companyName}`} title="What happened?" buttonClass="grid size-11 place-items-center rounded-input text-ink-2 hover:bg-soft-2 hover:text-ink" button={<MoreIcon size={20} />}>
        {(close) => (
          <>
            <p className="px-3 pt-1.5 pb-1 text-sm text-ink-2">What happened?</p>
            {HAPPENED.map((h) => (
              <button
                key={h.kind}
                type="button"
                role="menuitem"
                className={menuItem}
                onClick={() => {
                  close();
                  void mark(row.application.id, h.kind);
                }}
              >
                {h.label}
              </button>
            ))}
          </>
        )}
      </Menu>
    </div>
  );
}

// ---- the list -----------------------------------------------------------------------------------------------------------

function List({ rows, act, show, n, settled, go }: { rows: Row[]; act: Act; show: Show; n: number; settled: boolean; go: (p: Record<string, string | null>) => void }) {
  const inShow = (r: Row, s: Show) => s === "all" || (s === "needs" ? r.stage.needs : r.stage.column === s);
  const shown = rows.filter((r) => inShow(r, show));
  return (
    <div className="flex flex-col gap-(--gap)">
      <div role="group" aria-label="Show" className="-mx-(--gutter) flex gap-2 overflow-x-auto px-(--gutter) py-1 [scrollbar-width:none]">
        {SHOWS.map((s) => (
          <button key={s.id} type="button" aria-pressed={show === s.id} onClick={() => go({ view: "list", show: s.id === "all" ? null : s.id, n: null })} className={`flex min-h-11 flex-none items-center gap-2 rounded-full px-4 text-sm ${show === s.id ? "bg-accent font-semibold text-on-accent" : "bg-soft-2 font-medium text-ink hover:bg-line"}`}>
            {s.label}
            <span className={`tabular-nums ${show === s.id ? "" : "text-ink-2"} ${settled || s.id === "all" || s.id === "needs" ? "" : "opacity-0"}`}>{rows.filter((r) => inShow(r, s.id)).length}</span>
          </button>
        ))}
      </div>
      {!shown.length ? (
        <p className="rounded-card bg-soft px-5 py-8 text-center text-md text-ink-2">{show === "needs" ? "Nothing needs you right now." : (COLUMNS.find((c) => c.id === show)?.empty ?? "Nothing here.")}</p>
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line">
          {shown.slice(0, n).map((r) => (
            <ListRow key={r.application.id} row={r} act={act} />
          ))}
        </ul>
      )}
      {shown.length > n && (
        <Button onClick={() => go({ n: String(n + LIST_STEP) })} className="self-center">
          Show {Math.min(LIST_STEP, shown.length - n)} more
        </Button>
      )}
    </div>
  );
}

function ListRow({ row, act }: { row: Row; act: Act }) {
  const { application, job, stage } = row;
  const action = useAction(row, act);
  return (
    <li className="relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2.5 px-4 py-3 hover:bg-soft tablet:grid-cols-[auto_minmax(0,1.4fr)_minmax(0,1fr)_7rem_11rem_2.75rem] tablet:px-5">
      <Tile name={job.companyName} url={job.companyLogoUrl} />
      <div className="min-w-0">
        <h2 className="text-md font-semibold">
          <Link href={`/applications/${application.id}`} className="line-clamp-2 text-ink no-underline [overflow-wrap:anywhere] after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-3 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ink tablet:line-clamp-1">
            {job.title}
          </Link>
        </h2>
        <p className="truncate text-sm text-ink-2">{job.companyName}</p>
      </div>
      <div className="max-tablet:col-span-2 max-tablet:col-start-2 max-tablet:row-start-2">
        <StageLine stage={stage} />
      </div>
      <p className="text-sm text-ink-2 max-tablet:hidden">{daysSince(row.at) === 0 ? "Today" : on(row.at).replace(/^on /, "").replace(/^y/, "Y")}</p>
      <div className="max-tablet:col-span-2 max-tablet:col-start-2 max-tablet:row-start-3 max-tablet:empty:hidden">{action}</div>
      <div className="max-tablet:col-start-3 max-tablet:row-start-1">{application.submittedAt && <Happened row={row} />}</div>
    </li>
  );
}

const BoardSkeleton = () => (
  <div className="grid grid-cols-1 gap-3 tablet:grid-cols-2 tablet:gap-4 desktop:grid-cols-4">
    <Loading what="your applications" />
    {[3, 4, 2, 2].map((n, i) => (
      <div key={i} aria-hidden="true" className="flex flex-col gap-2.5 rounded-card bg-soft p-2.5 tablet:min-h-80">
        <Skeleton className="m-2 h-5 w-28" />
        {Array.from({ length: n }, (_, k) => (
          <div key={k} className="flex h-28 flex-col gap-3 rounded-row border border-line bg-surface p-3.5 max-tablet:last:hidden">
            <div className="flex gap-3">
              <Skeleton className="size-10" />
              <div className="flex flex-1 flex-col gap-2 pt-1">
                <Skeleton className="h-4 w-4/5" />
                <Skeleton className="h-3.5 w-1/2" />
              </div>
            </div>
            <Skeleton className="h-4 w-2/5" />
          </div>
        ))}
      </div>
    ))}
  </div>
);
