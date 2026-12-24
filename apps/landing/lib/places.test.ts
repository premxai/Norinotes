import { describe, expect, it } from "vitest";
import { allPlaces, shortPlace } from "./places";

const TEN = "Austin, TX | Boston, MA | Chicago, IL | Denver, CO | Miami, FL | New York, NY | Phoenix, AZ | Portland, OR | Seattle, WA | London";

describe("places of a job", () => {
  it("shows three on a card and counts the rest", () => {
    expect(shortPlace(TEN)).toBe("Austin, TX · Boston, MA · Chicago, IL +7 more");
    expect(shortPlace("Austin, TX")).toBe("Austin, TX");
    expect(shortPlace(null)).toBeNull();
  });
  it("names each place of a job posted several times once", () => {
    expect(shortPlace(["Austin, TX | Boston, MA", "Austin, TX", "Denver, CO"])).toBe("Austin, TX · Boston, MA · Denver, CO");
    expect(shortPlace([TEN, "Austin, TX"])).toBe("Austin, TX · Boston, MA · Chicago, IL +7 more");
    expect(shortPlace([])).toBeNull();
  });
  it("lists every place of an open job once", () => {
    expect(allPlaces([TEN])?.split(" · ")).toHaveLength(10);
    expect(allPlaces(["Austin, TX | Boston, MA", "Boston, MA", null])).toBe("Austin, TX · Boston, MA");
    expect(allPlaces([null])).toBeNull();
  });
});
