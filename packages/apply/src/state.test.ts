import { describe, expect, it } from "vitest";
import { APPLICATION_STATUSES } from "@norinote/shared";
import {
  MAX_ATTEMPTS, TRANSITIONS, canTransition, checkTransition, isTerminal, outcomeUnknown, submitMayHaveHappened, transitionPatch, unansweredQuestions,
  type AppSnapshot,
} from "./state.js";

const app = (over: Partial<AppSnapshot> = {}): AppSnapshot => ({
  status: "queued", resumeId: null, answers: {}, pendingQuestions: [], receipt: null, error: null, attempts: 0, approvedAt: null, ...over,
});
const q = (id: string, text = id, required = true) => ({ id, text, type: "text", options: [], required });

describe("transition table", () => {
  it("covers every status, and only with real statuses", () => {
    expect(Object.keys(TRANSITIONS).sort()).toEqual([...APPLICATION_STATUSES].sort());
    for (const targets of Object.values(TRANSITIONS)) for (const t of targets) expect(APPLICATION_STATUSES).toContain(t);
  });

  it("follows queued -> preparing -> prepared -> applying -> awaiting_code -> submitted", () => {
    const path = ["queued", "preparing", "prepared", "applying", "awaiting_code", "submitted"] as const;
    for (let i = 0; i < path.length - 1; i++) expect(canTransition(path[i]!, path[i + 1]!)).toBe(true);
  });

  it("rejects skipping steps and going backwards", () => {
    expect(canTransition("queued", "applying")).toBe(false);
    expect(canTransition("queued", "submitted")).toBe(false);
    expect(canTransition("preparing", "applying")).toBe(false);
    expect(canTransition("prepared", "submitted")).toBe(false);
    expect(canTransition("applying", "queued")).toBe(false);
    expect(canTransition("submitted", "applying")).toBe(false);
  });

  it("lets submitted go nowhere, and failed only back to queued, to submitted for the user, or to what a press leaves behind", () => {
    expect(TRANSITIONS.submitted).toEqual([]);
    expect(TRANSITIONS.failed).toEqual(["queued", "needs_user", "submitted"]);
    for (const status of ["queued", "prepared", "failed"] as const) {
      expect(checkTransition(app({ status }), "needs_user", { by: "user" })).toMatchObject({ ok: false });
      expect(checkTransition(app({ status }), "needs_user", { by: "user", receipt: { submitClicked: true } })).toEqual({ ok: true });
    }
    // "Marked as sent by you" from either park, and only by the person.
    expect(checkTransition(app({ status: "needs_user" }), "submitted")).toMatchObject({ ok: false });
    expect(checkTransition(app({ status: "needs_user" }), "submitted", { by: "user" })).toEqual({ ok: true });
    expect(checkTransition(app({ status: "failed" }), "submitted", { by: "user" })).toEqual({ ok: true });
    expect(checkTransition(app({ status: "applying" }), "submitted")).toEqual({ ok: true });
    expect(isTerminal("submitted")).toBe(true);
    expect(isTerminal("failed")).toBe(true);
    expect(isTerminal("needs_user")).toBe(false);
  });
});

/** Every receipt a press can leave, and whether the employer may have the application. */
describe("after a press", () => {
  const at = "2026-12-28T18:00:00.000Z";
  it.each([
    ["nothing pressed", {}, false],
    ["Nori's press", { submitClicked: true }, true],
    ["the person's own press", { chromeClickedAt: at }, true],
    ["held for a code", { submitClicked: true, chromeClickedAt: at, awaitingCode: true }, false],
    ["the code was entered", { submitClicked: true, chromeClickedAt: at, awaitingCode: true, codePressed: true }, true],
    ["no code ever came", { submitClicked: true, codeMissing: true }, false],
    ["no code came, then the person sent it in their Chrome", { submitClicked: true, codeMissing: true, chromeClickedAt: at }, true],
    ["held by a captcha", { submitClicked: true, captchaHeld: true }, false],
  ] as const)("%s", (_name, receipt, maybe) => {
    expect(submitMayHaveHappened({ receipt })).toBe(maybe);
    expect(outcomeUnknown({ status: "needs_user", receipt })).toBe(maybe);
    // Nothing sends, prepares again or stops it before the person has said what became of it.
    for (const [from, to] of [["needs_user", "applying"], ["needs_user", "preparing"], ["needs_user", "failed"], ["ready_to_finish", "failed"], ["ready_to_finish", "applying"], ["failed", "queued"], ["prepared", "failed"], ["preparing", "failed"]] as const) {
      expect(checkTransition(app({ status: from, receipt, approvedAt: new Date(at), resumeId: "r" }), to, { by: "user" }).ok, `${from} -> ${to}`).toBe(!maybe);
    }
  });

  it("a refusal is an answer, until they press again", () => {
    const receipt = { submitClicked: true, needsUser: { kind: "blocked" } };
    expect(outcomeUnknown({ status: "needs_user", receipt })).toBe(false);
    expect(outcomeUnknown({ status: "needs_user", receipt: { ...receipt, pressedAfterRefusal: true } })).toBe(true);
    expect(outcomeUnknown({ status: "submitted", receipt: { submitClicked: true } })).toBe(false);
  });
});

