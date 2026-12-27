"use client";

import { useRouter } from "next/navigation";
import { useSyncExternalStore } from "react";
import { api, type ApplicationRow, type Job, type JobListItem, type SkipReason } from "@/lib/api";
import { extensionFills } from "@/lib/app-state";
import { useDesk } from "@/lib/desk";
import { sendsItself, type Sending } from "@/lib/sending";
import { showDialog } from "../send/dialogs";
import { useToast } from "../ui/Toast";

/*
 * Apply, Save and Not for me, for every place that shows a job (cards, the open job, the Dashboard). What was just pressed
 * is kept here, so all of them change at once, before the lists are fetched again.
 */

type Pressed = { saved: Record<string, boolean>; hidden: ReadonlySet<string>; started: Record<string, string>; busy: ReadonlySet<string> };
let state: Pressed = { saved: {}, hidden: new Set(), started: {}, busy: new Set() };
const first = state;
const subs = new Set<() => void>();
const change = (next: Partial<Pressed>) => {
  state = { ...state, ...next };
  subs.forEach((fn) => fn());
};
const hold = (id: string, on: boolean) => {
  const busy = new Set(state.busy);
  if (on) busy.add(id);
  else busy.delete(id);
  change({ busy });
};

export type JobActions = {
  isSaved: (item: Pick<JobListItem, "job" | "saved">) => boolean;
  isHidden: (jobId: string) => boolean;
  isApplying: (jobId: string) => boolean;
  /** Their application for this job, once it is in the list. */
  rowFor: (jobId: string) => ApplicationRow | undefined;
  /** The application's id, known as soon as Apply is answered. */
  applicationFor: (jobId: string) => string | undefined;
  apply: (job: Job) => Promise<boolean>;
  save: (job: Job, on: boolean) => Promise<void>;
  hide: (job: Job, reason?: SkipReason) => Promise<boolean>;
};

export function useJobActions(): JobActions {
  const pressed = useSyncExternalStore((fn) => {
    subs.add(fn);
    return () => void subs.delete(fn);
  }, () => state, () => first);
  const { applications, sending, unverified } = useDesk();
  const say = useToast();
  const router = useRouter();
  const rowFor = (jobId: string) => applications.data?.find((r) => r.job.id === jobId);
  const failed = (r: { error: string; detail?: string }) => say([r.error, r.detail].filter(Boolean).join(". ").replace("..", "."), { tone: "error" });
  return {
    isSaved: (item) => pressed.saved[item.job.id] ?? !!item.saved,
    isHidden: (id) => pressed.hidden.has(id),
    isApplying: (id) => pressed.busy.has(`apply:${id}`),
    rowFor,
    applicationFor: (id) => rowFor(id)?.application.id ?? pressed.started[id],
    async apply(job) {
      const key = `apply:${job.id}`;
      if (state.busy.has(key) || state.started[job.id]) return false;
      hold(key, true);
      // Not known yet is not off: the press waits for the answer, so nobody is asked twice or sent for unasked.
      const known = sending.data ? { ok: true as const, data: sending.data } : await api.sending();
      if (!known.ok) {
        hold(key, false);
        failed(known);
        return false;
      }
      let now: Sending = known.data;
      // Before the email is confirmed nothing can be sent: then it is only made ready, and the question comes later.
      if (extensionFills(job) && now.mode === "off" && !now.asked && !unverified) {
        const said = await showDialog({ kind: "consent" });
        if (!said) {
          hold(key, false);
          return false;
        }
        now = said;
        void sending.refresh();
      }
      const itself = sendsItself(now, job);
      const r = await (itself ? api.applyAndSend(job.id) : api.apply(job.id));
      hold(key, false);
      if (!r.ok) {
        failed(r);
        return false;
      }
      change({ started: { ...state.started, [job.id]: r.data.id } });
      const open = { action: { label: "Open", run: () => router.push(`/applications/${r.data.id}`) } };
      if (!itself) say("Nori is getting it ready. You check it before it goes out.", open);
      else if (now.mode === "paused" || now.noriPaused) say(`Nori is getting it ready. ${now.noriPaused ? "Nori" : "Sending"} is paused, so it waits until you turn that back on.`, open);
      else if (!now.lastSeenAt) say("Nori is getting it ready. To send it, Nori needs its Chrome extension.", { action: { label: "Add it", run: () => void showDialog({ kind: "extension" }) } });
      else if (!now.connected) say("Nori is getting it ready. It goes out once Nori is open in Chrome on your computer.", open);
      else say("Nori is on it. It makes your resume, fills in the form and sends it.", open);
      void Promise.all([applications.refresh(), sending.refresh()]);
      return true;
    },
    async save(job, on) {
      const key = `save:${job.id}`;
      if (state.busy.has(key)) return;
      hold(key, true);
      change({ saved: { ...state.saved, [job.id]: on } });
      const r = await api.saveJob(job.id, on);
      hold(key, false);
      if (r.ok) return change({ saved: { ...state.saved, [job.id]: r.data.saved } });
      change({ saved: { ...state.saved, [job.id]: !on } });
      failed(r);
    },
    async hide(job, reason) {
      const r = await api.dismiss(job.id, reason);
      if (!r.ok) {
        failed(r);
        return false;
      }
      change({ hidden: new Set(state.hidden).add(job.id) });
      if (r.data.addedToSkipList) say(`Nori will leave out ${job.companyName} from now on.`, { action: { label: "Change this", run: () => router.push("/settings/search") } });
      else say("Hidden. Nori will not show it again.");
      return true;
    },
  };
}
