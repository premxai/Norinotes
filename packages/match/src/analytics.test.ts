import { describe, expect, it } from "vitest";
import { buildPipelinePatterns } from "./analytics.js";
import { annualizePay, summarizeSalaryBenchmarks } from "./salary.js";

describe("buildPipelinePatterns", () => {
  it("computes ATS advance rates, rejection patterns, ghost exposure, and salary gap", () => {
    const closedDate = new Date("2026-12-01T00:00:00Z");
    const report = buildPipelinePatterns(
      [
        { system: "greenhouse", roleFamily: "Backend", seniority: "Senior", fit: 0.88, outcomes: [{ kind: "interview" }], payMin: 170_000, payMax: 200_000 },
        { system: "greenhouse", roleFamily: "Backend", seniority: "Senior", fit: 0.82, outcomes: [{ kind: "reply" }], payMin: 160_000, payMax: 190_000 },
        { system: "greenhouse", roleFamily: "Backend", seniority: "Senior", fit: 0.79, outcomes: [{ kind: "rejection" }], payMin: 150_000, payMax: 170_000 },
        { system: "workday", roleFamily: "Platform", seniority: "Staff", fit: 0.62, outcomes: [{ kind: "rejection" }], payMin: 130_000, payMax: 145_000 },
        { system: "workday", roleFamily: "Platform", seniority: "Staff", fit: 0.60, outcomes: [{ kind: "rejection" }], ghostReposts: 4 },
        { system: "workday", roleFamily: "Platform", seniority: "Staff", fit: 0.64, outcomes: [], closedAt: closedDate },
      ],
      180_000,
    );

    const gh = report.byAts.find((a) => a.ats === "greenhouse")!;
    expect(gh.sent).toBe(3);
    expect(gh.advanceRate).toBeCloseTo(1 / 3, 2);
    expect(gh.replyRate).toBeCloseTo(2 / 3, 2);

    const wd = report.byAts.find((a) => a.ats === "workday")!;
    expect(wd.ghosted).toBe(1);
    expect(wd.rejectionRate).toBeCloseTo(2 / 3, 2);

    expect(report.rejectionPatterns[0]).toMatchObject({ rejections: 2 });
    expect(report.ghostExposure).toMatchObject({ repostedGhost: 1, silentlyClosed: 1, wastedTotal: 2, wastedPct: 33 });
    expect(report.salaryGap).toMatchObject({
      targetAnnualUsd: 180_000,
      disclosed: 4,
      undisclosed: 2,
      disclosedPct: 67,
      belowTarget: 2,
      inRange: 2,
      aboveTarget: 0,
    });
    expect(report.salaryGap.gapPct).toBeLessThan(0);
  });
});

describe("salary benchmarks", () => {
  it("annualizes hourly/monthly/yearly USD pay and computes p25/median/p90 and % disclosing", () => {
    expect(annualizePay({ min: 80, max: 100, currency: "USD", period: "hour" })).toEqual({
      min: 166_400,
      max: 208_000,
      midpoint: 187_200,
    });
    expect(annualizePay({ min: 100_000, max: 120_000, currency: "EUR", period: "year" })).toBeNull();

    const bench = summarizeSalaryBenchmarks([
      { min: 120_000, max: 140_000, currency: "USD", period: "year" }, // 130k
      { min: 150_000, max: 170_000, currency: "USD", period: "year" }, // 160k
      { min: 180_000, max: 200_000, currency: "USD", period: "year" }, // 190k
      { min: 220_000, max: 260_000, currency: "USD", period: "year" }, // 240k
      null,
    ]);
    expect(bench.totalJobs).toBe(5);
    expect(bench.sampleSize).toBe(4);
    expect(bench.disclosingPct).toBe(80);
    expect(bench.median).toBe(175_000);
    expect(bench.p25).toBe(152_500);
    expect(bench.p90).toBe(225_000);
  });
});
