import { describe, expect, it } from "vitest";
import { daysToAsk, squares, thisWeek, WEEKS } from "./activity-grid";

const today = new Date(2026, 11, 23); // a Wednesday
const list = (sent: Record<string, number>) =>
  Array.from({ length: daysToAsk(today) }, (_, i) => {
    const d = new Date(2026, 11, 23 - (daysToAsk(today) - 1 - i));
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return { date, sent: sent[date] ?? 0 };
  });

describe("the calendar of what was sent", () => {
  it("asks for whole weeks that end today", () => {
    expect(daysToAsk(today)).toBe(33 * 7 + 4);
    expect(new Date(`${list({})[0]!.date}T12:00`).getDay()).toBe(0);
  });
  it("starts this week when nothing was sent yet", () => {
    const all = squares(list({}), today);
    expect(all).toHaveLength(WEEKS * 7);
    expect(all[3]).toMatchObject({ when: "today", week: 0, day: 3 });
    expect(thisWeek(all)).toEqual({ sent: 0, best: false });
  });
  it("starts at the week of the first one, and fills to the right", () => {
    const all = squares(list({ "2026-12-08": 2, "2026-12-23": 5 }), today);
    expect(all[0]!.date.getDate()).toBe(6);
    expect(all.find((s) => s.when === "today")).toMatchObject({ week: 2, sent: 5, level: 4 });
    expect(thisWeek(all)).toEqual({ sent: 5, best: true });
  });
  it("is not the best week when it only equals another, or is the first", () => {
    expect(thisWeek(squares(list({ "2026-12-08": 5, "2026-12-23": 5 }), today)).best).toBe(false);
    expect(thisWeek(squares(list({ "2026-12-23": 5 }), today)).best).toBe(false);
  });
});
