import type { Lane, Profile } from "./api";

export type SearchEdits = Partial<Record<"places" | "remote" | "salary" | "skip", boolean>>;

export function searchUpdates(
  data: { lanes: Lane[]; prefs: Profile["preferences"] },
  edits: SearchEdits,
  values: { places: string[]; remote: boolean; salary: string; skip: string[] },
) {
  const { places, remote, salary, skip } = values;
  const preferences: Profile["preferences"] = {};
  if (edits.salary) {
    const amount = salary.trim().replace(/^\$\s*/, "");
    const min = Number(amount.replaceAll(",", ""));
    if (salary.trim() && (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(amount) || !Number.isSafeInteger(min))) {
      return { error: "Enter a yearly salary in whole dollars, like 95,000, or leave it blank." } as const;
    }
    preferences.salaryMin = min;
  }
  if (edits.places) {
    if (places.length > 20) return { error: "Choose up to 20 places." } as const;
    preferences.locations = places;
  }
  if (edits.remote) preferences.remote = remote ? (data.prefs.remote === "only" ? "only" : "ok") : "no";
  if (edits.skip && skip.length > 1000) return { error: "Choose up to 1,000 companies to skip." } as const;

  return {
    lanes: edits.places || edits.remote ? data.lanes.map((lane) => ({
      ...lane,
      locations: edits.places ? places : lane.locations,
      remote: edits.remote ? remote : lane.remote,
    })) : [],
    preferences,
    skipCompanies: edits.skip ? skip : undefined,
  };
}
