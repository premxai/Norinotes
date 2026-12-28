"use client";

import Link from "next/link";
import { useState } from "react";
import { SelectField } from "@/components/onboarding/controls";
import { api, type Batch, type JobListItem } from "@/lib/api";
import { useDesk } from "@/lib/desk";
import { sendsItself } from "@/lib/sending";
import { usePolling } from "@/lib/use-polling";
import { count } from "@/lib/words";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Over";
import { Note } from "../ui/States";
import { useToast } from "../ui/Toast";

/* Several Best Picks got ready at once: started on Jobs, and shown there and in Settings while Nori works on them. */

const MOST = 50;
const WAITING: Record<NonNullable<Batch["waitingFor"]>, string> = {
  spacing: "Nori takes a short break between two.",
  daily_limit: "That is all for today. It goes on tomorrow.",
  preparing: "Nori is writing.",
  you: "Some need you.",
  paused: "Nori is paused.",
};
/** Why Nori left a job out (`BatchSkip`, packages/apply/src/batch.ts). */
const WHY: Record<string, string> = {
  not_supported: "Nori does this site one at a time. Press Apply on the job.",
  applied_recently: "You applied at this company in the last 60 days.",
  skipped_company: "You asked Nori to leave this company out.",
  same_company: "Another job at this company is in this group.",
  already_applied: "You already have this one on your Tracker.",
  duplicate_recent: "You applied to the same job not long ago.",
  not_a_fit: "Nori does not think it fits you.",
  not_found: "This job is not open any more.",
};
const doneOf = ({ counts: c }: Batch) => c.total - c.preparing - c.working;

/** What Nori is getting ready now, if anything. */
export function useRunningBatch() {
  const batches = usePolling("nori-batches", api.batches, (d) => (d?.batches.some((b) => b.status === "running") ? 5000 : 120_000));
  return { running: batches.data?.batches.find((b) => b.status === "running") ?? null, refresh: batches.refresh };
}

export function ReadyProgress({ batch, refresh }: { batch: Batch; refresh: () => Promise<unknown> }) {
  const say = useToast();
  const done = doneOf(batch);
  const { total } = batch.counts;
  return (
    <div>
      <p role="status" className="text-md text-ink tabular-nums">
        {done} of {total} done.{batch.waitingFor && <span className="text-ink-2"> {WAITING[batch.waitingFor]}</span>}
      </p>
      <div aria-hidden="true" className="mt-3 h-1.5 overflow-hidden rounded-full bg-soft-2">
        <div className="h-full rounded-full bg-leaf" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
      </div>
      <div className="flex flex-wrap items-center gap-5 pt-5">
        <Button
          busyText="Stopping…"
          onClick={async () => {
            const r = await api.stopBatch(batch.id);
            if (!r.ok) return say(r.error, { tone: "error" });
            await refresh();
            say("Stopped. What is ready stays on Applications.");
          }}
        >
          Stop
        </Button>
        <Link href="/applications" className="link text-sm">
          See them on Applications
        </Link>
      </div>
    </div>
  );
}

/** The main button over the Best Picks. `items` are the ones on the page, best first, that they have not applied to. */
export function GetReady({ items }: { items: JobListItem[] }) {
  const { running, refresh } = useRunningBatch();
  const [open, setOpen] = useState(false);
  // One per company, as Nori does: several at one employer at once looks careless.
  const { sending } = useDesk();
  // Nori also sends: then it is several presses of Apply, for the sites where it can press Submit.
  const sends = !!sending.data && sending.data.mode === "on" && !sending.data.noriPaused;
  const jobs = items.filter((x) => !sends || sendsItself(sending.data, x.job)).filter((x, i, all) => all.findIndex((y) => y.job.companyName === x.job.companyName) === i).slice(0, MOST);
  // Stays while it is open: starting takes the jobs off the list.
  if (!open && !running && jobs.length < 2) return null;
  return (
    <>
      <Button look="main" aria-haspopup="dialog" onClick={() => setOpen(true)} className="tabular-nums max-tablet:w-full">
        {running ? `Getting ready: ${doneOf(running)} of ${running.counts.total}` : sends ? "Apply to several" : "Get several ready"}
      </Button>
      {open && <Several sends={sends} jobs={jobs} running={running} refresh={refresh} onClose={() => setOpen(false)} />}
    </>
  );
}

