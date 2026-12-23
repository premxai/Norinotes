import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { companies, sql } from "@norinote/db";
import { createServerErrorAlert } from "./server-errors.js";
import { createApp } from "./app.js";
import { makeApi, type Api } from "./testkit.js";

describe("createServerErrorAlert", () => {
  it("alerts when failures keep coming, sooner for sign-in, and never for health checks or 4xx", () => {
    let clock = 0;
    const sent: string[] = [];
    const seen = createServerErrorAlert((key, text) => sent.push(`${key}: ${text}`), () => clock);
    for (let i = 0; i < 9; i++) {
      seen("GET", "/api/health/ai", 503, "");
      seen("POST", "/api/auth/login", 401, "HttpError 401");
      seen("POST", "/api/auth/login", 429, "HttpError 429");
      seen("GET", "/api/jobs", 500, "TypeError");
      clock += 3 * 60_000; // never five within ten minutes
    }
    expect(sent).toEqual([]);
    for (let i = 0; i < 3; i++) seen("POST", "/api/auth/login", 503, "HttpError 503");
    expect(sent).toEqual(["server-errors:account: Nori API: 3 sign-in or account requests failed in the last 10 minutes. Latest: POST /api/auth/login, HttpError 503."]);
  });
});

describe("in the API", () => {
  let api: Api;
  beforeAll(async () => { api = await makeApi(); });
  afterAll(() => api.close());

  it("reports a sign-in outage with the route only: no address, password or email", async () => {
    const sent: string[] = [];
    const app = createApp({
      db: api.db, config: api.config, enqueue: async () => null, log: () => undefined, files: null,
      authFetch: async () => { throw new Error("private provider detail"); }, alert: (_key, text) => sent.push(text),
    });
    for (let i = 0; i < 3; i++) {
      const res = await app.request("/api/auth/login?next=private", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "private@example.test", password: "private password" }) });
      expect(res.status).toBe(503);
    }
    expect(sent).toEqual(["Nori API: 3 sign-in or account requests failed in the last 10 minutes. Latest: POST /api/auth/login, HttpError 503."]);
  });

  it("GET /api/health/worker is 503 once no board was read for half an hour", async () => {
    expect((await api.call("GET", "/api/health/worker")).status).toBe(200);
    await api.db.insert(companies).values({ atsType: "greenhouse", atsToken: "w", name: "W", lastPolledAt: new Date(Date.now() - 31 * 60_000) });
    const down = await api.call("GET", "/api/health/worker");
    expect(down.status).toBe(503);
    expect(Object.keys(down.json).sort()).toEqual(["ok", "time"]);
    await api.db.execute(sql`UPDATE companies SET last_polled_at = now()`);
    expect((await api.call("GET", "/api/health/worker")).status).toBe(200);
  });
});
