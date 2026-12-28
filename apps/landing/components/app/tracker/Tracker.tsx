"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api";
import { useDesk } from "@/lib/desk";
import { useScrollMemory } from "@/lib/scroll-memory";
import { byUrgency, COLUMNS, type Column } from "@/lib/stage";
import { usePolling } from "@/lib/use-polling";
import { ChevronLeftIcon, ChevronRightIcon, FileTextIcon, MailIcon, PlusIcon, SendIcon } from "../Icons";
import { useJobActions } from "../jobs/actions";
import { AddJob } from "../jobs/AddJob";
import { Mark, Search, Tile } from "../ui/Bits";
import { Button } from "../ui/Button";
import { Page } from "../ui/Page";
import { Empty, ErrorState, Loading, Skeleton } from "../ui/States";
import { Happened, RowAction, StageChip, StartAll, useRows, type Row } from "./parts";

/** Cards in a column at first, and how many more "Show more" adds. */
const FIRST = 12;
const EMPTY: Record<Column, React.ReactNode> = {
  ready: <><Mark><FileTextIcon /></Mark>Press Apply on a job and it starts here.</>,
  waiting: <><Mark><SendIcon /></Mark>Jobs you have sent wait here.</>,
  talks: <><Mark tone="rose"><MailIcon /></Mark>Good news shows up here.</>,
  closed: <>Nothing is closed.</>,
};

/** The board: every application in the column where it is now. On a computer each column scrolls by itself. */
export function Tracker() {
  const { applications, unreadMail } = useDesk();
  const [text, setText] = useState("");
  const [adding, setAdding] = useState(false);
  const router = useRouter();
  const actions = useJobActions();
  const quiet = usePolling("followups", api.followups, 600_000);
  const rows = useRows(text);
  useScrollMemory(!!rows);
  const drafts = new Set((quiet.data?.followUps ?? []).map((f) => f.applicationId));
  const unread = new Set(unreadMail.map((m) => m.applicationId));
  const first = (r: Row) => (r.stage.step === "offer" ? 3 : unread.has(r.application.id) ? 2 : r.stage.needs || drafts.has(r.application.id) ? 1 : 0);
  rows?.sort((a, b) => first(b) - first(a) || (a.stage.needs && b.stage.needs ? byUrgency(a.stage, b.stage) : 0) || b.at.localeCompare(a.at));
  const any = !!applications.data?.length;
  return (
    <Page
      title="Tracker"
      fill
      actions={
        <>
          {any && <Search label="Search your jobs" placeholder="Search your jobs" maxLength={100} value={text} onChange={(e) => setText(e.target.value)} onClear={() => setText("")} className="min-w-0 flex-1 tablet:w-55 tablet:flex-none" />}
          <Button look="main" aria-haspopup="dialog" onClick={() => setAdding(true)}>
            <PlusIcon size={16} />
            Add a job
          </Button>
        </>
      }
    >
      {!rows ? (
        applications.error ? <ErrorState what="your applications" error={applications.error} retry={applications.refresh} /> : <BoardSkeleton />
      ) : any && !rows.length ? (
        <Empty title={`Nothing for “${text.trim()}”`} action={<Button onClick={() => setText("")}>Clear the search</Button>}>
          Try the name of the company, or one word of the job.
        </Empty>
      ) : (
        <Board rows={rows} drafts={drafts} searching={!!text.trim()} />
      )}
      {adding && (
        <AddJob
          onClose={() => setAdding(false)}
          onAdded={(job) => {
            void actions.save(job, true);
            router.push(`/jobs?tab=saved&job=${job.id}`);
          }}
        />
      )}
    </Page>
  );
}

const BOARD = "-mx-(--gutter) flex min-h-0 flex-1 snap-x scroll-px-(--gutter) gap-3 overflow-x-auto px-(--gutter) [scrollbar-width:none] laptop:mx-0 laptop:gap-(--gap) laptop:px-0";
const COLUMN = "flex w-[min(324px,84vw)] flex-none snap-start flex-col rounded-card bg-soft px-3 py-3.5 laptop:w-auto laptop:min-w-0 laptop:flex-1";

