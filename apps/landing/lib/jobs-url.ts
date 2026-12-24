/** The Jobs page in its address: what is typed, chosen and open survives a refresh, Back, and a shared link. */
export const JOB_SOURCES = ["greenhouse", "ashby", "lever", "workable", "rippling", "workday"] as const;
export const JOB_AGES = [24, 72, 168] as const;
export const JOB_FITS = [60, 80, 85, 90] as const;

export type JobsView = {
  tab: "picks" | "all" | "saved" | "applied";
  search: string;
  place: string;
  /** All Jobs: the roles and places it is narrowed to. `null`: the person's own; empty: any. */
  roles: string[] | null;
  places: string[] | null;
  /** All Jobs: keep a typed search inside those roles and places. Without it a search covers every job. */
  within: boolean;
  mode: "all" | "remote" | "onsite";
  /** Posted within this many hours; 0 is any time the list covers. */
  age: 0 | (typeof JOB_AGES)[number];
  fit: 0 | (typeof JOB_FITS)[number];
  source: "all" | (typeof JOB_SOURCES)[number];
  sort: "fit" | "newest";
  page: number;
  job: string | null;
};

const oneOf = <T,>(values: readonly T[], value: unknown, fallback: T) => (values.includes(value as T) ? (value as T) : fallback);

/** `any` clears the person's own roles or places; a list is separated by `|`; nothing means their own. */
const readList = (value: string | null): string[] | null =>
  value === null ? null : value === "any" ? [] : [...new Set(value.split("|").map((v) => v.trim().slice(0, 100)).filter(Boolean))].slice(0, 30);
const writeList = (list: string[] | null) => (list === null ? null : list.length ? list.join("|") : "any");

export function readJobsView(search: string): JobsView {
  const p = new URLSearchParams(search);
  const page = Number(p.get("page"));
  return {
    tab: oneOf(["picks", "all", "saved", "applied"] as const, p.get("tab"), "picks"),
    search: (p.get("q") ?? "").slice(0, 100),
    place: (p.get("place") ?? "").slice(0, 100),
    roles: readList(p.get("roles")),
    places: readList(p.get("places")),
    within: p.get("within") === "mine",
    mode: oneOf(["all", "remote", "onsite"] as const, p.get("mode"), "all"),
    age: oneOf([0, ...JOB_AGES] as const, Number(p.get("age")), 0),
    fit: oneOf([0, ...JOB_FITS] as const, Number(p.get("fit")), 0),
    source: oneOf(["all", ...JOB_SOURCES] as const, p.get("source"), "all"),
    sort: oneOf(["fit", "newest"] as const, p.get("sort"), "fit"),
    page: Number.isInteger(page) && page > 1 ? page : 1,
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
  set("place", view.place.trim(), "");
  set("roles", writeList(view.roles), null);
  set("places", writeList(view.places), null);
  set("within", view.within ? "mine" : null, null);
  set("mode", view.mode, "all");
  set("age", view.age, 0);
  set("fit", view.fit, 0);
  set("source", view.source, "all");
  set("sort", view.sort, "fit");
  set("page", view.page, 1);
  set("job", view.job, null);
  const query = p.toString();
  return query && `?${query}`;
}
