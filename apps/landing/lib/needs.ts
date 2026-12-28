import type { ApplicationRow, FollowUpItem, InboxMessage, Outcomes } from "./api";
import type { Sending } from "./sending";
import { byUrgency, isForChrome, offersFirst, stageNow, type Stage } from "./stage";
import { count } from "./words";

/* What waits for the person, in one place: the Overview's "Next up" and Applications' "Needs your attention" read this. */

export type Need = {
  key: string;
  kind: "mail" | "application" | "followup";
  title: string;
  sub: string;
  action: string;
  href: string;
  /** Ready, or its open tab needs them: the button is about Chrome (`SendButton`). */
  send?: Pick<ApplicationRow, "application" | "job">;
};

const WROTE = { interview: ["wants to meet you", "Read"], offer: ["made you an offer", "Read"], recruiter_reply: ["wrote back", "Read"] } as const;

export function mailNeed(m: InboxMessage): Need {
  const [what, action] = WROTE[m.kind as keyof typeof WROTE];
  return { key: m.id, kind: "mail", title: `${m.application?.companyName ?? m.fromName ?? m.fromAddress} ${what}`, sub: m.application?.jobTitle ?? m.subject, action, href: `/inbox/${m.id}` };
}

export function applicationNeed({ application, job }: ApplicationRow, s: Stage): Need {
  const at = job.companyName;
  const title = s.step === "questions" ? `${count(application.pendingQuestions.length, "question")} from ${at}` : s.step === "check" ? `Check the one for ${at}` : s.step === "send" ? `Send the one for ${at}` : `${at}: ${s.line.charAt(0).toLowerCase()}${s.line.slice(1)}`;
  return { key: application.id, kind: "application", title, sub: job.title, action: s.step === "send" ? "Send" : (s.action ?? "See it"), href: `/applications/${application.id}`, ...(isForChrome(s) ? { send: { application, job } } : {}) };
}

export const followUpNeed = (f: FollowUpItem): Need => ({ key: `f-${f.applicationId}`, kind: "followup", title: `A follow-up for ${f.companyName}`, sub: "Nori wrote it for you", action: "Open", href: `/applications/${f.applicationId}` });

/** Applications that wait for them, what runs out first at the top. */
export const waitingRows = (rows: ApplicationRow[], sending: Sending | null, outcomes?: Map<string, Outcomes>) =>
  rows.map((row) => ({ row, s: stageNow(row.application, row.job, sending, outcomes?.get(row.application.id)) })).filter(({ s }) => s.needs).sort((a, b) => byUrgency(a.s, b.s));

export const needsOf = (mail: InboxMessage[], rows: ApplicationRow[], sending: Sending | null, followUps: FollowUpItem[]): Need[] => [
  ...offersFirst(mail).map(mailNeed),
  ...waitingRows(rows, sending).map(({ row, s }) => applicationNeed(row, s)),
  ...followUps.map(followUpNeed),
];
