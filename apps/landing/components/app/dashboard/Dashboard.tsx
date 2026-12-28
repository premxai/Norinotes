"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { AddNori } from "@/components/AddNori";
import { api, type JobListItem, type Profile } from "@/lib/api";
import { useDesk } from "@/lib/desk";
import { inChrome, STORE } from "@/lib/extension";
import { needsOf, type Need } from "@/lib/needs";
import { useScrollMemory } from "@/lib/scroll-memory";
import { waitsForChrome } from "@/lib/sending";
import { useJobFeed } from "@/lib/use-job-feed";
import { usePolling } from "@/lib/use-polling";
import { ago, count, shortPay } from "@/lib/words";
import { AnswersIcon, BriefcaseIcon, CheckIcon, EditIcon, LookedIcon, MailIcon, PlayIcon, PuzzleIcon, QuestionIcon, SendIcon, SparkleIcon } from "../Icons";
import { useJobActions } from "../jobs/actions";
import { fitWords, placeOf } from "../jobs/JobCard";
import { usePlace } from "../send/ChromeSend";
import { showDialog } from "../send/dialogs";
import { SendButton } from "../send/SendButton";
import { Fits, Mark, Tile } from "../ui/Bits";
import { Button, ButtonLink, buttonLook } from "../ui/Button";
import { Card, Page } from "../ui/Page";
import { ErrorState, Loading, Skeleton } from "../ui/States";
import { useToast } from "../ui/Toast";
import { Activity, useActivity } from "./Activity";

/** Rows in "Next up" and "New picks": more than this is a list, and lists have their own page. */
const MOST = 3;

function hello(name: string | undefined) {
  const h = new Date().getHours();
  const part = h < 5 ? "Hello" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  return name ? `${part}, ${name}` : part;
}

export function Dashboard() {
  const { applications, me } = useDesk();
  const feed = useJobFeed("discover", 50);
  const actions = useJobActions();
  const profile = me.data?.profile;
  const name = profile?.firstName?.trim() || profile?.fullName?.trim().split(/\s+/)[0];
  const rows = applications.data;
  const firstDay = rows?.length === 0;
  const picks = feed.data?.filter((x) => !actions.isHidden(x.job.id) && !actions.applicationFor(x.job.id) && !x.applicationStatus) ?? null;
  const skills = picks ? wanted(picks) : feed.error ? [] : null;
  useScrollMemory(!applications.loading);
  return (
    <Page title={firstDay ? (name ? `Welcome, ${name}` : "Welcome") : hello(name)} actions={<ButtonLink look="main" href="/jobs" className="max-tablet:w-full">See your Best Picks</ButtonLink>}>
      <Numbers picks={picks} failed={!!feed.error} firstDay={firstDay} />
      <div className="grid grid-cols-1 gap-(--gap) laptop:grid-cols-3">
        <Activity className="laptop:col-span-2" />
        {firstDay ? <Start /> : <NextUp />}
        <NewPicks feed={feed} picks={picks} actions={actions} className={skills?.length === 0 ? "laptop:col-span-3" : "laptop:col-span-2"} />
        {skills?.length !== 0 && <Skills list={skills} />}
      </div>
    </Page>
  );
}

// ---- the numbers -------------------------------------------------------------------------------------------------------

function Num({ icon, label, value, failed, note, tone = "text-accent" }: { icon: ReactNode; label: string; /** Null while it loads. */ value: number | string | null; failed?: boolean; note?: string | null; tone?: string }) {
  const shown = value ?? (failed ? "Not loaded" : null);
  return (
    <div className="flex min-w-0 flex-col rounded-card border border-line bg-surface px-3.5 py-3 tablet:px-4.5 tablet:py-3.5">
      <dt className="flex gap-[7px] text-sm font-medium text-ink-2 max-tablet:min-h-9">
        <span className={`mt-px ${tone}`}>{icon}</span>
        {label}
      </dt>
      <dd className="mt-0.5">
        <span className={`block font-semibold text-ink tabular-nums ${typeof shown === "string" ? "py-1 text-[1rem] leading-7 tablet:text-[1.125rem]" : "text-[1.75rem] leading-9 tracking-[-0.02em]"}`}>{shown === null ? <Skeleton className="my-1.5 h-6 w-16" /> : typeof shown === "string" ? shown : shown.toLocaleString("en-US")}</span>
        <span className="block min-h-4.5 text-sm text-ink-2">{value === null ? "" : note}</span>
      </dd>
    </div>
  );
}

