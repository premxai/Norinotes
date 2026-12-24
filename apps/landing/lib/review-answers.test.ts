import { describe, expect, it } from "vitest";
import type { ReviewAnswer } from "./api";
import { corrections, emptied, shownAnswer, toggled } from "./review-answers";

const q = (over: Partial<ReviewAnswer>): ReviewAnswer => ({ id: "field:x", text: "X", type: "text", options: [], required: true, value: "", ...over });

describe("answers checked before sending", () => {
  it("sends only what the person changed, an emptied answer included", () => {
    const list = [q({ id: "a", value: "Yes" }), q({ id: "b", value: "Go" }), q({ id: "c", value: "old", required: false }), q({ id: "d", value: "me@example.test", locked: "email" })];
    expect(corrections(list, { a: "Yes", b: "Rust ", c: "", d: "other@example.test" })).toEqual({ b: "Rust", c: "" });
    expect(corrections(list, {})).toEqual({});
  });

  it("holds the send only for a required answer that is empty", () => {
    const list = [q({ id: "a", value: "Yes" }), q({ id: "b", required: false }), q({ id: "c", locked: "file" })];
    expect(emptied(list, {})).toEqual([]);
    expect(emptied(list, { a: " " }).map((x) => x.id)).toEqual(["a"]);
  });

  it("keeps several choices in the form's own order", () => {
    expect(toggled("Go", ["Rust", "Go", "SQL"], "Rust")).toBe("Rust; Go");
    expect(toggled("Rust; Go", ["Rust", "Go", "SQL"], "Rust")).toBe("Go");
  });

  it("says what goes in the box in words", () => {
    expect(shownAnswer(q({ locked: "file", value: "@resume" }), {})).toBe("Your tailored resume");
    expect(shownAnswer(q({ locked: "file" }), {})).toBeNull();
    expect(shownAnswer(q({ locked: "profile" }), {})).toMatch(/self-identification/);
    expect(shownAnswer(q({ value: "" }), {})).toBeNull();
  });
});
