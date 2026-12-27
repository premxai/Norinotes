import type { Application, Job, Outcomes } from "./api";
import { isCancelled, isSent, rejectedSubmission } from "./app-state";
import { lineOf, type Sending } from "./sending";
import { count, daysSince, on } from "./words";

/*
 * Where an application is, in the words every page uses: the Tracker's four columns, the line on its card, and the one
 * thing to do about it. The Dashboard's "Needs you", the Tracker, the application's page and the badge all read this.
 */

export type Column = "ready" | "waiting" | "talks" | "closed";
export const COLUMNS: { id: Column; label: string; empty: string }[] = [
  { id: "ready", label: "Getting ready", empty: "When you press Apply on a job, it starts here." },
  { id: "waiting", label: "Waiting to hear", empty: "Jobs you have sent wait here." },
  { id: "talks", label: "Replies and interviews", empty: "Good news shows up here." },
  { id: "closed", label: "Closed", empty: "Nothing is closed." },
];

export type Step =
  /** Nori is working; nothing to do. */
  | "working"
  /** Nori has its form open in a tab, and something there is theirs. */
  | "tab"
  /** Nori stopped sending to its job site until they say so. */
  | "resume"
  | "questions" | "check" | "send" | "unsure" | "code" | "refused" | "help" | "failed"
  | "cancelled" | "sent" | "quiet" | "reply" | "interview" | "offer" | "no" | "silent";

export type Stage = {
  step: Step;
  column: Column;
  line: string;
  /** The words on its one button. It opens the application, or for "send" hands it to Chrome (`SendButton`). */
  action: string | null;
  /** It waits for the person. */
  needs: boolean;
};

const WEEK = 7;
/** After this many days without a word, a follow-up is fair. */
export const QUIET_AFTER = 10;

const stage = (step: Step, column: Column, line: string, action: string | null = null, needs = false): Stage => ({ step, column, line, action, needs });

export function stageOf(a: Application, job: Pick<Job, "atsType">, outcomes?: Outcomes, now = Date.now()): Stage {
  if (isSent(a)) {
    const sent = a.submittedAt ?? outcomes?.submittedAt ?? null;
    switch (outcomes?.state) {
      case "offer": return stage("offer", "talks", "They made an offer", "See it");
      case "interview": return stage("interview", "talks", "They want to meet you", "See it");
      case "reply": return stage("reply", "talks", "They wrote back", "See it");
      case "rejection": return stage("no", "closed", "Not this time");
      case "no_response": return stage("silent", "closed", "They did not reply");
    }
    const days = sent ? daysSince(sent, now) : 0;
    if (days >= QUIET_AFTER) return stage("quiet", "waiting", `No reply in ${days} days`);
    return stage("sent", "waiting", sent ? `Sent ${on(sent, now)}` : "Sent");
  }
  const receipt = a.receipt;
  switch (a.status) {
    case "queued":
    case "preparing": return stage("working", "ready", "Nori is getting it ready");
    // Nothing is sent from Nori's side today; these two remain for applications a server send once started.
    case "applying": return stage("working", "ready", "Nori is filling in the form");
    case "awaiting_code": return stage("code", "ready", "They emailed you a code", "Enter it", true);
    case "prepared": return (a.sendsOnItsOwn ?? !!a.approvedAt) ? stage("working", "ready", "Next in line") : stage("check", "ready", "Ready for you to check", "Check it", true);
    case "ready_to_finish":
      if (receipt?.codeMissing) return stage("code", "ready", "They emailed you a code", "See it", true);
      if (typeof receipt?.chromeClickedAt === "string") {
        // Just pressed: their page is still answering, and their code may be on its way.
        const fresh = now - Date.parse(receipt.chromeClickedAt) < 15 * 60_000;
        return stage("unsure", "ready", fresh ? "Waiting for their site" : "Did it go through?", fresh ? "See it" : "Tell Nori", true);
      }
      return stage("send", "ready", "Ready to send", "Send from my Chrome", true);
    case "needs_user":
      if (a.pendingQuestions.length) return stage("questions", "ready", `${count(a.pendingQuestions.length, "question")} for you`, "Answer", true);
      if (rejectedSubmission(a, job)) return stage("refused", "ready", "Their site said no", "See why", true);
      if (receipt?.codeMissing) return stage("code", "ready", "They emailed you a code", "See it", true);
      if (receipt?.submitClicked === true) return stage("unsure", "ready", "Did it go through?", "Tell Nori", true);
      return stage("help", "ready", "Finish it on their site", "Finish it", true);
    case "failed":
      if (isCancelled(a)) return stage("cancelled", "closed", "You cancelled it");
      // A fresh failure waits for a decision; an old one is history.
      return daysSince(a.updatedAt, now) <= WEEK ? stage("failed", "ready", "This did not work", "See why", true) : stage("failed", "closed", "This did not work");
    default: return stage("sent", "waiting", "Sent");
  }
}

/** The same, for one that Nori may be sending right now. */
export function stageNow(a: Application, job: Pick<Job, "atsType">, sending: Sending | null, outcomes?: Outcomes): Stage {
  const line = isSent(a) ? null : lineOf(sending, a.id);
  if (!line) return stageOf(a, job, outcomes);
  if (line.resume) return stage("resume", "ready", line.title, "Send there again", true);
  return line.needs ? stage("tab", "ready", line.title, "Open the form", true) : stage("working", "ready", line.title);
}

/** The button is SendButton's: it is about Chrome or the line, not about opening the application. */
export const isForChrome = (s: Pick<Stage, "step"> | null | undefined) => !!s && ["send", "tab", "resume"].includes(s.step);

/** An offer comes before other news. */
export const offersFirst = <T extends { kind: string }>(mail: T[]) => [...mail].sort((a, b) => Number(b.kind === "offer") - Number(a.kind === "offer"));

/** What waits longest or ends soonest comes first: a code runs out in minutes, an unclear send blocks a second try. */
const URGENT: Step[] = ["code", "tab", "resume", "unsure", "questions", "refused", "help", "check", "send", "failed"];
export const byUrgency = (a: Stage, b: Stage) => URGENT.indexOf(a.step) - URGENT.indexOf(b.step);
