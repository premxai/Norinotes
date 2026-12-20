import { describe, expect, it } from "vitest";
import { captchaPrompt, inputRequest, rejectedSubmission } from "./app-state";

describe("applications needing input", () => {
  it("counts approvals, not automatically sending or already approved jobs", () => {
    const prepared = { status: "prepared", receipt: null } as const;
    expect(inputRequest(prepared)).toBe("Ready for your OK");
    expect(inputRequest({ ...prepared, sendsOnItsOwn: true })).toBeNull();
    expect(inputRequest({ ...prepared, approvedAt: "now" })).toBeNull();
    expect(inputRequest({ ...prepared, approvedAt: "now", sendsOnItsOwn: false })).toBeTruthy();
  });

  it("includes live handoffs but not ordinary progress or terminal states", () => {
    const receipt = { handoff: { kind: "account", since: "now" } } as const;
    expect(inputRequest({ status: "applying", receipt })).toBe("Sign in");
    for (const status of ["queued", "preparing", "applying", "submitted", "failed"] as const) {
      expect(inputRequest({ status, receipt: null })).toBeNull();
    }
  });
});

it("distinguishes a held CAPTCHA from a blocked submission and a pre-submit wall", () => {
  const prompt = "Your turn: verify CAPTCHA to continue";
  expect(captchaPrompt({ status: "ready_to_finish", receipt: { captchaHeld: true } })).toBe(prompt);
  expect(captchaPrompt({ status: "applying", receipt: { handoff: { kind: "captcha", since: "now" } } })).toBe(prompt);
  const receipt = { submitClicked: true, needsUser: { kind: "blocked", reason: "Rejected" } };
  expect(inputRequest({ status: "needs_user", receipt })).toBe("Open in your own browser");
  expect(rejectedSubmission({ status: "needs_user", receipt: { ...receipt, submitClicked: false } })).toBe(false);
  const cleared = { needsUser: receipt.needsUser, clickClearedAt: "now" };
  expect(rejectedSubmission({ status: "needs_user", receipt: cleared })).toBe(true);
  expect(rejectedSubmission({ status: "failed", receipt: cleared })).toBe(false);
  expect(rejectedSubmission({ status: "submitted", receipt })).toBe(false);
});
