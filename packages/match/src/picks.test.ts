import { describe, expect, it } from "vitest";
import type { JobSpec } from "@norinote/shared";
import { userSkillSet } from "./lexical.js";
import { judgePick, pickKindOf, titleVariants, type PickJob } from "./picks.js";
import type { EvidencePoint, MatchProfile } from "./profile.js";

const now = new Date("2026-12-20T12:00:00Z");
const spec = (over: Partial<JobSpec> = {}): JobSpec => ({
  pay: null, mustHaves: [], niceToHaves: [], skills: [], seniority: "unknown", roleFamily: "", yearsMin: null,
  location: { remote: "unknown", countries: [], cities: [] }, citizenshipRequired: false, citizenshipScope: "citizen",
  clearanceRequired: false, sponsorship: "unknown", responsibilities: [], ...over,
});
const skill = (name: string, required = true) => ({ name, level: "working" as JobSpec["skills"][number]["level"], years: null, required });
const role = (title: string, startDate: string, skills: string[]): EvidencePoint => ({
  id: title, kind: "role", title, org: "Example Co", startDate, endDate: null, text: "", skills: skills.map((s) => s.toLowerCase()), scope: {}, metrics: {}, embedding: null,
});
const person = (title: string, points: EvidencePoint[], over: Partial<MatchProfile> = {}, locations: string[] = []) => {
  const profile: MatchProfile = {
    userId: "u", location: "Dallas, TX", workAuth: { countries: {}, primary: "US" } as MatchProfile["workAuth"], experienceYears: null, points,
    lanes: [{ id: "l", name: title, titles: [title], locations, remote: true, minFit: 0.6, enabled: true }], ...over,
  };
  return { profile, skills: userSkillSet(points), now };
};
const job = (title: string, over: Partial<PickJob> = {}): PickJob => ({ title, location: "Remote", remote: true, ageHours: 5, spec: spec(), ...over });

describe("which jobs are someone's role", () => {
  it("knows the names employers give the same job", () => {
    expect(titleVariants(["Registered Nurse"])).toContain("RN");
    expect(pickKindOf(["Registered Nurse"], "RN - Emergency Department")).toBe("role");
    expect(pickKindOf(["AI Engineer"], "Senior Machine Learning Engineer")).toBe("role");
  });
  it("leaves out other fields and other licences", () => {
    for (const title of ["Licensed Practical Nurse", "Nurse Practitioner", "Medical Receptionist", "Software Engineer"]) expect(pickKindOf(["Registered Nurse"], title)).toBeNull();
    for (const title of ["Registered Nurse", "Account Executive"]) expect(pickKindOf(["AI Engineer"], title)).toBeNull();
    expect(pickKindOf(["Accountant"], "Registered Nurse")).toBeNull();
  });
});

