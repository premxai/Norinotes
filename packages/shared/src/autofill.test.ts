import { expect, it } from "vitest";
import { demographicAnswer, privateField, safeCorrection, withoutIds } from "./autofill.js";

it.each([
  "Asian", "White", "Black or African American", "White / Caucasian", "Hispanic or Latino", "White (Not Hispanic or Latino)", "Native Hawaiian or Other Pacific Islander",
  "American Indian or Alaska Native", "Two or More Races", "Any other ethnic group", "South Asian", "English; Asian", "Male", "Woman", "Non-binary", "He/him",
  "I am not a protected veteran", "I identify as one or more of the classifications of protected veteran", "Not a veteran", "No, I do not have a disability", "Yes, I have a disability, or have had one in the past",
])("%s is about the person, and never learned", (answer) => {
  expect(demographicAnswer(answer)).toBe(true);
  expect(safeCorrection(answer, "Yes")).toBe(false);
  expect(safeCorrection("Which of these describes you?", answer)).toBe(false);
});

it.each([
  "Yes", "No", "English; Hindi", "American Sign Language", "Figma; Linear", "Yes, six years.", "5-7", "London or Berlin", "We fixed data races in Go.", "I prefer to share notes early.",
  "I built tools for people with a disability.", "I have led teams of men and women across three offices.", "Remote/Mixed",
])("%s is an ordinary answer", (answer) => {
  expect(demographicAnswer(answer)).toBe(false);
  expect(safeCorrection("Tell us more", answer)).toBe(true);
});

it("knows the questions, the bare ranges and the refusals", () => {
  for (const label of ["What is your age range?", "What is your race/ethnicity?", "Sex", "Are you Hispanic/Latino?", "Do you identify as transgender?", "surveysResponses[x][responses][field0]", "eeo[race]", "_systemfield_eeoc_race"]) expect(privateField.test(label), label).toBe(true);
  for (const label of ["Which languages do you speak?", "Which package manager do you use?", "Where do you manage your notes?"]) expect(privateField.test(label), label).toBe(false);
  for (const label of ["18-24", "65 or older", "17 or younger", "Prefer not to say"]) expect(safeCorrection(label, "Yes"), label).toBe(false);
  expect(safeCorrection("Do you speak French?", "Choose not to disclose")).toBe(false);
});

it("Lever's name for a company's own question is no bank card", () => {
  expect(privateField.test(withoutIds("cards[00000000-0000-4000-8000-000000000001][field0]"))).toBe(false);
  expect(privateField.test(withoutIds("cardnumber"))).toBe(true);
});
