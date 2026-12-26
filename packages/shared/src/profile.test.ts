import { describe, expect, it } from "vitest";
import { resumeFileName, splitName } from "./profile.js";

describe("the resume's file name", () => {
  it.each([
    ["Ada Lovelace", "Ada_Lovelace_Resume.pdf"], ["José  Núñez-O'Brien", "Jose_Nunez_OBrien_Resume.pdf"], ["Renée O’Hara", "Renee_OHara_Resume.pdf"],
    ["Łukasz Żółkiewski", "Lukasz_Zolkiewski_Resume.pdf"], ["Søren Strauß", "Soren_Strauss_Resume.pdf"], ["Æsa Þórsdóttir", "Aesa_Thorsdottir_Resume.pdf"],
    ["../../etc/passwd", "etc_passwd_Resume.pdf"], ['Ada"\r\nX-Evil: 1', "Ada_X_Evil_1_Resume.pdf"], ["", "Resume.pdf"], [undefined, "Resume.pdf"],
    ["王伟", "Resume.pdf"], ["Wei 王", "Wei_Resume.pdf"], [`${"x".repeat(59)} y`, `${"x".repeat(59)}_Resume.pdf`],
  ])("%s", (name, file) => expect(resumeFileName(name)).toBe(file));
});

describe("splitName", () => {
  it.each([
    ["Ada Lovelace", "Ada", "Lovelace"], ["Ada Byron Lovelace", "Ada", "Lovelace"], ["  Ada  ", "Ada", ""], ["", "", ""],
    ["Vincent van Gogh", "Vincent", "van Gogh"], ["Maria de la Cruz", "Maria", "de la Cruz"], ["Van Morrison", "Van", "Morrison"],
    ["John Paul Smith Jr.", "John", "Smith Jr."], ["Cher II", "Cher", "II"],
  ])("%s", (full, first, last) => expect(splitName(full)).toEqual({ first, last }));

  it("keeps what the person set", () => {
    expect(splitName("Mary Ann Garcia Lopez", { first: "Mary Ann", last: "Garcia Lopez" })).toEqual({ first: "Mary Ann", last: "Garcia Lopez" });
  });
});