function Board({ rows, drafts, searching }: { rows: Row[]; drafts: ReadonlySet<string>; searching: boolean }) {
  const [closed, setClosed] = useState(false);
  return (
    <div className={BOARD}>
      {COLUMNS.map((c) => {
        const mine = rows.filter((r) => r.stage.column === c.id);
        if (c.id === "closed" && !(closed || (searching && mine.length > 0)))
          return (
            <button key={c.id} type="button" onClick={() => setClosed(true)} className="flex w-12 flex-none flex-col items-center gap-2 rounded-card bg-soft py-3.5 text-ink-2 hover:bg-soft-2 hover:text-ink">
              <ChevronLeftIcon size={16} />
              <span className="text-md font-semibold [writing-mode:vertical-rl]">{c.label}</span>
            </button>
          );
        return <BoardColumn key={c.id} column={c} rows={mine} drafts={drafts} searching={searching} onFold={c.id === "closed" ? () => setClosed(false) : undefined} />;
      })}
    </div>
  );
}

function BoardColumn({ column, rows, drafts, searching, onFold }: { column: (typeof COLUMNS)[number]; rows: Row[]; drafts: ReadonlySet<string>; searching: boolean; onFold?: () => void }) {
  const [shown, setShown] = useState(FIRST);
  const { refresh } = useDesk().applications;
  const ready = column.id === "ready" ? rows.filter((r) => r.stage.step === "send") : [];
  const id = `column-${column.id}`;
  return (
    <section aria-labelledby={id} className={COLUMN}>
      <div className="flex min-h-7 items-center justify-between px-1.5 pb-2">
        <h2 id={id} className="text-md font-semibold text-ink">
          {column.label}
        </h2>
        {onFold && (
          <button type="button" aria-label="Fold Closed" onClick={onFold} className="grid size-8 place-items-center rounded-input text-ink-2 hover:bg-soft-2 hover:text-ink">
            <ChevronRightIcon size={16} />
          </button>
        )}
      </div>
      {!rows.length ? (
        <p className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-10 text-center text-sm text-ink-2">{searching ? "Nothing here matches." : EMPTY[column.id]}</p>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-2.5 laptop:overflow-y-auto laptop:[scrollbar-width:none]">
          {ready.length > 1 && <StartAll rows={ready} look="act" onNews={() => void refresh()} />}
          <ul className="flex flex-col gap-2.5">
            {rows.slice(0, shown).map((r) => (
              <BoardCard key={r.application.id} row={r} followUp={drafts.has(r.application.id) && r.stage.step === "quiet"} />
            ))}
          </ul>
          {rows.length > shown && (
            <button type="button" onClick={() => setShown(shown + FIRST)} className="link mx-auto my-2 text-sm">
              Show {Math.min(FIRST, rows.length - shown)} more
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function BoardCard({ row, followUp }: { row: Row; followUp: boolean }) {
  const { application, job, stage } = row;
  const marked = stage.needs || followUp || stage.column === "talks";
  return (
    <li className="relative rounded-row border border-line bg-surface px-3.5 py-3 has-[h3_a:hover]:border-leaf">
      <div className="flex items-center gap-[11px]">
        <Tile small name={job.companyName} url={job.companyLogoUrl} />
        <div className="min-w-0 flex-1">
          <h3 className="text-md font-semibold">
            <Link href={`/applications/${application.id}`} className="line-clamp-2 text-ink no-underline [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-row focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-grass">
              {job.title}
            </Link>
          </h3>
          <p className="truncate text-sm text-ink-2">{job.companyName}</p>
        </div>
        {application.submittedAt && <Happened row={row} />}
      </div>
      <div className="mt-2.5 flex min-h-6 flex-wrap items-center justify-between gap-2">
        {marked ? <StageChip stage={stage} followUp={followUp} /> : <span className="text-sm text-ink-2">{stage.line}</span>}
        <RowAction row={row} followUp={followUp} />
      </div>
    </li>
  );
}

const BoardSkeleton = () => (
  <div className={BOARD}>
    <Loading what="your applications" />
    {[4, 5, 2].map((n, i) => (
      <div key={i} aria-hidden="true" className={COLUMN}>
        <Skeleton className="mx-1.5 mb-4 h-4 w-28" />
        <div className="flex flex-col gap-2.5">
          {Array.from({ length: n }, (_, k) => (
            <div key={k} className="h-25 rounded-row border border-line bg-surface p-3.5">
              <Skeleton className="h-4 w-3/5" />
              <Skeleton className="mt-3 h-3 w-2/5" />
            </div>
          ))}
        </div>
      </div>
    ))}
    <div className="w-12 flex-none rounded-card bg-soft" />
  </div>
);
