import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CODE_MS, followPress, SILENT_MS } from "./follow.js";

/** The employer's page after the person's own press, as the test sets it. */
const page = { no: null as string | null, code: false, thanks: null as string | null };
const reports: [string, string][] = [], notes: string[] = [], sent: string[] = [];
let stop: () => void;
const press = () => {
  stop = followPress({
    refusal: () => page.no, askedForCode: () => page.code, confirmation: () => page.thanks,
    note: (text) => { notes.push(text); }, confirmed: async (text) => { sent.push(text); },
  }, page.no, (result, message) => { reports.push([result, message]); });
};
const pass = (ms: number) => vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(page, { no: null, code: false, thanks: null });
  for (const list of [reports, notes, sent]) list.length = 0;
});
afterEach(() => { stop(); vi.useRealTimers(); });

it("a page that says nothing for a minute: nobody knows, said once", () => {
  press();
  pass(SILENT_MS);
  expect(reports).toEqual([]);
  pass(1000);
  expect(reports).toEqual([["unsure", expect.stringContaining("did not say whether")]]);
  pass(CODE_MS);
  expect(reports).toHaveLength(1);
  // A thank you that comes later still counts.
  page.thanks = "Thank you for applying";
  pass(500);
  expect(sent).toEqual(["Thank you for applying"]);
});

it("a code box that comes up after the press gets ten minutes for the mail, and the person is told what to do", () => {
  press();
  pass(2000);
  page.code = true;
  pass(500);
  expect(notes).toEqual([expect.stringContaining("emailed you a code")]);
  pass(CODE_MS - 3000);
  expect(reports).toEqual([]);
  pass(2000);
  expect(reports).toMatchObject([["unsure", expect.any(String)]]);
  expect(notes).toHaveLength(1);
});

it("a wrong code: its box was there at the press, so a minute is enough, though the page still asks", () => {
  page.code = true;
  press();
  pass(SILENT_MS + 1000);
  expect(notes).toHaveLength(1);
  expect(reports).toMatchObject([["unsure", expect.any(String)]]);
});

it("the site's no is told in its words; what it said before the press is not an answer to it", () => {
  page.no = "Phone is required";
  press();
  pass(5000);
  expect(reports).toEqual([]);
  page.no = "Flagged as possible spam";
  pass(500);
  expect(reports).toEqual([["refused", "Flagged as possible spam"]]);
});
