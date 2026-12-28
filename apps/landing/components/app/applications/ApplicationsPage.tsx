"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { isSent } from "@/lib/app-state";
import { useDesk } from "@/lib/desk";
import { useScrollMemory } from "@/lib/scroll-memory";
import type { Sending } from "@/lib/sending";
import { byUrgency } from "@/lib/stage";
import { usePolling } from "@/lib/use-polling";
import { ago } from "@/lib/words";
import { BriefcaseIcon, FileTextIcon, LinkIcon, QuestionIcon } from "../Icons";
import { useJobActions } from "../jobs/actions";
import { AddJob } from "../jobs/AddJob";
import { placeOf } from "../jobs/JobCard";
import { Happened, RowAction, StageChip, StartAll, useRows, type Row } from "../tracker/parts";
import { Mark, Search, Tabs, Tile } from "../ui/Bits";
import { Button, ButtonLink } from "../ui/Button";
import { Card, Page } from "../ui/Page";
import { Empty, ErrorState, Loading, Skeleton } from "../ui/States";

const STEP = 20;
/** Rows of "Needs your attention" and "Nori is on it" before they fold. */
const FEW = 5;
const SHOWS = [{ id: "all", label: "All" }, { id: "talks", label: "Replies" }, { id: "waiting", label: "Waiting" }, { id: "closed", label: "Closed" }] as const;
type Show = (typeof SHOWS)[number]["id"];

