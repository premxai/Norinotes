import { describe, expect, it } from "vitest";
import { createOperatorAlert } from "./operator-alert.js";

describe("createOperatorAlert", () => {
  it("is off without a chat ID or a token", () => {
    expect(createOperatorAlert({ token: "t" })).toBeNull();
    expect(createOperatorAlert({ chatId: "1" })).toBeNull();
    expect(createOperatorAlert({ token: " ", chatId: "1" })).toBeNull();
  });

  it("sends once per key and cooldown", () => {
    let clock = 0;
    const sent: string[] = [];
    const alert = createOperatorAlert({ chatId: "1", now: () => clock, send: async (_, text) => { sent.push(text); } })!;
    for (let i = 0; i < 50; i++) alert("a", "first");
    alert("b", "other");
    expect(sent).toEqual(["first", "other"]);
    clock += 60 * 60_000 - 1;
    alert("a", "too soon");
    clock += 1;
    alert("a", "again", 6 * 60 * 60_000);
    clock += 5 * 60 * 60_000;
    alert("a", "still quiet");
    expect(sent).toEqual(["first", "other", "again"]);
  });

  it("does not wait for Telegram, and one that never answers holds up nothing else", () => {
    const tried: string[] = [];
    const alert = createOperatorAlert({ chatId: "1", now: () => 0, send: (_, text) => { tried.push(text); return new Promise(() => {}); } })!;
    expect(alert("a", "first")).toBeUndefined();
    for (let i = 0; i < 100; i++) alert("a", "repeat");
    alert("b", "other");
    expect(tried).toEqual(["first", "other"]);
  });

  it("tries again after five minutes when Telegram did not take it, and reports the failure without its message", async () => {
    let clock = 0;
    let tries = 0;
    const failed: string[] = [];
    const alert = createOperatorAlert({
      chatId: "1", now: () => clock, onFailed: (key, error) => failed.push(`${key} ${error}`),
      send: async () => { tries++; throw new Error("https://api.telegram.org/botSECRET/sendMessage"); },
    })!;
    alert("a", "x");
    await Promise.resolve(); await Promise.resolve();
    alert("a", "x");
    expect(tries).toBe(1);
    clock += 5 * 60_000;
    alert("a", "x");
    expect(tries).toBe(2);
    expect(failed[0]).toBe("a Error");
  });
});
