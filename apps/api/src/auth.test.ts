import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, profiles, sessions, users } from "@norinote/db";
import { RateLimiter } from "./security.js";
import { makeApi, type Api } from "./testkit.js";
import { cookieOf } from "./testkit.js";

let api: Api;
beforeAll(async () => { api = await makeApi(); });
afterAll(() => api.close());

const tokenIn = (text: string) => decodeURIComponent(/token=([^\s&]+)/.exec(text)?.[1] ?? "");

describe("signup, session, logout, login", () => {
  it("creates an account, sets an httpOnly lax cookie and answers /session", async () => {
    const res = await api.call("POST", "/api/auth/signup", { body: { email: "Grace@Example.com ", password: "hopper-1906-cobol", name: "Grace Hopper" } });
    expect(res.status).toBe(201);
    expect(cookieOf(res.headers)).toBeNull();
    const body = { email: "grace@example.com", password: "hopper-1906-cobol" };
    const early = await api.call("POST", "/api/auth/login", { body });
    expect(early.status).toBe(403);
    expect(early.json.error).toMatch(/Confirm your email first/);
    expect((await api.call("POST", "/api/auth/login", { body: { ...body, password: "wrong-password" } })).json.error).toBe("Incorrect email or password");
    const token = tokenIn(api.mails.at(-1)!.text);
    expect((await api.call("POST", "/api/auth/verify-email", { body: { token } })).status).toBe(200);
    const login = await api.call("POST", "/api/auth/login", { body });
    expect(login.json.user).toMatchObject({ email: body.email, name: "Grace Hopper" });
    const setCookie = login.headers.getSetCookie().find((c) => c.startsWith("norinote_session="))!;
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).not.toMatch(/Secure/i);
    const cookie = cookieOf(login.headers)!;

    const session = await api.call("GET", "/api/auth/session", { cookie });
    expect(session.status).toBe(200);
    expect(session.json.user.email).toBe("grace@example.com");

    expect((await api.call("GET", "/api/auth/session")).status).toBe(401);
    expect((await api.call("GET", "/api/auth/session", { cookie: "norinote_session=nope" })).status).toBe(401);
  });

  it("never stores the cookie token or the password in clear", async () => {
    const { cookie } = await api.signup("clear@example.com", "plain-text-password");
    const token = cookie.split("=")[1]!;
    const stored = await api.db.select({ id: sessions.id }).from(sessions);
    expect(stored.map((s) => s.id)).not.toContain(token);
    const [u] = await api.db.select().from(users).where(eq(users.email, "clear@example.com"));
    expect(u!.passwordHash).toBeNull();
    expect(u!.authId).toBe(u!.id);
    expect(stored).toHaveLength(0);
  });

  it("marks the cookie Secure in production", async () => {
    const prod = await makeApi({ config: { secureCookies: true, production: true } });
    await prod.signup("p@example.com", "long enough pw");
    const res = await prod.call("POST", "/api/auth/login", { body: { email: "p@example.com", password: "long enough pw" } });
    expect(res.headers.getSetCookie().find((c) => c.startsWith("norinote_session="))).toMatch(/Secure/);
    await prod.close();
  });

  it("hides duplicate accounts and rejects invalid input", async () => {
    await api.signup("dup@example.com");
    expect((await api.call("POST", "/api/auth/signup", { body: { email: "dup@example.com", password: "another-password" } })).status).toBe(201);
    expect((await api.call("POST", "/api/auth/signup", { body: { email: "not-an-email", password: "another-password" } })).status).toBe(400);
    const short = await api.call("POST", "/api/auth/signup", { body: { email: "short@example.com", password: "abc" } });
    expect(short.status).toBe(400);
    expect(short.json.error).toBe("Invalid request");
  });

  it("keeps the cookie when sign-out cannot be confirmed, so a retry revokes the session", async () => {
    const { cookie } = await api.signup("logout-retry@example.test");
    api.provider.setLogoutStatus(503);
    try {
      const failed = await api.call("POST", "/api/auth/logout", { cookie });
      expect(failed.status).toBe(503);
      expect(failed.headers.getSetCookie()).toEqual([]);
    } finally {
      api.provider.setLogoutStatus(204);
    }
    const retried = await api.call("POST", "/api/auth/logout", { cookie });
    expect(retried.status).toBe(200);
    expect(retried.headers.getSetCookie().join()).toMatch(/norinote_session=;/);
    expect((await api.call("GET", "/api/auth/session", { cookie })).status).toBe(401);
  });

  it("logs out (the cookie stops working) and logs back in", async () => {
    const { cookie, password } = await api.signup("loop@example.com");
    const out = await api.call("POST", "/api/auth/logout", { cookie });
    expect(out.status).toBe(200);
    expect((await api.call("GET", "/api/auth/session", { cookie })).status).toBe(401);

    const bad = await api.call("POST", "/api/auth/login", { body: { email: "loop@example.com", password: "wrong-password" } });
    expect(bad.status).toBe(401);
    expect(bad.json.error).toBe("Incorrect email or password");
    expect((await api.call("POST", "/api/auth/login", { body: { email: "nobody@example.com", password: "wrong-password" } })).json.error).toBe("Incorrect email or password");

    const good = await api.call("POST", "/api/auth/login", { body: { email: "LOOP@example.com", password } });
    expect(good.status).toBe(200);
    expect((await api.call("GET", "/api/auth/session", { cookie: cookieOf(good.headers)! })).status).toBe(200);
  });
});

