"use client";

import type { JobListItem } from "@/lib/api";
import { shortPlace } from "@/lib/places";
import { isForChrome, stageNow } from "@/lib/stage";
import { useDesk } from "@/lib/desk";
import { ago, listed, shortPay } from "@/lib/words";
import { BookmarkIcon } from "../Icons";
import { SendButton } from "../send/SendButton";
import { Fits, Reason, Tile } from "../ui/Bits";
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

/** What they already have of what it asks for, short enough for a chip. */
export const fitWords = ({ match }: Pick<JobListItem, "match">, most: number) =>
  [...new Set((match?.explanation.matched ?? []).map((m) => m.requirement.trim()).filter((r) => r && r.length <= 24))].slice(0, most);

/** A job as a card. The whole card opens the job; Save and Apply sit above that. */
export function JobCard({ item, actions, onOpen }: { item: JobListItem; actions: JobActions; onOpen: () => void }) {
  const { job } = item;
  const { outcomes, sending } = useDesk();
  const saved = actions.isSaved(item);
  const row = actions.rowFor(job.id);
  const application = actions.applicationFor(job.id);
  const stage = row && stageNow(row.application, row.job, sending.data, outcomes.get(row.application.id));
  const pay = shortPay(job.pay);
  const fits = fitWords(item, 3);
  const reason = fits.length ? null : reasonOf(item);
  const age = ago(job.postedAt ?? job.firstSeenAt);
  const fresh = !age || age === "Today";
  const closed = !!job.closedAt;
  return (
    <article className="relative flex min-h-49.5 min-w-0 flex-col rounded-card border border-line bg-surface px-4.5 pt-3.5 pb-3.5 transition-colors has-[h2_button:hover]:border-leaf">
      <div className="flex items-center gap-2.5">
        <Tile name={job.companyName} url={job.companyLogoUrl} />
        <p className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{job.companyName}</p>
        <button
          type="button"
          aria-pressed={saved}
          aria-label={`Save ${job.title} at ${job.companyName}`}
          title={saved ? "Saved" : "Save"}
          onClick={() => void actions.save(job, !saved)}
          className={`relative z-10 -mr-2.5 grid size-9 flex-none place-items-center rounded-input transition-colors after:absolute after:-inset-1 ${saved ? "text-accent" : "text-ink-2 hover:bg-soft-2 hover:text-ink"}`}
        >
          <BookmarkIcon size={16} filled={saved} />
        </button>
      </div>
      <h2 className="mt-2 text-job font-semibold text-ink">
        <button type="button" aria-haspopup="dialog" data-job={job.id} onClick={onOpen} className="line-clamp-2 text-left [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-card focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-grass">
          {job.title}
        </button>
      </h2>
      <p className="mt-0.5 text-sm text-ink-2">{[placeOf(item), pay].filter(Boolean).join(" · ")}</p>
      {fits.length > 0 ? <Fits words={fits} className="mt-3" /> : reason && <Reason clamp className="mt-3">{reason}</Reason>}
      <div className="mt-auto flex items-center justify-between gap-3 pt-4">
        {application ? (
          <p className="line-clamp-2 min-w-0 text-sm font-medium text-ink">{stage?.line ?? "Nori is getting it ready"}</p>
        ) : (
          <p className={`text-sm ${closed || !fresh ? "text-ink-2" : "font-semibold text-gold"}`}>{closed ? "Closed" : fresh ? "New today" : age}</p>
        )}
        {application && isForChrome(stage) ? (
          <SendButton row={row!} look="act" className="relative z-10 flex-none" />
        ) : application ? (
          <ButtonLink look="act" href={`/applications/${application}`} className="relative z-10 flex-none" aria-label={`${stage?.action ?? "See it"}: your application for ${job.title} at ${job.companyName}`}>
            {stage?.action ?? "See it"}
          </ButtonLink>
        ) : (
          !closed && (
            <Button look="act" busy={actions.isApplying(job.id)} busyText="Starting…" onClick={() => actions.apply(job)} aria-label={`Apply to ${job.title} at ${job.companyName}`} className="relative z-10 flex-none">
              Apply
            </Button>
          )
        )}
      </div>
    </article>
  );
}

/** The same size as a card, so nothing moves when the jobs arrive. */
export const JobCardSkeleton = () => (
  <div aria-hidden="true" className="flex h-49.5 flex-col rounded-card border border-line bg-surface px-4.5 py-3.5">
    <div className="flex items-center gap-2.5">
      <Skeleton className="size-9" />
      <Skeleton className="h-3 w-28" />
    </div>
    <Skeleton className="mt-4 h-4 w-3/4" />
    <Skeleton className="mt-3 h-3 w-1/2" />
    <Skeleton className="mt-4 h-5 w-5/6" />
    <div className="mt-auto flex items-center justify-between">
      <Skeleton className="h-3 w-16" />
      <Skeleton className="h-7.5 w-17" />
    </div>
  </div>
);

export const JOB_GRID = "grid grid-cols-1 gap-(--gap) tablet:grid-cols-2 desktop:grid-cols-3";
