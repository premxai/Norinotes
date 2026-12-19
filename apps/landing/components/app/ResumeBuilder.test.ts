import { describe, expect, it, vi } from "vitest";
import { buildStarterFromProfile, resumeToLatex, resumeToPlainText, resumeToPrintHtml } from "./ResumeBuilder";

vi.mock("@/lib/api", () => ({ api: {} }));

const skill = { id: "s", type: "skill", label: "Rust", props: {}, startDate: null, endDate: null };
const project = {
  id: "p", type: "project", label: "Trail Atlas", startDate: null, endDate: null,
  props: { statement: "Mapped local trails." },
};

describe("ResumeBuilder exports", () => {
  it("leaves missing profile and career facts blank", () => {
    const resume = buildStarterFromProfile(undefined, undefined, []);
    expect(resumeToPlainText(resume)).toBe("");
    expect(resume.targetRole).toBe("");
  });

  for (const render of [resumeToPrintHtml, resumeToLatex, resumeToPlainText]) {
    describe(render.name, () => {
      it("omits projects for both empty and partial graphs", () => {
        for (const nodes of [[], [skill]]) {
          const resume = buildStarterFromProfile(undefined, undefined, nodes);
          expect(resume.projects).toEqual([]);
          expect(resume.summary).toBe("");
          expect(render(resume)).not.toMatch(/projects|norinote\.xyz|31,000|AI Job Discovery|Your Name/i);
        }
      });

      it("exports only the supplied project and its bullet", () => {
        const resume = buildStarterFromProfile(undefined, undefined, [skill, project]);
        expect(resume.projects.map((p) => p.name)).toEqual([project.label]);
        const output = render(resume);
        expect(output).toContain(project.label);
        expect(output).toContain(project.props.statement);
        expect(output).toContain(skill.label);
        expect(output).not.toMatch(/norinote\.xyz|31,000|AI Job Discovery|Concentrix|Rochester/);
      });
    });
  }
});
