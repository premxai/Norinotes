"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { api, type Flow, type InterviewStory, type OutcomeStats } from "@/lib/api";
import { mondayOf } from "@/lib/app-state";
import { useDesk } from "@/lib/desk";
import { useScrollMemory } from "@/lib/scroll-memory";
import { usePolling } from "@/lib/use-polling";
import { count, listed } from "@/lib/words";
import { CopyButton } from "../send/ChromeSend";
import { Chip, Segmented } from "../ui/Bits";
import { ButtonLink } from "../ui/Button";
import { Dialog } from "../ui/Over";
import { Card, Page } from "../ui/Page";
import { Empty, ErrorState, Loading, Skeleton } from "../ui/States";

/** `weeks`: how many the chart shows. */
const PERIODS = [
  { id: "90", label: "90 days", days: 90, weeks: 13 },
  { id: "30", label: "30 days", days: 30, weeks: 5 },
  { id: "all", label: "All time", days: null, weeks: 26 },
] as const;

/** The API's names for where an application ended up, in three groups, and the list on Applications that shows each. */
const WHERE = [
  { id: "talks", label: "Replies and interviews", from: ["offer", "interviewing", "interview", "replied"] },
  { id: "waiting", label: "Waiting to hear", from: ["waiting"] },
  { id: "closed", label: "Closed", from: ["silent", "rejected", "rejected_after_interview"] },
] as const;

const Failed = ({ refresh }: { refresh: () => unknown }) => (
  <p className="text-md text-ink-2">
    Nori could not load this.{" "}
    <button type="button" className="link" onClick={() => void refresh()}>
      Try again
    </button>
  </p>
);

