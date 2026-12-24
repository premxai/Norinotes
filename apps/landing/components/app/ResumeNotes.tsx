import type { ResumeView } from "@/lib/api";
import { sortChanges } from "@/lib/resume-changes";

/** What the job asks for that Nori couldn't find in the person's facts. Shown as it is: never hidden, never filled in. */
export function ResumeGaps({ gaps }: { gaps: ResumeView["gaps"] }) {
  if (!gaps?.length) return null;
  const list = (title: string, items: NonNullable<ResumeView["gaps"]>) =>
    items.length > 0 && (
      <div>
        <p className="text-[12px] font-medium text-ink-2">{title}</p>
        <ul className="mt-1 flex list-disc flex-col gap-1 pl-4 text-small text-ink">
          {items.map((g) => <li key={g.requirement} className="break-words">{g.requirement}</li>)}
        </ul>
      </div>
    );
  return (
    <section aria-label="Not in your resume" className="flex flex-col gap-2.5 rounded-[10px] border border-line bg-surface p-4">
      <div>
        <h3 className="text-small font-semibold text-ink">The job asks for these, and Nori couldn&rsquo;t match them to your resume</h3>
        <p className="mt-0.5 text-[13px] text-ink-2">
          Nori never adds something you haven&rsquo;t told it. You may have one of these under another name: if so, add it to your Career Graph and make a fresh copy.
        </p>
      </div>
      {list("Required", gaps.filter((g) => g.mustHave))}
      {list("Nice to have", gaps.filter((g) => !g.mustHave))}
    </section>
  );
}

/** Each changed line with what it said before and why, then what was left off the page. */
export function ResumeChanges({ changes }: { changes: ResumeView["changes"] }) {
  const { reworded, leftOff, thrownOut } = sortChanges(changes);
  return (
    <div className="flex flex-col gap-4 text-small">
      {reworded.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {reworded.map((x, i) => (
            <li key={i} className="flex flex-col gap-1 rounded-[10px] border border-line bg-surface p-3.5">
              {x.before ? (
                <p className="break-words text-ink-2"><span className="font-medium">Before: </span>{x.before}</p>
              ) : (
                <p className="text-ink-2">Added at the top</p>
              )}
              <p className="break-words text-ink"><span className="font-medium">Now: </span><mark className="rounded-[4px] bg-info-tint px-1 text-ink">{x.after}</mark></p>
              {x.reason && <p className="break-words text-[0.8125rem] text-ink-2">{x.reason}</p>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-ink-2">No line was reworded. Nori chose and ordered your own lines for this job.</p>
      )}
      {leftOff.length > 0 && (
        <div>
          <p className="font-medium text-ink">Left off to fit the page</p>
          <ul className="mt-1 flex list-disc flex-col gap-1 pl-4 text-ink-2">
            {leftOff.map((x, i) => <li key={i} className="break-words">{x.before}</li>)}
          </ul>
        </div>
      )}
      {thrownOut > 0 && (
        <p className="text-ink-2">
          Nori also threw out {thrownOut} {thrownOut === 1 ? "wording" : "wordings"} of its own that your facts didn&rsquo;t support.
        </p>
      )}
    </div>
  );
}