/** What of the person's own facts is already known, so a form never asks for it: read from the resume at sign-up. */
const known = (p: Profile) => [p.firstName ?? p.fullName, p.lastName ?? p.fullName, p.email, p.phone, p.city, p.state, p.country, p.linkedin, p.github, p.website, p.workAuth.authorizedUS, p.workAuth.needsSponsorship, p.salaryExpectation, p.earliestStartDate ?? p.noticePeriodWeeks, p.willingToRelocate].filter((x) => x !== null && x !== undefined && x !== "").length;

/** Things Nori did, never a score and never a zero: what has not begun says what starts it. */
function Numbers({ picks, failed, firstDay }: { picks: JobListItem[] | null; failed: boolean; firstDay: boolean }) {
  const { me } = useDesk();
  const status = usePolling("picks-status", api.picksStatus, 300_000);
  const summary = usePolling("outcome-summary", api.summary, 120_000);
  const answers = usePolling("answers", api.answers, 300_000);
  const activity = useActivity();
  const sent = summary.data?.overall.applications ?? null;
  const today = activity.data?.days.at(-1)?.sent ?? 0;
  const fresh = picks?.filter((x) => ago(x.job.postedAt ?? x.job.firstSeenAt) === "Today").length ?? 0;
  const saved = answers.data?.length ?? null;
  const facts = me.data ? known(me.data.profile) : null;
  const total = picks?.length ?? null;
  return (
    <dl className="grid grid-cols-2 gap-3 tablet:gap-(--gap) laptop:grid-cols-4">
      <Num icon={<LookedIcon />} label="Jobs Nori checked for you" failed={!!status.error} value={status.data ? status.data.checked || "Looking now" : null} note={status.data?.checked ? "posted in the last 7 days" : ""} />
      <Num icon={<SparkleIcon />} tone="text-gold" label="Jobs that fit you" failed={failed} value={total === null ? null : total || "On their way"} note={!total ? "" : firstDay ? "all new for you" : fresh ? `${fresh} new today` : "from the last 7 days"} />
      <Num icon={<SendIcon />} label="Applications sent" failed={!!summary.error} value={sent === null ? null : sent || "Ready for your first"} note={!sent ? "Nori fills it in with you" : today ? `${today} today` : "since you started"} />
      <Num icon={<AnswersIcon />} tone="text-rose" label="Answers saved" failed={!!answers.error} value={saved ? saved : saved === null ? null : (facts ?? null)} note={saved ? "you never type these again" : saved === null ? "" : "filled in from your resume"} />
    </dl>
  );
}

// ---- what waits for them -----------------------------------------------------------------------------------------------

const Row = ({ mark, title, sub, children }: { mark: ReactNode; title: string; sub?: ReactNode; children?: ReactNode }) => (
  <li className="flex min-h-16 items-center gap-3 py-2.5">
    {mark}
    <div className="min-w-0 flex-1">
      <h3 className="line-clamp-2 text-md font-[550] text-ink [overflow-wrap:anywhere]">{title}</h3>
      {sub && <p className="line-clamp-2 text-sm text-ink-2 [overflow-wrap:anywhere]">{sub}</p>}
    </div>
    {children}
  </li>
);
const MARKS: Record<Need["kind"], ReactNode> = {
  mail: <Mark tone="rose"><MailIcon /></Mark>,
  application: <Mark tone="gold"><QuestionIcon /></Mark>,
  followup: <Mark><EditIcon /></Mark>,
};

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

