import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applications, companies, jobs, runEvents, users } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { buildApplyHealthReport, normalizeReason, percentile } from "./apply-health.js";

describe("apply-health", () => {
  let t: TestDb;
  beforeAll(async () => { t = await createTestDb(); });
  afterAll(() => t.close());

  it("normalizes variable numbers and URLs out of drop-off reasons", () => {
    expect(normalizeReason("The form asks 3 questions only you can answer.", "needs_user"))
      .toBe("The form asks N question(s) only you can answer.");
    expect(normalizeReason("Failed loading https://job-boards.greenhouse.io/acme/jobs/1234", "failed"))
      .toBe("Failed loading <url>");
    expect(percentile([100, 200, 300, 400, 1000], 0.5)).toBe(300);
    expect(percentile([100, 200, 300, 400, 1000], 0.9)).toBe(1000);
  });

  it("computes per-ATS funnel, drop-offs, signals, and step timings from applications and run_events", async () => {
    const [u] = await t.db.insert(users).values({ email: "funnel@example.test", passwordHash: "x" }).returning();
    const [gh] = await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: "acme-gh", name: "Acme" }).returning();
    const [j1, j2, j3] = await t.db.insert(jobs).values([
      { companyId: gh!.id, atsType: "greenhouse", externalId: "1", title: "SWE 1", applyUrl: "https://job-boards.greenhouse.io/acme-gh/jobs/1", dedupeKey: "k1" },
      { companyId: gh!.id, atsType: "greenhouse", externalId: "2", title: "SWE 2", applyUrl: "https://job-boards.greenhouse.io/acme-gh/jobs/2", dedupeKey: "k2" },
      { companyId: gh!.id, atsType: "greenhouse", externalId: "3", title: "SWE 3", applyUrl: "https://job-boards.greenhouse.io/acme-gh/jobs/3", dedupeKey: "k3" },
    ]).returning();

    const now = new Date();
    const [a1, a2, a3] = await t.db.insert(applications).values([
      { userId: u!.id, jobId: j1!.id, canonicalUrl: j1!.applyUrl, status: "submitted", attempts: 1, preparedAt: now, submittedAt: now, confirmedAt: now },
      { userId: u!.id, jobId: j2!.id, canonicalUrl: j2!.applyUrl, status: "needs_user", attempts: 1, preparedAt: now, error: "The site showed a captcha." },
      { userId: u!.id, jobId: j3!.id, canonicalUrl: j3!.applyUrl, status: "failed", attempts: 0, error: "This job is no longer open" },
    ]).returning();

    await t.db.insert(runEvents).values([
      { applicationId: a1!.id, step: "prepare_form", level: "info", message: "Form read", data: { timings: { schemaMs: 300, planMs: 500, totalMs: 900 } } },
      { applicationId: a1!.id, step: "apply_start", level: "info", message: "Start" },
      { applicationId: a1!.id, step: "field_filled", level: "info", message: "Filled 1" },
      { applicationId: a1!.id, step: "field_filled", level: "info", message: "Filled 2" },
      { applicationId: a1!.id, step: "timing", level: "info", message: "Ready", data: { readyMs: 4200, navigateMs: 1100 } },
      { applicationId: a1!.id, step: "submit", level: "info", message: "Submit" },
      { applicationId: a1!.id, step: "submitted", level: "info", message: "Confirmed", data: { submitMs: 1800 } },

      { applicationId: a2!.id, step: "prepare_form", level: "info", message: "Form read", data: { timings: { schemaMs: 400, planMs: 600, totalMs: 1100 } } },
      { applicationId: a2!.id, step: "apply_start", level: "info", message: "Start" },
      { applicationId: a2!.id, step: "validation", level: "info", message: "1 error" },
      { applicationId: a2!.id, step: "captcha", level: "warn", message: "Captcha" },

      { applicationId: a3!.id, step: "still_open", level: "warn", message: "Closed", data: { state: "closed" } },
    ]);

    const report = await buildApplyHealthReport(t.db, { days: 0, ats: ["greenhouse"] });
    expect(report.funnel).toEqual([
      {
        atsType: "greenhouse",
        total: 3,
        prepared: 2,
        closedBeforeRun: 1,
        formRead: 2,
        applyStarted: 2,
        filled: 1,
        validationRetried: 1,
        submitClicked: 1,
        submitted: 1,
        confirmed: 1,
        fillRate: 0.5,
        submitRate: 1,
        confirmRate: 1,
      },
    ]);
    expect(report.dropOffs.map((d) => [d.status, d.reason, d.count])).toEqual([
      ["failed", "This job is no longer open", 1],
      ["needs_user", "The site showed a captcha.", 1],
    ]);
    expect(report.signals.find((s) => s.step === "captcha")).toMatchObject({ events: 1, applications: 1 });
    expect(report.timings.find((m) => m.metric === "fill.readyMs")).toMatchObject({ samples: 1, p50Ms: 4200 });
    expect(report.timings.find((m) => m.metric === "submit.submitMs")).toMatchObject({ samples: 1, p50Ms: 1800 });
    expect(report.recent).toHaveLength(3);
  });
});
