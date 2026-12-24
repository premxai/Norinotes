import { describe, expect, it } from "vitest";
import { splitName } from "./profile.js";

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
