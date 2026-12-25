import { describe, expect, it } from "vitest";
import type { CareerPoint } from "@norinote/shared";
import { answerExperience, countYears, degreeShown, parseExperience, pickRange, rangeForNumber, sameAsk } from "./experience.js";

const NOW = new Date("2026-06-15T00:00:00Z");
let n = 0;
const point = (p: Partial<CareerPoint> & Pick<CareerPoint, "kind" | "title">): CareerPoint => ({ id: String(++n), org: null, startDate: null, endDate: null, text: "", skills: [], scope: {}, metrics: {}, sourceQuote: null, ...p });
const role = (title: string, org: string, startDate: string | null, endDate: string | null, text: string, skills: string[] = []) => point({ kind: "role", title, org, startDate, endDate, text, skills });
const YES_NO = { type: "select" as const, options: ["Yes", "No"] };
const TEXT = { type: "text" as const, options: [] };
const answer = (label: string, points: CareerPoint[], f: { type: "text" | "select" | "textarea" | "number"; options: string[] } = YES_NO) => answerExperience(parseExperience(label)!, f, points, NOW);
const years = (label: string, points: CareerPoint[]) => countYears(points, parseExperience(label)!, NOW).months;

describe("parseExperience", () => {
  const read = (label: string) => { const a = parseExperience(label); return a && [a.kind, a.skills.map((s) => s.name).join(a.all ? " and " : " or "), a.atLeast]; };
  it("finds the skill in the wordings forms use", () => {
    expect(read("Do you have experience with Kubernetes?*")).toEqual(["have", "Kubernetes", null]);
    expect(read("Have you used k8s?")).toEqual(["have", "Kubernetes", null]);
    expect(read("How many years of Python experience do you have?")).toEqual(["years", "Python", null]);
    expect(read("How long have you worked with React? Please describe.")).toEqual(["years", "React", null]);
    expect(read("Do you have 5+ years of experience with Go?")).toEqual(["have", "Go", 5]);
    expect(read("Do you have experience with Python and SQL?")).toEqual(["have", "Python and SQL", null]);
    expect(read("Do you have experience with cloud platforms (AWS, GCP, or Azure)?")).toEqual(["have", "AWS or Google Cloud Platform or Microsoft Azure", null]);
    expect(read("Do you have experience with CI/CD?")).toEqual(["have", "CI/CD", null]);
  });
  it("leaves other questions, papers and the employer's own things alone", () => {
    for (const l of ["What did you build?", "Do you have a security clearance?", "Do you have experience with our product?", "Do you have an AWS certification?", "How many people have you managed?", "Do you have experience with Python? If not, when could you start?"]) expect([l, parseExperience(l)]).toEqual([l, null]);
  });
  it("tells the same question in other words from a different one", () => {
    const same = (a: string, b: string) => sameAsk(parseExperience(a)!, parseExperience(b)!);
    expect(same("Years of Terraform experience", "How many years of experience do you have with Terraform?")).toBe(true);
    expect(same("Do you have experience with inside sales?", "Do you have experience with outside sales?")).toBe(false);
    expect(same("Do you have 3+ years of experience with Go?", "Do you have 5+ years of experience with Go?")).toBe(false);
    expect(same("Do you have experience with Go?", "Do you have professional experience with Go?")).toBe(false);
  });
});

describe("experience with something", () => {
  const job = role("Engineer", "Acme", "2022-01", null, "Ran the service on Kubernetes for 40 customers.", ["Kubernetes"]);
  it("says yes with the dated fact that names it", () => {
    expect(answer("Do you have experience with Kubernetes?", [job])).toEqual({ value: "Yes", basis: ["Engineer at Acme (Jan 2022 to now): Ran the service on Kubernetes for 40 customers."] });
    expect(answer("Do you have experience with Kubernetes?", [job], TEXT).value).toBe("Yes. Engineer at Acme (Jan 2022 to now): I ran the service on Kubernetes for 40 customers.");
  });
  it("never says no: what the résumé does not show is asked", () => {
    expect(answer("Do you have experience with Elixir?", [job])).toEqual({ basis: [], reason: "Your résumé does not show Elixir" });
    expect(answer("Do you have experience with Kubernetes and Elixir?", [job]).value).toBeUndefined();
    expect(answer("Do you have experience with Kubernetes or Elixir?", [job]).value).toBe("Yes");
  });
  it("does not take a name for experience: looked at, left behind, hired for, or somebody else's", () => {
    for (const text of ["Evaluated Databricks but kept Airflow.", "Moved the jobs away from Databricks to Airflow.", "Hired 12 Databricks engineers.", "Currently learning Databricks.", "Trained new Databricks developers' managers in planning.", "Sold Databricks licences."]) {
      expect([text, answer("Do you have experience with Databricks?", [role("Engineer", "Acme", "2022-01", null, text, ["Databricks"])]).value]).toEqual([text, undefined]);
    }
    expect(answer("Do you have experience in marketing?", [role("Analyst", "Acme", "2022-01", null, "Built weekly reports for the marketing team.")]).value).toBeUndefined();
  });
  it("suggests a skill that is only listed, and offers no yes for a certificate or a project when a paid job is asked for", () => {
    const listed = [job, point({ kind: "skill", title: "Skills", skills: ["C++"], text: "C++" })];
    expect(answer("Do you have experience with C++?", listed)).toMatchObject({ suggestion: "Yes" });
    const cert = answer("Do you have experience with AWS?", [point({ kind: "certification", title: "AWS Certified", startDate: "2025-01", skills: ["AWS"], text: "AWS Certified" })]);
    expect([cert.value, cert.suggestion]).toEqual([undefined, undefined]);
    const project = [point({ kind: "project", title: "Bird app", startDate: "2025-01", endDate: "2025-03", text: "Trained a TensorFlow model.", skills: ["TensorFlow"] })];
    expect(answer("Have you used TensorFlow?", project).value).toBe("Yes");
    expect(answer("Do you have professional experience with TensorFlow?", project)).toMatchObject({ reason: "Your résumé shows TensorFlow only in a project or an internship" });
  });
});

