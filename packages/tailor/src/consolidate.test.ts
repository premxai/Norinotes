import { describe, expect, it } from "vitest";
import type { CareerPoint } from "@norinote/shared";
import { consolidatePoints, mergeLines } from "./consolidate.js";

const pt = (id: string, over: Partial<CareerPoint>): CareerPoint => ({
  id, kind: "role", title: "", org: null, startDate: null, endDate: null, text: "", skills: [], scope: {}, metrics: {}, sourceQuote: null, ...over,
}) as CareerPoint;
const roles = (ps: CareerPoint[]) => ps.filter((p) => p.kind === "role").map((p) => [p.title, p.org]);

describe("mergeLines", () => {
  it("drops a line another one already says and keeps the fuller one", () => {
    expect(mergeLines(["Fixed 23 bugs and added Jest tests for each", "Fixed 23 bugs"])).toEqual(["Fixed 23 bugs and added Jest tests for each"]);
    // A different number is a different fact.
    expect(mergeLines(["Trained 45 teachers to use Canvas", "Trained 12 teachers to use Canvas"])).toHaveLength(2);
  });
});

describe("consolidatePoints", () => {
  it("makes one job of two readings, whichever field each put the employer in", () => {
    const { points, mergedInto } = consolidatePoints([
      pt("a", { title: "Lakeview Medical Center, Columbus, OH", startDate: "2019-08", text: "Care for 2 patients per shift", skills: ["Epic"] }),
      pt("b", { title: "Registered Nurse", org: "Lakeview Medical Center", startDate: "2019-08", text: "Care for 2 patients per shift\nPrecept new nurses", skills: ["CRRT"] }),
    ]);
    expect(roles(points)).toEqual([["Registered Nurse", "Lakeview Medical Center"]]);
    expect(points[0]!.text.split("\n")).toEqual(["Care for 2 patients per shift", "Precept new nurses"]);
    expect(points[0]!.skills.sort()).toEqual(["CRRT", "Epic"]);
    expect(mergedInto.get("a")).toBe("b");
  });

  it("keeps two jobs at one employer, and the same title at two employers, apart", () => {
    const { points } = consolidatePoints([
      pt("a", { title: "Engineering Manager", org: "Quillon", startDate: "2015-02", endDate: "2017-08", text: "Managed a team of 8" }),
      pt("b", { title: "Senior Engineering Manager", org: "Quillon", startDate: "2017-09", endDate: "2021-03", text: "Managed 3 managers" }),
      pt("c", { title: "Engineering Manager", org: "Marrow", startDate: "2010-02", endDate: "2012-08", text: "Managed a team of 4" }),
    ]);
    expect(points).toHaveLength(3);
  });

  it("lists a degree and a licence once, and never a sentence of work as a certificate", () => {
    const { points } = consolidatePoints([
      pt("r", { title: "Teacher", org: "Northfield", startDate: "2018-08", text: "Teach 130 students; pass rate on the state exam rose from 71% to 86%" }),
      pt("e1", { kind: "education", title: "TX Bachelor of Science in Biology", org: "Example College", endDate: "2015" }),
      pt("e2", { kind: "education", title: "Bachelor of Science in Biology", org: "Example College", endDate: "2015" }),
      pt("c1", { kind: "certification", title: "Basic Life Support (BLS)" }),
      pt("c2", { kind: "certification", title: "BLS, valid through 2026" }),
      pt("c3", { kind: "certification", title: "pass rate on the state exam rose from 71% to 86%" }),
      pt("c4", { kind: "certification", title: "Certified Public Accountant (CPA), Colorado" }),
    ]);
    expect(points.filter((p) => p.kind === "education").map((p) => p.title)).toEqual(["Bachelor of Science in Biology"]);
    expect(points.filter((p) => p.kind === "certification").map((p) => p.id)).toEqual(["c1", "c4"]);
  });

  it("puts a three-line job header back together from the resume's own lines, and only then", () => {
    const text = "WORK HISTORY\n\nWarehouse Associate\nRiverbend Distribution, Memphis, TN\nFeb 2024 - Present\nPick and pack orders\nLoad trailers\n";
    const read = [
      pt("a", { title: "Riverbend Distribution, Memphis, TN", startDate: "2024-02", text: "" }),
      pt("b", { title: "Pick and pack orders", org: "Load trailers", text: "Pick and pack orders Load trailers" }),
    ];
    const { points } = consolidatePoints(read, text);
    expect(roles(points)).toEqual([["Warehouse Associate", "Riverbend Distribution"]]);
    expect(points[0]!.text).toBe("Pick and pack orders\nLoad trailers");
    expect(roles(consolidatePoints(read).points)).toHaveLength(2);
  });
});
