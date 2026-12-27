"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, type ApplicationRow, type InboxMessage, type JobListItem } from "@/lib/api";
import { mondayOf } from "@/lib/app-state";
import { useDesk } from "@/lib/desk";
import { inChrome, STORE } from "@/lib/extension";
import { useScrollMemory } from "@/lib/scroll-memory";
import { waitsForChrome } from "@/lib/sending";
import { byUrgency, isForChrome, offersFirst, stageNow, type Stage } from "@/lib/stage";
import { useJobFeed } from "@/lib/use-job-feed";
import { usePolling } from "@/lib/use-polling";
import { ago, count, on } from "@/lib/words";
import { AddNori } from "@/components/AddNori";
import { CheckIcon } from "../Icons";
import { useJobActions } from "../jobs/actions";
import { placeOf, reasonOf } from "../jobs/JobCard";
import { NoriChat } from "../nori/NoriChat";
import { usePlace } from "../send/ChromeSend";
import { showDialog } from "../send/dialogs";
import { SendButton } from "../send/SendButton";
import { Reason, Search, Tile } from "../ui/Bits";
import { Button, ButtonLink, buttonLook } from "../ui/Button";
import { Card, Page } from "../ui/Page";
import { ErrorState, Loading, Skeleton } from "../ui/States";
import { useToast } from "../ui/Toast";

const TITLE = { interview: "wants to meet you", offer: "made you an offer", recruiter_reply: "wrote back" } as const;
/** Rows before "See all": more than this is a list, and lists live on their own page. */
const MOST = 3;

function hello(name: string | undefined) {
  const h = new Date().getHours();
  const part = h < 5 ? "Hello" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  return name ? `${part}, ${name}` : part;
}

export function Dashboard() {
  const desk = useDesk();
  const router = useRouter();
  const [text, setText] = useState("");
  const { applications, me } = desk;
  const profile = me.data?.profile;
  const name = profile?.firstName?.trim() || profile?.fullName?.trim().split(/\s+/)[0];
  const rows = applications.data;
  const firstDay = rows?.length === 0;
  useScrollMemory(!applications.loading);
  return (
    <Page
      title={hello(name)}
      grass
      actions={
        <form
          role="search"
          className="w-full tablet:w-60 laptop:w-80"
          onSubmit={(e) => {
            e.preventDefault();
            router.push(text.trim() ? `/jobs?tab=all&q=${encodeURIComponent(text.trim())}` : "/jobs");
          }}
        >
          <Search label="Search jobs" placeholder="Search jobs" maxLength={100} value={text} onChange={(e) => setText(e.target.value)} onClear={() => setText("")} />
        </form>
      }
    >
      <div className="grid grid-cols-1 items-start gap-(--gap) laptop:grid-cols-[minmax(0,1fr)_300px] desktop:grid-cols-[minmax(0,1fr)_320px]">
        <div className="contents laptop:flex laptop:min-w-0 laptop:flex-col laptop:gap-(--gap)">
          {firstDay ? <Start /> : <NeedsYou />}
          <BestPicks />
        </div>
        {/* On phones the numbers come after what needs them and before the jobs. */}
        <div className="contents laptop:flex laptop:flex-col laptop:gap-(--gap)">
          {rows && !firstDay && (
            <>
              <SoFar />
              <EachWeek />
            </>
          )}
          <NoriCard />
        </div>
      </div>
    </Page>
  );
}

// ---- what waits for them ------------------------------------------------------------------------------------------------

type Need = { key: string; title: string; sub: string; action: string; href: string; /** Ready, or its open tab needs them: the button is about Chrome. */ send?: Pick<ApplicationRow, "application" | "job"> };

function mailNeed(m: InboxMessage): Need {
  const who = m.application?.companyName ?? m.fromName ?? m.fromAddress;
  return { key: m.id, title: `${who} ${TITLE[m.kind as keyof typeof TITLE]}`, sub: [m.application?.jobTitle, `Wrote ${on(m.receivedAt)}`].filter(Boolean).join(" · "), action: "Read it", href: `/inbox/${m.id}` };
}
function applicationNeed({ application, job }: ApplicationRow, s: Stage): Need {
  const title = s.step === "questions" ? `Answer ${count(application.pendingQuestions.length, "question")}` : s.step === "check" ? "Check it before you send it" : s.line;
  return { key: application.id, title, sub: `${job.title} at ${job.companyName}`, action: s.action ?? "See it", href: `/applications/${application.id}`, ...(isForChrome(s) ? { send: { application, job } } : {}) };
}