describe("email verification and password reset", () => {
  it("verifies the email once with the emailed link", async () => {
    const before = api.mails.length;
    const body = { email: "verify@example.com", password: "long enough pw" };
    await api.call("POST", "/api/auth/signup", { body });
    const mail = api.mails.slice(before).find((m) => m.to === body.email)!;
    const token = tokenIn(mail.text);
    expect((await api.call("POST", "/api/auth/reset-password", { body: { token, password: body.password } })).status).toBe(400);
    expect((await api.call("POST", "/api/auth/verify-email", { body: { token } })).status).toBe(200);
    expect((await api.call("POST", "/api/auth/login", { body })).json.user.emailVerifiedAt).toBeTruthy();
    expect((await api.call("POST", "/api/auth/verify-email", { body: { token } })).status).toBe(400);
      });

  it("makes every address wait the same before another email, so throttling reveals nothing", async () => {
    const known = await api.signup("wait-known@example.test");
    for (const email of [known.user.email, "wait-unknown@example.test"]) {
      const statuses: number[] = [];
      for (let i = 0; i < 2; i++) statuses.push((await api.call("POST", "/api/auth/forgot-password", { body: { email } })).status);
      expect(statuses).toEqual([200, 429]);
    }
    await api.call("POST", "/api/auth/signup", { body: { email: "wait-new@example.test", password: "long enough pw" } });
    for (const email of [known.user.email, "wait-new@example.test"]) {
      expect((await api.call("POST", "/api/auth/resend-verification", { body: { email } })).status).toBe(429);
    }
  });

  it("reports success once the main step is done, even if session cleanup fails", async () => {
    const { cookie, user, password } = await api.signup("cleanup@example.test");
    await api.call("POST", "/api/auth/forgot-password", { body: { email: user.email } });
    const token = tokenIn(api.mails.at(-1)!.text);
    await api.call("POST", "/api/auth/signup", { body: { email: "cleanup-2@example.test", password } });
    const confirmation = tokenIn(api.mails.at(-1)!.text);
    api.provider.setLogoutStatus(503);
    try {
      expect((await api.call("POST", "/api/auth/verify-email", { body: { token: confirmation } })).status).toBe(200);
      expect((await api.call("POST", "/api/auth/reset-password", { body: { token, password: "replacement-pass" } })).status).toBe(200);
    } finally {
      api.provider.setLogoutStatus(204);
    }
    expect((await api.call("GET", "/api/auth/session", { cookie })).status).toBe(401);
    expect((await api.call("POST", "/api/auth/login", { body: { email: user.email, password: "replacement-pass" } })).status).toBe(200);
  });

  it("reports provider throttling and outages without revealing an unknown address", async () => {
    try {
      for (const [status, expected] of [[429, 429], [503, 503], [400, 200]] as const) {
        api.provider.setResendStatus(status);
        expect((await api.call("POST", "/api/auth/resend-verification", { body: { email: `unknown-${status}@example.test` } })).status).toBe(expected);
      }
    } finally {
      api.provider.setResendStatus(200);
    }
  });

  it("requires a new link after a rejected password without revoking existing sessions", async () => {
    const { cookie, password, user } = await api.signup("rejected@example.test");
    await api.call("POST", "/api/auth/forgot-password", { body: { email: user.email } });
    const token = tokenIn(api.mails.at(-1)!.text);
    const reset = await api.call("POST", "/api/auth/reset-password", { body: { token, password } });
    expect(reset.status).toBe(422);
    expect(reset.json.error).toContain("Request a new link");
    expect((await api.call("POST", "/api/auth/reset-password", { body: { token, password: "different-pass" } })).status).toBe(400);
    expect((await api.call("GET", "/api/auth/sessions", { cookie })).json).toMatchObject([{ current: true }]);
  });

  it("resets a password with a one-time token and ends every session", async () => {
    const { cookie } = await api.signup("reset@example.com", "old-password-1");
    const before = api.mails.length;
    const asked = await api.call("POST", "/api/auth/forgot-password", { body: { email: "reset@example.com" } });
    expect(asked.json).toEqual({ ok: true });
    const mail = api.mails.slice(before).find((m) => m.subject.includes("Reset"))!;
    const token = tokenIn(mail.text);

    expect((await api.call("POST", "/api/auth/reset-password", { body: { token: "x".repeat(40), password: "new-password-2" } })).status).toBe(400);
    expect((await api.call("POST", "/api/auth/reset-password", { body: { token, password: "new-password-2" } })).status).toBe(200);
    expect((await api.call("POST", "/api/auth/reset-password", { body: { token, password: "new-password-3" } })).status).toBe(400);

    expect((await api.call("GET", "/api/auth/session", { cookie })).status).toBe(401);
    expect((await api.call("POST", "/api/auth/login", { body: { email: "reset@example.com", password: "old-password-1" } })).status).toBe(401);
    expect((await api.call("POST", "/api/auth/login", { body: { email: "reset@example.com", password: "new-password-2" } })).status).toBe(200);
  });

  it("answers forgot-password the same for an unknown address and sends nothing", async () => {
    const before = api.mails.length;
    const res = await api.call("POST", "/api/auth/forgot-password", { body: { email: "ghost@example.com" } });
    expect(res.json).toEqual({ ok: true });
    expect(api.mails.length).toBe(before);
  });
});

