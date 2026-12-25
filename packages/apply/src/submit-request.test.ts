import { describe, expect, it } from "vitest";
import { isSubmitRequest } from "./flow.js";

const post = (url: string, method = "POST") => ({ method: () => method, url: () => url });

describe("which request is the application itself", () => {
  const form = "https://jobs.lever.co/acme-analytics/123/apply";
  it("counts a POST to the form's own site, whatever the company is called", () => {
    expect(isSubmitRequest(post(form), form)).toBe(true);
    expect(isSubmitRequest(post("https://boards-api.greenhouse.io/v1/boards/acme/jobs/1"), "https://boards.greenhouse.io/acme/jobs/1")).toBe(true);
    expect(isSubmitRequest(post("https://boards.greenhouse.io/datadog/jobs/1"), "https://job-boards.greenhouse.io/embed/job_app?for=datadog&token=1")).toBe(true);
  });
  it("never counts reads, trackers, captchas, a bot check, or a tracker that carries the form's address", () => {
    for (const r of [
      post(form, "GET"),
      post("https://jobs.lever.co/cdn-cgi/challenge-platform/h/g/jsd/r/1"),
      post("https://jobs.lever.co/analytics/event"),
      post("https://api.hcaptcha.com/getcaptcha/1"),
      post("https://collect.example.com/?page=jobs.lever.co/acme"),
    ]) expect(isSubmitRequest(r, form), r.url()).toBe(false);
  });
});