/** What needs them, what Nori is doing now, and everything that was sent. */
export function ApplicationsPage() {
  const { applications } = useDesk();
  const router = useRouter();
  const actions = useJobActions();
  const [adding, setAdding] = useState(false);
  const rows = useRows("");
  useScrollMemory(!!rows);
  const waiting = rows?.filter((r) => r.stage.needs).sort((a, b) => byUrgency(a.stage, b.stage)) ?? [];
  const working = rows?.filter((r) => r.stage.step === "working") ?? [];
  return (
    <Page
      title="Applications"
      actions={
        <>
          <Button aria-haspopup="dialog" onClick={() => setAdding(true)}>
            <LinkIcon size={16} className="text-ink-2" />
            Add a job link
          </Button>
          {rows?.length !== 0 && <ButtonLink look="main" href="/jobs">Find jobs</ButtonLink>}
        </>
      }
    >
      {!rows ? (
        applications.error ? (
          <ErrorState what="your applications" error={applications.error} retry={applications.refresh} />
        ) : (
          <>
            <Loading what="your applications" />
            <div className="grid gap-(--gap) laptop:grid-cols-3">
              <Skeleton className="h-60 rounded-card laptop:col-span-2" />
              <Skeleton className="h-60 rounded-card" />
            </div>
            <Skeleton className="h-96 rounded-card" />
          </>
        )
      ) : !rows.length ? (
        <>
          <Empty nori="idle" title="Ready for your first one" action={<ButtonLink look="main" href="/jobs">See your Best Picks</ButtonLink>}>
            Pick a job you like and press Apply. Nori does the typing.
          </Empty>
          <ul className="grid gap-(--gap) laptop:grid-cols-3">
            {(
              [
                [<BriefcaseIcon key="i" />, "You press Apply", "Once for each job."],
                [<FileTextIcon key="i" />, "Nori fills in the form", "With a resume matched to the job."],
                [<QuestionIcon key="i" />, "You answer what is new", "Nori remembers it for the next job."],
              ] as [ReactNode, string, string][]
            ).map(([icon, title, text]) => (
              <li key={title} className="flex gap-3 rounded-card border border-line bg-surface px-5 py-4.5">
                <Mark>{icon}</Mark>
                <div>
                  <h2 className="text-md font-semibold text-ink">{title}</h2>
                  <p className="text-sm text-ink-2">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          {(waiting.length > 0 || working.length > 0) && (
            <div className={`grid grid-cols-1 items-stretch gap-(--gap) ${waiting.length && working.length ? "laptop:grid-cols-3" : ""}`}>
              {waiting.length > 0 && <Attention rows={waiting} className={working.length ? "laptop:col-span-2" : ""} />}
              {working.length > 0 && <Working rows={working} />}
            </div>
          )}
          <Sent rows={rows.filter((r) => !r.stage.needs && r.stage.step !== "working")} />
        </>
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

const Fold = ({ all, shown, onMore }: { all: number; shown: number; onMore: () => void }) =>
  all > shown ? (
    <button type="button" onClick={onMore} className="link mt-3 text-sm">
      Show {all - shown} more
    </button>
  ) : null;

const Who = ({ row, note }: { row: Row; note?: ReactNode }) => (
  <>
    <Tile name={row.job.companyName} url={row.job.companyLogoUrl} />
    <div className="min-w-0 flex-1 max-tablet:basis-[calc(100%-3.5rem)]">
      <h3 className="text-md font-[550]">
        <Link href={`/applications/${row.application.id}`} className="line-clamp-2 text-ink no-underline [overflow-wrap:anywhere] after:absolute after:inset-0 hover:text-accent">
          {row.job.title}
        </Link>
      </h3>
      <p className="truncate text-sm text-ink-2">{note ?? row.job.companyName}</p>
    </div>
  </>
);

function Attention({ rows, className }: { rows: Row[]; className: string }) {
  const [most, setMost] = useState(FEW);
  const { refresh } = useDesk().applications;
  const ready = rows.filter((r) => r.stage.step === "send");
  return (
    <Card title="Needs your attention" id="attention" className={className}>
      {ready.length > 1 && (
        <div className="py-1.5">
          <StartAll rows={ready} look="act" onNews={() => void refresh()} />
        </div>
      )}
      <ul className={`divide-y divide-line ${rows.length > most ? "" : "-mb-2.5"}`}>
        {rows.slice(0, most).map((r) => (
          <li key={r.application.id} className="relative flex min-h-15.5 items-center gap-3 py-2.5 max-tablet:flex-wrap max-tablet:gap-y-2">
            <Who row={r} />
            <span className="max-tablet:mr-auto max-tablet:ml-11.5">
              <StageChip stage={r.stage} />
            </span>
            <RowAction row={r} />
          </li>
        ))}
      </ul>
      <Fold all={rows.length} shown={most} onMore={() => setMost(rows.length)} />
    </Card>
  );
}

const PHASES = ["Matching your resume to the job", "Filling in the form", "Sending it"] as const;
/** Which of Nori's three steps it is on: the resume, the form, sending. */
function phaseOf(row: Row, sending: Sending | null): { at: 0 | 1 | 2; note: string } {
  const item = sending?.items.find((i) => i.applicationId === row.application.id && !i.outside);
  if (item?.state === "filling") return { at: 1, note: PHASES[1] };
  if (item?.state === "sending") return { at: 2, note: "Waiting for their site to say thank you" };
  if (item?.state === "awaiting_code") return { at: 2, note: "Waiting for the code they email" };
  if (item?.state === "waiting" || row.application.status === "prepared") return { at: 1, note: "The resume is ready. The form is next" };
  if (row.application.status === "applying") return { at: 1, note: PHASES[1] };
  return { at: 0, note: PHASES[0] };
}

function Working({ rows }: { rows: Row[] }) {
  const [most, setMost] = useState(FEW);
  const { sending } = useDesk();
  const inChrome = sending.data?.mode === "on" && sending.data.items.some((i) => !i.outside);
  return (
    <Card title="Nori is on it" id="working">
      <ul className="divide-y divide-line">
        {rows.slice(0, most).map((r) => {
          const { at, note } = phaseOf(r, sending.data);
          return (
            <li key={r.application.id} className="relative flex items-center gap-3 py-2.5">
              <Tile name={r.job.companyName} url={r.job.companyLogoUrl} />
              <div className="min-w-0 flex-1">
                <h3 className="text-md font-[550]">
                  <Link href={`/applications/${r.application.id}`} aria-label={`${r.job.title} at ${r.job.companyName}`} className="line-clamp-1 text-ink no-underline after:absolute after:inset-0 hover:text-accent">
                    {r.job.companyName}
                  </Link>
                </h3>
                <p className="text-sm text-ink-2">{note}</p>
                <span aria-hidden="true" className="mt-1.5 grid grid-cols-3 gap-1">
                  {PHASES.map((p, i) => (
                    <i key={p} className={`h-1 rounded-full ${i <= at ? "bg-leaf" : "bg-soft-2"}`} />
                  ))}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      <Fold all={rows.length} shown={most} onMore={() => setMost(rows.length)} />
      {inChrome && <p className="border-t border-line pt-3 text-sm text-ink-2">Keep Chrome open while Nori works.</p>}
    </Card>
  );
}

function Sent({ rows }: { rows: Row[] }) {
  const params = useSearchParams();
  const asked = params.get("show") ?? "";
  const show: Show = SHOWS.find((s) => s.id === asked)?.id ?? "all";
  const [text, setText] = useState(() => (params.get("q") ?? "").slice(0, 100));
  const [finding, setFinding] = useState(show !== "all" || !!text);
  const [n, setN] = useState(STEP);
  const quiet = usePolling("followups", api.followups, 600_000);
  const drafts = new Set((quiet.data?.followUps ?? []).map((f) => f.applicationId));
  const go = (key: string, value: string | null) => {
    const p = new URLSearchParams(location.search);
    if (value) p.set(key, value);
    else p.delete(key);
    history.replaceState(null, "", `${location.pathname}${p.size ? `?${p}` : ""}`);
  };
  useEffect(() => {
    const t = setTimeout(() => go("q", text.trim() || null), 300);
    return () => clearTimeout(t);
  }, [text]);

  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const isDraft = (r: Row) => r.stage.step === "quiet" && drafts.has(r.application.id);
  // Everything that was sent; what was cancelled or did not work is under Closed only.
  const news = (r: Row) => (r.stage.step === "offer" ? 3 : r.stage.column === "talks" ? 2 : isDraft(r) ? 1 : 0);
  const sent = rows.filter((r) => isSent(r.application)).length;
  const list = rows
    .filter((r) => (show === "all" ? isSent(r.application) : r.stage.column === show) && words.every((w) => `${r.job.title} ${r.job.companyName}`.toLowerCase().includes(w)))
    .sort((a, b) => news(b) - news(a) || b.at.localeCompare(a.at));
  if (!rows.length) return null;
  const when = (r: Row) => (r.application.submittedAt ? ago(r.application.submittedAt) : "Not sent");
  return (
    <Card
      title={
        <>
          Sent {sent > 0 && <span className="ml-1 text-sm font-normal text-ink-2">{sent.toLocaleString("en-US")}, with news first</span>}
        </>
      }
      id="sent"
      action={
        <button
          type="button"
          aria-expanded={finding}
          className="link text-sm"
          onClick={() => {
            setFinding(!finding);
            if (finding) {
              setText("");
              go("show", null);
            }
          }}
        >
          {finding ? "Show all" : "Search and filter"}
        </button>
      }
    >
      {finding && (
        <div className="flex flex-wrap items-center gap-3 pt-1 pb-3">
          <Search label="Search what you sent" placeholder="Job or company" maxLength={100} value={text} onChange={(e) => setText(e.target.value)} onClear={() => setText("")} className="w-full tablet:w-60" />
          <Tabs label="Show" current={show} onChange={(id) => go("show", id === "all" ? null : id)} tabs={[...SHOWS]} />
        </div>
      )}
      {!list.length ? (
        <p className="py-6 text-center text-md text-ink-2">{words.length ? `Nothing for “${text.trim()}”.` : show === "all" ? "Nothing sent yet." : "Nothing here yet."}</p>
      ) : (
        <table className="w-full table-fixed border-collapse text-sm">
          <thead className="max-tablet:sr-only">
            <tr className="border-b border-line text-left text-xs text-ink-2">
              <th scope="col" className="w-[42%] pb-2 font-medium">Job</th>
              <th scope="col" className="w-[20%] pb-2 font-medium">Place</th>
              <th scope="col" className="w-[13%] pb-2 font-medium">Sent</th>
              <th scope="col" className="pb-2 text-right font-medium">Now</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {list.slice(0, n).map((r) => (
              <tr key={r.application.id} className="relative max-tablet:flex max-tablet:flex-wrap max-tablet:items-center max-tablet:justify-between max-tablet:gap-x-3 max-tablet:gap-y-2 max-tablet:py-3">
                <td className="tablet:h-13 tablet:pr-4 max-tablet:w-full">
                  <div className="flex items-center gap-3">
                    <Tile small name={r.job.companyName} url={r.job.companyLogoUrl} />
                    <div className="min-w-0">
                      <Link href={`/applications/${r.application.id}`} className="line-clamp-1 text-md font-[550] text-ink no-underline [overflow-wrap:anywhere] after:absolute after:inset-0 hover:text-accent">
                        {r.job.title}
                      </Link>
                      <p className="truncate text-ink-2">{r.job.companyName}</p>
                    </div>
                  </div>
                </td>
                <td className="truncate pr-3 text-ink-2 max-tablet:hidden">{placeOf({ job: r.job })}</td>
                <td className="text-ink-2 max-tablet:pl-11">{when(r)}</td>
                <td>
                  <div className="flex items-center justify-end gap-2.5">
                    <StageChip stage={r.stage.step === "sent" ? { ...r.stage, line: "Waiting to hear" } : r.stage} followUp={isDraft(r)} />
                    {r.application.submittedAt && <Happened row={r} />}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {list.length > n && (
        <button type="button" onClick={() => setN(n + STEP)} className="link mx-auto mt-3 block text-sm">
          Show {Math.min(STEP, list.length - n)} more
        </button>
      )}
    </Card>
  );
}
