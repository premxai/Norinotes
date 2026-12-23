import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { ApiMetrics } from "./metrics.js";
import { makeApi, type Api } from "./testkit.js";

let api: Api;
beforeAll(async () => { api = await makeApi(); });
afterAll(() => api.close());

describe("security hardening", () => {
  it("ignores spoofed fly-client-ip on non-Fly hosts so login rate limits cannot be bypassed", async () => {
    const email = "spoof-check@example.com";
    // Exhaust login:ip limit (20 per 15m) with rotating fake Fly-Client-IP headers from the same real proxy IP.
    const realIp = "203.0.113.44";
    for (let i = 0; i < 20; i++) {
      const res = await api.call("POST", "/api/auth/login", {
        body: { email: `user${i}@example.com`, password: "wrong-password" },
        headers: { "x-forwarded-for": realIp, "cf-connecting-ip": `192.0.2.${i + 1}`, "fly-client-ip": `198.51.100.${i + 1}` },
      });
      expect(res.status).toBe(401);
    }
    const blocked = await api.call("POST", "/api/auth/login", {
      body: { email, password: "wrong-password" },
      headers: { "x-forwarded-for": realIp, "fly-client-ip": "198.51.100.250" },
    });
    expect(blocked.status).toBe(429);
  });

  it("blocks cross-site state-changing requests via Sec-Fetch-Site and multipart Referer", async () => {
    const s = await api.signup("csrf-check@example.com");
    const crossSite = await api.call("POST", "/api/auth/logout", {
      cookie: s.cookie,
      headers: { "sec-fetch-site": "cross-site" },
    });
    expect(crossSite.status).toBe(403);

    const form = new FormData();
    form.append("file", new File(["hello"], "resume.txt", { type: "text/plain" }));
    const badMultipart = await api.call("POST", "/api/profile/resume-file", {
      cookie: s.cookie,
      form,
      headers: { referer: "https://evil.example/attack" },
    });
    expect(badMultipart.status).toBe(403);
  });

  it("sets Strict-Transport-Security when served over HTTPS", async () => {
    const res = await api.call("GET", "/api/health", {
      headers: { "x-forwarded-proto": "https" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("strict-transport-security")).toContain("max-age=31536000");
  });

  it("gates detailed /api/health/ai counts behind OPS_TOKEN when configured", async () => {
    vi.stubEnv("OPS_TOKEN", "ops-secret-123");
    try {
      const pub = await api.call("GET", "/api/health/ai");
      expect(pub.status).toBe(200);
      expect(pub.json.recentSpecs).toBeUndefined();
      expect(pub.json.ruleBased).toBeUndefined();

      const ops = await api.call("GET", "/api/health/ai", { headers: { "x-ops-token": "ops-secret-123" } });
      expect(ops.status).toBe(200);
      expect(typeof ops.json.recentSpecs).toBe("number");
      expect(typeof ops.json.ruleBased).toBe("number");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("applies tighter AI/external-fetch caps to unverified accounts", async () => {
    const unverified = await api.signup("unverified-cap@example.com", "correct horse battery", "Test", { verified: false });
    for (let i = 0; i < 5; i++) {
      const r = await api.call("POST", "/api/nori/chat", { cookie: unverified.cookie, body: { message: `hello ${i}` } });
      expect(r.status).not.toBe(429);
    }
    const sixth = await api.call("POST", "/api/nori/chat", { cookie: unverified.cookie, body: { message: "hello 6" } });
    expect(sixth.status).toBe(429);
    expect(sixth.json.error).toMatch(/Confirm your email/i);
  });
});

it("reports slow and failed requests by route template, never raw paths or exceptions", async () => {
  const log = vi.fn();
  const metrics = new ApiMetrics();
  const app = createApp({ config: api.config, db: api.db, enqueue: async () => null, log, metrics });
  app.get("/api/test/:value", () => { throw new Error("private exception"); });
  app.get("/api/slow/:value", (c) => {
    vi.advanceTimersByTime(2_100);
    return c.json({ ok: true });
  });
  vi.useFakeTimers();
  try {
    expect((await app.request("/api/test/private-path")).status).toBe(500);
    expect((await app.request("/api/slow/private-path")).status).toBe(200);
    expect(log.mock.calls.map(([line]) => JSON.parse(line))).toMatchObject([
      { event: "api.error", route: "/api/test/:value", status: 500, error: "Error" },
      { event: "api.slow", route: "/api/slow/:value", ms: 2100 },
    ]);
    expect(JSON.stringify([log.mock.calls, metrics.snapshot()])).not.toContain("private");
  } finally {
    vi.useRealTimers();
  }
});
