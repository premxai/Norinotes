import type { GraphNode } from "./api";
import { count } from "./words";

/** "2021-03" as "Mar 2021"; a year alone stays a year. */
export const month = (d: string) => (/^\d{4}-\d{2}/.test(d) ? new Date(`${d.slice(0, 7)}-15T12:00:00`).toLocaleDateString("en-US", { month: "short", year: "numeric" }) : d);

/** "Mar 2021 to now". Only a job without an end is still going on. */
export function dates(n: Pick<GraphNode, "type" | "startDate" | "endDate">): string {
  const { startDate: from, endDate: to } = n;
  if (!from) return to ? month(to) : "";
  if (!to) return n.type === "role" ? `${month(from)} to now` : month(from);
  return from === to ? month(from) : `${month(from)} to ${month(to)}`;
}

/** How long a skill was used, from the jobs and projects it comes up in. */
export function used({ years, current, lastUsed }: GraphNode["props"]): string {
  const long = years === undefined ? null : years < 1 ? "Less than a year" : `About ${count(Math.round(years), "year")}`;
  const last = current ? "still in use" : lastUsed ? `last used ${month(lastUsed)}` : null;
  const words = [long, last].filter(Boolean).join(", ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
