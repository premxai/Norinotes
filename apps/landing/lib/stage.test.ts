import { describe, expect, it } from "vitest";
import type { Application, Outcomes } from "./api";
import { stageOf } from "./stage";

const now = Date.parse("2026-12-24T12:00:00Z");
const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();
const app = (patch: Partial<Application>): Application => ({
  id: "a", jobId: "j", status: "prepared", pendingQuestions: [], receipt: null, error: null, preparedAt: null, approvedAt: null, submittedAt: null, createdAt: daysAgo(1), updatedAt: daysAgo(1), sendsOnItsOwn: false, ...patch,
});
const job = { atsType: "greenhouse" };
const own = { kind: "own_chrome", reason: "This one is sent from your own Chrome." };
const state = (s: Outcomes["state"]): Outcomes => ({ applicationId: "a", submittedAt: daysAgo(3), confirmedAt: null, state: s, outcomes: [] });
const question = { id: "q", text: "Q", type: "text", options: [], required: true };

describe("before it is sent", () => {
  it.each([
    [app({ status: "preparing" }), "working", false],
    [app({}), "check", true],
    [app({ sendsOnItsOwn: true }), "working", false],
    [app({ status: "needs_user", pendingQuestions: [question, question] }), "questions", true],
    [app({ status: "ready_to_finish", receipt: { needsUser: own } }), "send", true],
    [app({ status: "ready_to_finish", receipt: { needsUser: own, chromeClickedAt: daysAgo(0) } }), "unsure", true],
    [app({ status: "needs_user", receipt: { submitClicked: true, needsUser: { kind: "other", reason: "No answer" } } }), "unsure", true],
    [app({ status: "needs_user", receipt: { submitClicked: true, needsUser: { kind: "blocked", reason: "No" } } }), "refused", true],
    [app({ status: "needs_user", receipt: { needsUser: { kind: "account", reason: "Sign in" } } }), "help", true],
    [app({ status: "failed", error: "Broke" }), "failed", true],
  ] as const)("%#: %s", (a, step, needs) => {
    const s = stageOf(a, job, undefined, now);
    expect([s.step, s.column, s.needs, !!s.action]).toEqual([step, "ready", needs, needs]);
  });
  it("counts the questions", () => expect(stageOf(app({ status: "needs_user", pendingQuestions: [question] }), job).line).toBe("1 question for you"));
  it("files what is over", () => {
    expect(stageOf(app({ status: "failed", error: "Cancelled by you" }), job, undefined, now).column).toBe("closed");
    expect(stageOf(app({ status: "failed", error: "Broke", updatedAt: daysAgo(20) }), job, undefined, now)).toMatchObject({ column: "closed", needs: false });
  });
});

describe("after it is sent", () => {
  const sent = app({ status: "submitted", submittedAt: daysAgo(3) });
  it("follows what the employer said", () => {
    const at = (s: Outcomes["state"]) => stageOf(sent, job, state(s), now).column;
    expect([at("pending"), at("reply"), at("interview"), at("offer"), at("rejection"), at("no_response")]).toEqual(["waiting", "talks", "talks", "talks", "closed", "closed"]);
  });
  it("says how long it has been quiet", () => {
    expect(stageOf(sent, job, undefined, now).line).toBe("Sent on Monday");
    expect(stageOf({ ...sent, submittedAt: daysAgo(12) }, job, state("pending"), now)).toMatchObject({ step: "quiet", line: "No reply in 12 days" });
  });
});
