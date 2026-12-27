import { describe, expect, it } from "vitest";
import { changedCount, sortChanges } from "./resume-changes";

const changes = [
  { before: "Led checkout research", after: "Led research for the checkout", reason: "Shorter, with the same facts" },
  { before: "", after: "Product designer with 6 years of experience.", reason: "Written from your facts" },
  { before: "Answered phones", after: "", reason: "Dropped to keep the resume on one page" },
  { before: "Led 40 people", after: "Led a team", reason: "Blocked by fact-check gate (40 is not in the cited career point)" },
];

describe("sortChanges", () => {
  it("counts a line that was reworded and then left off once, in the person's own words", () => {
    const s = sortChanges([{ before: "Ran the desk", after: "Ran the front desk", reason: "Their wording" }, { before: "Ran the front desk", after: "", reason: "Left off" }]);
    expect(s.reworded).toEqual([]);
    expect(s.leftOff.map((c) => c.before)).toEqual(["Ran the desk"]);
  });

  it("tells changed lines from lines left off, and only counts wording that never reached the page", () => {
    const s = sortChanges(changes);
    expect(s.reworded.map((c) => c.after)).toEqual(["Led research for the checkout", "Product designer with 6 years of experience."]);
    expect(s.leftOff.map((c) => c.before)).toEqual(["Answered phones"]);
    expect(s.thrownOut).toBe(1);
    expect(changedCount(changes)).toBe("2 lines changed");
    expect(changedCount(changes.slice(2))).toBe("");
  });
});