describe("years, counted from the dates", () => {
  const a = role("Engineer", "Harbor", "2019-07", "2023-02", "Built reports in Python.", ["Python"]);
  const b = role("Contractor", "Tidewater", "2021-12", "2023-10", "Wrote Python import scripts.", ["Python"]);
  it("counts overlapping jobs once", () => {
    expect(years("Years of Python experience", [a])).toMatchObject({ likely: 44 });
    expect(years("Years of Python experience", [a, b])).toMatchObject({ likely: 52 }); // 44 + 23 would be 67
    expect(answer("How many years of Python experience do you have?", [a, b], TEXT).value).toBe("4");
  });
  it("prefers the period the person gave for the skill to the whole job", () => {
    const own = { ...a, periods: [{ skill: "Python", startDate: "2020-01", endDate: "2021-06" }] };
    expect(years("Years of Python experience", [own])).toMatchObject({ likely: 18 });
  });
  it("asks on the edge of a range, with the number and the likely option", () => {
    const five = role("Engineer", "Acme", "2021-06", null, "Ran Go services.", ["Go"]);
    const r = answer("How many years of Go experience do you have?", [five], { type: "select", options: ["1-3 years", "3-5 years", "5-7 years", "7+ years"] });
    expect(r.value).toBeUndefined();
    expect(r).toMatchObject({ suggestion: "5-7 years", reason: expect.stringMatching(/about 5 years of Go/) });
    expect(answer("Do you have at least 5 years of experience with Go?", [five]).value).toBeUndefined();
    expect(answer("Do you have at least 4 years of experience with Go?", [five]).value).toBe("Yes");
  });
  it("asks when dates are missing, and never gives a no below the bar", () => {
    const undated = role("Coordinator", "Maple", null, null, "Wrote monthly Excel reports.", ["Excel"]);
    expect(answer("How many years of Excel experience do you have?", [undated], TEXT)).toEqual({ basis: [], reason: "Your résumé has no dates for Excel" });
    expect(answer("Do you have 10+ years of experience with Python?", [a, b])).toMatchObject({ reason: "Your résumé shows about 4.3 years of Python" });
  });
  it("answers from years without months only where the option holds every reading", () => {
    const sql = [role("Analyst", "Cedar", "2019", "2022", "Wrote SQL.", ["SQL"])];
    const pick = (options: string[]) => answer("How many years of SQL experience do you have?", sql, { type: "select", options });
    expect(pick(["Under 1 year", "1-5 years", "More than 5 years"]).value).toBe("1-5 years");
    expect(pick(["0-2 years", "3-5 years"]).value).toBeUndefined();
  });
  it("asks for a trade when other jobs may have been the same one", () => {
    const sales = [role("Account Executive", "Larkspur", "2024-01", null, "Closed 14 deals."), role("Sales Representative", "Quill", "2022-01", "2023-12", "Booked meetings.")];
    expect(answer("How many years of sales experience do you have?", sales, TEXT)).toMatchObject({ suggestion: "2" });
  });
  it("does not say \"0-1 years\" for a person whose jobs were internships", () => {
    const intern = [role("Software Engineering Intern", "Valley", "2025-05", "2025-08", "Added alerts in Java.", ["Java"])];
    expect(answer("How many years of professional experience do you have?", intern, { type: "select", options: ["0-1", "1-3", "3+"] }).value).toBeUndefined();
  });
});

describe("ranges", () => {
  const at = (x: number) => ({ low: x - 1, likely: x, high: x + 1 });
  it("reads the ways forms write them, and gives up on what it cannot read", () => {
    expect(pickRange(["Less than 1 year", "1 to 3 years", "3 to 5 years", "More than 5 years"], at(50)).sure).toBe("3 to 5 years");
    expect(pickRange(["0–2", "3–5", "6+"], at(30)).sure).toBe("0–2"); // two years completed
    expect(pickRange(["Junior (0-2 years)", "Mid (3-5 years)", "Senior (6+ years)"], at(80)).sure).toBe("Senior (6+ years)");
    expect(pickRange(["1-3", "3-5 in production", "5+"], at(50)).sure).toBeNull();
    expect(pickRange(["0-6 months", "7-12 months", "13-24 months"], at(9)).sure).toBe("7-12 months");
  });
  it("places a number the person gave, unless it is in two", () => {
    expect(rangeForNumber(["0-2", "3-5", "6+"], 3)).toBe("3-5");
    expect(rangeForNumber(["1-3", "3-5", "5+"], 3)).toBeNull();
  });
});

describe("a degree", () => {
  const ba = point({ kind: "education", title: "B.S. Computer Science", org: "State", endDate: "2019-05" });
  it("says yes for a finished degree of that name, and nothing else", () => {
    expect(degreeShown("Do you have a Bachelor's Degree?", [ba], NOW)).toBe(ba);
    expect(degreeShown("Do you have a Master's degree?", [ba], NOW)).toBeNull();
    expect(degreeShown("Do you have a Bachelor's degree?", [{ ...ba, endDate: "2027-05" }], NOW)).toBeNull();
    expect(degreeShown("Do you have a Bachelor's degree in Nursing?", [ba], NOW)).toBeNull();
  });
});