/** Nori has some to send, and no Chrome to send them from. A Chrome that has only just opened gets a moment to say it is there. */
function useNoChrome() {
  const { sending } = useDesk();
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLate(true), 40_000);
    return () => clearTimeout(t);
  }, []);
  return !sending.data?.lastSeenAt || late ? waitsForChrome(sending.data) : 0;
}

/** The extension was never here, and can be had. */
function useNeverAdded() {
  const { sending } = useDesk();
  return !!STORE && !!sending.data && inChrome(sending.data) === "never";
}

function NeedsYou() {
  const { applications, unreadMail, sending } = useDesk();
  const place = usePlace();
  const stuck = useNoChrome();
  const never = useNeverAdded();
  const { data, error, refresh } = applications;
  if (!data)
    return error ? (
      <ErrorState what="your applications" error={error} retry={refresh} className="order-1" />
    ) : (
      <Card soft className="order-1" title="Needs you" id="needs-you">
        <Loading what="what needs you" />
        <div className="flex flex-col gap-5 py-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center justify-between gap-4">
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-4 w-1/3" />
              </div>
              <Skeleton className="h-11 w-24" />
            </div>
          ))}
        </div>
      </Card>
    );
  const waiting = data.map((row) => ({ row, s: stageNow(row.application, row.job, sending.data) })).filter(({ s }) => s.needs).sort((a, b) => byUrgency(a.s, b.s));
  const needs = [...offersFirst(unreadMail).map(mailNeed), ...waiting.map(({ row, s }) => applicationNeed(row, s))];
  const noChrome = (stuck > 0 || never) && (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 pt-1 pb-3">
      <div className="min-w-0 flex-1 basis-40">
        <h3 className="text-md font-semibold text-ink">{!stuck ? "Add Nori to Chrome" : `${stuck === 1 ? "One application waits" : `${stuck} applications wait`} for your Chrome`}</h3>
        <p className="text-sm text-ink-2">
          {!stuck
            ? place === "chrome" ? "Then Nori can fill in your applications here and send them." : "Do this in Chrome on your computer. Then Nori can fill in your applications there and send them."
            : place === "chrome" ? "Nori sends them with its Chrome extension, and that is not on here." : "Open Nori in Chrome on your computer, and Nori sends them."}
        </p>
      </div>
      {place === "chrome" &&
        (never ? (
          <div className="flex flex-none flex-wrap gap-3">
            <AddNori check={sending.refresh} label={stuck ? "Add Nori to Chrome" : "Add it"} className={buttonLook("main")} againClassName={buttonLook("outline")} />
          </div>
        ) : (
          <Button look="main" onClick={() => void showDialog({ kind: "extension" })} className="flex-none">Add the extension</Button>
        ))}
    </div>
  );
  if (!needs.length && noChrome) return <Card soft className="order-1" title="Needs you" id="needs-you">{noChrome}</Card>;
  if (!needs.length)
    return (
      <Card soft className="order-1" title="Needs you" id="needs-you">
        <p className="flex items-center gap-2 pb-1 text-md text-ink-2">
          <CheckIcon size={20} strokeWidth={2.2} className="flex-none text-grass" />
          Nothing right now. When something does, it shows up here.
        </p>
      </Card>
    );
  const left = needs.length - MOST;
  return (
    <Card soft className="order-1" title="Needs you" id="needs-you" action={left > 0 && <Link href="/tracker" className="link text-sm">See all {needs.length}</Link>}>
      {noChrome}
      <ul className="-mb-2 divide-y divide-line">
        {needs.slice(0, MOST).map((n, i) => (
          <li key={n.key} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 py-3">
            <div className="min-w-0 flex-1 basis-40">
              <h3 className="text-md font-semibold text-ink [overflow-wrap:anywhere]">{n.title}</h3>
              <p className="line-clamp-2 text-sm text-ink-2 [overflow-wrap:anywhere]">{n.sub}</p>
            </div>
            {n.send ? (
              <SendButton row={n.send} look={i === 0 && !noChrome ? "main" : "outline"} className="flex-none" />
            ) : (
              <ButtonLink look={i === 0 && !noChrome ? "main" : "outline"} href={n.href} className="min-w-23 flex-none" aria-label={`${n.action}: ${n.title}, ${n.sub}`}>
                {n.action}
              </ButtonLink>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** The first day: a few things, in order, instead of empty boxes. */
function Start() {
  const { me, unverified, sending } = useDesk();
  const place = usePlace();
  const say = useToast();
  const never = useNeverAdded();
  const steps = [
    {
      title: "Confirm your email",
      sub: me.data ? `The link went to ${me.data.user.email}.` : "The link is in your inbox.",
      done: !unverified,
      action: (
        <Button
          look="main"
          busyText="Sending…"
          onClick={async () => {
            const r = await api.resendVerification();
            say(r.ok ? "Sent. Look in your email." : r.error, r.ok ? undefined : { tone: "error" });
          }}
        >
          Send it again
        </Button>
      ),
    },
    ...(STORE && sending.data
      ? [{
          title: "Add Nori to Chrome",
          sub: place === "chrome" ? "So Nori can fill in the forms here and send them." : "Do this in Chrome on your computer, so Nori can fill in the forms there and send them.",
          done: !never,
          action: place === "chrome" && <AddNori check={sending.refresh} label="Add it" className={buttonLook(unverified ? "outline" : "main")} againClassName={buttonLook("outline")} />,
        }]
      : []),
    { title: "Pick your first job", sub: "Press Apply on one you like. Nori makes your resume and answers the questions.", done: false, action: <ButtonLink look={unverified || never ? "outline" : "main"} href="/jobs">See jobs</ButtonLink> },
    { title: "Send it", sub: "From your own Chrome on a computer. Nori presses Submit, or you do: it asks you once.", done: false, action: null },
  ];
  return (
    <Card soft className="order-1" title="Start here" id="start">
      <ol className="-mb-2 divide-y divide-line">
        {steps.map((s, i) => (
          <li key={s.title} className="flex items-center gap-4 py-3">
            <span aria-hidden="true" className={`grid size-8 flex-none place-items-center rounded-full text-sm font-semibold ${s.done ? "bg-cheer text-ink" : "border border-line-strong text-ink"}`}>
              {s.done ? <CheckIcon size={18} strokeWidth={2.4} /> : i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="text-md font-semibold text-ink">
                {s.title}
                {s.done && <span className="font-normal text-ink-2"> · Done</span>}
              </h3>
              {!s.done && <p className="text-sm text-ink-2 [overflow-wrap:anywhere]">{s.sub}</p>}
            </div>
            {!s.done && s.action}
          </li>
        ))}
      </ol>
    </Card>
  );
}

// ---- jobs ------------------------------------------------------------------------------------------------------------------

function BestPicks() {
  const feed = useJobFeed("discover", 50);
  const status = usePolling("picks-status", api.picksStatus, 300_000);
  const actions = useJobActions();
  const picks = (feed.data ?? []).filter((x) => !actions.isHidden(x.job.id) && !actions.applicationFor(x.job.id) && !x.applicationStatus);
  const total = status.data?.total ?? feed.data?.length ?? 0;
  return (
    <Card className="order-3" title="Best Picks" id="best-picks" action={picks.length > 0 && <Link href="/jobs" className="link text-sm">See all{total > 3 ? ` ${total}` : ""}</Link>}>
      {feed.error && !feed.data ? (
        <div className="pb-1 text-md text-ink-2">
          <p role="alert">Nori could not load your jobs. {feed.error}</p>
          <button type="button" className="link mt-1" onClick={() => void feed.refresh()}>
            Try again
          </button>
        </div>
      ) : !feed.data ? (
        <div className="flex flex-col">
          <Loading what="your Best Picks" />
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex h-[92px] items-center gap-4 border-t border-line">
              <Skeleton className="size-10" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-4 w-2/5" />
                <Skeleton className="h-4 w-3/5" />
              </div>
              <Skeleton className="h-11 w-23" />
            </div>
          ))}
        </div>
      ) : !picks.length ? (
        <div className="flex flex-col items-start gap-3 pb-1">
          <p className="text-md text-ink-2">{status.data?.rolesFrom === "none" ? "Tell Nori what you are looking for, and jobs that fit show up here." : "No new picks right now. Nori keeps looking through the day."}</p>
          {status.data?.rolesFrom === "none" ? <ButtonLink look="main" href="/settings/search">Choose your roles</ButtonLink> : <ButtonLink href="/jobs?tab=all">See all jobs</ButtonLink>}
        </div>
      ) : (
        <ul className="-mb-2 border-t border-line divide-y divide-line">
          {picks.slice(0, 3).map((item) => (
            <Pick key={item.job.id} item={item} actions={actions} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function Pick({ item, actions }: { item: JobListItem; actions: ReturnType<typeof useJobActions> }) {
  const { job } = item;
  const reason = reasonOf(item);
  const age = ago(job.postedAt ?? job.firstSeenAt);
  return (
    <li className="relative flex items-start gap-3.5 py-3 tablet:items-center tablet:gap-4">
      <Tile name={job.companyName} url={job.companyLogoUrl} />
      <div className="min-w-0 flex-1">
        <h3 className="text-md font-semibold">
          <Link href={`/jobs?job=${job.id}`} className="line-clamp-2 text-ink no-underline [overflow-wrap:anywhere] after:absolute after:inset-0 hover:underline hover:underline-offset-[3px]">
            {job.title}
          </Link>
        </h3>
        <p className="line-clamp-2 text-sm text-ink-2 tablet:line-clamp-1">{[job.companyName, placeOf(item)].join(" · ")}</p>
        {reason && <Reason clamp>{reason}</Reason>}
      </div>
      {age && <p className="flex-none text-sm text-ink-2 max-desktop:hidden">{age}</p>}
      <Button busy={actions.isApplying(job.id)} busyText="Starting…" onClick={() => actions.apply(job)} aria-label={`Apply to ${job.title} at ${job.companyName}`} className="relative z-10 min-w-20 flex-none tablet:min-w-23">
        Apply
      </Button>
    </li>
  );
}

// ---- the numbers --------------------------------------------------------------------------------------------------------------

const Retry = ({ what, refresh }: { what: string; refresh: () => unknown }) => (
  <p className="text-sm text-ink-2">
    Nori could not load {what}.{" "}
    <button type="button" className="link" onClick={() => void refresh()}>
      Try again
    </button>
  </p>
);

function SoFar() {
  const { data, error, refresh } = usePolling("outcome-summary", api.summary, 120_000);
  const all = data?.overall;
  return (
    <Card className="order-2" title="So far" id="so-far" action={<Link href="/tracker" className="link text-sm">Open tracker</Link>}>
      {error && !data ? (
        <Retry what="your numbers" refresh={refresh} />
      ) : (
        <dl className="grid grid-cols-3 divide-x divide-line">
          {(
            [
              ["Sent", all?.applications],
              ["Replies", all?.responses],
              ["Interviews", all?.interviews],
            ] as const
          ).map(([label, n], i) => (
            <div key={label} className={`flex flex-col-reverse ${i ? "pl-4" : ""}`}>
              <dt className="text-sm text-ink-2">{label}</dt>
              <dd className="font-serif text-page text-ink tabular-nums">{n === undefined ? <Skeleton className="my-2 h-7.5 w-9" /> : n.toLocaleString("en-US")}</dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  );
}

const WEEKS = 8;
const short = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });

function EachWeek() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = new Date();
  const monday = mondayOf(today);
  // Whole weeks, Monday first, ending with this one.
  const days = (WEEKS - 1) * 7 + ((today.getDay() + 6) % 7) + 1;
  const { data, error, refresh } = usePolling(`activity-${days}`, () => api.activity(days, tz), 300_000);
  const [at, setAt] = useState<number | null>(null);
  if (error && !data)
    return (
      <Card className="order-4" title="Sent each week" id="each-week">
        <Retry what="this" refresh={refresh} />
      </Card>
    );
  const weeks = Array.from({ length: WEEKS }, (_, i) => ({ start: new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * (WEEKS - 1 - i)), sent: (data?.days ?? []).slice(i * 7, i * 7 + 7).reduce((n, d) => n + d.sent, 0) }));
  // Two bars or fewer say less than the number above them.
  if (data && weeks.filter((w) => w.sent > 0).length < 2) return null;
  const most = Math.max(1, ...weeks.map((w) => w.sent));
  const shown = at ?? WEEKS - 1;
  const label = (i: number) => (i === WEEKS - 1 ? "This week" : `Week of ${short(weeks[i]!.start)}`);
  return (
    <Card className="order-4" title="Sent each week" id="each-week">
      {!data ? (
        <Skeleton className="h-[176px] w-full" />
      ) : (
        <>
          <table className="sr-only">
            <caption>Applications sent each week</caption>
            <tbody>
              {weeks.map((w, i) => (
                <tr key={i}>
                  <th scope="row">{label(i)}</th>
                  <td>{w.sent}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div aria-hidden="true" onPointerLeave={() => setAt(null)}>
            <div className="grid h-[150px] grid-cols-8 border-b border-line-strong">
              {weeks.map((w, i) => (
                <div key={i} onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)} className="flex flex-col items-center justify-end gap-1.5">
                  <span className={`text-sm font-semibold text-ink tabular-nums ${i === shown ? "" : "opacity-0"}`}>{w.sent}</span>
                  <span className={`w-5 rounded-t-[4px] ${i === WEEKS - 1 ? "bg-grass" : "bg-bar"} ${at === i ? "opacity-80" : ""}`} style={{ height: `${(w.sent / most) * 118}px` }} />
                </div>
              ))}
            </div>
            <p className="flex justify-between pt-2 text-sm text-ink-2">
              <span>{at === null ? short(weeks[0]!.start) : label(at)}</span>
              {at === null && <span>This week</span>}
            </p>
          </div>
        </>
      )}
    </Card>
  );
}

// ---- Nori ------------------------------------------------------------------------------------------------------------------------

const hour = (time: string) => {
  const [h = 0, m = 0] = time.split(":").map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
};

function NoriCard() {
  const settings = usePolling("nori-settings", api.noriSettings, 60_000);
  const schedule = usePolling("nori-schedule", api.noriSchedule, 300_000);
  const status = usePolling("agent-status", api.agentStatus, 60_000);
  const [chatting, setChatting] = useState(false);
  const { unverified } = useDesk();
  const say = useToast();
  const s = settings.data?.settings;
  const plan = schedule.data?.schedule;
  async function pause(paused: boolean): Promise<void> {
    const r = await api.saveNoriSettings({ paused });
    if (!r.ok) return say(r.error, { tone: "error" });
    await Promise.all([settings.refresh(), schedule.refresh()]);
    say(paused ? "Nori is paused. It only gets ready what you ask for." : "Nori is on again.", { action: { label: "Undo", run: () => pause(!paused) } });
  }
  const next = plan?.enabled && !s?.paused && !unverified && plan.nextRunOn ? new Date(`${plan.nextRunOn}T12:00`) : null;
  const today = next && next.toDateString() === new Date().toDateString();
  const { usedToday = 0, dailyCap = 0 } = status.data ?? {};
  return (
    <Card className="order-5" title={!s ? "Nori" : s.paused ? "Nori is paused" : "Nori is on"} id="nori-card" action={<Link href="/settings/nori" className="link text-sm">Settings</Link>}>
      {!s && !settings.error ? (
        <Skeleton className="h-[96px] w-full" />
      ) : !s ? (
        <Retry what="this" refresh={settings.refresh} />
      ) : (
        <>
          <p className="text-sm text-ink-2">
            {s.paused ? "It only gets ready what you ask for." : next ? `Gets new jobs ready ${today ? "today" : `on ${next.toLocaleDateString("en-US", { weekday: "long" })}`}, from ${hour(plan!.time)}.` : unverified ? "It looks for jobs that fit you, all day. It can get them ready by itself after you confirm your email." : "It looks for jobs that fit you, all day."}
          </p>
          <div className="mt-4 flex items-end justify-between gap-5">
            <div className="min-w-0 flex-1">
              {status.data && (
                <>
                  <p className="text-sm text-ink tabular-nums">
                    {usedToday} of {dailyCap} jobs today
                  </p>
                  <div aria-hidden="true" className="mt-2 mb-1.5 h-2 overflow-hidden rounded-full bg-soft-2">
                    <div className="h-full rounded-full bg-grass" style={{ width: `${dailyCap ? Math.min(100, (usedToday / dailyCap) * 100) : 0}%` }} />
                  </div>
                </>
              )}
            </div>
            <Button onClick={() => pause(!s.paused)} busyText={s.paused ? "Starting…" : "Pausing…"} className="min-w-23 flex-none">
              {s.paused ? "Turn on" : "Pause"}
            </Button>
          </div>
          <button type="button" aria-haspopup="dialog" onClick={() => setChatting(true)} className="link mt-4 text-sm">
            Ask Nori to change something
          </button>
        </>
      )}
      {chatting && <NoriChat onClose={() => setChatting(false)} onChanged={() => void Promise.all([settings.refresh(), schedule.refresh(), status.refresh()])} />}
    </Card>
  );
}
