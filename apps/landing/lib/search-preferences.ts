import type { Lane, Profile } from "./api";

export type SearchEdits = Partial<Record<"roles" | "places" | "remote" | "salary" | "skip", boolean>>;
export type LaneInput = Omit<Lane, "id" | "minFit"> & { id: string | null; minFit?: number };

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The roles Nori searches for: every title of the searches that are on, once each. */
export const rolesOf = (lanes: Lane[]) => lanes.filter((l) => l.enabled).flatMap((l) => l.titles).filter((t, i, all) => all.findIndex((x) => same(x, t)) === i);

/** The searches with these roles: one taken out leaves every search that had it, a new one joins the first. */
export function withRoles(lanes: Lane[], roles: string[], places: string[], remote: boolean): LaneInput[] {
  const had = rolesOf(lanes);
  const added = roles.filter((r) => !had.some((h) => same(h, r)));
  const kept = lanes.map((l) => (l.enabled ? { ...l, titles: l.titles.filter((t) => roles.some((r) => same(r, t))) } : l));
  const first = kept.findIndex((l) => l.enabled);
  const next: LaneInput[] = first < 0 ? [...kept, { id: null, name: "", titles: added, locations: places, remote, enabled: true }] : kept.map((l, i) => (i === first ? { ...l, titles: [...l.titles, ...added] } : l));
  // A search is named after a role, so it takes a new name when that role is gone.
  return next.filter((l) => !l.enabled || l.titles.length).map((l) => ({ ...l, name: !l.name || (l.enabled && had.some((h) => same(h, l.name)) && !l.titles.some((t) => same(t, l.name))) ? l.titles[0]!.slice(0, 100) : l.name }));
}

export function searchUpdates(
  data: { lanes: Lane[]; prefs: Profile["preferences"] },
  edits: SearchEdits,
  values: { roles?: string[]; places: string[]; remote: boolean; salary: string; skip: string[] },
) {
  const { roles = [], places, remote, salary, skip } = values;
  const preferences: Profile["preferences"] = {};
  if (edits.salary) {
    const amount = salary.trim().replace(/^\$\s*/, "");
    const min = Number(amount.replaceAll(",", ""));
    if (salary.trim() && (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(amount) || !Number.isSafeInteger(min))) {
      return { error: "Enter a yearly salary in whole dollars, like 95,000, or leave it blank." } as const;
    }
    preferences.salaryMin = min;
  }
  if (edits.roles && !roles.length) return { error: "Choose at least one role." } as const;
  if (edits.roles && roles.length > 20) return { error: "Choose up to 20 roles." } as const;
  if (edits.places) {
    if (places.length > 20) return { error: "Choose up to 20 places." } as const;
    preferences.locations = places;
  }
  if (edits.remote) preferences.remote = remote ? (data.prefs.remote === "only" ? "only" : "ok") : "no";
  if (edits.skip && skip.length > 1000) return { error: "Choose up to 1,000 companies to skip." } as const;

  const lanes: LaneInput[] = edits.roles ? withRoles(data.lanes, roles, places, remote) : data.lanes;
  return {
    lanes: edits.roles || edits.places || edits.remote ? lanes.map((lane) => ({
      ...lane,
      locations: edits.places ? places : lane.locations,
      remote: edits.remote ? remote : lane.remote,
    })) : [],
    preferences,
    skipCompanies: edits.skip ? skip : undefined,
  };
}
