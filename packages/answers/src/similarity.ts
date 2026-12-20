/** How far back a new draft is compared with the person's earlier ones, and how close counts as a copy. */
export const RECENT_DRAFT_DAYS = 90;
export const NEAR_COPY = { anyCompany: 0.7, sameCompany: 0.45 };

/** Three-word shingles of a text, lowercased, punctuation dropped. */
function shingles(text: string): Set<string> {
  const w = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + 2 < w.length; i++) out.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`);
  return out;
}

/** Jaccard similarity of two texts' three-word shingles, 0 to 1. */
export function draftSimilarity(a: string, b: string): number {
  const x = shingles(a), y = shingles(b);
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const s of x) if (y.has(s)) shared++;
  return shared / (x.size + y.size - shared);
}

export type EarlierDraft = { value: string; company: string };

/**
 * The earlier draft a new one copies, or null. Examples quote the same career points every time, so some overlap is
 * expected; a copy is a draft that is mostly the same text (another company), or noticeably the same text for a company
 * that will read both.
 */
export function nearCopyOf(text: string, company: string, earlier: readonly EarlierDraft[]): EarlierDraft | null {
  const same = (c: string) => c.trim().toLowerCase() === company.trim().toLowerCase();
  return earlier.find((d) => draftSimilarity(text, d.value) >= (same(d.company) ? NEAR_COPY.sameCompany : NEAR_COPY.anyCompany)) ?? null;
}
