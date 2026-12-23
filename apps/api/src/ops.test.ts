import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { systemLlmUsage } from "@norinote/db";
import { makeApi, seedApplication, seedJob, type Api } from "./testkit.js";

let api: Api;
beforeAll(async () => { api = await makeApi(); });
afterAll(() => api.close());

describe("GET /api/ops/overview", () => {
  it("requires operator authentication and respects OPS_ADMIN_EMAILS / OPS_TOKEN", async () => {
    expect((await api.call("GET", "/api/ops/overview")).status).toBe(401);

    const regular = await api.signup("regular-user@example.com");
    const admin = await api.signup("founder@norinote.xyz");
    const pending = await api.signup("pending@example.com", "correct horse battery", "Pending", { verified: false });
    vi.stubEnv("OPS_ADMIN_EMAILS", "founder@norinote.xyz,pending@example.com");
    vi.stubEnv("OPS_TOKEN", "ops-secret-token-xyz");
    try {
      const denied = await api.call("GET", "/api/ops/overview", { cookie: pending.cookie });
      expect(denied.status).toBe(403);
      expect(denied.json.error).toMatch(/Confirm your email/);
      const mail = api.mails.find((m) => m.to === pending.user.email)!;
      const token = decodeURIComponent(/token=([^\s&]+)/.exec(mail.text)?.[1] ?? "");
      expect((await api.call("POST", "/api/auth/verify-email", { body: { token } })).status).toBe(200);
      expect((await api.call("GET", "/api/ops/overview", { cookie: pending.cookie })).status).toBe(200);
      expect((await api.call("GET", "/api/ops/overview", { cookie: regular.cookie })).status).toBe(403);
      expect((await api.call("GET", "/api/ops/overview", { cookie: admin.cookie })).status).toBe(200);
      expect((await api.call("GET", "/api/ops/overview", { headers: { "x-ops-token": "wrong" } })).status).toBe(401);
      expect((await api.call("GET", "/api/ops/overview", { headers: { "x-ops-token": "ops-secret-token-xyz" } })).status).toBe(200);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("returns services, users, ATS fill rates, AI spend, daily series, and recent errors", async () => {
    const admin = await api.signup("ops-metrics@example.com");
    const { job: j1 } = await seedJob(api.db, { company: "Stripe", title: "Staff Frontend" });
    const { job: j2 } = await seedJob(api.db, { company: "Linear", title: "Product Engineer" });
    await seedApplication(api.db, admin.user.id, j1.id, { status: "submitted" });
    await seedApplication(api.db, admin.user.id, j2.id, { status: "failed", error: "Captcha wall" });
    const today = new Date().toISOString().slice(0, 10);
    await api.db.insert(systemLlmUsage).values({
      day: today,
      model: "gpt-4.1-mini",
      promptTokens: 120_000,
      completionTokens: 25_000,
      cachedTokens: 40_000,
      costMicros: 145_000,
      calls: 42,
    }).onConflictDoNothing();

    const res = await api.call("GET", "/api/ops/overview?days=7", { cookie: admin.cookie });
    expect(res.status).toBe(200);
    expect(res.json.onboarding.steps.map((s: { step: string }) => s.step)).toEqual(["resume", "contact", "preferences", "done"]);
    expect(res.json.windowDays).toBe(7);
    expect(res.json.services).toHaveLength(8);
    expect(res.json.users.total).toBeGreaterThanOrEqual(1);
    expect(res.json.applications.fillSuccessRate7d).toBe(50);
    expect(res.json.applications.byAts.some((a: { ats: string }) => a.ats === "greenhouse")).toBe(true);
    expect(res.json.ai.tokens7d).toBeGreaterThanOrEqual(145_000);
    expect(res.json.ai.usd7d).toBeGreaterThanOrEqual(0.14);
    expect(res.json.dailySeries).toHaveLength(7);
    expect(res.json.recentErrors[0]).toMatchObject({ companyName: "Linear", error: "Captcha wall" });
  });
});
