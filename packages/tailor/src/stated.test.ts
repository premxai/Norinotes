import { describe, expect, it } from "vitest";
import type { CareerPoint } from "@norinote/shared";
import { statedSkills } from "./stated.js";

const pt = (id: string, p: Partial<CareerPoint> & Pick<CareerPoint, "kind" | "title">): CareerPoint => ({
  id, org: null, startDate: null, endDate: null, text: "", skills: [], scope: {}, metrics: {}, sourceQuote: null, ...p,
});
const run = (points: CareerPoint[], resumeText: string | null, byHand: string[] = []) => statedSkills(points, { resumeText, fromResume: (id) => !byHand.includes(id) });

describe("statedSkills", () => {
  const text = "Built 40 browser tests with Selenium and moved nightly jobs to Dagster\nBrought in on-call rotations; time to recovery fell to 35 minutes\nFine-tuned a model on Postgres data";
  const role = pt("r", { kind: "role", title: "QA Engineer", org: "Acme", text, skills: ["Playwright", "Airflow", "Site Reliability Engineering", "Fine-tuning", "PostgreSQL"] });

  it("puts the tool the person named in place of the one it is filed under, and drops a label they never used", () => {
    for (const resumeText of [text, null]) {
      expect(run([role], resumeText)[0]!.skills).toEqual(["Selenium", "Dagster", "Fine-tuning", "PostgreSQL"]);
    }
  });

  it("does the same for skills stored on their own, and drops one with no trace in the resume", () => {
    const skills = [pt("a", { kind: "skill", title: "Airflow" }), pt("b", { kind: "skill", title: "Leadership" }), pt("c", { kind: "skill", title: "Go" }), pt("d", { kind: "skill", title: "Kafka" })];
    expect(run([role, ...skills], text).filter((p) => p.kind === "skill").map((p) => p.title)).toEqual(["Dagster"]);
    // No resume text to check against: an unrefuted skill stays.
    expect(run([role, ...skills], null).filter((p) => p.kind === "skill").map((p) => p.title)).toEqual(["Dagster", "Leadership", "Go", "Kafka"]);
  });

  it("leaves what the person added by hand alone", () => {
    expect(run([role, pt("k", { kind: "skill", title: "Kafka" })], text, ["k"]).map((p) => p.title)).toEqual(["QA Engineer", "Kafka"]);
  });
});
