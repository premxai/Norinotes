import { describe, expect, it } from "vitest";
import { triageJob } from "./triage.js";

const NOW = new Date("2026-12-13T12:00:00Z");

describe("triageJob (cheap pre-eval & card verdict)", () => {
  it("marks closed, ghost, stale, hard-blocked, and low-fit postings as Skip with clear reasons", () => {
    expect(triageJob({ closedAt: "2026-12-10T00:00:00Z", now: NOW })).toMatchObject({
      verdict: "skip",
      label: "Skip",
      reason: "Posting is closed",
    });
    expect(triageJob({ hardBlockers: ["Requires US security clearance"], now: NOW })).toMatchObject({
      verdict: "skip",
      reason: "Requires US security clearance",
    });
    expect(triageJob({ ghostReposts: 4, now: NOW })).toMatchObject({
      verdict: "skip",
      reason: expect.stringContaining("ghost"),
    });
    expect(triageJob({ postedAt: "2026-10-01T00:00:00Z", now: NOW })).toMatchObject({
      verdict: "skip",
      reason: expect.stringContaining("likely filled"),
    });
    expect(triageJob({ fit: 0.42, missingMustHave: "Kubernetes", now: NOW })).toMatchObject({
      verdict: "skip",
      reason: "Low match (42%) — missing Kubernetes",
    });
  });

  it("marks strong or fresh lane-matched postings as Apply", () => {
    expect(triageJob({ fit: 0.84, postedAt: "2026-12-12T12:00:00Z", now: NOW })).toMatchObject({
      verdict: "apply",
      label: "Apply",
      reason: "84% fit · Posted 1d ago",
    });
    expect(triageJob({ laneMatched: true, postedAt: "2026-12-13T08:00:00Z", now: NOW })).toMatchObject({
      verdict: "apply",
      reason: "Matches target lane · Posted today",
    });
  });

  it("marks borderline fit or missing must-have roles as Stretch", () => {
    expect(triageJob({ fit: 0.68, missingMustHave: "Go", now: NOW })).toMatchObject({
      verdict: "stretch",
      label: "Stretch",
      reason: "Missing must-have: Go",
    });
    expect(triageJob({ fit: 0.71, postedAt: "2026-12-01T00:00:00Z", now: NOW })).toMatchObject({
      verdict: "stretch",
      reason: "71% fit — borderline match",
    });
  });
});