function NextUp() {
  const { applications, unreadMail, sending } = useDesk();
  const follow = usePolling("followups", api.followups, 600_000);
  const place = usePlace();
  const stuck = useNoChrome();
  const never = useNeverAdded();
  const say = useToast();
  const { data, error, refresh } = applications;
  if (!data)
    return error ? (
      <ErrorState what="your applications" error={error} retry={refresh} />
    ) : (
      <Card title="Next up" id="next-up">
        <Loading what="what is next" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex h-16 items-center gap-3">
            <Skeleton className="size-8" />
            <Skeleton className="h-4 flex-1" />
            <Skeleton className="h-7.5 w-16" />
          </div>
        ))}
      </Card>
    );
  const needs = needsOf(unreadMail, data, sending.data, follow.data?.followUps ?? []);
  const first: ReactNode[] = [];
  if (sending.data?.noriPaused)
    first.push(
      <Row key="paused" mark={<Mark tone="gold"><PlayIcon /></Mark>} title="Nori is paused" sub="It only gets ready what you ask for">
        <Button
          look="act"
          busyText="Starting…"
          onClick={async () => {
            const r = await api.saveNoriSettings({ paused: false });
            say(r.ok ? "Nori is on again." : r.error, r.ok ? undefined : { tone: "error" });
            await sending.refresh();
          }}
        >
          Turn on
        </Button>
      </Row>,
    );
  if (stuck > 0 || never)
    first.push(
      <Row
        key="chrome"
        mark={<Mark tone="gold"><PuzzleIcon /></Mark>}
        title={!stuck ? "Add Nori to Chrome" : `${stuck === 1 ? "One application waits" : `${stuck} applications wait`} for your Chrome`}
        sub={place === "chrome" ? "So Nori can fill in forms here" : "Open Nori in Chrome on your computer"}
      >
        {place === "chrome" && (never ? <AddNori check={sending.refresh} label="Add" className={buttonLook("act")} againClassName={buttonLook("act")} /> : <Button look="act" onClick={() => void showDialog({ kind: "extension" })}>Add</Button>)}
      </Row>,
    );
  const room = MOST - first.length;
  return (
    <Card title="Next up" id="next-up" action={needs.length > room && <Link href="/applications" className="link text-sm">See all {needs.length}</Link>}>
      {!first.length && !needs.length ? (
        <p className="flex items-start gap-2 pt-1 text-md text-ink-2">
          <CheckIcon size={16} strokeWidth={2.4} className="mt-0.5 flex-none text-grass" />
          You are all caught up. What needs you shows up here.
        </p>
      ) : (
        <ul className="-mb-2.5 divide-y divide-line">
          {first}
          {needs.slice(0, room).map((n) => (
            <Row key={n.key} mark={MARKS[n.kind]} title={n.title} sub={n.sub}>
              {n.send ? (
                <SendButton row={n.send} look="act" className="flex-none" short />
              ) : (
                <ButtonLink look="act" href={n.href} className="flex-none" aria-label={`${n.action}: ${n.title}, ${n.sub}`}>
                  {n.action}
                </ButtonLink>
              )}
            </Row>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** The first day: the few things that make Nori work, and how far along they are. */
function Start() {
  const { me, unverified, sending } = useDesk();
  const place = usePlace();
  const say = useToast();
  const never = useNeverAdded();
  const steps = [
    { title: "Read your resume", sub: "", done: true, mark: null, action: null },
    {
      title: "Confirm your email", sub: me.data ? `The link went to ${me.data.user.email}` : "The link is in your inbox", done: !unverified, mark: <Mark><MailIcon /></Mark>,
      action: (
        <Button
          look="act"
          busyText="Sending…"
          onClick={async () => {
            const r = await api.resendVerification();
            say(r.ok ? "Sent. Look in your email." : r.error, r.ok ? undefined : { tone: "error" });
          }}
        >
          Send again
        </Button>
      ),
    },
    ...(STORE && sending.data
      ? [{ title: "Add Nori to Chrome", sub: place === "chrome" ? "So Nori can fill in forms" : "Do this in Chrome on your computer", done: !never, mark: <Mark><PuzzleIcon /></Mark>, action: place === "chrome" && <AddNori check={sending.refresh} label="Add" className={buttonLook("act")} againClassName={buttonLook("act")} /> }]
      : []),
    { title: "Pick your first job", sub: "Press Apply, and Nori does the typing", done: false, mark: <Mark tone="gold"><BriefcaseIcon /></Mark>, action: <ButtonLink look="act" href="/jobs">Open</ButtonLink> },
  ];
  return (
    <Card title="Get set up" id="start" action={<p className="text-sm text-ink-2">{steps.filter((s) => s.done).length} of {steps.length} done</p>}>
      <ol className="-mb-2.5 divide-y divide-line">
        {steps.filter((s) => !s.done).map((s) => (
          <Row key={s.title} mark={s.mark} title={s.title} sub={s.sub}>
            {s.action}
          </Row>
        ))}
      </ol>
    </Card>
  );
}

// ---- jobs --------------------------------------------------------------------------------------------------------------

function NewPicks({ feed, picks, actions, className }: { feed: ReturnType<typeof useJobFeed>; picks: JobListItem[] | null; actions: ReturnType<typeof useJobActions>; className: string }) {
  const status = usePolling("picks-status", api.picksStatus, 300_000);
  const noRole = status.data?.rolesFrom === "none";
  return (
    <Card className={className} title="New picks for you" id="picks" action={!!picks?.length && <Link href="/jobs" className="link text-sm">See all {picks.length}</Link>}>
      {feed.error && !picks ? (
        <p role="alert" className="text-md text-ink-2">
          Nori could not load your jobs. {feed.error}{" "}
          <button type="button" className="link" onClick={() => void feed.refresh()}>
            Try again
          </button>
        </p>
      ) : !picks ? (
        <div>
          <Loading what="your Best Picks" />
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex h-[70px] items-center gap-3">
              <Skeleton className="size-9" />
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-7.5 w-16" />
            </div>
          ))}
        </div>
      ) : !picks.length ? (
        <div className="flex flex-col items-start gap-3 pt-1">
          <p className="text-md text-ink-2">{noRole ? "Tell Nori what you are looking for, and jobs that fit show up here." : "Nori is looking through the day. New ones show up here."}</p>
          {noRole ? <ButtonLink href="/settings/search">Choose your roles</ButtonLink> : <ButtonLink href="/jobs?tab=all">See All Jobs</ButtonLink>}
        </div>
      ) : (
        <ul className="-mb-2.5 divide-y divide-line">
          {picks.slice(0, MOST).map((item) => {
            const { job } = item;
            return (
              <li key={job.id} className="relative flex min-h-[70px] items-center gap-3 py-2.5">
                <Tile name={job.companyName} url={job.companyLogoUrl} />
                <div className="min-w-0 flex-1">
                  <h3 className="text-md font-[550]">
                    <Link href={`/jobs?job=${job.id}`} className="line-clamp-2 text-ink no-underline [overflow-wrap:anywhere] after:absolute after:inset-0 hover:text-accent tablet:line-clamp-1">
                      {job.title}
                    </Link>
                  </h3>
                  <p className="line-clamp-2 text-sm text-ink-2 tablet:line-clamp-1">{[job.companyName, placeOf(item)].join(", ")}</p>
                </div>
                <Fits words={fitWords(item, 2)} className="w-59 flex-none max-desktop:hidden" />
                <p className="w-28 flex-none text-sm text-ink-2 max-tablet:hidden">{shortPay(job.pay)}</p>
                <Button look="act" busy={actions.isApplying(job.id)} busyText="Starting…" onClick={() => actions.apply(job)} aria-label={`Apply to ${job.title} at ${job.companyName}`} className="relative z-10 flex-none">
                  Apply
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

type Wanted = { name: string; jobs: number; of: number };
/** The person's own skills that most of their picks ask for. Fewer than three say little, so then there is no list. */
export function wanted(picks: JobListItem[]): Wanted[] {
  const read = picks.filter((x) => x.match);
  const found = new Map<string, Wanted>();
  for (const { match } of read)
    for (const name of new Set(match!.explanation.matched.map((m) => m.requirement.trim()).filter((r) => r.length <= 24))) {
      const key = name.toLowerCase();
      found.set(key, { name: found.get(key)?.name ?? name, jobs: (found.get(key)?.jobs ?? 0) + 1, of: read.length });
    }
  const list = [...found.values()].filter((s) => s.jobs > 1).sort((a, b) => b.jobs - a.jobs).slice(0, 4);
  return list.length < 3 ? [] : list;
}

function Skills({ list }: { list: Wanted[] | null }) {
  return (
    <Card title="Your skills in demand" id="skills">
      {!list ? (
        <Skeleton className="h-44 w-full" />
      ) : (
        <ul className="flex flex-col gap-5.5 pt-2.5">
          {list.map((s) => (
            <li key={s.name} className="text-sm">
              <p className="flex justify-between gap-3">
                <span className="truncate font-medium text-ink">{s.name}</span>
                <span className="flex-none text-ink-2 tabular-nums">
                  {s.jobs} of your {count(s.of, "job")}
                </span>
              </p>
              <span aria-hidden="true" className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-soft-2">
                <span className="block h-full rounded-full bg-leaf" style={{ width: `${(s.jobs / s.of) * 100}%` }} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
