import { describe, expect, it } from "vitest";
import { statedAnnualUsd, statedWorkplace, withoutStatedFacts, withStatedFacts, type StatedPay } from "./stated-facts.js";

const usd = (over: Partial<StatedPay> = {}): StatedPay => ({ min: 150000, max: 180000, currency: "USD", period: "year", ...over });

describe("stated facts header", () => {
  it("puts salary and workplace above the description, and takes them off again", () => {
    const text = withStatedFacts("Build things.\n\nHybrid cloud.", { pay: [usd()], workplace: "remote" });
    expect(text).toBe("Salary: $150,000 - $180,000 per year\nWorkplace: Remote\n\nBuild things.\n\nHybrid cloud.");
    expect(withoutStatedFacts(text)).toBe("Build things.\n\nHybrid cloud.");
    expect(statedWorkplace(text)).toBe("remote");
  });

  it("adds nothing that was not stated, and no header to a job without a description", () => {
    expect(withStatedFacts("Build.", { pay: [], workplace: null })).toBe("Build.");
    expect(withStatedFacts("", { pay: [usd()], workplace: "hybrid" })).toBe("");
    expect(statedWorkplace("Workplace: Hybrid is how we describe our culture")).toBeNull();
  });

  it("writes hourly pay, other currencies and several ranges as stated, US dollars first", () => {
    const pay = [usd({ currency: "CAD", min: 120000, max: 140000, label: "Toronto" }), usd({ min: 45.5, max: 60, period: "hour", label: "New York:" })];
    expect(withStatedFacts("x", { pay })).toBe("Salary: $45.50 - $60 per hour (New York); CAD 120,000 - CAD 140,000 per year (Toronto)\n\nx");
    expect(withStatedFacts("x", { pay: [usd({ period: null, max: 150000, label: "Wage Notice" })] })).toBe("Salary: $150,000\n\nx");
  });

  it("leaves out an hourly rate entered as yearly", () => {
    expect(withStatedFacts("x", { pay: [usd({ min: 30, max: 35 })] })).toBe("x");
  });

  it("compares by year only when every range is in dollars with a known period", () => {
    expect(statedAnnualUsd([usd(), usd({ min: 130000, max: 160000 })])).toEqual({ min: 130000, max: 180000 });
    expect(statedAnnualUsd([usd({ min: 50, max: 60, period: "hour" })])).toEqual({ min: 104000, max: 124800 });
    expect(statedAnnualUsd([usd({ currency: "CAD" })])).toBeNull();
    expect(statedAnnualUsd([usd({ period: null })])).toBeNull();
    expect(statedAnnualUsd([usd(), usd({ period: "week" })])).toBeNull();
    expect(statedAnnualUsd([])).toBeNull();
  });
});
