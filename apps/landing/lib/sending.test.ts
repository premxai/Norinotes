import { describe, expect, it } from "vitest";
import { lineOf, type Sending, type SendingItem } from "./sending";

const with_ = (item: Partial<SendingItem>): Sending => ({ mode: "on", items: [{ applicationId: "a", state: "waiting", reason: null, message: null, tab: false, canCancel: true, ...item }] });

describe("what the page says of one Nori sends", () => {
  it.each(["needs_captcha", "needs_page"])("%s: it waits for the person", (state) => expect(lineOf(with_({ state }), "a")?.needs).toBe(true));
  it.each(["preparing", "waiting", "filling", "sending", "awaiting_code"])("%s: nothing to do", (state) => expect(lineOf(with_({ state }), "a")).toMatchObject({ needs: false }));
  it("says what is missing on the form", () => expect(lineOf(with_({ state: "needs_page", message: "Answer: “Your favourite tool?”." }), "a")?.text).toContain("favourite tool"));
  it("a code that never came is theirs to type", () => expect(lineOf(with_({ state: "awaiting_code", reason: "no_code" }), "a")?.needs).toBe(true));
  it("says nothing of one Nori does not send, or when the page says it already", () => {
    expect(lineOf(null, "a")).toBeNull();
    expect(lineOf(with_({}), "another")).toBeNull();
    expect(lineOf(with_({ state: "needs_page", outside: true }), "a")).toBeNull();
    for (const state of ["sent", "refused", "unsure", "stopped", "ready", "needs_answers", "needs_check"]) expect(lineOf(with_({ state }), "a")).toBeNull();
  });
});
