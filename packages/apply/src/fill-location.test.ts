import { describe, expect, it } from "vitest";
import { pickLocation } from "./place.js";

describe("picking a location suggestion", () => {
  it("matches the city and the spelled-out state, never a look-alike", () => {
    const texts = ["San Francisco, California, United States", "San Francisco de Macorís, Duarte, Dominican Republic", "South San Francisco, California, United States", "San Francisco, Cebu, Philippines"];
    expect(pickLocation(texts, "San Francisco, CA, United States")).toBe(0);
    expect(pickLocation(texts, "San Francisco, Cebu")).toBe(3);
    expect(pickLocation(["Austin, Texas, United States"], "San Francisco, CA")).toBe(-1);
  });

  it("reads short and long names of states and the country the same way, and never picks another state", () => {
    const texts = ["Portland, OR, USA", "Portland, ME, USA", "Portland, TX, USA"];
    expect(pickLocation(texts, "Portland, Maine, United States")).toBe(1);
    expect(pickLocation(texts, "Portland, ME")).toBe(1);
    expect(pickLocation(["Austin, TX, USA", "Austin, MN, USA"], "Austin, Texas, United States")).toBe(0);
    expect(pickLocation(["Portland, OR, USA", "Portland, TX, USA"], "Portland, Maine, United States")).toBe(-1);
    expect(pickLocation(["Portland, Oregon, United States"], "Portland, OR, US")).toBe(0);
  });
});
