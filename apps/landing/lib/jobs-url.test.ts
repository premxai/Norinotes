import { expect, it } from "vitest";
import { readJobsView, writeJobsView } from "./jobs-url";

const plain = readJobsView("");

it("keeps every filter, how many are out and the open job across a refresh", () => {
  const view = { tab: "all", search: "data analyst", roles: ["Data Analyst", "BI Analyst"], places: [], within: true, mode: "remote", age: 24, sort: "newest", show: 36, job: "abc" } as const;
  expect(readJobsView(writeJobsView(view))).toEqual(view);
});

it("leaves the defaults out and other parameters alone", () => {
  expect(writeJobsView(plain)).toBe("");
  expect(writeJobsView({ ...plain, search: " nurse " }, "?demo=1&q=old&job=x")).toBe("?demo=1&q=nurse");
});

it("tells the person's own roles from cleared ones and from a list", () => {
  expect(plain).toMatchObject({ roles: null, places: null, within: false });
  expect(writeJobsView({ ...plain, tab: "all", roles: [], places: ["Austin, TX", "Remote"] })).toBe("?tab=all&roles=any&places=Austin%2C+TX%7CRemote");
  expect(readJobsView("?roles=any&places=Austin%2C+TX%7CRemote%7C%20")).toMatchObject({ roles: [], places: ["Austin, TX", "Remote"] });
});

it("ignores values the page doesn't know", () => {
  expect(readJobsView("?tab=nope&mode=1&age=5&sort=pay&show=-2")).toEqual(plain);
});

it("opens links from the older page", () => {
  expect(readJobsView("?tab=all&place=Austin%2C+TX&fit=80&source=lever&page=3")).toEqual({ ...plain, tab: "all", places: ["Austin, TX"] });
  expect(writeJobsView({ ...plain, tab: "all" }, "?place=Austin&fit=80&source=lever&page=3")).toBe("?tab=all");
});
