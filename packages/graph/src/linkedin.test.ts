import { expect, it } from "vitest";
import JSZip from "jszip";
import { makePdf } from "./testkit.js";
import { linkedinExport } from "./linkedin.js";

it("reads a LinkedIn PDF without a provider", async () => {
  const facts = await linkedinExport(makePdf(["Ada", "Experience", "Acme", "Engineer", "January 2021 - Present (3 years)", "- Built a Kafka pipeline for 2M users"]));
  expect(facts[0]!.draft.sourceQuote).toContain("Kafka");
  expect(facts[0]!.draft.skills).toContain("Kafka");
  expect(facts[0]).toMatchObject({ ref: "Profile.pdf", draft: { kind: "role", org: "Acme" } });
});

it("limits inflated data, not just upload size", async () => {
  const zip = new JSZip().file("Positions.csv", "x".repeat(2_000_001));
  await expect(linkedinExport(await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }))).rejects.toThrow("Export too large");
});

it("does not infer a skill from a PDF employer without bullets", async () => {
  const facts = await linkedinExport(makePdf(["Ada", "Experience", "Docker", "Recruiter", "January 2021 - Present (3 years)"]));
  expect(facts[0]?.draft).toMatchObject({ title: "Recruiter", org: "Docker", skills: [] });
});
