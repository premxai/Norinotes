import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { deleteAccountFiles, queryRows, sql, eq, profiles, sessions, users } from "@norinote/db";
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
    api.limiter.reset();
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

describe("sign-up and confirmation edge cases", () => {
  const jar = (...replies: { headers: Headers }[]) => {
    const kept = new Map<string, string>();
    for (const r of replies) for (const c of r.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const at = pair!.indexOf("=");
      if (pair!.slice(at + 1)) kept.set(pair!.slice(0, at), pair!.slice(at + 1));
      else kept.delete(pair!.slice(0, at));
    }
    return [...kept].map(([k, v]) => `${k}=${v}`).join("; ");
  };
  const make = async (config: Partial<Api["config"]> = {}) => {
    const g = await makeApi({ config });
    const post = (path: string, body: unknown, cookie = "") => g.call("POST", `/api/auth/${path}`, { body, cookie });
    const lastToken = () => tokenIn(g.mails.at(-1)!.text);
    const again = async (body: { email: string; password: string }, cookie = "") => { g.limiter.reset(); return post("signup", body, cookie); };
    return { g, post, lastToken, again };
  };
  const first = { email: "person@example.test", password: "first-password-1" };

  it("signs in the browser that signed up, once, and names its device", async () => {
    const { g, post, lastToken } = await make();
    const up = await post("signup", first);
    const set = up.headers.getSetCookie().find((c) => c.startsWith("norinote_signup="))!;
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/SameSite=Lax/i);
    expect(set).toMatch(/Max-Age=3600/i);
    const token = lastToken();
    const done = await g.call("POST", "/api/auth/verify-email", { body: { token }, cookie: jar(up), headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/140" } });
    expect(done.json).toEqual({ ok: true, signedIn: true });
    const cookie = jar(up, done);
    expect(cookie).not.toContain("norinote_signup");
    expect((await g.call("GET", "/api/auth/session", { cookie })).json.user.email).toBe(first.email);
    expect((await g.call("GET", "/api/auth/sessions", { cookie })).json).toMatchObject([{ device: "Chrome on Windows" }]);
    expect((await post("verify-email", { token }, jar(up))).status).toBe(400);
    await g.close();
  });

  it("confirms without signing in for another browser, another address, or a browser already signed in", async () => {
    const { g, post, lastToken } = await make();
    const owner = await g.signup("owner@example.test");
    const mine = await post("signup", first);
    const token = lastToken();
    const other = await post("signup", { email: "other@example.test", password: "other-password-1" });
    const otherToken = lastToken();
    const wrong = await post("verify-email", { token }, jar(other));
    expect(wrong.json).toEqual({ ok: true, signedIn: false });
    expect(cookieOf(wrong.headers)).toBeNull();
    const busy = await post("verify-email", { token: otherToken }, `${owner.cookie}; ${jar(other)}`);
    expect(busy.json).toEqual({ ok: true, signedIn: false });
    expect(cookieOf(busy.headers)).toBeNull();
    expect((await g.call("GET", "/api/auth/session", { cookie: owner.cookie })).json.user.id).toBe(owner.user.id);
    expect((await post("login", first, jar(mine))).status).toBe(200);
    await g.close();
  });

  it("still knows the browser after a repeated sign-up or a new link", async () => {
    const { g, post, lastToken, again } = await make();
    const up = await post("signup", first);
    const twice = await again(first, jar(up));
    g.limiter.reset();
    const resent = await post("resend-verification", { email: first.email }, jar(twice));
    expect(resent.headers.getSetCookie().join()).toMatch(/norinote_signup=.*Max-Age=3600/);
    expect((await post("verify-email", { token: lastToken() }, jar(up, twice, resent))).json.signedIn).toBe(true);
    await g.close();
  });

  it("tells the owner of an existing account by email, with the same answer as a new address", async () => {
    const { g, post, again } = await make({ googleEnabled: true, googleClientId: "id", googleClientSecret: "secret", apiUrl: "https://api.example", landingUrl: "https://site.example" });
    const owner = await g.signup("owner@example.test");
    const before = g.mails.length;
    const known = await again({ email: " Owner@Example.test ", password: "another-password" });
    const unknown = await post("signup", { email: "fresh@example.test", password: "another-password" });
    expect([known.status, known.json]).toEqual([unknown.status, unknown.json]);
    const shape = (r: typeof known) => r.headers.getSetCookie().map((c) => c.replace(/=[\w-]{43}/, "="));
    expect(shape(known)).toEqual(shape(unknown));
    const notice = () => g.mails.slice(before).filter((m) => m.to === owner.user.email);
    await vi.waitFor(() => expect(notice()).toHaveLength(1));
    expect(notice()[0]!.subject).toBe("You already have a Nori account");
    for (const part of ["https://site.example/signin", "https://site.example/forgot-password", "Continue with Google"]) expect(notice()[0]!.text).toContain(part);
    expect((await post("signup", { email: "owner@example.test", password: "another-password" })).status).toBe(429);
    expect((await post("login", { email: owner.user.email, password: owner.password })).status).toBe(200);
    await g.close();
  });

  it("sends at most three of those emails an hour, and a failed one changes nothing", async () => {
    let clock = Date.now();
    let tries = 0;
    const g = await makeApi({ limiter: new RateLimiter(() => clock), mailer: { send: async () => { tries += 1; throw new Error("down"); } } });
    await g.signup("owner@example.test");
    for (let i = 0; i < 5; i++) {
      clock += 66_000;
      expect((await g.call("POST", "/api/auth/signup", { body: { email: "owner@example.test", password: "another-password" } })).status).toBe(201);
    }
    expect(tries).toBe(3);
    await g.close();
  });

  it("gives a disputed address to whoever owns the inbox, never to an earlier password", async () => {
    const { g, post, lastToken, again } = await make();
    const stranger = await post("signup", first);
    const mine = { ...first, password: "second-password-2" };
    const up = await again(mine);
    await vi.waitFor(async () => expect((await g.conflict(first.email))).toBe(true));
    const done = await post("verify-email", { token: lastToken() }, jar(up));
    expect(done.json).toMatchObject({ ok: true, signedIn: false, choosePassword: true, resetToken: expect.any(String) });
    for (const body of [first, mine]) {
      const res = await post("login", body, jar(stranger));
      expect([res.status, res.json.error]).toEqual([401, "Incorrect email or password"]);
      expect(cookieOf(res.headers)).toBeNull();
    }
    expect((await post("reset-password", { token: done.json.resetToken, password: "chosen-password-3" })).status).toBe(200);
    expect((await post("login", first)).status).toBe(401);
    expect((await post("login", { ...first, password: "chosen-password-3" })).status).toBe(200);
    await g.close();
  });

  it("keeps a disputed account shut when Supabase cannot make or finish the reset", async () => {
    const { g, post, lastToken, again } = await make();
    await post("signup", first);
    await again({ ...first, password: "second-password-2" });
    await vi.waitFor(async () => expect((await g.conflict(first.email))).toBe(true));
    g.provider.setAdminStatus(503);
    expect((await post("verify-email", { token: lastToken() })).json).toEqual({ ok: true, signedIn: false, choosePassword: true, resetToken: null });
    expect((await post("login", first)).status).toBe(401);
    await post("forgot-password", { email: first.email });
    expect((await post("reset-password", { token: lastToken(), password: "chosen-password-3" })).status).toBe(503);
    g.provider.setAdminStatus(200);
    g.limiter.reset();
    await post("forgot-password", { email: first.email });
    expect((await post("reset-password", { token: lastToken(), password: "chosen-password-4" })).status).toBe(200);
    expect((await post("login", { ...first, password: "chosen-password-4" })).status).toBe(200);
    await g.close();
  });

  it("does not dispute a repeated sign-up with the same password", async () => {
    const { g, post, lastToken, again } = await make();
    await post("signup", first);
    await again(first);
    await new Promise((r) => setTimeout(r, 50));
    expect(await g.conflict(first.email)).toBe(false);
    expect((await post("verify-email", { token: lastToken() })).json).toEqual({ ok: true, signedIn: false });
    expect((await post("login", first)).status).toBe(200);
    await g.close();
  });

  it("says how long to wait, and does not make a refused sign-up wait", async () => {
    const { g, post } = await make();
    await post("signup", first);
    const soon = await post("resend-verification", { email: first.email });
    expect(soon.status).toBe(429);
    expect(soon.json.retryAfter).toBeGreaterThan(55);
    expect((await post("login", first)).json).toMatchObject({ code: "email_not_confirmed" });
    g.provider.setSignupStatus(422);
    expect((await post("signup", { email: "weak@example.test", password: "password" })).status).toBe(400);
    g.provider.setSignupStatus(200);
    expect((await post("signup", { email: "weak@example.test", password: "a-better-password" })).status).toBe(201);
    await g.close();
  });

  it("treats capitals and spaces as one address and a +tag as its own", async () => {
    const { g, post, lastToken } = await make();
    await post("signup", { email: "  Ann+Jobs@Example.Test ", password: first.password });
    expect(g.mails.at(-1)!.to).toBe("ann+jobs@example.test");
    await post("verify-email", { token: lastToken() });
    expect((await post("login", { email: "ANN+jobs@example.test", password: first.password })).status).toBe(200);
    expect((await post("login", { email: "ann@example.test", password: first.password })).status).toBe(401);
    await g.close();
  });

  it("holds every email answer to the same least time", async () => {
    const { g, post } = await make({ mailAnswerMs: 250 });
    for (const path of ["signup", "forgot-password", "resend-verification"]) {
      const from = performance.now();
      await post(path, { email: `${path}@example.test`, password: "long enough pw" });
      expect(performance.now() - from).toBeGreaterThan(240);
    }
    await g.close();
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

  it("blocks deletion during a backup or failed purge and removes only this user's snapshots on retry", async () => {
    const { cookie, user } = await api.signup("purge@example.com");
    const scope = createHash("sha256").update(`user:${user.id}`).digest("hex");
    const prefix = `norinote/artifacts/${scope}/`;
    const copies = new Set([prefix + "day1/0", prefix + "day1/manifest.json", prefix + "day2/0", "norinote/artifacts/other/day2/0"]);
    let busy = true;
    let denied = true;
    let fenced = false;
    vi.stubEnv("BACKUP_BUCKET", "vault").stubEnv("BACKUP_REGION", "us-west-1")
      .stubEnv("BACKUP_ACCESS_KEY_ID", "fake").stubEnv("BACKUP_SECRET_ACCESS_KEY", "fake");
    vi.stubGlobal("fetch", async (request: Request) => {
      const url = new URL(request.url);
      const key = url.pathname.slice("/vault/".length);
      if (url.searchParams.has("versioning")) return new Response("<VersioningConfiguration/>");
      if (request.method === "PUT" && key === `norinote/control/deleted/${scope}`) {
        fenced = true;
        return new Response();
      }
      if (key === `norinote/control/writing/${scope}` && fenced) return new Response(null, { status: busy ? 200 : 404 });
      if (request.method === "DELETE" && !denied) {
        copies.delete(key);
        return new Response();
      }
      if (url.searchParams.get("prefix") === prefix) {
        const keys = [...copies].filter((k) => k.startsWith(prefix));
        return new Response(`<ListBucketResult><KeyCount>${keys.length}</KeyCount>${keys.map((k) => `<Key>${k}</Key>`).join("")}</ListBucketResult>`);
      }
      return new Response(null, { status: 403 });
    });
    try {
      const remove = () => api.call("DELETE", "/api/auth/account", { cookie, body: { confirm: "purge@example.com" } });
      expect((await remove()).status).toBe(503);
      expect(fenced).toBe(true);
      busy = false;
      expect((await remove()).status).toBe(503);
      expect((await api.call("GET", "/api/auth/session", { cookie })).status).toBe(200);
      denied = false;
      expect((await remove()).status).toBe(200);
      expect([...copies]).toEqual(["norinote/artifacts/other/day2/0"]);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("keeps provider-initiated deletions queued when backup removal fails", async () => {
    const { user } = await api.signup("provider-purge@example.com");
    await api.db.execute(sql`DELETE FROM auth.users WHERE id=${user.id}`);
    const sweep = async () => {
      await api.db.execute(sql`UPDATE account_file_cleanup SET retry_at=now() WHERE owner_id=${user.id}`);
      await deleteAccountFiles({ db: api.db, files: null, root: api.artifactsDir, target: "api", production: false }, user.id);
      return queryRows(api.db, sql`SELECT first_pass FROM account_file_cleanup WHERE owner_id=${user.id} AND target='api'`);
    };
    vi.stubEnv("BACKUP_BUCKET", "vault").stubEnv("BACKUP_REGION", "us-west-1")
      .stubEnv("BACKUP_ACCESS_KEY_ID", "test").stubEnv("BACKUP_SECRET_ACCESS_KEY", "test");
    let offline = true;
    vi.stubGlobal("fetch", async (req: Request) => {
      if (offline) return new Response(null, { status: 503 });
      if (req.method === "PUT") return new Response();
      if (req.url.includes("versioning")) return new Response("<VersioningConfiguration/>");
      if (req.url.includes("/writing/")) return new Response(null, { status: 404 });
      return new Response("<ListBucketResult><KeyCount>0</KeyCount></ListBucketResult>");
    });
    try {
      expect(await sweep()).toEqual([{ first_pass: null }]);
      offline = false;
      expect(await sweep()).toHaveLength(1);
      expect(await sweep()).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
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
  const google = { googleEnabled: true, googleClientId: "google-client", googleClientSecret: "google-secret", apiUrl: "https://api.example", landingUrl: "https://site.example" };
  const failed = "https://site.example/signin?oauth_error=google_failed";
  const expired = "https://site.example/signin?oauth_error=google_state";
  const start = async (g: Api, next?: string) => {
    const res = await g.app.request("/api/auth/google/start" + (next ? "?next=" + encodeURIComponent(next) : ""));
    const location = res.headers.get("location")!;
    return { res, location, params: new URL(location).searchParams, cookie: res.headers.get("set-cookie")!.split(";")[0]! };
  };
  const callback = (g: Api, query: Record<string, string>, cookie = "", agent = "Mozilla/5.0 (Windows NT 10.0) Chrome/140") =>
    g.app.request("/api/auth/google/callback?" + new URLSearchParams(query), { headers: { cookie, "user-agent": agent } });

  it("offers Google only when the switch and both Google values are set", async () => {
    for (const missing of [{}, { googleEnabled: false }, { googleClientId: undefined }, { googleClientSecret: undefined }]) {
      const g = await makeApi({ config: { ...google, ...missing } });
      const ready = Object.keys(missing).length === 0;
      expect((await g.call("GET", "/api/auth/providers")).json).toEqual({ google: ready });
      expect((await g.call("GET", "/api/auth/google/start")).status).toBe(ready ? 302 : 503);
      await g.close();
    }
  });

  it("signs up through Nori's own address and passes the nonce and access token to Supabase", async () => {
    const g = await makeApi({ config: google });
    try {
      const pending = { email: "google.user@example.com", password: "pending-password" };
      expect((await g.call("POST", "/api/auth/signup", { body: pending })).status).toBe(201);

      const { res, location, params, cookie } = await start(g, "/overview");
      expect(location.startsWith("https://accounts.google.com/o/oauth2/v2/auth?")).toBe(true);
      expect(location).not.toContain("test.invalid");
      expect(Object.fromEntries(params)).toMatchObject({
        client_id: "google-client", redirect_uri: "https://api.example/api/auth/google/callback", response_type: "code",
        scope: "openid email profile", code_challenge_method: "S256", nonce: expect.stringMatching(/^[0-9a-f]{64}$/),
      });
      const set = res.headers.get("set-cookie")!;
      expect(set).toMatch(/HttpOnly/i);
      expect(set).toMatch(/Max-Age=600/i);
      const saved = JSON.parse(decodeURIComponent(cookie.slice(cookie.indexOf("=") + 1)));
      expect(params.get("state")).toBe(saved.state);
      // The raw nonce and verifier stay in the cookie.
      expect(location).not.toContain(saved.nonce);
      expect(location).not.toContain(saved.verifier);

      g.provider.authorize(location);
      const done = await callback(g, { code: "abc", state: saved.state }, cookie);
      expect(done.headers.get("location")).toBe("https://site.example/onboarding");
      expect(g.provider.sent.grant).toMatchObject({ provider: "google", access_token: "google-access", nonce: saved.nonce });
      expect(done.headers.getSetCookie().some((c) => /^norinote_oauth=;/.test(c))).toBe(true);
      const session = { cookie: cookieOf(done.headers)! };
      expect((await g.call("GET", "/api/auth/session", session)).json.user).toMatchObject({
        email: pending.email, name: "Grace Hopper", emailVerifiedAt: expect.any(String),
      });
      expect((await g.call("GET", "/api/auth/sessions", session)).json[0].device).toBe("Chrome on Windows");
      expect((await g.call("POST", "/api/auth/login", { body: pending })).status).toBe(401);
    } finally {
      await g.close();
    }
  });

  it("opens a disputed address for its Google owner and drops the earlier password", async () => {
    const g = await makeApi({ config: google });
    try {
      const pending = { email: "google.user@example.com", password: "stranger-password" };
      await g.call("POST", "/api/auth/signup", { body: pending });
      g.limiter.reset();
      await g.call("POST", "/api/auth/signup", { body: { ...pending, password: "owner-password-1" } });
      await vi.waitFor(async () => expect(await g.conflict(pending.email)).toBe(true));
      const { location, params, cookie } = await start(g);
      g.provider.authorize(location);
      const done = await callback(g, { code: "abc", state: params.get("state")! }, cookie);
      expect((await g.call("GET", "/api/auth/session", { cookie: cookieOf(done.headers)! })).status).toBe(200);
      expect((await g.call("POST", "/api/auth/login", { body: pending })).status).toBe(401);
      expect(await g.conflict(pending.email)).toBe(false);
    } finally {
      await g.close();
    }
  });

  it("keeps an existing owner's account and password, and only returns to Nori's pages", async () => {
    const g = await makeApi({ config: google });
    try {
      const owner = await g.signup("google.user@example.com");
      await g.db.update(profiles).set({ preferences: { onboarding: { step: "done" } } }).where(eq(profiles.userId, owner.user.id));
      for (const next of ["/jobs?view=saved&q=eng#results", "//other.test/a", "/\\other.test", "https://other.test"]) {
        const { location, params, cookie } = await start(g, next);
        g.provider.authorize(location);
        const done = await callback(g, { code: "abc", state: params.get("state")! }, cookie);
        expect(done.headers.get("location")).toBe("https://site.example" + (next.startsWith("/jobs") ? next : "/dashboard"));
        expect((await g.call("GET", "/api/auth/session", { cookie: cookieOf(done.headers)! })).json.user.id).toBe(owner.user.id);
      }
      const login = await g.call("POST", "/api/auth/login", { body: { email: owner.user.email, password: owner.password } });
      expect(login.json.user.id).toBe(owner.user.id);
    } finally {
      await g.close();
    }
  });

  it("refuses a wrong, missing, expired or cancelled answer before contacting Google", async () => {
    let clock = Date.now();
    const g = await makeApi({ config: google, now: () => new Date(clock) });
    try {
      const { location, params, cookie } = await start(g);
      const state = params.get("state")!;
      g.provider.authorize(location);
      const other = await start(g);
      const refused = [
        await callback(g, { code: "abc", state: "x".repeat(43) }, cookie),
        await callback(g, { code: "abc" }, cookie),
        await callback(g, { code: "abc", state }),
        await callback(g, { code: "abc", state }, other.cookie),
        await callback(g, { code: "abc", state }, "norinote_oauth=broken"),
        await callback(g, { error: "access_denied", state }, cookie),
      ];
      clock += 601_000;
      refused.push(await callback(g, { code: "abc", state }, cookie));
      const cancelled = "https://site.example/signin?oauth_error=google_cancelled";
      expect(refused.map((r) => r.headers.get("location"))).toEqual([expired, expired, expired, expired, failed, cancelled, expired]);
      for (const res of refused) {
        expect(cookieOf(res.headers)).toBeNull();
      }
      expect(g.provider.sent.exchange).toBeUndefined();
    } finally {
      await g.close();
    }
  });

  it("fails without detail or a session when Google or Supabase refuses, or the nonce does not match", async () => {
    const g = await makeApi({ config: google });
    try {
      const attempt = async (tamper: (location: string) => string = (l) => l) => {
        const { location, params, cookie } = await start(g);
        g.provider.authorize(tamper(location));
        const res = await callback(g, { code: "abc", state: params.get("state")! }, cookie);
        expect(res.headers.get("location")).toBe(failed);
        expect(cookieOf(res.headers)).toBeNull();
      };
      g.provider.setGoogleStatus(400);
      await attempt();
      expect(g.provider.sent.grant).toBeUndefined();
      g.provider.setGoogleStatus(200);
      g.provider.setIdTokenStatus(400);
      await attempt();
      g.provider.setIdTokenStatus(200);
      await attempt((l) => l.replace(/nonce=\w+/, "nonce=" + "0".repeat(64)));
      await attempt((l) => l.replace(/code_challenge=[\w-]+/, "code_challenge=another-browser"));
      expect(await g.db.select().from(users)).toHaveLength(0);
    } finally {
      await g.close();
    }
  });
});
