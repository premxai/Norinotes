/** A job that can be done in several places carries them in one text, joined with " | ". */
const split = (location: string) => location.split(" | ").map((p) => p.trim()).filter(Boolean);

const distinct = (locations: readonly (string | null | undefined)[]) => [...new Set(locations.flatMap((l) => split(l ?? "")))];

/** For a card: the first three places, each once, and how many more there are ("Austin, TX · Denver, CO · Boston, MA +7 more"). */
export function shortPlace(location: string | null | undefined | readonly string[]): string | null {
  const places = distinct(typeof location === "string" ? [location] : location ?? []);
  if (!places.length) return null;
  return places.slice(0, 3).join(" · ") + (places.length > 3 ? ` +${places.length - 3} more` : "");
}

/** For the open job: every place once. */
export function allPlaces(locations: readonly (string | null | undefined)[]): string | null {
  return distinct(locations).join(" · ") || null;
}