describe("sessions, password change, account deletion", () => {
  it("lists sessions and revokes all other devices", async () => {
    const a = await api.signup("multi@example.com");
    const second = await api.call("POST", "/api/auth/login", { body: { email: "multi@example.com", password: a.password }, headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Safari/605.1.15" } });
    const secondCookie = cookieOf(second.headers)!;
    const third = await api.call("POST", "/api/auth/login", { body: { email: "multi@example.com", password: a.password } });
    const thirdCookie = cookieOf(third.headers)!;

    const list = await api.call("GET", "/api/auth/sessions", { cookie: a.cookie });
    expect(list.json).toHaveLength(3);
    expect(list.json.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    expect(list.json.some((s: { device: string }) => s.device === "Safari on macOS")).toBe(true);

    const revoked = await api.call("POST", "/api/auth/sessions/revoke-others", { cookie: a.cookie, body: {} });
    expect(revoked.json.revoked).toBe(2);
    expect((await api.call("GET", "/api/auth/session", { cookie: a.cookie })).status).toBe(200);
    expect((await api.call("GET", "/api/auth/session", { cookie: secondCookie })).status).toBe(401);
    expect((await api.call("GET", "/api/auth/session", { cookie: thirdCookie })).status).toBe(401);
    const remaining = await api.call("GET", "/api/auth/sessions", { cookie: a.cookie });
    expect(remaining.json).toHaveLength(1);
  });

  it("cannot revoke another user's session", async () => {
    const a = await api.signup("own-a@example.com");
    const b = await api.signup("own-b@example.com");
    const bSessions = await api.call("GET", "/api/auth/sessions", { cookie: b.cookie });
    const res = await api.call("POST", "/api/auth/sessions/revoke-others", { cookie: a.cookie, body: { userId: b.user.id, id: bSessions.json[0].id } });
    expect(res.json.revoked).toBe(0);
    expect((await api.call("GET", "/api/auth/session", { cookie: b.cookie })).status).toBe(200);
  });

  it("changes the password after checking the current one", async () => {
    const { cookie } = await api.signup("change@example.com", "first-password-1");
    const other = await api.call("POST", "/api/auth/login", { body: { email: "change@example.com", password: "first-password-1" } });
    await api.call("POST", "/api/auth/forgot-password", { body: { email: "change@example.com" } });
    const token = tokenIn(api.mails.at(-1)!.text);
    expect((await api.call("POST", "/api/auth/change-password", { cookie, body: { current: "wrong-one-here", next: "second-password-2" } })).status).toBe(403);
    expect((await api.call("POST", "/api/auth/change-password", { cookie, body: { current: "first-password-1", next: "second-password-2" } })).status).toBe(200);
    expect((await api.call("GET", "/api/auth/session", { cookie })).status).toBe(200);
    expect((await api.call("GET", "/api/auth/session", { cookie: cookieOf(other.headers)! })).status).toBe(401);
    expect((await api.call("POST", "/api/auth/reset-password", { body: { token, password: "third-password-3" } })).status).toBe(400);
    expect((await api.call("POST", "/api/auth/login", { body: { email: "change@example.com", password: "second-password-2" } })).status).toBe(200);
  });

  it("deletes the account only when the email is confirmed", async () => {
    const { cookie, user } = await api.signup("bye@example.com");
    expect((await api.call("DELETE", "/api/auth/account", { cookie, body: { confirm: "someone@else.com" } })).status).toBe(400);
    expect((await api.call("DELETE", "/api/auth/account", { cookie, body: { confirm: "Bye@Example.com" } })).status).toBe(200);
    expect((await api.call("GET", "/api/auth/session", { cookie })).status).toBe(401);
    expect(await api.db.select().from(users).where(eq(users.id, user.id))).toHaveLength(0);
  });
});

describe("rate limits", () => {
  it("blocks repeated login attempts for one account", async () => {
    const fresh = await makeApi();
    await fresh.call("POST", "/api/auth/signup", { body: { email: "limit@example.com", password: "never-confirmed" } });
    const statuses: number[] = [];
    for (let i = 0; i < 10; i++) statuses.push((await fresh.call("POST", "/api/auth/login", { body: { email: "limit@example.com", password: "wrong-password" } })).status);
    expect(statuses.slice(0, 8).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(8)).toEqual([429, 429]);
    const blocked = await fresh.call("POST", "/api/auth/login", { body: { email: "limit@example.com", password: "wrong-password" } });
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(blocked.json.error).toMatch(/Too many/);
    await fresh.close();
  });

  it("limits signups per address and password resets per email", async () => {
    let clock = Date.now();
    const fresh = await makeApi({ limiter: new RateLimiter(() => clock) });
    for (let i = 0; i < 8; i++) expect((await fresh.call("POST", "/api/auth/signup", { body: { email: `s${i}@example.com`, password: "long enough pw" } })).status).toBe(201);
    expect((await fresh.call("POST", "/api/auth/signup", { body: { email: "s9@example.com", password: "long enough pw" } })).status).toBe(429);
    for (let i = 0; i < 3; i++) {
      expect((await fresh.call("POST", "/api/auth/forgot-password", { body: { email: "s1@example.com" } })).status).toBe(200);
      clock += 70_000;
    }
    expect((await fresh.call("POST", "/api/auth/forgot-password", { body: { email: "s1@example.com" } })).status).toBe(429);
    await fresh.close();
  });
});

describe("request guards", () => {
  it("answers errors as { error } and refuses a foreign Origin on writes", async () => {
    const res = await api.call("POST", "/api/auth/login", { body: { email: "x@example.com", password: "whatever-1" }, headers: { origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    expect(res.json).toEqual({ error: "Request origin not allowed" });
    const ok = await api.call("POST", "/api/auth/login", { body: { email: "x@example.com", password: "whatever-1" }, headers: { origin: api.config.webUrl } });
    expect(ok.status).toBe(401);
    const bad = await api.app.request("/api/auth/login", { method: "POST", body: "{nope", headers: { "content-type": "application/json" } });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toBe("Request body is not valid JSON");
    expect((await api.call("GET", "/api/nothing-here")).json).toEqual({ error: "Not found" });
  });

  it("allows credentialed CORS for the web origin only", async () => {
    const pre = await api.app.request("/api/auth/session", { method: "OPTIONS", headers: { origin: api.config.webUrl, "access-control-request-method": "GET" } });
    expect(pre.headers.get("access-control-allow-origin")).toBe(api.config.webUrl);
    expect(pre.headers.get("access-control-allow-credentials")).toBe("true");
    const other = await api.app.request("/api/auth/session", { headers: { origin: "https://evil.example" } });
    expect(other.headers.get("access-control-allow-origin")).not.toBe("https://evil.example");
  });

  it("also allows the landing site", async () => {
    const site = await makeApi({ config: { landingUrl: "https://norinote.example" } });
    const pre = await site.app.request("/api/auth/session", { method: "OPTIONS", headers: { origin: "https://norinote.example", "access-control-request-method": "POST" } });
    expect(pre.headers.get("access-control-allow-origin")).toBe("https://norinote.example");
    // Every method the routes use, so the browser's preflight passes for edits (PATCH) and deletes too.
    const methods = (pre.headers.get("access-control-allow-methods") ?? "").split(",").map((m) => m.trim());
    expect(methods).toEqual(expect.arrayContaining(["GET", "POST", "PUT", "PATCH", "DELETE"]));
    const res = await site.call("POST", "/api/auth/signup", { body: { email: "landing@example.com", password: "long enough pw" }, headers: { origin: "https://norinote.example" } });
    expect(res.status).toBeLessThan(300);
    expect(cookieOf(res.headers)).toBeNull();
    await site.close();
  });

  it("serves the health check without a session", async () => {
    const res = await api.call("GET", "/api/health");
    expect(res.status).toBe(200);
    expect(res.json.ok).toBe(true);
  });
});

describe("Google OAuth", () => {
  it("keeps a verified owner's password and only returns to local filtered pages", async () => {
    const g = await makeApi({ config: { googleEnabled: true, apiUrl: "https://api.example", landingUrl: "https://site.example" } });
    try {
      const owner = await g.signup("google.user@example.com");
      await g.db.update(profiles).set({ preferences: { onboarding: { step: "done" } } }).where(eq(profiles.userId, owner.user.id));
      for (const next of ["/jobs?view=saved&q=eng#results", "//other.test/a", "/\\other.test"]) {
        const start = await g.app.request("/api/auth/google/start?next=" + encodeURIComponent(next));
        g.provider.authorize(new URL(start.headers.get("location")!).searchParams.get("code_challenge")!);
        const cookie = start.headers.get("set-cookie")!.split(";")[0]!;
        const callback = await g.app.request("/api/auth/google/callback?code=abc", { headers: { cookie } });
        expect(callback.headers.get("location")).toBe("https://site.example" + (next.startsWith("/jobs") ? next : "/queue"));
        expect((await g.call("GET", "/api/auth/session", { cookie: cookieOf(callback.headers)! })).json.user.id).toBe(owner.user.id);
      }
      const login = await g.call("POST", "/api/auth/login", { body: { email: owner.user.email, password: owner.password } });
      expect(login.json.user.id).toBe(owner.user.id);
    } finally {
      await g.close();
    }
  });

  it("reports provider availability and completes verified Google sign-up with CSRF state checks", async () => {
    expect((await api.call("GET", "/api/auth/providers")).json).toEqual({ google: false });

    const gApi = await makeApi({ config: {
      googleEnabled: true, apiUrl: "https://api.example", landingUrl: "https://norinote.example",
    } });
    try {
      expect((await gApi.call("GET", "/api/auth/providers")).json).toEqual({ google: true });

      const pending = { email: "google.user@example.com", password: "pending-password" };
      expect((await gApi.call("POST", "/api/auth/signup", { body: pending })).status).toBe(201);
      expect((await gApi.call("POST", "/api/auth/login", { body: pending })).status).toBe(403);

      const startRes = await gApi.app.request("http://localhost:4000/api/auth/google/start?next=/overview");
      expect(startRes.status).toBe(302);
      const loc = startRes.headers.get("location") ?? "";
      const params = new URL(loc).searchParams;
      expect(loc).toContain("https://test.invalid/auth/v1/authorize");
      expect(params.get("redirect_to")).toBe("https://api.example/api/auth/google/callback");
      expect(params.get("code_challenge_method")).toBe("s256");
      const stateCookie = startRes.headers.get("set-cookie")!.split(";")[0]!;
      gApi.provider.authorize("wrong-browser-challenge");
      const badCb = await gApi.app.request("/api/auth/google/callback?code=abc", { headers: { cookie: stateCookie } });
      expect(badCb.headers.get("location")).toContain("/signin?oauth_error=");
      expect(cookieOf(badCb.headers)).toBeNull();
      gApi.provider.authorize(params.get("code_challenge")!);
      const okCb = await gApi.app.request("/api/auth/google/callback?code=abc", {
        headers: { cookie: stateCookie },
      });
      expect(okCb.status).toBe(302);
      expect(okCb.headers.get("location")).toBe("https://norinote.example/onboarding");
      const setCookies = okCb.headers.getSetCookie();
      const sessionCookie = setCookies.find((c) => c.startsWith(`${gApi.config.cookieName}=`))?.split(";")[0] ?? "";
      expect(sessionCookie).toContain(`${gApi.config.cookieName}=`);

      // Session is active and email is already verified
      const sess = await gApi.call("GET", "/api/auth/session", { cookie: sessionCookie });
      expect(sess.status).toBe(200);
      expect(sess.json.user.email).toBe("google.user@example.com");
      expect(sess.json.user.name).toBe("Grace Hopper");
      expect(sess.json.user.emailVerifiedAt).toBeTruthy();
      expect((await gApi.call("POST", "/api/auth/login", { body: pending })).status).toBe(401);
    } finally {
      await gApi.close();
    }
  });
});
