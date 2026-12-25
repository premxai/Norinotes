"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { api, type InterviewStory, type OutcomeStats } from "@/lib/api";
import { useScrollMemory } from "@/lib/scroll-memory";
import { usePolling } from "@/lib/use-polling";
import { count } from "@/lib/words";
import { ChevronDownIcon } from "../Icons";
import { CopyButton } from "../send/ChromeSend";
import { Segmented } from "../ui/Bits";
import { ButtonLink } from "../ui/Button";
import { Card, Page } from "../ui/Page";
import { Empty, ErrorState, Loading, Skeleton } from "../ui/States";

const PERIODS = [
  { id: "30", label: "30 days", days: 30 },
  { id: "90", label: "90 days", days: 90 },
  { id: "all", label: "All" },
] as const;

/** The API's names for where an application ended up, in the words the Tracker uses, and the list that shows them. */
const WHERE: { id: string; label: string; show: string }[] = [
  { id: "offer", label: "Offers", show: "talks" },
  { id: "interviewing", label: "Interviewing", show: "talks" },
  { id: "replied", label: "They wrote back", show: "talks" },
  { id: "waiting", label: "Waiting to hear", show: "waiting" },
  { id: "needs_you", label: "Need you", show: "needs" },
  { id: "in_progress", label: "Nori is getting them ready", show: "ready" },
  { id: "silent", label: "Did not reply", show: "closed" },
  { id: "rejected", label: "Said no", show: "closed" },
  { id: "rejected_after_interview", label: "Said no after an interview", show: "closed" },
  { id: "failed", label: "Did not work", show: "closed" },
  { id: "cancelled", label: "You cancelled", show: "closed" },
];

const Failed = ({ refresh }: { refresh: () => unknown }) => (
  <p className="text-md text-ink-2">
    Nori could not load this.{" "}
    <button type="button" className="link" onClick={() => void refresh()}>
      Try again
    </button>
  </p>
);

