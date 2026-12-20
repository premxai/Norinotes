import { describe, expect, it } from "vitest";
import { captchaPrompt, inputRequest, rejectedSubmission } from "./app-state";
import { handleDevPreview } from "./dev-preview";
import type { Application, ApplicationDetail, ApplicationRow } from "./api";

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

  it("opens the new demo job and clears a resolved request from list and detail", () => {
    const created = handleDevPreview<Application>("/applications", "POST", { jobId: "job-linear" });
    if (!created.ok) throw new Error(created.error);
    const detail = (id: string) => handleDevPreview<ApplicationDetail>(`/applications/${id}`);
    expect(detail(created.data.id)).toMatchObject({ data: { application: created.data, job: { id: "job-linear" } } });
    const pending = () => {
      const list = handleDevPreview<ApplicationRow[]>("/applications");
      if (!list.ok) throw new Error(list.error);
      return list.data.filter((r) => inputRequest(r.application)).map((r) => r.application.status);
    };
    expect(pending()).toEqual(["prepared", "needs_user", "ready_to_finish", "awaiting_code"]);
    handleDevPreview("/applications/app-ramp/answer", "POST");
    expect(detail("app-ramp")).toMatchObject({ data: { application: { status: "applying", pendingQuestions: [] } } });
    expect(pending()).toEqual(["prepared", "ready_to_finish", "awaiting_code"]);
    expect(handleDevPreview("/nori/needs-you")).toMatchObject({ data: { items: [{ applicationId: "app-notion" }] } });
    handleDevPreview("/applications/finish", "POST", { ids: ["app-notion"] });
    const code = handleDevPreview<ApplicationRow[]>("/applications");
    if (!code.ok) throw new Error(code.error);
    const id = code.data.find((r) => r.application.status === "awaiting_code")!.application.id;
    handleDevPreview(`/applications/${id}/code`, "POST");
    expect(pending()).toEqual(["prepared", "applying"]);
    const notion = detail("app-notion");
    if (!notion.ok) throw new Error(notion.error);
    expect(inputRequest(notion.data.application)).toBe("Solve captcha");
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