describe("guards", () => {
  it("refuses a no-op move", () => {
    expect(checkTransition(app({ status: "queued" }), "queued")).toEqual({ ok: false, reason: "already queued" });
  });

  it("prepared needs a resume", () => {
    expect(checkTransition(app({ status: "preparing" }), "prepared")).toMatchObject({ ok: false });
    expect(checkTransition(app({ status: "preparing", resumeId: "r1" }), "prepared")).toEqual({ ok: true });
  });

  it("applying needs the user's approval", () => {
    const prepared = app({ status: "prepared", resumeId: "r1" });
    expect(checkTransition(prepared, "applying")).toMatchObject({ ok: false, reason: expect.stringMatching(/not approved/) });
    expect(checkTransition({ ...prepared, approvedAt: new Date() }, "applying")).toEqual({ ok: true });
  });

  it("applying stops at the attempt limit, but awaiting_code -> applying does not count an attempt", () => {
    const base = app({ status: "prepared", approvedAt: new Date(), attempts: MAX_ATTEMPTS });
    expect(checkTransition(base, "applying")).toMatchObject({ ok: false, reason: expect.stringMatching(/attempt limit/) });
    expect(checkTransition({ ...base, status: "awaiting_code", receipt: { awaitingCode: true, submitClicked: true } }, "applying")).toEqual({ ok: true });
  });

  it("needs_user -> applying waits for every required question to be answered", () => {
    const parked = app({ status: "needs_user", approvedAt: new Date(), pendingQuestions: [q("why"), q("office"), q("nick", "Nickname", false)] });
    expect(checkTransition(parked, "applying")).toMatchObject({ ok: false, reason: expect.stringMatching(/2 required/) });
    expect(checkTransition({ ...parked, answers: { why: "Robots" } }, "applying")).toMatchObject({ ok: false, reason: expect.stringMatching(/1 required/) });
    expect(checkTransition({ ...parked, answers: { why: "Robots", office: "NYC" } }, "applying")).toEqual({ ok: true });
  });

  it("finds answers by question id or by question text, and ignores blank ones", () => {
    const pendingQuestions = [q("why", "Why do you want to work here?")];
    expect(unansweredQuestions({ pendingQuestions, answers: {} })).toHaveLength(1);
    expect(unansweredQuestions({ pendingQuestions, answers: { why: "  " } })).toHaveLength(1);
    expect(unansweredQuestions({ pendingQuestions, answers: { why: "x" } })).toHaveLength(0);
    expect(unansweredQuestions({ pendingQuestions, answers: { "Why do you want to work here?": "x" } })).toHaveLength(0);
  });

  it("never sends again after a submit click, unless the run was only waiting for a code", () => {
    expect(submitMayHaveHappened({ receipt: { submitClicked: true } })).toBe(true);
    expect(submitMayHaveHappened({ receipt: { submitClicked: true, awaitingCode: true } })).toBe(false);
    expect(submitMayHaveHappened({ receipt: null })).toBe(false);
    const clicked = app({ status: "needs_user", approvedAt: new Date(), receipt: { submitClicked: true } });
    expect(checkTransition(clicked, "applying")).toMatchObject({ ok: false, reason: expect.stringMatching(/already clicked/) });
  });

  it("may start again after a submit that stopped on an emailed code that never came", () => {
    expect(submitMayHaveHappened({ receipt: { submitClicked: true, awaitingCode: false, codeMissing: true } })).toBe(false);
    const parked = app({ status: "needs_user", approvedAt: new Date(), receipt: { submitClicked: true, awaitingCode: false, codeMissing: true } });
    expect(checkTransition(parked, "applying")).toEqual({ ok: true });
  });

  it("a dry run may return to prepared; a real run may not", () => {
    const applying = app({ status: "applying", approvedAt: new Date() });
    expect(checkTransition(applying, "prepared")).toMatchObject({ ok: false });
    expect(checkTransition(applying, "prepared", { receipt: { dryRun: true } })).toEqual({ ok: true });
  });

  it("ready_to_finish -> applying only for the person (Finish), approved, and with a fresh set of attempts", () => {
    const parked = app({ status: "ready_to_finish", resumeId: "r1", approvedAt: new Date(), attempts: MAX_ATTEMPTS });
    expect(checkTransition(parked, "applying")).toMatchObject({ ok: false, reason: expect.stringMatching(/Finish/) });
    expect(checkTransition(parked, "applying", { by: "user" })).toEqual({ ok: true });
    expect(checkTransition({ ...parked, approvedAt: null }, "applying", { by: "user" })).toMatchObject({ ok: false, reason: expect.stringMatching(/not approved/) });
    expect(transitionPatch(parked, "applying", { by: "user" })).toMatchObject({ status: "applying", attempts: 1 });
    expect(canTransition("ready_to_finish", "failed")).toBe(true);
    expect(checkTransition(parked, "submitted")).toMatchObject({ ok: false });
    expect(checkTransition(parked, "submitted", { by: "user" })).toEqual({ ok: true });
    expect(canTransition("ready_to_finish", "prepared")).toBe(false);
    expect(isTerminal("ready_to_finish")).toBe(false);
  });

  it("applying -> ready_to_finish keeps the reason and clears questions", () => {
    expect(canTransition("applying", "ready_to_finish")).toBe(true);
    expect(canTransition("prepared", "ready_to_finish")).toBe(false);
    expect(transitionPatch(app({ status: "applying" }), "ready_to_finish", { error: "One step left" })).toMatchObject({ status: "ready_to_finish", error: "One step left", pendingQuestions: [] });
  });

  it("a submit the site stopped with a captcha challenge did not go through, so Finish may send it", () => {
    expect(submitMayHaveHappened({ receipt: { submitClicked: true, captchaHeld: true } })).toBe(false);
    const parked = app({ status: "ready_to_finish", approvedAt: new Date(), receipt: { submitClicked: true, captchaHeld: true } });
    expect(checkTransition(parked, "applying", { by: "user" })).toEqual({ ok: true });
  });

  it("only the user can retry a failed application, and not after a submit click", () => {
    const failed = app({ status: "failed" });
    expect(checkTransition(failed, "queued")).toMatchObject({ ok: false });
    expect(checkTransition(failed, "queued", { by: "user" })).toEqual({ ok: true });
    expect(checkTransition({ ...failed, receipt: { submitClicked: true } }, "queued", { by: "user" })).toMatchObject({ ok: false });
  });
});

