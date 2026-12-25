import { describe, expect, it, vi } from "vitest";
import { buildStarterFromProfile, copyOf, fromLines, readSaved, resumeToLatex, resumeToPlainText, resumeToPrintHtml, toLines } from "./resume-doc";

vi.mock("@/lib/api", () => ({ api: {} }));

const skill = { id: "s", type: "skill", label: "Rust", props: {}, startDate: null, endDate: null };
const project = {
  id: "p", type: "project", label: "Trail Atlas", startDate: null, endDate: null,
  props: { statement: "Mapped local trails." },
};

describe("resume exports", () => {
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

describe("resumes kept in the browser", () => {
  it("reads what was saved, fills in what an older version left out, and ignores what is broken", () => {
    const one = buildStarterFromProfile(undefined, "alex@example.com", []);
    const { certifications: _gone, ...older } = one;
    expect(readSaved(JSON.stringify([older, null, 3]))).toEqual([{ ...older, certifications: [] }]);
    for (const raw of [null, "", "{", "[]", "{}"]) expect(readSaved(raw)).toBeNull();
  });

  it("keeps a line's id when its words change, and gives a copy its own id", () => {
    const before = [{ id: "a", text: "One" }, { id: "b", text: "Two" }];
    expect(toLines(before)).toBe("One\nTwo");
    expect(fromLines("One\nTwo and a half\n", before).map((b) => [b.id === "a" || b.id === "b", b.text])).toEqual([[true, "One"], [true, "Two and a half"], [false, ""]]);
    const one = buildStarterFromProfile(undefined, undefined, []);
    expect(copyOf(one, "Second").id).not.toBe(one.id);
  });
});
