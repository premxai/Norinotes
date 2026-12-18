import { expect, it } from "vitest";
import { isJobTitle, suggestTitles } from "./job-titles.js";

it("recognizes occupations, modern roles and level variants without accepting arbitrary text", () => {
  for (const title of ["Software Engineer", "AI engineer", "Senior Front-end Engineer", "Registered Nurse", "UX designer"]) {
    expect(isJobTitle(title), title).toBe(true);
  }
  for (const title of ["JGEYX", "JGEYX Engineer", "Senior JGEYX", ""]) expect(isJobTitle(title)).toBe(false);
  expect(suggestTitles("softw")[0]).toBe("Software Engineer");
  expect(suggestTitles("Senior AI")).toContain("Senior AI Engineer");
});