describe("transition patches", () => {
  const now = new Date("2026-10-31T10:00:00Z");

  it("stamps preparedAt when preparing finishes and counts an attempt when applying starts", () => {
    expect(transitionPatch(app({ status: "preparing" }), "prepared", { now })).toMatchObject({ status: "prepared", preparedAt: now, error: null });
    expect(transitionPatch(app({ status: "prepared", attempts: 1 }), "applying", { now })).toMatchObject({ status: "applying", attempts: 2 });
    expect(transitionPatch(app({ status: "awaiting_code", attempts: 1 }), "applying", { now })).not.toHaveProperty("attempts");
  });

  it("stamps submittedAt and clears questions on submit; stores the reason on needs_user and failed", () => {
    expect(transitionPatch(app({ status: "applying" }), "submitted", { now })).toMatchObject({ submittedAt: now, pendingQuestions: [], error: null });
    expect(transitionPatch(app({ status: "applying" }), "needs_user", { error: "Captcha" })).toMatchObject({ error: "Captcha" });
    expect(transitionPatch(app({ status: "applying" }), "failed", { error: "Boom" })).toMatchObject({ error: "Boom" });
  });

  it("a dry run resets attempts so the next click starts fresh", () => {
    expect(transitionPatch(app({ status: "applying", attempts: 2 }), "prepared", { receipt: { dryRun: true } })).toMatchObject({ attempts: 0 });
  });
});
