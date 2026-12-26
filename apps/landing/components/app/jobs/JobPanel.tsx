"use client";

import { useEffect, useState } from "react";
import { api, SKIP_REASON_LABELS, type JobListItem, type JobPreview, type PreviewQuestion, type SkipReason } from "@/lib/api";
import { useDesk } from "@/lib/desk";
import { allPlaces } from "@/lib/places";
import { safeHref } from "@/lib/safe-url";
import { stageNow } from "@/lib/stage";
import { usePolling } from "@/lib/use-polling";
import { ago, count, fullPay, listed, TYPES, WORKPLACES } from "@/lib/words";
import { BookmarkIcon, ChevronDownIcon } from "../Icons";
import { Reason } from "../ui/Bits";
import { Button, ButtonLink } from "../ui/Button";
import { Dialog, SidePanel } from "../ui/Over";
import { ErrorState, Loading, Skeleton } from "../ui/States";
import type { JobActions } from "./actions";

const TEN_MINUTES = 600_000;

/** The open job, over the list it came from. `at` is its place in that list; -1 when it is not on it. */
export function JobPanel({ id, item, at, total, onStep, onClose, actions, foot = true }: { id: string; item: JobListItem | null; at: number; total: number; onStep: (by: 1 | -1) => void; onClose: () => void; actions: JobActions; /** Without its buttons: on the application's own page they are already there. */ foot?: boolean }) {
  const detail = usePolling(`job:${id}`, () => api.jobDetail(id), TEN_MINUTES);
  const { outcomes, sending } = useDesk();
  const [asking, setAsking] = useState(false);
  const job = detail.data?.job ?? item?.job ?? null;
  const text = detail.data?.job.descriptionText?.trim();
  // Listed without its text until somebody opens it: then Nori reads it from the employer's own page.
  const read = usePolling(detail.data && !text ? `job-text:${id}` : null, () => api.jobDescription(id), TEN_MINUTES);
  const settled = useSettled(id);
  const form = usePolling(settled && job && !job.closedAt ? `job-form:${id}` : null, () => api.jobPreview(id), TEN_MINUTES);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector("dialog.box[open]") || (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (e.key === "ArrowRight" && at >= 0 && at < total - 1) onStep(1);
      if (e.key === "ArrowLeft" && at > 0) onStep(-1);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [at, total, onStep]);

  const bar = at >= 0 && total > 1 && (
    <>
      <Button onClick={() => onStep(-1)} disabled={at <= 0} className="px-4">
        Previous
      </Button>
      <Button onClick={() => onStep(1)} disabled={at >= total - 1} className="px-4">
        Next
      </Button>
      <p className="ml-1 text-sm text-ink-2 tabular-nums max-[23rem]:sr-only">
        {at + 1} of {total}
      </p>
    </>
  );
  if (!job)
    return (
      <SidePanel label="Job" onClose={onClose} bar={bar}>
        {detail.error ? (
          detail.status === 404 ? (
            <div className="flex flex-col gap-2">
              <h2 className="font-serif text-panel text-ink">This job is gone</h2>
              <p className="text-md text-ink-2">The employer took it down, or it is more than three weeks old.</p>
            </div>
          ) : (
            <ErrorState what="this job" error={detail.error} retry={detail.refresh} />
          )
        ) : (
          <PanelSkeleton />
        )}
      </SidePanel>
    );

  const row = actions.rowFor(id);
  const application = actions.applicationFor(id);
  const stage = row && stageNow(row.application, row.job, sending.data, outcomes.get(row.application.id));
  const saved = actions.isSaved({ job, saved: item?.saved ?? detail.data?.job.saved });
  const place = allPlaces(item?.locationNames?.length ? item.locationNames : [job.location]) ?? (job.remote ? "Remote (US)" : "Place not listed");
  const posted = ago(job.postedAt ?? job.firstSeenAt);
  const facts = [fullPay(job.pay), job.employmentType && TYPES[job.employmentType], job.workplace && WORKPLACES[job.workplace]].filter(Boolean);
  const link = safeHref(job.applyUrl);
  const match = detail.data?.match ?? item?.match ?? null;
  const reasons = item?.pick?.reasons ?? [];
  const missing = (match?.explanation.missing ?? []).map((m) => m.requirement).filter((r) => r.length <= 60);
  const company = detail.data?.job.company;
  const words = text || read.data?.descriptionText?.trim();
  const summary = detail.data?.job.requirements?.summary;

  return (
    <SidePanel
      label={`${job.title} at ${job.companyName}`}
      onClose={onClose}
      scrollKey={id}
      bar={bar}
      foot={foot &&
        <div className="flex flex-wrap items-center gap-2.5">
          {application ? (
            <>
              <ButtonLink look="main" href={`/applications/${application}`} className="min-w-36 max-tablet:flex-1">
                Open application
              </ButtonLink>
              <p className="text-sm text-ink-2">{stage?.line ?? "Nori is getting it ready"}</p>
            </>
          ) : job.closedAt ? (
            <p className="text-sm font-medium text-ink">This job has closed. It takes no more applications.</p>
          ) : (
            <Button look="main" busy={actions.isApplying(id)} busyText="Starting…" onClick={() => actions.apply(job)} className="min-w-36 max-tablet:flex-1">
              Apply
            </Button>
          )}
          {!application && (
            <>
              <Button aria-pressed={saved} look={saved ? "soft" : "outline"} onClick={() => void actions.save(job, !saved)} className="px-4">
                <BookmarkIcon size={18} filled={saved} className={saved ? "text-grass" : ""} />
                {saved ? "Saved" : "Save"}
              </Button>
              {!job.closedAt && (
                <Button onClick={() => setAsking(true)} className="px-4">
                  Not for me
                </Button>
              )}
            </>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-6">
        <div>
          <h2 className="font-serif text-panel text-ink [overflow-wrap:anywhere]">{job.title}</h2>
          <p className="mt-1.5 text-md text-ink-2 [overflow-wrap:anywhere]">{[job.companyName, place, posted && `Posted ${posted.toLowerCase().startsWith("today") || posted === "Yesterday" ? posted.toLowerCase() : posted}`].filter(Boolean).join(" · ")}</p>
          {facts.length > 0 && <p className="mt-0.5 text-md font-semibold text-ink">{facts.join(" · ")}</p>}
        </div>

        {(reasons.length > 0 || match) && (
          <section aria-label="Why it fits you" className="rounded-card bg-soft px-5 py-4">
            <h3 className="text-md font-semibold text-ink">Why it fits you</h3>
            <ul className="mt-1.5 flex flex-col gap-1.5">
              {(reasons.length ? reasons : (match?.explanation.matched ?? []).slice(0, 4).map((m) => m.requirement)).map((r) => (
                <li key={r}>
                  <Reason>{r}</Reason>
                </li>
              ))}
              {!reasons.length && !match?.explanation.matched.length && <li className="text-sm text-ink-2">Nori has not found much in common yet.</li>}
            </ul>
            {missing.length > 0 && (
              <p className="mt-2.5 text-sm text-ink-2">
                They also ask for {listed(missing.slice(0, 3))}
                {missing.length > 3 ? ` and ${missing.length - 3} more` : ""}. Nori did not find {missing.length === 1 ? "it" : "them"} on your resume.
              </p>
            )}
            {match && match.explanation.matched.length > 0 && reasons.length > 0 && (
              <Fold title="What they ask for that you have">
                <ul className="flex flex-col gap-1.5 text-sm text-ink">
                  {match.explanation.matched.map((m) => (
                    <li key={m.requirement}>
                      {m.requirement}
                      {m.label && m.label !== m.requirement && <span className="text-ink-2"> · from {m.label}</span>}
                    </li>
                  ))}
                </ul>
              </Fold>
            )}
          </section>
        )}

        {!job.closedAt && !application && <Form data={form.data} error={form.error} />}

        <section aria-labelledby="about-job" className="border-t border-line pt-5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <h3 id="about-job" className="text-md font-semibold text-ink">
              About the job
            </h3>
            {link && (
              <a href={link} target="_blank" rel="noopener noreferrer" className="link text-sm">
                See it on their site
              </a>
            )}
          </div>
          <div className="mt-2 text-md text-ink">
            {words ? (
              <p className="leading-[1.65] whitespace-pre-line [overflow-wrap:anywhere]">{words}</p>
            ) : (
              <>
                {summary && <p className="mb-3 leading-[1.65]">{summary}</p>}
                {detail.error ? (
                  <p role="alert" className="text-ink-2">
                    Nori could not load the rest.{" "}
                    <button type="button" className="link" onClick={() => void detail.refresh()}>
                      Try again
                    </button>
                  </p>
                ) : read.data?.state === "gone" ? (
                  <p className="text-ink-2">This job is no longer on the employer&rsquo;s site. It may have closed.</p>
                ) : read.data || read.error ? (
                  <p className="text-ink-2">Nori could not read this one. You can read it on their site.</p>
                ) : (
                  <>
                    <Loading what="the job" />
                    <Lines n={6} />
                  </>
                )}
              </>
            )}
          </div>
        </section>

        {company && (company.about || company.size || safeHref(company.website ?? "")) && (
          <section aria-labelledby="about-company" className="border-t border-line pt-5">
            <h3 id="about-company" className="text-md font-semibold text-ink">
              About {company.name}
            </h3>
            {company.about && <p className="mt-2 text-md leading-[1.65] text-ink">{company.about}</p>}
            <p className="mt-2 flex flex-wrap gap-x-4 text-sm text-ink-2">
              {company.size && <span>{company.size}</span>}
              {safeHref(company.website ?? "") && (
                <a href={safeHref(company.website ?? "")!} target="_blank" rel="noopener noreferrer" className="link">
                  Their website
                </a>
              )}
            </p>
          </section>
        )}
      </div>
      {asking && <NotForMe company={job.companyName} onClose={() => setAsking(false)} onPick={async (reason) => {
        if (await actions.hide(job, reason)) {
          setAsking(false);
          if (at >= 0 && at < total - 1) onStep(1);
          else onClose();
        }
      }} />}
    </SidePanel>
  );
}

/** True once the same job has been open for a moment: stepping through jobs quickly must not fetch every form. */
function useSettled(id: string) {
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setSettled(id), 500);
    return () => clearTimeout(t);
  }, [id]);
  return settled === id;
}

