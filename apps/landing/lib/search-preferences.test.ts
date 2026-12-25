import { expect, it } from "vitest";
import { rolesOf, searchUpdates, withRoles } from "./search-preferences";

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

it("puts a new role in the first search that is on, and takes a removed one out of every search", () => {
  const lanes = [
    { ...data.lanes[0]!, name: "Engineer", titles: ["Engineer", "Tester"] },
    { ...data.lanes[1]!, titles: ["engineer"] },
    { ...data.lanes[1]!, id: "off", titles: ["Cook"], enabled: false },
  ];
  expect(rolesOf(lanes)).toEqual(["Engineer", "Tester"]);
  expect(withRoles(lanes, ["Tester", "Designer"], [], true)).toEqual([{ ...lanes[0], name: "Tester", titles: ["Tester", "Designer"] }, lanes[2]]);
});

it("makes the first search for someone who has none, and needs at least one role", () => {
  const none = { lanes: [], prefs: {} };
  expect(searchUpdates(none, { roles: true }, { ...values, roles: ["Designer"] }).lanes).toEqual([{ id: null, name: "Designer", titles: ["Designer"], locations: values.places, remote: true, enabled: true }]);
  expect(searchUpdates(none, { roles: true }, { ...values, roles: [] }).error).toBeTruthy();
});