function Several({ sends, jobs, running, refresh, onClose }: { sends: boolean; jobs: JobListItem[]; running: Batch | null; refresh: () => Promise<unknown>; onClose: () => void }) {
  const status = usePolling("agent-status", api.agentStatus, 60_000);
  const { applications, sending } = useDesk();
  const say = useToast();
  const [many, setMany] = useState("5");
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState<{ name: string; why: string }[]>([]);
  const today = status.data ? Math.max(0, status.data.dailyCap - status.data.usedToday) : null;
  const most = Math.min(jobs.length, today ?? 5);
  const options = [1, 3, 5, 10, 20].filter((n) => n < most).concat(most > 0 ? [most] : []);
  const chosen = options.includes(Number(many)) ? Number(many) : (options.at(-1) ?? 0);
  if (running)
    return (
      <Dialog title="Nori is getting them ready" onClose={onClose}>
        <ReadyProgress batch={running} refresh={refresh} />
        {left.length > 0 && (
          <div className="border-t border-line pt-4 text-sm">
            <p className="font-semibold text-ink">Nori left out {left.length}</p>
            <ul className="flex flex-col gap-1.5 pt-1.5 text-ink-2">
              {left.map((x, i) => (
                <li key={i} className="[overflow-wrap:anywhere]">
                  <span className="text-ink">{x.name}:</span> {x.why}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Dialog>
    );
  return (
    <Dialog title={sends ? "Apply to several" : "Get several ready"} onClose={onClose}>
      {today === 0 ? (
        <p className="text-md text-ink-2">
          Nori has got ready all it can today. You can raise the limit in{" "}
          <Link href="/settings/nori" className="link">
            Settings
          </Link>
          .
        </p>
      ) : !jobs.length ? (
        <p className="text-md text-ink-2">Nori has every job in this list already. They are on Applications.</p>
      ) : (
        <>
          <p className="-mt-2 text-md text-ink-2">{sends ? "Nori takes the first ones in this list, one per company. It fills in each form and sends it, and asks you only what it does not know." : "Nori writes the resume and the answers for the first ones in this list, one per company. You look at each one before it is sent."}</p>
          <SelectField id="ready-many" label="How many" value={String(chosen)} onChange={setMany} options={options.map((n) => ({ value: String(n), label: count(n, "job") }))} />
          {error && <Note tone="error">{error}</Note>}
          <Button
            look="main"
            busyText="Starting…"
            disabled={today === null && !status.error}
            onClick={async () => {
              setError(null);
              if (sends) {
                let begun = 0, problem: string | null = null;
                for (const { job } of jobs.slice(0, chosen)) {
                  const r = await api.applyAndSend(job.id);
                  if (r.ok) begun++;
                  else problem = [r.error, r.detail].filter(Boolean).join(". ").replace("..", ".");
                }
                await Promise.all([applications.refresh(), sending.refresh(), status.refresh()]);
                if (problem) return setError(begun ? `Nori started ${begun}. Then: ${problem}` : problem);
                say(`Nori is on it: ${count(begun, "job")}.`);
                return onClose();
              }
              const r = await api.startBatch(jobs.slice(0, chosen).map((x) => x.job.id));
              if (!r.ok) return setError([r.error, r.detail].filter(Boolean).join(". ").replace("..", "."));
              setLeft(r.data.skipped.map((s) => ({ name: jobs.find((x) => x.job.id === s.jobId)?.job.companyName ?? "One job", why: WHY[s.reason] ?? "Nori could not add it." })));
              await Promise.all([refresh(), applications.refresh(), status.refresh()]);
            }}
          >
            {sends ? `Apply to ${count(chosen, "job")}` : `Get ${chosen === 1 ? "it" : "them"} ready`}
          </Button>
        </>
      )}
    </Dialog>
  );
}
