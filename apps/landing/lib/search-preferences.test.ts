import { expect, it } from "vitest";
import { searchUpdates } from "./search-preferences";

const data = {
  lanes: ["Austin", "Seattle"].map((city, i) => ({
    id: String(i), name: city, titles: ["Engineer"], locations: [city], remote: !i, minFit: 0.7, enabled: true,
  })),
  prefs: {},
};
const values = { places: ["Austin", "Seattle"], remote: true, salary: "$95,000", skip: [] };

it("does not overwrite distinct role locations or remote flags on salary and skip changes", () => {
  expect(searchUpdates(data, { salary: true }, values)).toEqual({
    preferences: { salaryMin: 95000 }, lanes: [], skipCompanies: undefined,
  });
  expect(searchUpdates(data, { skip: true }, values)).toEqual({
    preferences: {}, lanes: [], skipCompanies: [],
  });
});

it("updates only the edited role field", () => {
  const result = searchUpdates(data, { places: true }, values);
  expect(result.lanes).toEqual(data.lanes.map((lane) => ({ ...lane, locations: values.places })));
  expect(result.preferences).toEqual({ locations: values.places });
});

it.each(["95k", "12,34", "-5", "abc", "1.2.3"])("rejects %s before any role changes", (salary) => {
  expect(searchUpdates(data, { salary: true, remote: true }, { ...values, salary }).error).toBeTruthy();
});

it("allows clearing salary explicitly", () => {
  expect(searchUpdates(data, { salary: true }, { ...values, salary: "" }).preferences).toEqual({ salaryMin: 0 });
});
