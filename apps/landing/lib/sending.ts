/*
 * An application that Nori sends by itself (docs/one-click.md), in the words of its page. The API's `/sending` says where it
 * is; this says what that means for the person, and whether they have something to do in the tab that is open.
 */
export type SendingItem = {
  applicationId: string; state: string; reason: string | null; message: string | null; tab: boolean; canCancel: boolean;
  /** Not in the line: Nori does not send it before they press Send. */
  outside?: true;
};
export type Sending = {
  mode: "on" | "paused" | "off"; items: SendingItem[];
  /** They have said once whether Nori sends for them. */
  asked: boolean;
  /** The extension is in touch now, and when it last was. Null: never. */
  connected: boolean; lastSeenAt: string | null;
  /** Job sites Nori stopped sending to after one took it for a program. */
  pausedSystems: { ats: string; since: string | null; message: string | null }[];
};
export type Line = { title: string; text: string; /** It waits for them in its open tab. */ needs: boolean };

const WAITS: Record<string, string> = {
  company: "Another application to this company goes first.",
  tabs_waiting: "Several open tabs are waiting for you. Finish one, and this goes on.",
  daily_limit: "Today's limit is used up. It goes on tomorrow.",
  chrome_closed: "Open Nori in Chrome on your computer, and it goes on.",
  paused: "Nori is paused. It goes on when you turn it back on.",
  system_paused: "Nori paused this job site after it refused one. It goes on when you say so.",
  limit_off: "Sending is switched off at the moment.",
};

/** Nori presses Submit on this one: they turned that on, and it is a site where Nori can. */
export const sendsItself = (sending: Pick<Sending, "mode"> | null, job: { atsType?: string | null }) =>
  !!sending && sending.mode !== "off" && ["greenhouse", "lever", "ashby"].includes(job.atsType ?? "");
/** In line, and nothing opens because no Chrome with the extension is there. */
export const waitsForChrome = (sending: Sending | null) => (sending?.items ?? []).filter((i) => !i.outside && i.state === "waiting" && i.reason === "chrome_closed").length;
/** Something is on its way: look again soon. */
export const isSending = (sending: Sending | null) => !!sending?.items.some((i) => !i.outside && ["preparing", "waiting", "filling", "needs_captcha", "needs_page", "awaiting_code", "sending"].includes(i.state));

/** Null when Nori is not sending it, or when what happened is said elsewhere on the page (sent, refused, unsure, questions). */
export function lineOf(sending: Sending | null, id: string): Line | null {
  const item = sending?.items.find((i) => i.applicationId === id);
  if (!item || item.outside) return null;
  switch (item.state) {
    case "preparing": return { title: "Nori sends this one for you", text: "It is getting your resume and answers ready. Then it fills in the form and sends it.", needs: false };
    case "waiting": return { title: "Nori sends this one for you", text: item.reason === "chrome_closed" && !sending!.lastSeenAt ? "It needs Nori's Chrome extension. Add it to Chrome on your computer, and it goes on." : WAITS[item.reason ?? ""] ?? "It is next in line.", needs: false };
    case "filling": return { title: "Nori is filling in the form", text: "In a tab of your Chrome. It sends the form when nothing is missing, and closes the tab.", needs: false };
    case "needs_captcha": return { title: "Needs your attention", text: "Their site wants to check that you are a person. Do that in the open tab, and Nori goes on.", needs: true };
    case "needs_page": return { title: "Needs your attention", text: `${item.message ?? "Something on the form needs you."} When nothing is missing, Nori sends it.`, needs: true };
    case "sending": return { title: "Nori pressed Submit", text: "Waiting for their site to say thank you.", needs: false };
    case "awaiting_code":
      return item.reason === "no_code"
        ? { title: "Needs your attention", text: "Their site wants a code from an email, and Nori has not received it. Type it in the open tab.", needs: true }
        : { title: "Nori is waiting for a code", text: "Their site emails one, and Nori types it in when it arrives.", needs: false };
    default: return null;
  }
}
