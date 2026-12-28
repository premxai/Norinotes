"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api, type ApplicationDetail, type ReviewAnswer } from "@/lib/api";
import { CANCELLABLE, isCancelled, isMoving, isSent } from "@/lib/app-state";
import { noriReact } from "@/lib/auth-flow";
import { useDesk } from "@/lib/desk";
import { FROM_PEOPLE } from "@/lib/mail-read";
import { corrections, emptied, type Edits } from "@/lib/review-answers";
import { lineOf, sendsItself } from "@/lib/sending";
import { stageNow } from "@/lib/stage";
import { usePolling } from "@/lib/use-polling";
import { ExternalLinkIcon, MailIcon } from "../Icons";
import { useJobActions } from "../jobs/actions";
import { JobPanel } from "../jobs/JobPanel";
import { ChromeButton, TabButton, usePlace } from "../send/ChromeSend";
import { FollowUp } from "../tracker/outcomes";
import { Mark, Tile } from "../ui/Bits";
import { Button, ButtonLink } from "../ui/Button";
import { Confirm } from "../ui/Over";
import { Card, Page } from "../ui/Page";
import { Empty, ErrorState, Loading, Skeleton } from "../ui/States";
import { useToast } from "../ui/Toast";
import { Answers, Questions } from "./Answers";
import { Box, Moment, type Act } from "./Moment";
import { ResumeCard } from "./Resume";
import { Story } from "./Story";

/** Every 2 s while Nori works on it, 5 s while the employer's page is answering, 30 s once it waits for the person. */
const pace = (d: ApplicationDetail | null) => (!d || isMoving(d.application) ? 2000 : typeof d.application.receipt?.chromeClickedAt === "string" && !isSent(d.application) ? 5000 : 30_000);

/** What they changed but have not sent yet, kept in this tab so a refresh does not lose it. */
function useEdits(id: string) {
  const key = `norinote-edits:${id}`;
  const [edits, set] = useState<Edits>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(key) ?? "{}") as Edits;
    } catch {
      return {};
    }
  });
  const change = (next: Edits) => {
    set(next);
    try {
      if (Object.keys(next).length) sessionStorage.setItem(key, JSON.stringify(next));
      else sessionStorage.removeItem(key);
    } catch {
      // Storage is blocked: the changes last as long as the page.
    }
  };
  return [edits, change] as const;
}

const BACK = { href: "/applications", label: "Applications" };
/** Two parts of the width for what to do and read, one for the resume. */
const COLUMNS = "grid grid-cols-1 items-start gap-(--gap) laptop:grid-cols-[minmax(0,21fr)_minmax(0,10fr)]";

export function ApplicationPage({ id }: { id: string }) {
  const desk = useDesk();
  const poll = usePolling(`app:${id}`, () => api.application(id), pace);
  const row = desk.applications.data?.find((r) => r.application.id === id);
  const detail = poll.data;
  if (!detail) {
    if (poll.status === 404 || poll.status === 400)
      return (
        <Page title="Application" back={BACK}>
          <Empty nori="search" title="This application is not here" action={<ButtonLink look="main" href="/applications">See your applications</ButtonLink>}>
            The link may be old, or it belongs to another account.
          </Empty>
        </Page>
      );
    return (
      <Page title={row?.job.title ?? (poll.error ? "Application" : <Skeleton className="h-6 w-64" />)} titleNote={row && [row.job.companyName, row.job.location].filter(Boolean).join(", ")} back={BACK} tile={row && <Tile name={row.job.companyName} url={row.job.companyLogoUrl} />}>
        {poll.error ? (
          <ErrorState what="this application" error={poll.error} retry={poll.refresh} />
        ) : (
          <div className={COLUMNS}>
            <Loading what="the application" />
            {[8, 6].map((n) => (
              <Card key={n}>
                <Skeleton className="mb-6 h-6 w-48" />
                {Array.from({ length: n }, (_, i) => (
                  <Skeleton key={i} className={`mb-4 h-4 ${i % 2 ? "w-3/4" : "w-1/2"}`} />
                ))}
              </Card>
            ))}
          </div>
        )}
      </Page>
    );
  }
  return <Open key={id} detail={detail} refresh={async () => void (await Promise.all([poll.refresh(), desk.applications.refresh()]))} />;
}

