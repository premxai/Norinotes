import { describe, expect, it } from "vitest";
import { around, findLines, type Piece } from "./resume-lines";

const piece = (text: string, x: number, y: number, w = text.length * 5): Piece => ({ text, x, y, w, h: 10 });

describe("findLines", () => {
  it("finds a line across rows, a hyphen at the break, joined letters and other punctuation", () => {
    const page = [piece("Acme", 36, 20), piece("•", 36, 40), piece("Cut the of", 50, 40), piece("ﬁce close from 9 days to 5, a well-", 100, 40), piece("known first", 50, 52), piece("Other line", 50, 64)];
    const [mark, ...more] = findLines([page], ["Cut the office close from 9 days to 5 – a well-known first"]);
    expect(more).toEqual([]);
    expect(mark).toMatchObject({ change: 0, page: 0 });
    expect(mark!.rows).toHaveLength(2);
    expect(mark!.rows[0]).toMatchObject({ x: 50, y: 40, h: 10 });
    expect(mark!.rows[1]).toEqual({ x: 50, y: 52, w: 55, h: 10 });
    expect(around(mark!.rows)).toMatchObject({ x: 50, y: 40, h: 22 });
  });

  it("starts inside a piece: the words before are not marked", () => {
    const [mark] = findLines([[piece("Core: SQL, Go. Now", 0, 0, 180)]], ["SQL, Go."]);
    expect(mark!.rows[0]).toEqual({ x: 60, y: 0, w: 80, h: 10 });
  });

  it("marks the same words once each, a short line never inside a longer one, and a line over two pages on both", () => {
    const pages = [[piece("Led a team of 4 nurses", 0, 0), piece("Led a team", 0, 20), piece("Led a team", 0, 40), piece("Built the", 0, 700)], [piece("new clinic", 0, 10)]];
    const marks = findLines(pages, ["Led a team", "Led a team of 4 nurses", "Built the new clinic", "Led a team"]);
    expect(marks.map((m) => [m.change, m.page, m.rows[0]!.y])).toEqual([[1, 0, 0], [0, 0, 20], [3, 0, 40], [2, 0, 700], [2, 1, 10]]);
  });

  it("leaves out what is not on the page, and a text with no letters", () => {
    expect(findLines([[piece("Built a map", 0, 0)]], ["Built a boat", "…", ""])).toEqual([]);
  });
});