function Fold({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="group mt-1.5">
      <summary className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-input text-sm font-semibold text-ink">
        {title}
        <ChevronDownIcon size={18} className="transition-transform group-open:rotate-180" />
      </summary>
      <div className="pb-1">{children}</div>
    </details>
  );
}

/** What their form will ask, before applying. */
function Form({ data, error }: { data: JobPreview | null; error: string | null }) {
  if (error) return null;
  if (!data)
    return (
      <div aria-hidden="true" className="flex flex-col gap-2 border-t border-line pt-5">
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  if (!data.available)
    return (
      <section aria-label="Their form" className="border-t border-line pt-5">
        <h3 className="text-md font-semibold text-ink">Their form</h3>
        <p className="mt-0.5 text-sm text-ink-2">{data.reason}</p>
      </section>
    );
  const { total, ask, ready } = data.counts;
  const group = (title: string, questions: PreviewQuestion[]) =>
    questions.length > 0 && (
      <div>
        <h4 className="text-sm font-semibold text-ink">{title}</h4>
        <ul className="mt-1.5 flex flex-col divide-y divide-line">
          {questions.map((q) => (
            <li key={q.key} className="py-2 text-sm">
              <p className="text-ink">{q.label}</p>
              {(q.answer || q.source) && <p className="text-ink-2 [overflow-wrap:anywhere]">{q.answer ?? q.source}</p>}
            </li>
          ))}
        </ul>
      </div>
    );
  return (
    <section aria-label="Their form" className="border-t border-line pt-5">
      <h3 className="text-md font-semibold text-ink">Their form has {count(total, "question")}</h3>
      <p className="mt-0.5 text-sm text-ink-2">{ask === 0 ? "Nori can answer all it needs to." : `Nori can answer ${ready}. It will ask you the other ${ask === 1 ? "one" : ask}.`}</p>
      <Fold title="See them">
        <div className="flex flex-col gap-4">
          {group("Nori will ask you", data.questions.filter((q) => q.status === "ask"))}
          {group("Nori can answer", data.questions.filter((q) => q.status === "ready"))}
          {group("Left empty, they are optional", data.questions.filter((q) => q.status === "skip"))}
        </div>
      </Fold>
    </section>
  );
}

/** Hides a job, with a reason if they like: "a company I don't want" also leaves the company out from then on. */
function NotForMe({ company, onPick, onClose }: { company: string; onPick: (reason?: SkipReason) => Promise<void>; onClose: () => void }) {
  return (
    <Dialog title="Not for you?" onClose={onClose}>
      <p className="-mt-3 text-md text-ink-2">Tell Nori why, so it finds better ones.</p>
      <div className="flex flex-col gap-2">
        {(Object.entries(SKIP_REASON_LABELS) as [SkipReason, string][])
          .filter(([key]) => key !== "other")
          .map(([key, label]) => (
            <Button key={key} onClick={() => onPick(key)} busyText="Hiding…" className="justify-start">
              {key === "company" ? `Leave out ${company}` : label}
            </Button>
          ))}
        <Button look="plain" onClick={() => onPick()} busyText="Hiding…">
          Just hide it
        </Button>
      </div>
    </Dialog>
  );
}

const Lines = ({ n }: { n: number }) => (
  <div aria-hidden="true" className="flex flex-col gap-2.5 pt-1">
    {Array.from({ length: n }, (_, i) => (
      <Skeleton key={i} className={`h-4 ${i % 3 === 2 ? "w-3/5" : "w-full"}`} />
    ))}
  </div>
);
const PanelSkeleton = () => (
  <div className="flex flex-col gap-4">
    <Loading what="the job" />
    <Skeleton className="h-9 w-4/5" />
    <Skeleton className="h-4 w-3/5" />
    <Skeleton className="h-32 w-full rounded-card" />
    <Lines n={6} />
  </div>
);
