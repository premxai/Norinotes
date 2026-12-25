/** The Jobs page in its address: what is typed, chosen and open survives a refresh, Back, and a shared link. */
export const JOB_AGES = [24, 72, 168] as const;
/** Cards shown at first, and how many more "Show more" adds: whole rows at one, two and three across. */
export const JOBS_STEP = 12;
/** The most the server gives in one list. */
export const JOBS_MAX = 600;

export type JobsView = {
  tab: "picks" | "all" | "saved";
  search: string;
  /** All Jobs starts on the person's own roles and places (`null`); an empty list is any. The other tabs start on any. */
  roles: string[] | null;
  places: string[] | null;
  /** All Jobs: keep a typed search inside those roles and places. Without it a search covers every job. */
  within: boolean;
  mode: "all" | "remote" | "onsite";
  /** Posted within this many hours; 0 is any time the list covers. */
  age: 0 | (typeof JOB_AGES)[number];
  sort: "fit" | "newest";
  /** How many cards are out. */
  show: number;
  job: string | null;
};

const oneOf = <T,>(values: readonly T[], value: unknown, fallback: T) => (values.includes(value as T) ? (value as T) : fallback);

/** `any` clears the person's own roles or places; a list is separated by `|`; nothing means their own. */
const readList = (value: string | null): string[] | null =>
  value === null ? null : value === "any" ? [] : [...new Set(value.split("|").map((v) => v.trim().slice(0, 100)).filter(Boolean))].slice(0, 30);
const writeList = (list: string[] | null) => (list === null ? null : list.length ? list.join("|") : "any");

export function readJobsView(search: string): JobsView {
  const p = new URLSearchParams(search);
  const show = Number(p.get("show"));
  // Links from before had one typed place.
  const place = (p.get("place") ?? "").trim().slice(0, 100);
  return {
    tab: oneOf(["picks", "all", "saved"] as const, p.get("tab"), "picks"),
    search: (p.get("q") ?? "").slice(0, 100),
    roles: readList(p.get("roles")),
    places: readList(p.get("places")) ?? (place ? [place] : null),
    within: p.get("within") === "mine",
    mode: oneOf(["all", "remote", "onsite"] as const, p.get("mode"), "all"),
    age: oneOf([0, ...JOB_AGES] as const, Number(p.get("age")), 0),
    sort: oneOf(["fit", "newest"] as const, p.get("sort"), "fit"),
    show: Number.isInteger(show) && show > JOBS_STEP ? Math.min(show, JOBS_MAX) : JOBS_STEP,
    job: p.get("job") || null,
  };
}

/** The query string for `view`, defaults left out and parameters that aren't the page's own kept. */
export function writeJobsView(view: JobsView, current = ""): string {
  const p = new URLSearchParams(current);
  const set = (key: string, value: string | number | null, unset: string | number | null) =>
    value === unset || value === "" ? p.delete(key) : p.set(key, String(value));
  set("tab", view.tab, "picks");
  set("q", view.search.trim(), "");
  set("roles", writeList(view.roles), null);
  set("places", writeList(view.places), null);
  set("within", view.within ? "mine" : null, null);
  set("mode", view.mode, "all");
  set("age", view.age, 0);
  set("sort", view.sort, "fit");
  set("show", view.show, JOBS_STEP);
  set("job", view.job, null);
  // Filters the page no longer has.
  for (const old of ["place", "fit", "source", "page"]) p.delete(old);
  const query = p.toString();
  return query && `?${query}`;
}
