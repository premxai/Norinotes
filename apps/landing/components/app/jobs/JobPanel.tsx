"use client";

import { useEffect, useState } from "react";
import { api, SKIP_REASON_LABELS, type JobListItem, type JobPreview, type PreviewQuestion, type SkipReason } from "@/lib/api";
import { useDesk } from "@/lib/desk";
import { allPlaces } from "@/lib/places";
import { safeHref } from "@/lib/safe-url";
import { sendsItself } from "@/lib/sending";
import { stageNow } from "@/lib/stage";
import { usePolling } from "@/lib/use-polling";
import { ago, count, fullPay, TYPES, WORKPLACES } from "@/lib/words";
import { BookmarkIcon, CheckIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, QuestionIcon } from "../Icons";
import { Tile } from "../ui/Bits";
import { Button, ButtonLink, IconButton } from "../ui/Button";
import { Dialog, SidePanel } from "../ui/Over";
import { ErrorState, Loading, Skeleton } from "../ui/States";
import type { JobActions } from "./actions";
import { AddSkill } from "./AddSkill";

const TEN_MINUTES = 600_000;

/** The open job, over the list it came from. `at` is its place in that list; -1 when it is not on it. */
export function JobPanel({ id, item, at, total, onStep, onClose, actions, foot = true }: { id: string; item: JobListItem | null; at: number; total: number; onStep: (by: 1 | -1) => void; onClose: () => void; actions: JobActions; /** Without its buttons: on the application's own page they are already there. */ foot?: boolean }) {
  const detail = usePolling(`job:${id}`, () => api.jobDetail(id), TEN_MINUTES);
  const { outcomes, sending } = useDesk();
  const [asking, setAsking] = useState(false);
  const [skill, setSkill] = useState<string | null>(null);
  /** By job: next and previous keep this panel. */
  const [addedTo, setAddedTo] = useState<Record<string, string[]>>({});
  const added = addedTo[id] ?? [];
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

  const link = safeHref(job?.applyUrl ?? "");
  const bar = (
    <>
      {at >= 0 && total > 1 && (
        <>
          <IconButton label="The job before" onClick={() => onStep(-1)} disabled={at <= 0}>
            <ChevronLeftIcon size={18} />
          </IconButton>
          <IconButton label="The next job" onClick={() => onStep(1)} disabled={at >= total - 1} className="-ml-2">
            <ChevronRightIcon size={18} />
          </IconButton>
          <p className="text-sm text-ink-2 tabular-nums max-[23rem]:sr-only">
            {at + 1} of {total}
          </p>
        </>
      )}
      {link && (
        <a href={link} target="_blank" rel="noopener noreferrer" className="link ml-auto text-sm">
          See their post
        </a>
      )}
    </>
  );
  if (!job)
    return (
      <SidePanel label="Job" onClose={onClose} bar={bar}>
        {detail.error ? (
          detail.status === 404 ? (
            <div className="flex flex-col gap-2">
              <h2 className="font-semibold text-panel text-ink">This job is gone</h2>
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
  const facts = [["Where", place], ["Pay", fullPay(job.pay) ?? "They do not say"], ["Posted", posted ?? "Lately"], ["Kind", job.employmentType && TYPES[job.employmentType]], ["Where you work", job.workplace && WORKPLACES[job.workplace]]].filter((f): f is [string, string] => !!f[1]);
  const match = detail.data?.match ?? item?.match ?? null;
  const reasons = item?.pick?.reasons ?? [];
  const has = match?.explanation.matched ?? [];
  const missing = (match?.explanation.missing ?? []).map((m) => m.requirement).filter((r) => r.length <= 60 && !added.includes(r)).slice(0, 3);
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
              <ButtonLink look="main" href={`/applications/${application}`} className="max-tablet:flex-1">
                Open application
              </ButtonLink>
              <p className="text-sm text-ink-2">{stage?.line ?? "Nori is getting it ready"}</p>
            </>
          ) : (
            <>
              {!job.closedAt && (
                <Button look="main" busy={actions.isApplying(id)} busyText="Starting…" onClick={() => actions.apply(job)} className="max-tablet:flex-1">
                  Apply
                </Button>
              )}
              <Button aria-pressed={saved} onClick={() => void actions.save(job, !saved)}>
                <BookmarkIcon size={16} filled={saved} className={saved ? "text-accent" : "text-ink-2"} />
                {saved ? "Saved" : "Save"}
              </Button>
              <p className="min-w-0 flex-1 text-sm text-ink-2 max-tablet:order-last max-tablet:basis-full">
                {job.closedAt ? "This job has closed. It takes no more applications." : sendsItself(sending.data, job) ? "Nori fills in their form and sends it. It asks you only what it does not know." : "Nori gets your resume and answers ready. You check them before it goes out."}
              </p>
              {!job.closedAt && (
                <Button look="plain" onClick={() => setAsking(true)} className="text-ink-2">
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
          <p className="flex items-center gap-2.5 text-md font-medium text-ink">
            <Tile name={job.companyName} url={job.companyLogoUrl} />
            <span className="min-w-0 [overflow-wrap:anywhere]">{job.companyName}</span>
          </p>
          <h2 className="mt-3 font-semibold text-panel text-ink [overflow-wrap:anywhere]">{job.title}</h2>
          <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3.5 border-y border-line py-3.5 tablet:grid-cols-3">
            {facts.map(([k, v]) => (
              <div key={k}>
                <dt className="text-sm text-ink-2">{k}</dt>
                <dd className="font-[550] text-ink [overflow-wrap:anywhere]">{v}</dd>
              </div>
            ))}
          </dl>
        </div>

        {(reasons.length > 0 || match) && (
          <section aria-labelledby="why">
            <h3 id="why" className="text-card font-semibold text-ink">
              Why it fits you
            </h3>
            <ul className="mt-1.5 flex flex-col">
              {has.slice(0, 6).map((m) => (
                <Ask key={m.requirement} title={m.requirement} note={m.label && m.label !== m.requirement ? `From ${m.label}` : null} />
              ))}
              {!has.length && reasons.map((x) => <Ask key={x} title={x} />)}
              {added.map((x) => <Ask key={x} title={x} note="You just added it" />)}
              {missing.map((x) => (
                <Ask key={x} open title={x} note="Not on your resume. Have you used it?">
                  <Button look="act" onClick={() => setSkill(x)} aria-label={`Yes, add ${x}`} className="flex-none">
                    Yes, add it
                  </Button>
                </Ask>
              ))}
            </ul>
            {!has.length && !reasons.length && !missing.length && !added.length && <p className="mt-1.5 text-sm text-ink-2">Nori has not found much in common yet.</p>}
          </section>
        )}

        {!job.closedAt && !application && <Form data={form.data} error={form.error} />}

        <section aria-labelledby="about-job">
          <h3 id="about-job" className="text-card font-semibold text-ink">
            About the job
          </h3>
          <div className="mt-2 text-md text-ink">
            {words ? (
              <p className="leading-[1.6] whitespace-pre-line [overflow-wrap:anywhere]">{words}</p>
            ) : (
              <>
                {summary && <p className="mb-3 leading-[1.6]">{summary}</p>}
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
          <section aria-labelledby="about-company">
            <h3 id="about-company" className="text-card font-semibold text-ink">
              About {company.name}
            </h3>
            {company.about && <p className="mt-2 text-md leading-[1.6] text-ink">{company.about}</p>}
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
      {skill && (
        <AddSkill
          skill={skill}
          onClose={() => setSkill(null)}
          onAdded={() => {
            setAddedTo({ ...addedTo, [id]: [...added, skill] });
            setSkill(null);
          }}
        />
      )}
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

/** One thing they ask for: a green tick when it is on the resume, a question when it is not. */
const Ask = ({ title, note, open = false, children }: { title: string; note?: string | null; open?: boolean; children?: React.ReactNode }) => (
  <li className="flex items-start gap-[11px] py-2">
    {open ? <QuestionIcon size={16} strokeWidth={2.2} className="mt-0.5 flex-none text-gold" /> : <CheckIcon size={16} strokeWidth={2.4} className="mt-0.5 flex-none text-grass" />}
    <div className="min-w-0 flex-1">
      <p className="font-[550] text-ink [overflow-wrap:anywhere]">{title}</p>
      {note && <p className="text-sm text-ink-2 [overflow-wrap:anywhere]">{note}</p>}
    </div>
    {children}
  </li>
);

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
      <div aria-hidden="true" className="flex flex-col gap-2">
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  if (!data.available)
    return (
      <section aria-label="Their form">
        <h3 className="text-card font-semibold text-ink">Their form</h3>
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
    <section aria-label="Their form">
      <h3 className="text-card font-semibold text-ink">Their form has {count(total, "question")}</h3>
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
      <p className="-mt-2 text-md text-ink-2">Tell Nori why, so it finds better ones.</p>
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
    <Skeleton className="h-28 w-full rounded-card" />
    <Lines n={6} />
  </div>
);
