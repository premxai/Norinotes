import { describe, expect, it } from "vitest";
import { parseEmploymentType, parsePay, parseWorkplace } from "./listing-facts.js";

describe("pay the listing states", () => {
  it("reads ranges, units and periods", () => {
    expect(parsePay("The base salary range is $150,000 - $200,000 per year.")).toEqual({ min: 150000, max: 200000, currency: "USD", period: "year" });
    expect(parsePay("Compensation: $150K – $185K + equity")).toEqual({ min: 150000, max: 185000, currency: "USD", period: "year" });
    expect(parsePay("Pay: $60 - $80 per hour")).toEqual({ min: 60, max: 80, currency: "USD", period: "hour" });
    expect(parsePay("USD 120,000 to 150,000 annually")).toEqual({ min: 120000, max: 150000, currency: "USD", period: "year" });
    expect(parsePay("We pay $45/hr")).toEqual({ min: 45, max: 45, currency: "USD", period: "hour" });
    expect(parsePay("Salary: €70.000 - €90.000")).toMatchObject({ currency: "EUR" });
  });

  it("never guesses", () => {
    expect(parsePay("Competitive salary and great benefits")).toBeNull();
    expect(parsePay("We raised $50M - $100M in funding")).toBeNull();
    expect(parsePay("A $500 home office stipend")).toBeNull();
    expect(parsePay(null)).toBeNull();
    expect(parsePay("$400.50 - $450.25 per day")).toBeNull();
    expect(parsePay("$2,000 - $3,000 / week")).toBeNull();
  });

  it("takes the employer's own salary line over the prose, whatever its currency", () => {
    const facts = (salary: string) => parsePay(`Salary: ${salary}\nWorkplace: Hybrid\n\nWe pay $10 - $12 per hour to interns.`);
    expect(facts("$150,000 - $180,000 per year")).toEqual({ min: 150000, max: 180000, currency: "USD", period: "year" });
    expect(facts("$60,000 - $250,000 per year")).toMatchObject({ min: 60000, max: 250000 });
    expect(facts("CAD 90,000 - CAD 110,000 per year; $1 per hour")).toMatchObject({ currency: "CAD", max: 110000 });
    expect(facts("$135,000")).toEqual({ min: 135000, max: 135000, currency: "USD", period: "year" });
    expect(facts("AUD 119,000 - AUD 161,000")).toBeNull();
    expect(facts("$500 - $600 per day")).toBeNull();
  });
});

describe("kind of job and workplace", () => {
  it("reads them from the title and listing, else null", () => {
    expect(parseEmploymentType("Software Engineer Intern", "")).toBe("internship");
    expect(parseEmploymentType("Contract Data Engineer", "")).toBe("contract");
    expect(parseEmploymentType("Engineer", "This is a full-time role.")).toBe("full_time");
    expect(parseEmploymentType("Engineer", "Build things.")).toBeNull();
    expect(parseWorkplace("New York, NY (Hybrid)", false, "")).toBe("hybrid");
    expect(parseWorkplace("Remote - US", true, "")).toBe("remote");
    expect(parseWorkplace("Austin, TX", false, "Workplace: Hybrid\n\nBuild things.")).toBe("hybrid");
    expect(parseWorkplace("Austin, TX", true, "Workplace: Remote\n\nBuild hybrid cloud tools.")).toBe("remote");
    expect(parseWorkplace("Austin, TX", false, "You will work on-site in our office.")).toBe("onsite");
    expect(parseWorkplace("Austin, TX", false, "Build things.")).toBeNull();
  });
});
