import { describe, expect, it } from "vitest";
import { findWords, sharedWords, type Piece } from "./resume-lines";

const piece = (text: string, x: number, y: number, w = text.length * 5): Piece => ({ text, x, y, w, h: 10 });

describe("sharedWords", () => {
  it("keeps the skills the post names, whole words only, whatever the case", () => {
    expect(sharedWords(["Figma", "Java", "User research", "figma", "R"], "We use FIGMA and JavaScript. You run user\nresearch.")).toEqual(["figma", "User research"]);
  });
  it("reads signs as part of the word", () => {
    expect(sharedWords(["C++", "C#", "Node.js", "C"], "C++ and Node.js")).toEqual(["C++", "Node.js"]);
    expect(sharedWords(["Go", "SQL"], "")).toEqual([]);
  });
});

describe("findWords", () => {
  it("marks each place, only as wide as the word", () => {
    expect(findWords([[piece("Core: SQL, Go", 0, 0, 130)], [piece("sql", 10, 40)]], ["SQL"])).toEqual([
      { page: 0, x: 60, y: 0, w: 30, h: 10 },
      { page: 1, x: 10, y: 40, w: 15, h: 10 },
    ]);
  });
  it("marks a short word not again inside a longer one", () => {
    expect(findWords([[piece("design systems, design", 0, 0)]], ["design", "design systems"])).toHaveLength(2);
  });
  it("leaves out what is not there, and a piece with no width", () => {
    expect(findWords([[piece("Built a map", 0, 0), piece("", 0, 0)]], ["boat"])).toEqual([]);
  });
});
