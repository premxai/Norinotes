import { describe, expect, it } from "vitest";
import { ago, fullPay, listed, on, shortPay } from "./words";

const now = new Date(2026, 11, 24, 9, 0).getTime();
const at = (d: number, h = 23) => new Date(2026, 11, 24 - d, h, 0).toISOString();

describe("dates in words", () => {
  it("counts calendar days, not 24 hours", () => {
    expect([ago(at(0, 1), now), ago(at(1), now), ago(at(3), now), ago(at(40), now)]).toEqual(["Today", "Yesterday", "3 days ago", "Nov 14"]);
    expect([on(at(0, 1), now), on(at(1), now), on(at(3), now), on(at(400), now)]).toEqual(["today", "yesterday", "on Monday", "on Nov 19, 2025"]);
  });
  it("says nothing for a date it does not have", () => expect([ago(null), ago("soon")]).toEqual([null, null]));
});

describe("pay in words", () => {
  const pay = (min: number | null, max: number | null, period: "year" | "hour" = "year") => ({ min, max, currency: "USD" as const, period });
  it("shows a range, one end, or one number", () => {
    expect([shortPay(pay(118_000, 142_500)), shortPay(pay(88_000, null)), shortPay(pay(null, 90_000)), shortPay(pay(90_000, 90_000)), shortPay(pay(46, 58, "hour"))])
      .toEqual(["$118k to $142.5k", "From $88k", "Up to $90k", "$90k", "$46 to $58 an hour"]);
    expect(fullPay(pay(118_000, 142_000))).toBe("$118,000 to $142,000 a year");
  });
  it("never makes one up", () => expect([shortPay(null), shortPay(pay(null, null)), fullPay(undefined)]).toEqual([null, null, null]));
});

it("joins a list", () => expect([listed([]), listed(["a"]), listed(["a", "b", "c"])]).toEqual(["", "a", "a, b and c"]));