/** What came of everything so far: counts of real things only, never a score. */
export function Insights() {
  const params = useSearchParams();
  const period = PERIODS.find((p) => p.id === params.get("time")) ?? PERIODS[0];
  const summary = usePolling("outcome-summary", api.summary, 120_000);
  const flow = usePolling(`flow-${period.days ?? "all"}`, () => api.flow(period.days), 60_000);
  const patterns = usePolling("outcome-patterns", api.patterns, 300_000);
  const follow = usePolling("followups", api.followups, 600_000);
  const stories = usePolling("outcome-stories", api.stories, 600_000);
  useScrollMemory(!!summary.data);
  const all = summary.data?.overall;
  const page = (children: ReactNode, actions?: ReactNode) => (
    <Page title="Insights" actions={actions}>
      {children}
    </Page>
  );
  if (!all)
    return page(
      summary.error ? (
        <ErrorState what="your insights" error={summary.error} retry={summary.refresh} />
      ) : (
        <>
          <Loading what="your insights" />
          <div className="grid gap-(--gap) laptop:grid-cols-3">
            <Skeleton className="h-72 rounded-card laptop:col-span-2" />
            <Skeleton className="h-72 rounded-card" />
            <Skeleton className="h-60 rounded-card" />
            <Skeleton className="h-60 rounded-card laptop:col-span-2" />
          </div>
        </>
      ),
    );
  const told = stories.data?.stories ?? [];
  if (!all.applications)
    return page(
      <>
        <Empty nori="idle" title="Your story starts with one job" action={<ButtonLink look="main" href="/jobs">See your Best Picks</ButtonLink>}>
          After you apply, this page shows what works best for you.
        </Empty>
        {told.length > 0 && <Stories stories={told} />}
      </>,
    );

  const kinds = (summary.data?.byRoleFamily ?? []).filter((k) => k.responses > 0).sort((a, b) => b.responses - a.responses || a.applications - b.applications);
  const pay = patterns.data?.salaryGap;
  const learned = summary.data?.learning?.active ? summary.data.learning.nudges.filter((n) => n.delta > 0).map((n) => n.value) : [];
  const wasted = patterns.data?.ghostExposure;
  const worth: ReactNode[] = [
    learned.length > 0 && <>You hear back more from {listed(learned.slice(0, 3))}. Nori looks for more like that.</>,
    all.medianDaysToFirstReply !== null && <>A first reply usually takes about {count(Math.max(1, Math.round(all.medianDaysToFirstReply)), "day")}.</>,
    pay && pay.targetAnnualUsd !== null && pay.aboveTarget + pay.inRange > 0 && (
      <>
        {pay.aboveTarget + pay.inRange} of the {pay.disclosed} jobs that show pay {pay.aboveTarget + pay.inRange === 1 ? "meets" : "meet"} your ${pay.targetAnnualUsd.toLocaleString("en-US")} a year.
      </>
    ),
    wasted && wasted.wastedTotal > 0 && (
      <>
        {wasted.wastedTotal} of your jobs {wasted.wastedTotal === 1 ? "was" : "were"} posted again and again, or closed without a word. That is about them, not you.
      </>
    ),
    ...(follow.data?.redFlags ?? []).slice(0, 2).map((f) => (
      <span key={f.companyName}>
        <strong className="font-semibold">{f.companyName}</strong>: {f.flags.join(". ")}.
      </span>
    )),
  ].filter(Boolean);
  const side = kinds.length > 0 || worth.length > 0;

  return page(
    <div className="grid grid-cols-1 gap-(--gap) laptop:grid-cols-3">
      <EachWeek weeks={period.weeks} className="laptop:col-span-2" />
      <Now flow={flow} />
      {side && (
        <Card title={kinds.length ? "Who writes back" : "Worth knowing"} id="who">
          <ul className="-mb-2.5 divide-y divide-line">
            {kinds.slice(0, 3).map((k) => (
              <Kind key={k.key} row={k} />
            ))}
            {worth.slice(0, kinds.length ? 3 : 4).map((w, i) => (
              <li key={i} className="py-2.5 text-md text-ink [overflow-wrap:anywhere]">
                {w}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {told.length > 0 && <Stories stories={told} className={side ? "laptop:col-span-2" : "laptop:col-span-3"} />}
    </div>,
    <Segmented label="Time" options={PERIODS.map(({ id, label }) => ({ id, label }))} value={period.id} onChange={(id) => history.replaceState(null, "", id === "90" ? "/insights" : `/insights?time=${id}`)} />,
  );
}

const Kind = ({ row }: { row: OutcomeStats }) => (
  <li className="py-2.5">
    <p className="text-md font-[550] text-ink [overflow-wrap:anywhere] first-letter:uppercase">{row.key.replaceAll("_", " ").replace(/\b(ux|ui|qa|it|hr|ai|ml|bi)\b/gi, (w) => w.toUpperCase())}</p>
    <p className="text-sm text-ink-2 tabular-nums">
      {row.responses} of {row.applications} wrote back
    </p>
  </li>
);

// ---- sent each week ----------------------------------------------------------------------------------------------------

const short = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
/** A round number at or over `n` that halves into a whole one, for the line at the top. */
const roof = (n: number) => [4, 6, 8, 10, 12, 16, 20, 30, 40, 50, 60, 80, 100, 150, 200, 300, 400, 500].find((x) => x >= n) ?? Math.ceil(n / 100) * 100;

function EachWeek({ weeks, className }: { weeks: number; className: string }) {
  const today = new Date();
  const monday = mondayOf(today);
  // Whole weeks, Monday first, ending with this one.
  const days = (weeks - 1) * 7 + ((today.getDay() + 6) % 7) + 1;
  const { data, error, refresh } = usePolling(`activity-${days}`, () => api.activity(days, Intl.DateTimeFormat().resolvedOptions().timeZone), 300_000);
  const bars = Array.from({ length: weeks }, (_, i) => ({ start: new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * (weeks - 1 - i)), sent: (data?.days ?? []).slice(i * 7, i * 7 + 7).reduce((n, d) => n + d.sent, 0) }));
  const now = bars.at(-1)!.sent;
  const best = now > 0 && bars.slice(0, -1).some((b) => b.sent > 0) && bars.slice(0, -1).every((b) => b.sent < now);
  const top = roof(Math.max(1, ...bars.map((b) => b.sent)));
  const label = (i: number) => (i === weeks - 1 ? "This week" : short(bars[i]!.start));
  const every = weeks > 13 ? 5 : weeks > 5 ? 3 : 1;
  return (
    <Card title="Sent each week" id="each-week" className={className} action={best && <Chip tone="green">This is your best week</Chip>}>
      {error && !data ? (
        <Failed refresh={refresh} />
      ) : !data ? (
        <Skeleton className="h-55 w-full" />
      ) : (
        <>
          <table className="sr-only">
            <caption>Applications sent each week</caption>
            <tbody>
              {bars.map((b, i) => (
                <tr key={i}>
                  <th scope="row">{i === weeks - 1 ? "This week" : `Week of ${short(b.start)}`}</th>
                  <td>{b.sent}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div aria-hidden="true" className="relative mt-5 pl-7">
            {[top, top / 2, 0].map((n) => (
              <span key={n} className="absolute inset-x-0 flex items-center gap-2 text-xs text-ink-2 tabular-nums" style={{ top: `${(1 - n / top) * 172 - 8}px` }}>
                <span className="w-5">{n || "\u00a0"}</span>
                <span className="h-px flex-1 bg-line" />
              </span>
            ))}
            <div className="relative flex h-43">
              {bars.map((b, i) => {
                const last = i === weeks - 1;
                return (
                  <div key={i} className="group relative flex flex-1 flex-col items-center justify-end">
                    {last && b.sent > 0 && <span className="pb-1 text-sm font-semibold text-ink tabular-nums group-hover:opacity-0">{b.sent}</span>}
                    <span className={`w-[min(24px,62%)] rounded-t-[4px] ${last ? "bg-accent" : "bg-leaf group-hover:bg-heat-3"}`} style={{ height: `${(b.sent / top) * 100}%` }} />
                    <span className="pointer-events-none absolute z-10 hidden rounded-[8px] bg-ink px-2.5 py-1.5 text-sm font-medium whitespace-nowrap text-bg group-hover:block" style={{ bottom: `calc(${(b.sent / top) * 100}% + 6px)`, ...(i > weeks * 0.7 ? { right: 0 } : i < weeks * 0.3 ? { left: 0 } : {}) }}>
                      {b.sent} sent, {last ? "this week" : `week of ${short(b.start)}`}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="flex h-7 pt-2 text-xs text-ink-2">
              {bars.map((_, i) => (
                <span key={i} className="relative flex-1">
                  {(weeks - 1 - i) % every === 0 && <span className={`absolute whitespace-nowrap ${i === weeks - 1 ? "right-0" : "left-1/2 -translate-x-1/2"}`}>{label(i)}</span>}
                </span>
              ))}
            </div>
          </div>
        </>
      )}
    </Card>
  );
}

// ---- where they are now ------------------------------------------------------------------------------------------------

function Now({ flow }: { flow: ReturnType<typeof usePolling<Flow>> }) {
  const { applications, outcomes } = useDesk();
  const groups = WHERE.map((w) => ({ ...w, n: (flow.data?.nodes ?? []).filter((x) => (w.from as readonly string[]).includes(x.id)).reduce((n, x) => n + x.count, 0) })).filter((g) => g.n > 0);
  const total = groups.reduce((n, g) => n + g.n, 0);
  const who = [...new Set((applications.data ?? []).filter((r) => ["offer", "interview", "reply"].includes(outcomes.get(r.application.id)?.state ?? "")).map((r) => r.job.companyName))];
  return (
    <Card title="Where they are now" id="where">
      {!flow.data ? (
        flow.error ? <Failed refresh={flow.refresh} /> : <Skeleton className="h-48 w-full" />
      ) : !groups.length ? (
        <p className="pt-1 text-md text-ink-2">You sent none in this time.</p>
      ) : (
        <ul className="flex flex-col gap-2 pt-1">
          {groups.map((g) => (
            <li key={g.id}>
              <Link href={`/applications?show=${g.id}`} className="-mx-2.5 block rounded-input px-2.5 py-2 text-ink no-underline hover:bg-soft">
                <span className="flex justify-between gap-4 text-md font-[550]">
                  {g.label}
                  <span className="font-semibold tabular-nums">{g.n.toLocaleString("en-US")}</span>
                </span>
                <span aria-hidden="true" className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-soft-2">
                  <span className={`block h-full rounded-full ${g.id === "talks" ? "bg-rose" : "bg-leaf"}`} style={{ width: `${Math.max(3, (g.n / total) * 100)}%` }} />
                </span>
                {g.id === "talks" && who.length > 0 && <span className="mt-1.5 block text-sm text-ink-2">{who.length > 3 ? `${who.slice(0, 3).join(", ")} and ${who.length - 3} more` : listed(who)}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ---- stories -----------------------------------------------------------------------------------------------------------

/** Things they really did, told so they can answer "tell me about a time when…". */
function Stories({ stories, className = "" }: { stories: InterviewStory[]; className?: string }) {
  const [open, setOpen] = useState<InterviewStory | null>(null);
  const [all, setAll] = useState(false);
  return (
    <Card title="Stories for your interviews" id="stories" className={className} action={<p className="text-sm text-ink-2">From your own work</p>}>
      <ul className="grid gap-3 pt-1 tablet:grid-cols-3">
        {stories.slice(0, all ? 12 : 3).map((s) => (
          <li key={s.id}>
            <button type="button" aria-haspopup="dialog" onClick={() => setOpen(s)} className="flex h-full w-full flex-col items-start gap-1 rounded-row bg-soft p-3.5 text-left hover:bg-soft-2">
              <span className="line-clamp-2 text-md font-semibold text-ink [overflow-wrap:anywhere]">{s.title}</span>
              <span className="line-clamp-3 text-sm text-ink-2">{s.action || s.situation}</span>
              <span className="mt-auto pt-1.5 text-sm font-[550] text-accent">{s.company ?? s.competencies[0]}</span>
            </button>
          </li>
        ))}
      </ul>
      {stories.length > 3 && !all && (
        <button type="button" onClick={() => setAll(true)} className="link mt-3 text-sm">
          Show {Math.min(12, stories.length) - 3} more
        </button>
      )}
      {open && (
        <Dialog title={open.title} onClose={() => setOpen(null)}>
          {open.company && <p className="-mt-2 text-md text-ink-2">{open.company}</p>}
          <dl className="flex flex-col gap-3 text-md text-ink">
            {(
              [
                ["What was wrong", open.situation],
                ["What you did", open.action],
                ["What came of it", open.result || open.metrics.join(", ")],
              ] as const
            ).map(
              ([label, text]) =>
                text && (
                  <div key={label}>
                    <dt className="text-sm text-ink-2">{label}</dt>
                    <dd className="[overflow-wrap:anywhere]">{text}</dd>
                  </div>
                ),
            )}
          </dl>
          <CopyButton className="self-start" text={[open.title, open.situation, open.action, open.result].filter(Boolean).join("\n\n")} />
        </Dialog>
      )}
    </Card>
  );
}
