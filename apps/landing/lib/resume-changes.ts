import type { ResumeView } from "./api";

type Change = ResumeView["changes"][number];

const isBlocked = (c: Change) => c.reason.startsWith("Blocked by fact-check gate");

/**
 * What Nori did to a resume, sorted the way a person asks about it: lines that read differently now, lines left off the
 * page, and wording Nori threw out itself (which never reached the page, so it is a number and not a change). A line it
 * reworded and then left off is only left off, in the person's own words.
 */
export function sortChanges(changes: ResumeView["changes"]): { reworded: Change[]; leftOff: Change[]; thrownOut: number } {
  const own = changes.filter((c) => !isBlocked(c));
  const off = own.filter((c) => !c.after.trim() && c.before.trim());
  const reworded = own.filter((c) => c.after.trim() && c.after.trim() !== c.before.trim());
  return {
    reworded: reworded.filter((c) => !off.some((o) => o.before === c.after)),
    leftOff: off.map((o) => ({ ...o, before: reworded.find((c) => c.after === o.before)?.before || o.before })),
    thrownOut: changes.length - own.length,
  };
}

/** "2 lines changed", or "" when none did. */
export function changedCount(changes: ResumeView["changes"]): string {
  const n = sortChanges(changes).reworded.length;
  return n === 0 ? "" : `${n} ${n === 1 ? "line" : "lines"} changed`;
}
