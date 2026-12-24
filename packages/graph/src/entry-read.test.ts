import { afterEach, expect, it } from "vitest";
import { createFakeProvider, setProvider } from "@norinote/ai";
import { groundEntry, readEntries } from "./entry-read.js";

afterEach(() => setProvider(null));
const TEXT = "Kiln - Safety Checks . Solo build . Rust\n• Checks 4,000 jobs/day, 150 at once, with Rust rules.";
const none = { ownership: null, difficulty: [], results: [], skills: [] };

it("keeps only claims whose exact words are in the entry", () => {
  const { detail, kept, dropped } = groundEntry({
    ownership: { level: "owner", quote: "Solo build" },
    difficulty: [{ kind: "scale", quote: "4,000 jobs/day" }, { kind: "scale", quote: "50 at once" }],
    results: [{ quote: "Checks 4,000 jobs a day" }],
    skills: [{ name: "Rust", use: "central", quote: "with Rust rules" }, { name: "Go", use: "central", quote: "Checks 4,000 jobs/day" }],
  }, TEXT);
  expect(detail).toEqual({ ownership: { level: "owner", quote: "Solo build" }, difficulty: [{ kind: "scale", quote: "4,000 jobs/day" }], results: [], skills: [{ name: "Rust", use: "central", quote: "with Rust rules" }] });
  expect([kept, dropped.length]).toEqual([3, 3]);
});

it("finds a quote that stands whole after the same letters inside another word", () => {
  const { detail } = groundEntry({ ...none, skills: [{ name: "Rust", use: "central", quote: "Rust" }] }, "Kiln - Trust Layer for Jobs . Rust, SQLite");
  expect(detail.skills).toHaveLength(1);
});

it("hands over each entry as it finishes and keeps the rest when one fails", async () => {
  setProvider(createFakeProvider({ chat: (req) => {
    if (req.messages.at(-1)!.content.includes("Broken")) return "not json";
    return none;
  } }));
  const entry = (title: string) => ({ kind: "project" as const, title, org: null, text: "", sourceQuote: title });
  const seen: number[] = [];
  const { reads, failed } = await readEntries([entry("One"), entry("Broken"), entry("Three")], { onEntry: (r) => { seen.push(r.index); } });
  expect(reads.map((r) => r.index)).toEqual([0, 2]);
  expect(seen.sort()).toEqual([0, 2]);
  expect(failed).toEqual([1]);
});
