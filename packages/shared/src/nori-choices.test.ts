import { describe, expect, it } from "vitest";
import { FIT_CHOICES, fitChoiceOf, minFitOf } from "./nori-choices.js";

describe("how close a job must be", () => {
  it("shows each choice as itself", () => {
    for (const c of FIT_CHOICES) expect(fitChoiceOf(minFitOf(c.value))).toBe(c.value);
  });
  it("shows the nearest for any other number, and the usual one halfway", () => {
    expect([0, 0.45, 0.5, 0.55, 0.65, 0.7, 0.75, 0.9, 1].map(fitChoiceOf)).toEqual(["near", "near", "most", "most", "most", "most", "close", "close", "close"]);
  });
});
