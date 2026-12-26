"use client";

import type { JobListItem } from "@/lib/api";
import { shortPlace } from "@/lib/places";
import { stageNow } from "@/lib/stage";
import { useDesk } from "@/lib/desk";
import { ago, listed, shortPay } from "@/lib/words";
import { BookmarkIcon, CheckIcon, ChevronRightIcon } from "../Icons";
import { SendButton } from "../send/SendButton";
import { Tile } from "../ui/Bits";
import { Button, ButtonLink } from "../ui/Button";
import { Skeleton } from "../ui/States";
import type { JobActions } from "./actions";

export const placeOf = ({ job, locationNames }: Pick<JobListItem, "job" | "locationNames">) =>
  shortPlace(locationNames?.length ? locationNames : job.location) ?? (job.remote ? "Remote (US)" : "Place not listed");

/** Why it is on the list, in words: Nori's own reason for a pick, else what they already have of what it asks for. */
export function reasonOf(item: Pick<JobListItem, "pick" | "match">): string | null {
  if (item.pick) return item.pick.reasons[0] ?? null;
  const have = (item.match?.explanation.matched ?? []).map((m) => m.requirement).filter((r) => r.length <= 28).slice(0, 2);
  return have.length ? `You have ${listed(have)}` : null;
}

/** A job as a card. The whole card opens the job; Save and Apply sit above that. */
export function JobCard({ item, actions, onOpen, heading: Heading = "h2" }: { item: JobListItem; actions: JobActions; onOpen: () => void; heading?: "h2" | "h3" }) {
  const { job } = item;
  const { outcomes, sending } = useDesk();
  const saved = actions.isSaved(item);
  const row = actions.rowFor(job.id);
  const application = actions.applicationFor(job.id);
  const stage = row && stageNow(row.application, row.job, sending.data, outcomes.get(row.application.id));
  const pay = shortPay(job.pay);
  const reason = reasonOf(item);
  const closed = !!job.closedAt;
  return (
    <article className="relative flex min-w-0 flex-col rounded-card border border-line bg-surface p-4.5 transition-colors has-[h2_button:hover,h3_button:hover]:border-line-strong">
      <div className="flex items-start gap-3">
        <Tile name={job.companyName} url={job.companyLogoUrl} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-ink">{job.companyName}</p>
          <p className="text-sm text-ink-2">{closed ? "Closed" : (ago(job.postedAt ?? job.firstSeenAt) ?? "New")}</p>
        </div>
        <button
          type="button"
          aria-pressed={saved}
          aria-label={`Save ${job.title} at ${job.companyName}`}
          title={saved ? "Saved" : "Save"}
          onClick={() => void actions.save(job, !saved)}
          className={`relative z-10 -mt-0.5 -mr-0.5 grid size-11 flex-none place-items-center rounded-input transition-colors ${saved ? "bg-grass-soft text-grass" : "text-ink-2 hover:bg-soft-2 hover:text-ink"}`}
        >
          <BookmarkIcon size={20} filled={saved} />
        </button>
      </div>
      <Heading className="mt-3 text-job font-semibold text-ink">
        <button type="button" aria-haspopup="dialog" data-job={job.id} onClick={onOpen} className="line-clamp-2 text-left [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-card focus-visible:outline-none focus-visible:after:outline-3 focus-visible:after:outline-offset-2 focus-visible:after:outline-ink">
          {job.title}
        </button>
      </Heading>
      <p className="mt-0.5 flex min-w-0 gap-3 text-sm text-ink-2">
        <span className="truncate">{placeOf(item)}</span>
        {pay && <span className="flex-none font-semibold text-ink">{pay}</span>}
      </p>
      <div className="mt-auto pt-3">
        {(stage || application || reason) && (
          <p className="flex min-h-9.5 items-center gap-2 rounded-input bg-soft px-3 py-2 text-sm text-ink tablet:min-h-15">
            {stage || application ? (
              <span className="line-clamp-2 min-w-0 font-medium">{stage?.line ?? "Nori is getting it ready"}</span>
            ) : (
              <>
                <CheckIcon size={18} strokeWidth={2.2} className="flex-none text-grass" />
                <span className="line-clamp-2 min-w-0">{reason}</span>
              </>
            )}
          </p>
        )}
        <div className="mt-3 flex items-center justify-between gap-3">
          <span aria-hidden="true" className="flex min-h-11 items-center gap-1.5 text-sm font-medium text-ink">
            Details
            <ChevronRightIcon size={16} />
          </span>
          {application && (stage?.step === "send" || stage?.step === "tab") ? (
            <SendButton row={row!} className="relative z-10" />
          ) : application ? (
            <ButtonLink href={`/applications/${application}`} className="relative z-10 min-w-23" aria-label={`${stage?.action ?? "See it"}: your application for ${job.title} at ${job.companyName}`}>
              {stage?.action ?? "See it"}
            </ButtonLink>
          ) : (
            !closed && (
              <Button look="main" busy={actions.isApplying(job.id)} busyText="Starting…" onClick={() => actions.apply(job)} aria-label={`Apply to ${job.title} at ${job.companyName}`} className="relative z-10 min-w-23">
                Apply
              </Button>
            )
          )}
        </div>
      </div>
    </article>
  );
}

/** The same size as a card, so nothing moves when the jobs arrive. */
export const JobCardSkeleton = () => (
  <div aria-hidden="true" className="flex h-[242px] flex-col tablet:h-[264px] rounded-card border border-line p-4.5">
    <div className="flex gap-3">
      <Skeleton className="size-10" />
      <div className="flex flex-1 flex-col gap-2 pt-1">
        <Skeleton className="h-3.5 w-2/5" />
        <Skeleton className="h-3.5 w-1/4" />
      </div>
    </div>
    <Skeleton className="mt-5 h-5 w-3/4" />
    <Skeleton className="mt-3 h-3.5 w-1/2" />
    <Skeleton className="mt-auto h-9.5 w-full tablet:h-15" />
    <div className="mt-3 flex justify-between">
      <Skeleton className="mt-3 h-4 w-16" />
      <Skeleton className="h-11 w-23" />
    </div>
  </div>
);

export const JOB_GRID = "grid grid-cols-1 gap-(--gap) tablet:grid-cols-2 desktop:grid-cols-3";
