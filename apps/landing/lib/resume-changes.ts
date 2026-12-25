import type { ResumeView } from "./api";

type Change = ResumeView["changes"][number];

const isBlocked = (c: Change) => c.reason.startsWith("Blocked by fact-check gate");

/**
 * What Nori did to a resume, sorted the way a person asks about it: lines that read differently now, lines left off the
 * page, and wording Nori threw out itself (which never reached the page, so it is a number and not a change).
 */
export function sortChanges(changes: ResumeView["changes"]): { reworded: Change[]; leftOff: Change[]; thrownOut: number } {
  const own = changes.filter((c) => !isBlocked(c));
  return {
    reworded: own.filter((c) => c.after.trim() && c.after.trim() !== c.before.trim()),
    leftOff: own.filter((c) => !c.after.trim() && c.before.trim()),
    thrownOut: changes.length - own.length,
  };
}

/** "2 lines changed", or "" when none did. */
export function changedCount(changes: ResumeView["changes"]): string {
  const n = sortChanges(changes).reworded.length;
  return n === 0 ? "" : `${n} ${n === 1 ? "line" : "lines"} changed`;
}
