import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sessions, users } from "@norinote/db";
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
    expect(res.json.user).toMatchObject({ email: "grace@example.com", name: "Grace Hopper", emailVerifiedAt: null });
    const setCookie = res.headers.getSetCookie().find((c) => c.startsWith("norinote_session="))!;
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).not.toMatch(/Secure/i);
    const cookie = cookieOf(res.headers)!;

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
    expect(u!.passwordHash).toMatch(/^scrypt\$/);
    expect(u!.passwordHash).not.toContain("plain-text-password");
  });

  it("marks the cookie Secure in production", async () => {
    const prod = await makeApi({ config: { secureCookies: true, production: true } });
    const res = await prod.call("POST", "/api/auth/signup", { body: { email: "p@example.com", password: "long enough pw" } });
    expect(res.headers.getSetCookie().find((c) => c.startsWith("norinote_session="))).toMatch(/Secure/);
    await prod.close();
  });

  it("rejects a duplicate email, a bad email and a short password", async () => {
    await api.signup("dup@example.com");
    expect((await api.call("POST", "/api/auth/signup", { body: { email: "dup@example.com", password: "another-password" } })).status).toBe(409);
    expect((await api.call("POST", "/api/auth/signup", { body: { email: "not-an-email", password: "another-password" } })).status).toBe(400);
    const short = await api.call("POST", "/api/auth/signup", { body: { email: "short@example.com", password: "abc" } });
    expect(short.status).toBe(400);
    expect(short.json.error).toBe("Invalid request");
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
  it("keeps the account but reports verification mail failures and preserves password recovery", async () => {
    const fresh = await makeApi({ mailer: { send: async () => { throw new Error("Provider unavailable"); } } });
    try {
      const email = "delivery@example.test";
      const signup = await fresh.call("POST", "/api/auth/signup", { body: { email, password: "test-password" } });
      expect(signup.status).toBe(201);
      expect(signup.json.verificationSent).toBe(false);
      const cookie = cookieOf(signup.headers)!;
      const resend = () => fresh.call("POST", "/api/auth/resend-verification", { cookie, body: {} });
      for (let i = 0; i < 3; i++) expect((await resend()).status).toBe(503);
      expect((await resend()).status).toBe(429);
      expect((await fresh.call("POST", "/api/auth/forgot-password", { body: { email } })).status).toBe(200);
    } finally {
      await fresh.close();
    }
  });

  it("verifies the email once with the emailed link", async () => {
    const before = api.mails.length;
    const { cookie } = await api.signup("verify@example.com", undefined, undefined, { verified: false });
    const mail = api.mails.slice(before).find((m) => m.to === "verify@example.com")!;
    expect(mail.text).toContain(`${api.config.webUrl}/verify-email?token=`);
    const token = tokenIn(mail.text);
    expect((await api.call("POST", "/api/auth/verify-email", { body: { token } })).status).toBe(200);
    expect((await api.call("GET", "/api/auth/session", { cookie })).json.user.emailVerifiedAt).toBeTruthy();
    expect((await api.call("POST", "/api/auth/verify-email", { body: { token } })).status).toBe(400);
    expect((await api.call("POST", "/api/auth/resend-verification", { cookie, body: {} })).json).toEqual({ ok: true, verified: true });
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

  it("keeps just the latest reset link when two requests overlap", async () => {
    const { user } = await api.signup("reset-links@example.test");
    const before = api.mails.length;
    const request = () => api.call("POST", "/api/auth/forgot-password", { body: { email: user.email } });
    await Promise.all([request(), request()]);
    const mails = api.mails.slice(before);
    expect(mails).toHaveLength(2);
    const statuses = await Promise.all(mails.map(async (mail) => (await api.call("POST", "/api/auth/reset-password", {
      body: { token: tokenIn(mail.text), password: "updated-password" },
    })).status));
    expect(statuses.sort()).toEqual([200, 400]);
  });

  it("answers forgot-password the same for an unknown address and sends nothing", async () => {
    const before = api.mails.length;
    const res = await api.call("POST", "/api/auth/forgot-password", { body: { email: "ghost@example.com" } });
    expect(res.json).toEqual({ ok: true });
    expect(api.mails.length).toBe(before);
  });
});

describe("sessions, password change, account deletion", () => {
  it("lists sessions, revokes one and all the others", async () => {
    const a = await api.signup("multi@example.com");
    const second = await api.call("POST", "/api/auth/login", { body: { email: "multi@example.com", password: a.password }, headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Safari/605.1.15" } });
    const secondCookie = cookieOf(second.headers)!;
    const third = await api.call("POST", "/api/auth/login", { body: { email: "multi@example.com", password: a.password } });
    const thirdCookie = cookieOf(third.headers)!;

    const list = await api.call("GET", "/api/auth/sessions", { cookie: a.cookie });
    expect(list.json).toHaveLength(3);
    expect(list.json.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    expect(list.json.some((s: { device: string }) => s.device === "Safari on macOS")).toBe(true);

    const other = list.json.find((s: { current: boolean }) => !s.current);
    expect((await api.call("DELETE", `/api/auth/sessions/${other.id}`, { cookie: a.cookie })).status).toBe(200);
    expect((await api.call("DELETE", `/api/auth/sessions/${other.id}`, { cookie: a.cookie })).status).toBe(404);

    const revoked = await api.call("POST", "/api/auth/sessions/revoke-others", { cookie: a.cookie, body: {} });
    expect(revoked.json.revoked).toBe(1);
    expect((await api.call("GET", "/api/auth/session", { cookie: a.cookie })).status).toBe(200);
    expect((await api.call("GET", "/api/auth/session", { cookie: secondCookie })).status).toBe(401);
    expect((await api.call("GET", "/api/auth/session", { cookie: thirdCookie })).status).toBe(401);
    const remaining = await api.call("GET", "/api/auth/sessions", { cookie: a.cookie });
    expect(remaining.json).toHaveLength(1);
  });

  it("excludes expired devices and denies expired cookies without affecting another user", async () => {
    const a = await api.signup("expiry-a@example.test");
    const b = await api.signup("expiry-b@example.test");
    const login = await api.call("POST", "/api/auth/login", { body: { email: a.user.email, password: a.password } });
    const list = await api.call("GET", "/api/auth/sessions", { cookie: a.cookie });
    const other = list.json.find((s: { current: boolean }) => !s.current);
    await api.db.update(sessions).set({ expiresAt: new Date(0) }).where(eq(sessions.id, other.id));
    expect((await api.call("GET", "/api/auth/sessions", { cookie: a.cookie })).json).toMatchObject([{ current: true }]);
    expect((await api.call("GET", "/api/auth/session", { cookie: cookieOf(login.headers)! })).status).toBe(401);
    expect((await api.call("GET", "/api/auth/session", { cookie: b.cookie })).json.user.id).toBe(b.user.id);
  });

  it("cannot revoke another user's session", async () => {
    const a = await api.signup("own-a@example.com");
    const b = await api.signup("own-b@example.com");
    const bSessions = await api.call("GET", "/api/auth/sessions", { cookie: b.cookie });
    const res = await api.call("DELETE", `/api/auth/sessions/${bSessions.json[0].id}`, { cookie: a.cookie });
    expect(res.status).toBe(404);
    expect((await api.call("GET", "/api/auth/session", { cookie: b.cookie })).status).toBe(200);
  });

  it("changes the password after checking the current one", async () => {
    const { cookie } = await api.signup("change@example.com", "first-password-1");
    const other = await api.call("POST", "/api/auth/login", { body: { email: "change@example.com", password: "first-password-1" } });
    await api.call("POST", "/api/auth/forgot-password", { body: { email: "change@example.com" } });
    const token = tokenIn(api.mails.at(-1)!.text);
    expect(token).not.toBe("");
    expect((await api.call("POST", "/api/auth/change-password", { cookie, body: { current: "wrong-one-here", next: "second-password-2" } })).status).toBe(403);
    expect((await api.call("POST", "/api/auth/change-password", { cookie, body: { current: "first-password-1", next: "second-password-2" } })).status).toBe(200);
    expect((await api.call("GET", "/api/auth/session", { cookie })).status).toBe(200);
    expect((await api.call("GET", "/api/auth/session", { cookie: cookieOf(other.headers)! })).status).toBe(401);
    expect((await api.call("POST", "/api/auth/reset-password", { body: { token, password: "third-password-3" } })).status).toBe(400);
    expect((await api.call("POST", "/api/auth/login", { body: { email: "change@example.com", password: "second-password-2" } })).status).toBe(200);
  });

  it("persists contact and screening data separately from login and other accounts", async () => {
    const a = await api.signup("owner-a@example.test");
    const b = await api.signup("owner-b@example.test");
    const body = { email: "contact@example.test", noticePeriodWeeks: 4 };
    expect((await api.call("PUT", "/api/profile", { cookie: a.cookie, body })).status).toBe(200);
    expect((await api.call("PUT", "/api/profile", { cookie: a.cookie, body: { noticePeriodWeeks: 2.5 } })).status).toBe(400);
    expect((await api.call("GET", "/api/me", { cookie: a.cookie })).json).toMatchObject({
      user: { email: a.user.email }, profile: body,
    });
    expect((await api.call("DELETE", "/api/auth/account", { cookie: a.cookie, body: { confirm: a.user.email } })).status).toBe(200);
    expect((await api.call("GET", "/api/me", { cookie: b.cookie })).json).toMatchObject({
      user: { email: b.user.email }, profile: { email: b.user.email, noticePeriodWeeks: null },
    });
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
    await fresh.signup("limit@example.com");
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
    const fresh = await makeApi();
    for (let i = 0; i < 8; i++) expect((await fresh.call("POST", "/api/auth/signup", { body: { email: `s${i}@example.com`, password: "long enough pw" } })).status).toBe(201);
    expect((await fresh.call("POST", "/api/auth/signup", { body: { email: "s9@example.com", password: "long enough pw" } })).status).toBe(429);
    for (let i = 0; i < 3; i++) expect((await fresh.call("POST", "/api/auth/forgot-password", { body: { email: "s1@example.com" } })).status).toBe(200);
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

  it("also allows the landing site, and points account-email links at it", async () => {
    const site = await makeApi({ config: { landingUrl: "https://norinote.example" } });
    const pre = await site.app.request("/api/auth/session", { method: "OPTIONS", headers: { origin: "https://norinote.example", "access-control-request-method": "POST" } });
    expect(pre.headers.get("access-control-allow-origin")).toBe("https://norinote.example");
    // Every method the routes use, so the browser's preflight passes for edits (PATCH) and deletes too.
    const methods = (pre.headers.get("access-control-allow-methods") ?? "").split(",").map((m) => m.trim());
    expect(methods).toEqual(expect.arrayContaining(["GET", "POST", "PUT", "PATCH", "DELETE"]));
    const res = await site.call("POST", "/api/auth/signup", { body: { email: "landing@example.com", password: "long enough pw" }, headers: { origin: "https://norinote.example" } });
    expect(res.status).toBeLessThan(300);
    expect(site.mails.at(-1)?.text).toContain("https://norinote.example/verify-email?token=");
    await site.close();
  });

  it("serves the health check without a session", async () => {
    const res = await api.call("GET", "/api/health");
    expect(res.status).toBe(200);
    expect(res.json.ok).toBe(true);
  });
});

describe("Google OAuth", () => {
  function googleApi() {
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("oauth2.googleapis.com/token")) {
        return new Response(JSON.stringify({ access_token: "g-token-123" }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.includes("openidconnect.googleapis.com/v1/userinfo")) {
        return new Response(JSON.stringify({ email: "google.user@example.com", email_verified: true, name: "Grace Hopper" }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response("not found", { status: 404 });
    };

    return makeApi({
      config: { googleClientId: "cid-123", googleClientSecret: "csec-456", landingUrl: "https://norinote.example" },
      previewFetch: mockFetch,
    });
  }

  it.each([
    { verified: false, expected: 401 },
    { verified: true, expected: 200 },
  ])("checks existing sessions and password after Google sign-in (previously verified: $verified)", async ({ verified, expected }) => {
    const gApi = await googleApi();
    try {
      const email = "google.user@example.com";
      const { cookie, password, user } = await gApi.signup(email, undefined, undefined, { verified });
      const login = () => gApi.call("POST", "/api/auth/login", { body: { email, password } });
      const second = await login();
      expect(second.status).toBe(200);

      const start = await gApi.call("GET", "/api/auth/google/start");
      const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
      const callback = await gApi.call("GET", `/api/auth/google/callback?code=abc&state=${encodeURIComponent(state)}`, {
        cookie: cookieOf(start.headers, "norinote_oauth_state")!,
      });
      const owner = await gApi.call("GET", "/api/auth/session", { cookie: cookieOf(callback.headers)! });
      expect(owner.json.user.id).toBe(user.id);
      expect(owner.json.user.emailVerifiedAt).toBeTruthy();

      for (const previous of [cookie, cookieOf(second.headers)!]) {
        expect.soft((await gApi.call("GET", "/api/auth/session", { cookie: previous })).status).toBe(expected);
      }
      expect((await login()).status).toBe(expected);
    } finally {
      await gApi.close();
    }
  });

  it("reports provider availability and completes verified Google sign-up with CSRF state checks", async () => {
    expect((await api.call("GET", "/api/auth/providers")).json).toEqual({ google: false });
    const gApi = await googleApi();
    try {
      expect((await gApi.call("GET", "/api/auth/providers")).json).toEqual({ google: true });

      // 1. Start sets state cookie and redirects to Google
      const startRes = await gApi.app.request("http://localhost:4000/api/auth/google/start?next=/overview");
      expect(startRes.status).toBe(302);
      const loc = startRes.headers.get("location") ?? "";
      expect(loc).toContain("https://accounts.google.com/o/oauth2/v2/auth");
      const state = new URL(loc).searchParams.get("state") ?? "";
      expect(state.length).toBeGreaterThan(20);
      const stateCookie = (startRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
      expect(stateCookie).toContain("norinote_oauth_state=");

      // 2. Bad state is rejected cleanly back to /signin?oauth_error=...
      const badCb = await gApi.app.request(`http://localhost:4000/api/auth/google/callback?code=abc&state=wrong`, {
        headers: { cookie: stateCookie },
      });
      expect(badCb.status).toBe(302);
      expect(badCb.headers.get("location")).toContain("/signin?oauth_error=");

      // 3. Valid state creates auto-verified user, sets session cookie, redirects to /onboarding
      const okCb = await gApi.app.request(`http://localhost:4000/api/auth/google/callback?code=abc&state=${encodeURIComponent(state)}`, {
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
    } finally {
      await gApi.close();
    }
  });
});
