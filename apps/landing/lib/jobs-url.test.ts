import { expect, it } from "vitest";
import { readJobsView, writeJobsView } from "./jobs-url";

const plain = readJobsView("");

it("keeps every filter, the page and the open job across a refresh", () => {
  const view = { tab: "all", search: "data analyst", place: "Austin, TX", mode: "remote", age: 24, fit: 80, source: "workday", sort: "newest", page: 3, job: "abc" } as const;
  expect(readJobsView(writeJobsView(view))).toEqual(view);
});

it("leaves the defaults out and other parameters alone", () => {
  expect(writeJobsView(plain)).toBe("");
  expect(writeJobsView({ ...plain, search: " nurse " }, "?demo=1&q=old&job=x")).toBe("?demo=1&q=nurse");
});

it("ignores values the page doesn't know", () => {
  expect(readJobsView("?tab=nope&mode=1&age=5&fit=999&source=indeed&sort=pay&page=-2")).toEqual(plain);
});