/** The answers it holds: the prepared form's, or what was filled in when there is no form to show. */
function answersOf({ application: a }: ApplicationDetail): ReviewAnswer[] {
  if (a.review?.length) return a.review;
  return (a.receipt?.sections ?? []).flatMap((s) => s.fields).filter((f) => f.value).map((f, i) => ({ id: `f${i}`, text: f.label, value: f.value, type: "text", options: [], required: false }));
}

function Open({ detail, refresh }: { detail: ApplicationDetail; refresh: () => Promise<void> }) {
  const { application: a, job, resume } = detail;
  const desk = useDesk();
  const { outcomes: all, me, unverified, sending } = desk;
  const outcomes = all.get(a.id);
  const place = usePlace();
  const say = useToast();
  const actions = useJobActions();
  const quiet = usePolling("followups", api.followups, 600_000);
  const [edits, setEdits] = useEdits(a.id);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [told, setTold] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [saving, setSaving] = useState(false);

  const stage = stageNow(a, job, sending.data, outcomes);
  // Nori sends this one by itself: then the page says where that is, and offers no second way to send it.
  const itself = sendsItself(sending.data, job);
  const item = sending.data?.items.find((i) => i.applicationId === a.id);
  const line = isSent(a) ? null : lineOf(sending.data, a.id);
  const step = stage.step;
  const sent = isSent(a);
  const questions = answersOf(detail);
  const checking = step === "check";
  const gaps = checking ? emptied(questions, edits).map((q) => q.id) : [];

  // It moved on in its tab: this page looks again too.
  const at = item?.state;
  const look = useRef(refresh);
  useEffect(() => {
    look.current = refresh;
  });
  useEffect(() => {
    if (at) void look.current();
  }, [at]);

  // Nori plays each new state once. A cancelled one was their choice: no reaction.
  const played = useRef<string | null>(null);
  useEffect(() => {
    if (played.current === a.status) return;
    const first = played.current === null;
    played.current = a.status;
    if (first || isCancelled(a)) return;
    void noriReact({ event: ({ submitted: "submitted", failed: "failed", prepared: "prepared", needs_user: "needs-user", ready_to_finish: "needs-user", awaiting_code: "awaiting-code" } as Record<string, string>)[a.status] ?? "preparing" });
  }, [a]);

  // One press at a time, whichever button it was.
  const acting = useRef(false);
  const act: Act = async (fn, done) => {
    if (acting.current) return false;
    acting.current = true;
    setError(null);
    const r = await fn().finally(() => void (acting.current = false));
    if (r.ok) {
      if (done) say(done);
    } else setError([r.error ?? "That did not work. Try again.", r.detail].filter(Boolean).join(" "));
    await Promise.all([refresh(), sending.refresh()]);
    return r.ok;
  };

  /** Checks nothing required is empty, then saves their answers. The form opens in Chrome only after this said yes. */
  async function approve() {
    setTried(true);
    if (gaps.length) {
      setTimeout(() => (document.getElementById(`answer-${gaps[0]}`) ?? document.getElementById(`row-${gaps[0]}`))?.focus(), 0);
      setError(gaps.length === 1 ? "One answer is still empty." : `${gaps.length} answers are still empty.`);
      return false;
    }
    const ok = await act(() => api.approve(a.id, corrections(questions, edits)));
    if (ok) setEdits({});
    return ok;
  }

  /** The same for a form they send themselves. Sending may have been turned on elsewhere meanwhile: then it is Nori's now, and no form opens. */
  async function approveByHand() {
    if (!(await approve())) return false;
    const now = await api.sending();
    if (!now.ok || !sendsItself(now.data, job)) return true;
    setTold("Nori sends this one for you.");
    return false;
  }

  // ---- the bar at the foot: one main button, always in the same place
  const chrome = ["check", "send", "refused", "help"].includes(step);
  // Until it is known whether Nori sends this one, no button that says otherwise.
  const unknown = !sending.data && !sending.error;
  const formId = `questions-${a.id}`;
  /** With the last answers in, Nori sends it without asking again. */
  const goes = itself && !!a.approvedAt;
  let main = null;
  if (line?.resume)
    main = (
      <Button look="main" onClick={() => act(() => api.saveSending({ resume: job.atsType ?? "" }))} busyText="Starting…" className="max-tablet:flex-1">
        Send there again
      </Button>
    );
  else if (line) main = line.needs && place === "chrome" ? <TabButton id={a.id} onSay={setTold} className="max-tablet:flex-1" /> : null;
  else if (step === "questions")
    main = (
      <Button look="main" type="submit" form={formId} busy={saving} busyText="Saving…" className="max-tablet:flex-1">
        {goes ? "Send it" : "Save my answers"}
      </Button>
    );
  else if (itself && (checking || step === "send"))
    main = (
      <Button look="main" disabled={checking && unverified} onClick={() => (checking ? approve() : act(() => api.startSending([a.id])))} busyText="Sending…" className="max-tablet:flex-1">
        Send
      </Button>
    );
  else if (chrome && place === "chrome")
    main = (
      <ChromeButton id={a.id} busy={unknown} before={checking ? approveByHand : undefined} onNews={() => void refresh()} onSay={setTold} disabled={checking && unverified} className="max-tablet:flex-1">
        Send from my Chrome
      </ChromeButton>
    );
  else if (checking)
    main = (
      <Button look="main" disabled={unverified} onClick={async () => (await approve()) && say("Saved. Send it from Chrome on your computer.")} busyText="Saving…" className="max-tablet:flex-1">
        Looks good
      </Button>
    );
  // Refused after a press: it leaves the board, and stays marked as pressed.
  const clears = step === "refused" && !!item?.canClear;
  const canCancel = line ? !!item?.canCancel : clears || (CANCELLABLE.includes(a.status) && step !== "unsure" && !(step === "refused" && a.receipt?.submitClicked === true));
  const under = line
    ? line.resume ? "It waits in line until then." : line.needs ? "Its form is open in a tab of your Chrome." : "You can leave this page."
    : checking
    ? unverified
      ? `Confirm your email first. The link went to ${me.data?.user.email ?? "your email"}.`
      : itself
        ? "Nori fills in the form in your Chrome and sends it."
      : place === "chrome"
        ? "It opens in a new tab. Nothing is sent until you press Submit there."
        : "Check it here, then send it from Chrome on your computer."
    : itself && step === "send"
      ? "Nori fills in the form in your Chrome and sends it."
    : step === "questions"
      ? goes ? "Nori saves your answers, fills in their form and sends it." : "Then you check it before it is sent."
      : step === "working"
        ? "Nothing is sent without you."
        : step === "unsure"
          ? "Nori does not send it again before you say so."
        : "Nothing is sent until you press Submit on their site.";
  // One row at the end of whichever box is on top; on a long one it stays in sight.
  const foot = !sent && (main || canCancel) && (
    <div className="sticky bottom-(--tabs) z-10 -mx-4 mt-4 -mb-4 rounded-b-card bg-surface px-4 pb-4 tablet:-mx-5 tablet:-mb-4.5 tablet:px-5 tablet:pb-4.5">
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5 border-t border-line pt-3.5">
        {main}
        <p role={error ? "alert" : "status"} className={`min-w-0 flex-1 basis-60 text-sm [overflow-wrap:anywhere] max-tablet:order-first max-tablet:basis-full ${error ? "font-medium text-danger" : "text-ink-2"}`}>
          {error ?? told ?? under}
        </p>
        {canCancel && (
          <Button look="plain" onClick={() => setCancelling(true)} className="text-ink-2">
            Cancel<span className="sr-only"> this application</span>
          </Button>
        )}
      </div>
    </div>
  );

  const note = [job.companyName, job.remote && !job.location ? "Remote" : job.location].filter(Boolean).join(", ");
  const mine = sent ? null : foot;
  const left =
    step === "questions" ? (
      <Questions
        id={formId}
        foot={mine}
        questions={a.pendingQuestions}
        onSave={(answers) => {
          setSaving(true);
          void act(() => api.answer(a.id, answers), "Saved. Nori will not ask these again.").finally(() => setSaving(false));
        }}
      />
    ) : questions.length ? (
      <Answers
        questions={questions}
        edits={edits}
        bad={tried ? gaps : []}
        title={sent ? "What you sent" : step === "help" || step === "send" || step === "refused" ? "Your answers" : undefined}
        copies={step === "help"}
        foot={checking && !line ? mine : null}
        onEdit={checking ? (q, value) => {
          const { [q]: _old, ...rest } = edits;
          void _old;
          setEdits(value === null ? rest : { ...rest, [q]: value });
          setError(null);
        } : null}
      />
    ) : checking ? (
      <Card title="Their questions" id="answers">
        <p className="text-md text-ink-2">Nori could not read this form ahead of time. When it opens in your Chrome, Nori fills in what it knows and puts an orange outline around the rest.</p>
        {!line && mine}
      </Card>
    ) : null;
  // Under the questions they still have to answer: what Nori already has.
  const has = questions.filter((q) => !a.pendingQuestions.some((p) => p.id === q.id));
  const known = step === "questions" && has.length > 0 ? <Answers questions={has} edits={edits} bad={[]} onEdit={null} /> : null;
  const right = step === "working" && !resume ? null : (
    <ResumeCard id={a.id} resume={resume} company={job.companyName} post={job.descriptionText ?? ""} working={step === "working"} sent={sent} refresh={refresh} canMake={!sent && !item?.tab && !["working", "code", "unsure", "cancelled"].includes(step)} />
  );
  const draft = quiet.data?.followUps.find((f) => f.applicationId === a.id);
  const letter = stage.column === "talks" ? (desk.inbox.data ?? []).filter((m) => m.applicationId === a.id && FROM_PEOPLE.includes(m.kind)).sort((x, y) => y.receivedAt.localeCompare(x.receivedAt))[0] : undefined;
  return (
    <Page
      title={job.title}
      titleNote={note}
      back={BACK}
      tile={<Tile name={job.companyName} url={job.companyLogoUrl} />}
      actions={
        <Button aria-haspopup="dialog" onClick={() => setReading(true)}>
          <ExternalLinkIcon size={16} className="text-ink-2" />
          See the job
        </Button>
      }
    >
      <div className={right || sent ? COLUMNS : "contents"}>
        <div className="flex min-w-0 flex-col gap-(--gap)">
          {job.closedAt && !sent && !["cancelled", "failed"].includes(step) && <p className="rounded-row bg-gold-tint px-4 py-2.5 text-md text-ink">This job has closed. Their site may not take it any more.</p>}
          {line ? (
            <Box title={line.title} foot={mine}>
              <p role="status" className="[overflow-wrap:anywhere]">{line.text}</p>
            </Box>
          ) : (
            !sent && <Moment detail={detail} stage={stage} act={act} place={place} foot={mine} />
          )}
          {error && !foot && (
            <p role="alert" className="text-sm font-medium text-danger">
              {error}
            </p>
          )}
          {stage.column === "talks" && (
            <Card className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <Mark tone="rose"><MailIcon /></Mark>
              <div className="min-w-0 flex-1 basis-52">
                <h2 className="text-card font-semibold text-ink">{stage.line}</h2>
                {step === "interview" && (
                  <Link href="/insights#stories" className="link text-sm">
                    See stories you can tell them
                  </Link>
                )}
              </div>
              {letter && (
                <ButtonLink look="main" href={`/inbox/${letter.id}`}>
                  Read their message
                </ButtonLink>
              )}
            </Card>
          )}
          {step === "quiet" && draft && <FollowUp key={draft.applicationId} item={draft} />}
          {left}
          {known}
        </div>
        {(sent || right) && (
          <div className="flex min-w-0 flex-col gap-(--gap)">
            {sent && <Story detail={detail} outcomes={outcomes} draft={step === "quiet" ? draft : undefined} />}
            {right}
          </div>
        )}
      </div>
      {reading && <JobPanel id={job.id} item={null} at={-1} total={0} onStep={() => {}} onClose={() => setReading(false)} actions={actions} foot={false} />}
      {cancelling && (
        <Confirm
          title="Cancel this application?"
          yes="Cancel it"
          no="Keep it"
          busyText="Cancelling…"
          onClose={() => setCancelling(false)}
          onYes={async () => {
            await act(() => (clears ? api.clearSending(a.id) : api.cancel(a.id)));
            setCancelling(false);
          }}
        >
          Nori will not send it. You can start it again later.
        </Confirm>
      )}
    </Page>
  );
}
