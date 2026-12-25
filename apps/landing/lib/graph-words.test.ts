import { expect, it } from "vitest";
import { dates, used } from "./graph-words";

it("puts dates in words", () => {
  expect(dates({ type: "role", startDate: "2021-03", endDate: null })).toBe("Mar 2021 to now");
  expect(dates({ type: "project", startDate: "2021", endDate: null })).toBe("2021");
  expect(dates({ type: "education", startDate: "2014", endDate: "2018" })).toBe("2014 to 2018");
  expect(dates({ type: "role", startDate: "2020-01", endDate: "2020-01" })).toBe("Jan 2020");
  expect(dates({ type: "skill", startDate: null, endDate: null })).toBe("");
});

it("says how long a skill was used, and nothing when it is not known", () => {
  expect(used({ years: 4.2, current: true })).toBe("About 4 years, still in use");
  expect(used({ years: 1, lastUsed: "2022-06" })).toBe("About 1 year, last used Jun 2022");
  expect(used({ years: 0.4 })).toBe("Less than a year");
  expect(used({})).toBe("");
});
