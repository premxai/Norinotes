/* Where a changed line stands on the PDF's pages, from the text the PDF itself carries. No drawing here, so it can be tested. */

/** One piece of a page's text, in the page's own units, measured from the top left. */
export type Piece = { text: string; x: number; y: number; w: number; h: number };
export type Box = { x: number; y: number; w: number; h: number };
/** The rows of one changed line on one page, and which change it is. */
export type Mark = { change: number; page: number; rows: Box[] };

/** Only letters and digits count: line breaks, hyphens, joined letters (ﬁ) and spacing differ between the text and the page. */
const plain = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Finds each text on the pages. One that is not there is left out; the same words twice are marked in order. */
export function findLines(pages: readonly (readonly Piece[])[], texts: readonly string[]): Mark[] {
  let all = "";
  // For every character of `all`: its page, its piece, and how far into the piece it is.
  const at: { page: number; piece: Piece; from: number; to: number }[] = [];
  pages.forEach((pieces, page) => {
    for (const piece of pieces) {
      const chars = [...piece.text];
      chars.forEach((c, i) => {
        const letters = plain(c);
        all += letters;
        for (let k = 0; k < letters.length; k++) at.push({ page, piece, from: i / chars.length, to: (i + 1) / chars.length });
        // A full stop belongs to the word it follows.
        const last = at.at(-1);
        if (!letters && c.trim() && last?.piece === piece && last.to === i / chars.length) last.to = (i + 1) / chars.length;
      });
    }
  });
  const taken = new Uint8Array(all.length);
  const marks: Mark[] = [];
  // Longest first, so a short line never takes the words inside a longer one.
  const order = texts.map((t, change) => ({ change, text: plain(t) })).filter((t) => t.text).sort((a, b) => b.text.length - a.text.length);
  for (const { change, text } of order) {
    let start = all.indexOf(text);
    while (start >= 0 && taken[start]) start = all.indexOf(text, start + 1);
    if (start < 0) continue;
    taken.fill(1, start, start + text.length);
    for (const { page, piece, from, to } of at.slice(start, start + text.length)) {
      let mark = marks.find((m) => m.change === change && m.page === page);
      if (!mark) marks.push((mark = { change, page, rows: [] }));
      const x = piece.x + piece.w * from;
      const right = piece.x + piece.w * to;
      const row = mark.rows.at(-1);
      // Pieces on the same row of text become one box.
      if (row && Math.abs(row.y + row.h - piece.y - piece.h) < piece.h / 2) {
        const end = Math.max(row.x + row.w, right);
        row.x = Math.min(row.x, x);
        row.w = end - row.x;
        const foot = Math.max(row.y + row.h, piece.y + piece.h);
        row.y = Math.min(row.y, piece.y);
        row.h = foot - row.y;
      } else mark.rows.push({ x, y: piece.y, w: right - x, h: piece.h });
    }
  }
  return marks.sort((a, b) => a.page - b.page || a.rows[0]!.y - b.rows[0]!.y);
}

/** The box around all rows. */
export function around(rows: readonly Box[]): Box {
  const x = Math.min(...rows.map((r) => r.x));
  const y = Math.min(...rows.map((r) => r.y));
  return { x, y, w: Math.max(...rows.map((r) => r.x + r.w)) - x, h: Math.max(...rows.map((r) => r.y + r.h)) - y };
}
