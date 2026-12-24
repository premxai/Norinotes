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
    expect(Object.keys(down.json).sort()).toEqual(["ok"]);
    await api.db.execute(sql`UPDATE companies SET last_polled_at = now()`);
    expect((await api.call("GET", "/api/health/worker")).status).toBe(200);
  });

  it("GET /api/health/worker asks the database once for many callers, also when it is down, and says no more than no", async () => {
    let clock = Date.now();
    let queries = 0;
    let fail: (err: Error) => void = () => undefined;
    const db = { execute: () => { queries++; return new Promise((_, reject) => { fail = reject; }); } } as unknown as typeof api.db;
    // Production, so the 30-second memory is on.
    const app = createApp({
      db, config: { ...api.config, production: true }, now: () => new Date(clock), enqueue: async () => null, log: () => undefined, files: null,
    });
    const call = (i: number) => app.request("/api/health/worker", { headers: { "fly-client-ip": `10.0.0.${i}` } });
    const many = Promise.all(Array.from({ length: 20 }, (_, i) => call(i)));
    await new Promise((r) => setTimeout(r, 20));
    expect(queries).toBe(1);
    fail(new Error("connect postgres://user:pw@host"));
    for (const res of await many) {
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ ok: false });
    }
    clock += 29_000;
    expect((await call(30)).status).toBe(503);
    expect(queries).toBe(1);
    clock += 1_000;
    void call(31);
    await new Promise((r) => setTimeout(r, 20));
    expect(queries).toBe(2);
  });

  it("answers normally without an alert chat", async () => {
    const app = createApp({
      db: api.db, config: api.config, enqueue: async () => null, log: () => undefined, files: null, alert: null,
      authFetch: async () => { throw new Error("down"); },
    });
    for (let i = 0; i < 4; i++) {
      const res = await app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "a@example.test", password: "some password" }) });
      expect(res.status).toBe(503);
    }
  });
});
