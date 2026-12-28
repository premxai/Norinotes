/* Which words of a resume are also in the job post, and where they stand on the PDF's pages. No drawing here, so it can be tested. */

/** One piece of a page's text, in the page's own units, measured from the top left. */
export type Piece = { text: string; x: number; y: number; w: number; h: number };
export type Box = { x: number; y: number; w: number; h: number };
export type Mark = Box & { page: number };

/** The word as a whole: "Java" is not in "JavaScript", and "C++" ends where its signs end. */
const whole = (word: string) => new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}+#])`, "giu");

/** The skills on the resume that the job post names too. */
export function sharedWords(skills: readonly string[], post: string): string[] {
  const words = [...new Map(skills.map((s) => [s.trim().toLowerCase(), s.trim()])).values()];
  return words.filter((w) => w.length > 1 && w.length <= 40 && whole(w).test(post));
}

/**
 * Finds every place these words stand. A piece has one width for all of its text, so `measure` says how wide a part of
 * it is next to the whole. A word broken over two rows is left out.
 */
export function findWords(pages: readonly (readonly Piece[])[], words: readonly string[], measure: (text: string) => number = (t) => t.length): Mark[] {
  const marks: Mark[] = [];
  // Longest first, so "design" is not marked again inside "design systems".
  const order = [...words].sort((a, b) => b.length - a.length).map(whole);
  pages.forEach((pieces, page) => {
    for (const p of pieces) {
      const all = measure(p.text);
      if (!all) continue;
      const taken: [number, number][] = [];
      for (const word of order)
        for (const m of p.text.matchAll(word)) {
          const from = m.index, to = from + m[0].length;
          if (taken.some(([a, b]) => from < b && to > a)) continue;
          taken.push([from, to]);
          const x = p.x + (p.w * measure(p.text.slice(0, from))) / all;
          marks.push({ page, x, y: p.y, w: p.x + (p.w * measure(p.text.slice(0, to))) / all - x, h: p.h });
        }
    }
  });
  return marks;
}