/** What came of everything so far: counts of real things only, never a score. */
export function Results() {
  const params = useSearchParams();
  const period = PERIODS.find((p) => p.id === params.get("time")) ?? PERIODS[1];
  const days = "days" in period ? period.days : null;
  const summary = usePolling("outcome-summary", api.summary, 120_000);
  const flow = usePolling(`flow-${days ?? "all"}`, () => api.flow(days), 60_000);
  const patterns = usePolling("outcome-patterns", api.patterns, 300_000);
  const follow = usePolling("followups", api.followups, 600_000);
  const stories = usePolling("outcome-stories", api.stories, 600_000);
  useScrollMemory(!!summary.data);
  const page = (children: ReactNode) => (
    <Page title="Your results" back={{ href: "/tracker", label: "Tracker" }}>
      {children}
    </Page>
  );
  const all = summary.data?.overall;
  if (!all)
    return page(
      summary.error ? (
        <ErrorState what="your results" error={summary.error} retry={summary.refresh} />
      ) : (
        <>
          <Loading what="your results" />
          <Skeleton className="h-32 w-full rounded-card" />
          <div className="grid gap-(--gap) laptop:grid-cols-2">
            <Skeleton className="h-80 rounded-card" />
            <Skeleton className="h-80 rounded-card" />
          </div>
        </>
      ),
    );
  if (!all.applications && !stories.data?.stories.length)
    return page(
      <Empty nori="read" title="No results yet" action={<ButtonLink look="main" href="/jobs">See your Best Picks</ButtonLink>}>
        Once you send a few applications, this page shows what came back and which kinds of jobs reply.
      </Empty>,
    );

  const where = WHERE.map((w) => ({ ...w, n: flow.data?.nodes.find((x) => x.id === w.id)?.count ?? 0 })).filter((w) => w.n > 0);
  const most = Math.max(1, ...where.map((w) => w.n));
  const kinds = (summary.data?.byRoleFamily ?? []).filter((k) => k.applications > 0).sort((a, b) => b.applications - a.applications);
  const pay = patterns.data?.salaryGap;
  const wasted = patterns.data?.ghostExposure;
  const flags = follow.data?.redFlags ?? [];
  const learned = summary.data?.learning?.active ? summary.data.learning.nudges.filter((n) => n.delta > 0).map((n) => n.value) : [];
  const worth: ReactNode[] = [
    all.medianDaysToFirstReply !== null && <>A first reply usually takes about {count(Math.max(1, Math.round(all.medianDaysToFirstReply)), "day")}.</>,
    learned.length > 0 && <>You hear back more from {learned.slice(0, 3).join(", ")}. Nori looks for more jobs like that.</>,
    pay && pay.targetAnnualUsd !== null && pay.disclosed > 0 && (
      <>
        Of {count(pay.disclosed, "job")} that show the pay, {pay.aboveTarget + pay.inRange} {pay.aboveTarget + pay.inRange === 1 ? "meets" : "meet"} the ${pay.targetAnnualUsd.toLocaleString("en-US")} a year you asked for.
      </>
    ),
    wasted && wasted.wastedTotal > 0 && (
      <>
        {wasted.wastedTotal} of the jobs you applied to {wasted.wastedTotal === 1 ? "was" : "were"} posted again and again, or closed without a word. That is about them, not you.
      </>
    ),
    ...flags.slice(0, 3).map((f) => (
      <span key={f.companyName}>
        <strong className="font-semibold">{f.companyName}</strong>: {f.flags.join(". ")}.
      </span>
    )),
  ].filter(Boolean);

  return page(
    <>
      <Card title="So far" id="so-far">
        <dl className="grid grid-cols-2 gap-y-4 tablet:grid-cols-4 tablet:divide-x tablet:divide-line">
          {(
            [
              ["Sent", all.applications],
              ["Replies", all.responses],
              ["Interviews", all.interviews],
              ["Offers", all.offers],
            ] as const
          ).map(([label, n], i) => (
            <div key={label} className={`flex flex-col-reverse ${i ? "tablet:pl-6" : ""}`}>
              <dt className="text-sm text-ink-2">{label}</dt>
              <dd className="font-serif text-page text-ink tabular-nums">{n.toLocaleString("en-US")}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <div className="grid grid-cols-1 items-start gap-(--gap) laptop:grid-cols-2">
        <Card
          title="Where they are now"
          id="where"
          action={
            <Segmented
              label="Started in the last"
              options={PERIODS.map(({ id, label }) => ({ id, label }))}
              value={period.id}
              onChange={(id) => history.replaceState(null, "", id === "90" ? "/tracker/results" : `/tracker/results?time=${id}`)}
              className="max-tablet:w-full"
            />
          }
        >
          {!flow.data ? (
            flow.error ? <Failed refresh={flow.refresh} /> : <Skeleton className="h-60 w-full" />
          ) : !where.length ? (
            <p className="text-md text-ink-2">You started none in this time.</p>
          ) : (
            <ul className="flex flex-col">
              {where.map((w) => (
                <li key={w.id}>
                  <Link href={`/tracker?view=list&show=${w.show}`} className="group -mx-2 flex min-h-13 flex-col justify-center gap-1.5 rounded-input px-2 py-1.5 text-ink no-underline hover:bg-soft">
                    <span className="flex justify-between gap-4 text-sm">
                      <span>{w.label}</span>
                      <span className="font-semibold tabular-nums">{w.n.toLocaleString("en-US")}</span>
                    </span>
                    <span aria-hidden="true" className={`block h-2 rounded-r-[4px] ${w.show === "talks" ? "bg-grass" : "bg-bar"}`} style={{ width: `${Math.max(1.5, (w.n / most) * 100)}%` }} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <div className="flex min-w-0 flex-col gap-(--gap)">
          {kinds.length > 0 && <Kinds rows={kinds} />}
          {worth.length > 0 && (
            <Card title="Worth knowing" id="worth">
              <ul className="-mb-2 divide-y divide-line">
                {worth.map((w, i) => (
                  <li key={i} className="py-3 text-md text-ink [overflow-wrap:anywhere]">
                    {w}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
      {!!stories.data?.stories.length && <Stories stories={stories.data.stories} />}
    </>,
  );
}

function Kinds({ rows }: { rows: OutcomeStats[] }) {
  return (
    <Card title="Which kinds of jobs reply" id="kinds">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line text-ink-2">
            <th scope="col" className="pb-2 text-left font-normal">
              Kind of job
            </th>
            {["Sent", "Replies", "Interviews"].map((h) => (
              <th key={h} scope="col" className="w-20 pb-2 pl-2 text-right font-normal">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.slice(0, 8).map((r) => (
            <tr key={r.key}>
              <th scope="row" className="py-2.5 pr-3 text-left font-semibold text-ink [overflow-wrap:anywhere] first-letter:uppercase">
                {r.key.replaceAll("_", " ").replace(/\b(ux|ui|qa|it|hr|ai|ml|bi)\b/gi, (w) => w.toUpperCase())}
              </th>
              {[r.applications, r.responses, r.interviews].map((n, i) => (
                <td key={i} className="text-right text-ink tabular-nums">
                  {n}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/** Things they really did, told so they can answer "tell me about a time when…". */
function Stories({ stories }: { stories: InterviewStory[] }) {
  return (
    <Card title="Stories for your interviews" id="stories">
      <p className="pb-3 text-md text-ink-2">Real things from your Career Graph, put in an order that is easy to tell.</p>
      <ul className="-mb-2 divide-y divide-line border-t border-line">
        {stories.slice(0, 8).map((s) => (
          <li key={s.id}>
            <details className="group">
              <summary className="flex min-h-14 cursor-pointer items-center justify-between gap-4 rounded-input py-2.5">
                <span className="min-w-0">
                  <span className="block text-md font-semibold text-ink [overflow-wrap:anywhere]">{s.title}</span>
                  <span className="block text-sm text-ink-2">{[s.company, ...s.competencies.slice(0, 2)].filter(Boolean).join(" · ")}</span>
                </span>
                <ChevronDownIcon size={20} className="text-ink-2 transition-transform group-open:rotate-180" />
              </summary>
              <div className="flex flex-col items-start gap-3 pb-5">
                <dl className="grid gap-x-4 gap-y-2 text-md text-ink tablet:grid-cols-[8rem_minmax(0,60ch)]">
                  {(
                    [
                      ["What was wrong", s.situation],
                      ["What you did", s.action],
                      ["What came of it", s.result || s.metrics.join(", ")],
                    ] as const
                  ).map(
                    ([label, text]) =>
                      text && (
                        <div key={label} className="contents">
                          <dt className="text-sm text-ink-2 tablet:pt-0.5">{label}</dt>
                          <dd className="[overflow-wrap:anywhere] max-tablet:pb-2">{text}</dd>
                        </div>
                      ),
                  )}
                </dl>
                <CopyButton text={[s.title, s.situation, s.action, s.result].filter(Boolean).join("\n\n")} />
              </div>
            </details>
          </li>
        ))}
      </ul>
    </Card>
  );
}
