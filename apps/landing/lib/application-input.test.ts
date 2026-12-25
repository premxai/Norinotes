import { describe, expect, it } from "vitest";
import { PERSON_SENDS } from "../../../packages/apply/src/person-sends";
import { CHROME_SYSTEMS, inputRequest, rejectedSubmission, sendsFromChrome } from "./app-state";

describe("applications needing input", () => {
  it("counts approvals, not automatically sending or already approved jobs", () => {
    const prepared = { status: "prepared", receipt: null } as const;
    expect(inputRequest(prepared)).toBe("Ready for your OK");
    expect(inputRequest({ ...prepared, sendsOnItsOwn: true })).toBeNull();
    expect(inputRequest({ ...prepared, approvedAt: "now" })).toBeNull();
    expect(inputRequest({ ...prepared, approvedAt: "now", sendsOnItsOwn: false })).toBeTruthy();
  });

  it("includes neither ordinary progress nor terminal states", () => {
    for (const status of ["queued", "preparing", "applying", "submitted", "failed"] as const) {
      expect(inputRequest({ status, receipt: null })).toBeNull();
    }
  });
});

it("tells a refused submission from one the site stopped before it was sent", () => {
  expect(inputRequest({ status: "ready_to_finish", receipt: { captchaHeld: true } })).toBe("Send from your Chrome");
  const receipt = { submitClicked: true, needsUser: { kind: "blocked", reason: "Rejected" } };
  expect(inputRequest({ status: "needs_user", receipt })).toBe("Open in your own browser");
  expect(rejectedSubmission({ status: "needs_user", receipt: { ...receipt, submitClicked: false } })).toBe(false);
  const cleared = { needsUser: receipt.needsUser, clickClearedAt: "now" };
  expect(rejectedSubmission({ status: "needs_user", receipt: cleared })).toBe(true);
  expect(rejectedSubmission({ status: "failed", receipt: cleared })).toBe(false);
  expect(rejectedSubmission({ status: "submitted", receipt })).toBe(false);
});

describe("applications the person sends from their own Chrome", () => {
  it("covers the same job systems as the server", () => {
    expect([...CHROME_SYSTEMS].sort()).toEqual([...PERSON_SENDS].sort());
  });

  it("is a step for them, and a refusal written on the form counts only there", () => {
    const parked = { status: "ready_to_finish", receipt: { needsUser: { kind: "own_chrome", reason: "" } } } as const;
    expect(sendsFromChrome(parked, { atsType: "greenhouse" })).toBe(true);
    expect(inputRequest(parked)).toBe("Send from your Chrome");
    const refused = { status: "needs_user", receipt: { submitClicked: true, needsUser: { kind: "other", reason: "The site did not accept the form (Please try again.)." } } } as const;
    expect(rejectedSubmission(refused, { atsType: "lever" })).toBe(true);
    expect(rejectedSubmission(refused, { atsType: "greenhouse" })).toBe(false);
    expect(rejectedSubmission(refused)).toBe(false);
  });
});
