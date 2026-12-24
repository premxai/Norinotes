import { describe, expect, it } from "vitest";
import type { CareerPoint, FitMapEntry, JobSpec } from "@norinote/shared";
import { SPEC } from "./test-fixtures.js";
import { buildEvidence } from "./evidence.js";
import { honestGaps } from "./tailor.js";

const pt = (id: string, p: Partial<CareerPoint> & Pick<CareerPoint, "kind" | "title">): CareerPoint => ({
  id, org: null, startDate: null, endDate: null, text: "", skills: [], scope: {}, metrics: {}, sourceQuote: null, ...p,
});
const NOW = new Date("2026-06-01");
const points = [
  pt("r", { kind: "role", title: "Software Engineer", org: "Acme", startDate: "2008-01", text: "Kept the books in NetSuite and built services in Java", skills: ["NetSuite", "Java"] }),
  pt("e", { kind: "education", title: "B.S. Accounting", org: "Example College", endDate: "2007" }),
  pt("c", { kind: "certification", title: "Registered Nurse (RN), Ohio" }),
];
const gaps = (mustHaves: string[], fitMap: FitMapEntry[] = [], posting: string | null = null, skills: string[] = []) => {
  const spec = { ...SPEC, mustHaves, niceToHaves: [], skills: skills.map((name) => ({ name, canonical: name, required: true, weight: 1 })) } as unknown as JobSpec;
  return honestGaps(buildEvidence({ spec, fitMap, points }), fitMap, posting, points, NOW).map((g) => g.requirement);
};

describe("honestGaps", () => {
  it("names what the job asks for and the facts do not show", () => {
    expect(gaps(["Kubernetes in production", "SQL", "Java"]).sort()).toEqual(["Kubernetes in production", "SQL"]);
  });

  it("does not call a gap what the facts answer in other words", () => {
    expect(gaps([
      "Bachelor's degree in Accounting", "Bachelor's degree", "15+ years of experience", "NetSuite or similar ERP experience", "RN license", "software engineering",
    ])).toEqual([]);
    // The same shapes, not met.
    const real = ["Bachelor's degree in Physics", "25+ years of experience", "Salesforce or similar CRM experience", "CPA license"];
    expect(gaps(real).sort()).toEqual([...real].sort());
  });

  it("leaves out a requirement the match already found evidence for", () => {
    const text = "Comfortable presenting numbers to department heads";
    expect(gaps([text])).toEqual([text]);
    expect(gaps([text], [{ requirement: text, mustHave: true, score: 0.7, careerPointIds: ["r"] }])).toEqual([]);
  });

  it("never blames the person for a skill only the quick reading of the posting put there", () => {
    expect(gaps([], [], "Drive a forklift in our warehouse", ["Electricity Principles"])).toEqual([]);
    expect(gaps([], [], "You run Kubernetes", ["Kubernetes"])).toEqual(["Kubernetes"]);
  });
});