describe("judgePick", () => {
  const engineer = person("AI Engineer", [role("Machine Learning Engineer", "2021-01", ["Python", "PyTorch", "Docker"])], {}, ["Austin, TX"]);
  const close = spec({ yearsMin: 3, mustHaves: ["3+ years of experience"], skills: [skill("Python"), skill("PyTorch"), skill("Kafka")] });

  it("calls a job a strong match only on shared skills and the right level, and says which", () => {
    const verdict = judgePick(job("AI Engineer", { location: "Austin, TX", remote: false, spec: close }), "role", engineer)!;
    expect(verdict.label).toBe("strong");
    expect(verdict.reasons).toEqual(["You have Python and PyTorch", "Asks for 3 years, you have about 5 years", "Fits your place: Austin, TX"]);
    expect(judgePick(job("AI Engineer", { spec: null }), "role", engineer)).toMatchObject({ label: "good" });
  });

  it("never names a skill the person does not have, nor one every posting asks for", () => {
    const talker = person("AI Engineer", [role("AI Engineer", "2021-01", ["Python", "Communication"])]);
    const { reasons } = judgePick(job("AI Engineer", { spec: spec({ skills: [skill("Python"), skill("Communication"), skill("Rust")] }) }), "role", talker)!;
    expect(reasons[0]).toBe("You have Python");
    expect(reasons.join()).not.toMatch(/Rust|Communication/);
  });

  it("applies the hard rules: citizenship, clearance, pay floor, years, level, country and work mode", () => {
    const out = (over: Partial<PickJob>, who = engineer, title = "AI Engineer") => expect(judgePick(job(title, over), "role", who)).toBeNull();
    out({ spec: { ...close, citizenshipRequired: true } });
    out({ spec: { ...close, clearanceRequired: true } });
    out({ spec: { ...close, yearsMin: 12, mustHaves: ["12+ years of experience"] } });
    out({ spec: close, payDisclosed: true, payMaxUsd: 90_000 }, person("AI Engineer", engineer.profile.points, { salaryFloorUsd: 150_000 }));
    out({ spec: { ...close, location: { remote: "onsite", countries: ["Albania"], cities: ["Tirana"] } }, location: "Tirana", remote: false }, person("AI Engineer", engineer.profile.points));
    out({ spec: { ...close, location: { remote: "hybrid", countries: [], cities: [] } } }, person("AI Engineer", engineer.profile.points, { remotePreference: "only" }));
    const graduate = person("Software Engineer", [role("Software Engineering Intern", "2026-06", ["Python"])], { experienceYears: 0.5 });
    out({ spec: spec({ skills: [skill("Python")] }) }, graduate, "Senior Software Engineer");
  });

  it("does not hold a missing fact against a job", () => {
    const unknown = judgePick(job("AI Engineer", { location: null, remote: false, spec: null, payDisclosed: false }), "role", person("AI Engineer", engineer.profile.points, { salaryFloorUsd: 150_000 }));
    expect(unknown).toMatchObject({ label: "good", reasons: ["Like your work as Machine Learning Engineer"] });
    // The reading guessed "mid"; the posting states no years. It moves down, not out.
    const graduate = person("Software Engineer", [role("Software Engineering Intern", "2026-06", ["Python"])], { experienceYears: 0.5 });
    const guessed = judgePick(job("Software Engineer", { spec: spec({ seniority: "mid", skills: [skill("Python")] }) }), "role", graduate)!;
    expect(guessed.label).toBe("good");
    expect(guessed.reasons.join()).not.toMatch(/level/);
  });

  it("leaves out a job nothing in their career connects to, unless there is no career to compare yet", () => {
    const stranger = spec({ skills: [skill("Terraform"), skill("Pulumi"), skill("WireGuard")] });
    const graduate = person("Software Engineer", [role("Barista", "2025-01", ["Latte Art"])]);
    expect(judgePick(job("Software Engineer", { spec: stranger }), "role", graduate)).toBeNull();
    expect(judgePick(job("Software Engineer", { spec: stranger }), "role", person("Software Engineer", []))).toMatchObject({ label: "good" });
  });

  it("asks more of a related role, and never calls it strong", () => {
    expect(judgePick(job("Data Engineer", { spec: spec({ skills: [skill("Python"), skill("Kafka"), skill("Airflow")] }) }), "related", engineer)).toBeNull();
    expect(judgePick(job("Data Engineer", { spec: close }), "related", engineer)).toMatchObject({ label: "good" });
  });

  it("reads licences and short forms in brackets", () => {
    const nurse = person("Registered Nurse", [role("Registered Nurse", "2020-01", ["BLS", "Patient Care"])]);
    const { reasons } = judgePick(job("Registered Nurse", { location: "Arlington, TX", remote: false, spec: spec({ skills: [skill("Basic Life Support (BLS)"), skill("Patient care")] }) }), "role", nurse)!;
    expect(reasons[0]).toBe("You have BLS and Patient care");
    expect(reasons).toContain("In your state: TX");
  });
});
