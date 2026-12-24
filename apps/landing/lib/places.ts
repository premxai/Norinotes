/** A job that can be done in several places carries them in one text, joined with " | ". */
const split = (location: string) => location.split(" | ").map((p) => p.trim()).filter(Boolean);

/** For a card: the first three places and how many more there are ("Austin, TX · Denver, CO · Boston, MA +7 more"). */
export function shortPlace(location: string | null | undefined): string | null {
  const places = split(location ?? "");
  if (!places.length) return null;
  return places.slice(0, 3).join(" · ") + (places.length > 3 ? ` +${places.length - 3} more` : "");
}

/** For the open job: every place once. */
export function allPlaces(locations: readonly (string | null | undefined)[]): string | null {
  return [...new Set(locations.flatMap((l) => split(l ?? "")))].join(" · ") || null;
}
