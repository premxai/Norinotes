import { describe, expect, it } from "vitest";
import type { Application } from "./api";
import { isSending, lineOf, sendsItself, waitsForChrome, type Sending, type SendingItem } from "./sending";
import { stageNow } from "./stage";

const with_ = (item: Partial<SendingItem>): Sending => ({ mode: "on", asked: true, connected: true, lastSeenAt: "2026-12-26T12:00:00Z", pausedSystems: [], noriPaused: false, limits: { used: 0, waiting: 25 }, items: [{ applicationId: "a", state: "waiting", reason: null, message: null, tab: false, canCancel: true, canClear: false, ...item }] });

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

describe("one-click on Nori's own pages", () => {
  const greenhouse = { atsType: "greenhouse" };
  const ready = { id: "a", status: "ready_to_finish", pendingQuestions: [], receipt: null } as unknown as Application;

  it("sends only when they said so, and only where Nori can", () => {
    expect(sendsItself({ mode: "on" }, greenhouse)).toBe(true);
    expect(sendsItself({ mode: "paused" }, greenhouse)).toBe(true);
    for (const [sending, job] of [[{ mode: "off" }, greenhouse], [null, greenhouse], [{ mode: "on" }, { atsType: "workday" }]] as const) expect(sendsItself(sending, job)).toBe(false);
  });
  it("one in line is not offered a second way to send it", () => {
    expect(stageNow(ready, greenhouse, with_({ state: "filling" }))).toMatchObject({ step: "working", needs: false, action: null });
    expect(stageNow(ready, greenhouse, with_({ state: "needs_captcha", tab: true }))).toMatchObject({ step: "tab", needs: true, action: "Open the form" });
    expect(stageNow(ready, greenhouse, with_({ state: "ready", outside: true }))).toMatchObject({ step: "send", needs: true });
    expect(stageNow({ ...ready, status: "submitted" }, greenhouse, with_({ state: "filling" })).step).toBe("sent");
  });
  it("a job site that refused Nori waits for the person's word, on every page", () => {
    const stopped = with_({ reason: "system_paused" });
    expect(lineOf(stopped, "a")).toMatchObject({ needs: true, resume: true });
    expect(stageNow(ready, greenhouse, stopped)).toMatchObject({ step: "resume", needs: true, action: "Send there again" });
  });
  it("asks the server often only while something moves", () => {
    for (const item of [{ state: "filling" }, { state: "waiting", reason: "next" }]) expect(isSending(with_(item))).toBe(true);
    for (const reason of ["chrome_closed", "daily_limit", "paused", "system_paused"]) expect(isSending(with_({ reason }))).toBe(false);
  });
  it("tells someone without the extension to add it, and someone who closed Chrome to open Nori", () => {
    const closed = with_({ reason: "chrome_closed" });
    expect(waitsForChrome(closed)).toBe(1);
    expect(waitsForChrome(with_({ reason: "chrome_closed", outside: true }))).toBe(0);
    expect(lineOf(closed, "a")?.text).toContain("Open Nori in Chrome");
    expect(lineOf({ ...closed, lastSeenAt: null }, "a")?.text).toContain("Add it to Chrome");
  });
});
