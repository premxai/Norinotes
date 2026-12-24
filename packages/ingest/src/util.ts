import { isUsPlace, normalizeOfficeLocation, parseLocation } from "@norinote/shared";

/** "acme-corp" or "acmeCorp" to "Acme Corp". Used when a feed does not say the company's name. */
export function prettifyToken(token: string): string {
  return token
    .replace(/[-_]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

/** Matches "remote", "anywhere" and "work from home" in a location or title. */
export const REMOTE_RE = /\bremote\b|anywhere|work from home/i;

const namesUs = (place: string) => parseLocation(normalizeOfficeLocation(place)).countries.includes("US");

/**
 * The places of a job that can be done in several, main one first: `location` joins them with " | " (US places first, since
 * Nori shows US jobs), `mainLocation` is the first as the feed gave it, and `remote` says whether one is a remote place.
 * Beside other places a remote one counts only when it is open to the US ("New York | Remote - Canada" is not remote here).
 */
export function joinPlaces(places: readonly (string | null | undefined)[]): { location: string | null; mainLocation: string | null; remote: boolean } {
  const all = [...new Set(places.map((p) => p?.trim()).filter((p): p is string => !!p))];
  const ordered = [...all.filter(namesUs), ...all.filter((p) => !namesUs(p))];
  return {
    location: ordered.join(" | ") || null,
    mainLocation: all[0] ?? null,
    remote: all.some((p) => REMOTE_RE.test(p) && (all.length === 1 || isUsPlace(p, true))),
  };
}

/** Parse a date, an ISO string or epoch milliseconds; null when absent or unreadable. */
export function parseDate(v: unknown): Date | null {
  if (v == null || v === "") return null;
  const d = typeof v === "number" ? new Date(v) : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Parse a URL, tolerating a missing scheme. Null when it is not a URL. */
export function safeUrl(url: string): URL | null {
  try { return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`); } catch { return null; }
}
