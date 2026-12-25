import { createHash, randomBytes } from "node:crypto";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { deleteAccountFiles, purgeAccountBackups, queryRows, sql } from "@norinote/db";
import { safeEqual } from "@norinote/telegram";
import { exchangeGoogleCode, googleAuthorizeUrl, googleReady } from "../auth/google.js";
import { authenticate, clearSessionCookie, accountName, ensureProfile, requireUser, startSession } from "../auth/session.js";
import { authRequest, deleteIdentity, grant, identity, resetToken, setSignupConflict, signOut } from "../auth/supabase.js";
import { HttpError, iso, parseBody } from "../http.js";
import { existingAccountEmail } from "../mailer.js";
import { readOnboarding } from "../profile-model.js";
import { clientIp, enforce } from "../security.js";
import type { AppContext, AppEnv, Ctx, SessionUser } from "../types.js";
import { exportAccount } from "../auth/export.js";

const HOUR = 3_600_000;
const email = z.string().trim().toLowerCase().max(320).pipe(z.email());
const password = z.string().min(8, "Use at least 8 characters").max(200);

const Signup = z.object({ email, password, name: z.string().trim().max(200).optional() });
const Login = z.object({ email, password: z.string().min(1).max(200) });
const Forgot = z.object({ email });
const Reset = z.object({ token: z.string().min(10).max(200), password });
const Verify = z.object({ token: z.string().min(10).max(200) });
const Change = z.object({ current: z.string().min(1).max(200), next: password });
const Delete = z.object({ confirm: z.string().max(320) });

export function userView(user: SessionUser, name: string | null) {
  return { id: user.id, email: user.email, name, emailVerifiedAt: iso(user.emailVerifiedAt), createdAt: user.createdAt.toISOString() };
}

/** "Chrome on Windows" from a user agent, for the session list. */
export function deviceName(ua: string | null): string {
  if (!ua) return "Unknown device";
  const browser = /edg\//i.test(ua) ? "Edge" : /opr\/|opera/i.test(ua) ? "Opera" : /chrome|crios/i.test(ua) ? "Chrome" : /firefox|fxios/i.test(ua) ? "Firefox" : /safari/i.test(ua) ? "Safari" : null;
  const os = /windows/i.test(ua) ? "Windows" : /iphone|ipad|ios/i.test(ua) ? "iOS" : /android/i.test(ua) ? "Android" : /mac os|macintosh/i.test(ua) ? "macOS" : /linux/i.test(ua) ? "Linux" : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? "Unknown device";
}

const incorrect = new HttpError(401, "Incorrect email or password");
const invalidLink = new HttpError(400, "This link is invalid or has expired. Request a new one.");
const oauthState = z.object({ state: z.string().length(43), verifier: z.string().length(64), nonce: z.string().length(43), next: z.string().nullable(), expires: z.number() });

const signedUp = z.object({ id: z.uuid(), identities: z.array(z.unknown()).nullish(), user_metadata: z.object({ signup: z.unknown().optional() }).nullish() });

export function authRoutes(ctx: Ctx): Hono<AppEnv> {
  const r = new Hono<AppEnv>();
  const auth = requireUser(ctx);
  const { db, config } = ctx;
  const site = config.landingUrl ?? config.webUrl;
  const google = googleReady(ctx);
  const limit = (c: AppContext, action: string, max: number, window = HOUR) =>
    enforce(ctx.limiter, `${action}:ip:${clientIp(c, config)}`, max, window, "Too many attempts. Try again later.");
  // Supabase emails a known address at most once a minute and answers 429 in between, but never does for an unknown one.
  // Holding every address to the same wait keeps that difference from showing who has an account.
  const MAIL_WAIT = 65_000;
  const updatePassword = (token: string, password: string) => authRequest(ctx, "/user", {
    token, method: "PUT", body: { password }, failure: new HttpError(400, "Could not update password. Try a different password."),
  });
  // Revokes sessions after the main step already succeeded, so a failure here must not report that step as failed.
  const revoke = (token: string, scope: "local" | "others" | "global") =>
    signOut(ctx, token, scope).catch(() => ctx.log(`[accounts] ${scope} session cleanup failed`));
  // Supabase answers sooner when it has no email to send. Holding every answer to a floor hides that.
  const evenly = async <T>(work: Promise<T>): Promise<T> => {
    const [done] = await Promise.allSettled([work, new Promise((r) => setTimeout(r, config.mailAnswerMs))]);
    if (done.status === "rejected") throw done.reason;
    return done.value;
  };
  const view = async (user: SessionUser) => ({ user: userView(user, await accountName(db, user.id)) });

  // Remembers which browser signed up. Supabase keeps the first sign-up's data together with its password, so a match on
  // confirmation means this browser chose the password now in use, and may be signed in.
  const signupCookie = config.secureCookies ? "__Host-norinote_signup" : "norinote_signup";
  const signupSecret = (c: AppContext) => /^[\w-]{43}$/.exec(getCookie(c, signupCookie) ?? "")?.[0];
  const signupProof = (secret: string, email: string) => createHash("sha256").update(`${secret}\n${email}`).digest("base64url");
  const keepSignup = (c: AppContext, secret: string) => setCookie(c, signupCookie, secret, {
    httpOnly: true, sameSite: "Lax", secure: config.secureCookies, path: "/", maxAge: HOUR / 1000,
  });

  /** What a repeated sign-up needs. Runs after the answer has gone, so neither its text nor its timing tells who has an account. */
  async function afterSignup(answer: unknown, body: { email: string; password: string }, isNew: (proof: unknown) => boolean) {
    const user = signedUp.parse(answer);
    // Supabase lists no identities when the address already has a confirmed account, and sends nothing itself.
    if (!user.identities?.length) {
      if (ctx.limiter.hit(`existing-account:${body.email}`, 3, HOUR) === 0) await ctx.mailer.send({ to: body.email, ...existingAccountEmail(site, google) });
      return;
    }
    if (isNew(user.user_metadata?.signup)) return;
    // Someone signed up with this address before. Only "not confirmed" proves that this password is the one it kept.
    const unconfirmed = new HttpError(403, "unconfirmed");
    const pair = await grant(ctx, "/token?grant_type=password", { body, unconfirmed }).catch((err: unknown) => err === unconfirmed ? "same" as const : null);
    if (pair === "same") return;
    if (pair) return revoke(pair.access_token, "local");
    await setSignupConflict(ctx, user.id, true).catch(() => setSignupConflict(ctx, user.id, true));
  }

  r.post("/signup", async (c) => {
    limit(c, "signup", 8);
    const { email, password, name } = await parseBody(c, Signup);
    enforce(ctx.limiter, `mail:resend-verification:${email}`, 1, MAIL_WAIT, "An email for this address was requested a moment ago.");
    const known = signupSecret(c);
    const secret = known ?? randomBytes(32).toString("base64url");
    const proof = signupProof(secret, email);
    let answer: unknown;
    try {
      answer = await evenly(authRequest(ctx, "/signup", {
        body: { email, password, data: { name, signup: proof } },
        failure: new HttpError(400, "Could not sign up. Check your email and password."),
      }));
    } catch (err) {
      // Nothing was sent, so a corrected password need not wait.
      if (!(err instanceof HttpError && err.status === 429)) ctx.limiter.undo(`mail:resend-verification:${email}`);
      throw err;
    }
    keepSignup(c, secret);
    void afterSignup(answer, { email, password }, (first) => !known && first === proof).catch(() => ctx.log("[accounts] sign-up follow-up failed"));
    // Never disclose whether this address already exists, or sign in before confirmation.
    return c.json({ ok: true }, 201);
  });

  r.post("/login", async (c) => {
    limit(c, "login", 20, HOUR / 4);
    const body = await parseBody(c, Login);
    enforce(ctx.limiter, `login:email:${body.email}`, 8, HOUR / 4, "Too many sign-in attempts. Try again later.");
    const pair = await grant(ctx, "/token?grant_type=password", {
      body, agent: c.req.header("user-agent"), failure: incorrect,
      unconfirmed: new HttpError(403, "Confirm your email first. Open the link we emailed you, or send a new one.", undefined, undefined, "email_not_confirmed"),
    });
    try {
      return c.json(await view(await startSession(ctx, c, pair)));
    } catch (err) {
      if (!(err instanceof HttpError && err.status === 401)) throw err;
      await revoke(pair.access_token, "local");
      throw incorrect;
    }
  });

  r.post("/logout", async (c) => {
    try {
      await authenticate(ctx, c);
      await signOut(ctx, c.get("accessToken"), "local");
    } catch (err) {
      // Keep the cookie when Supabase could not be reached: trying again must still revoke this session.
      if (!(err instanceof HttpError && err.status === 401)) throw err;
    }
    clearSessionCookie(ctx, c);
    return c.json({ ok: true });
  });

  r.get("/session", auth, async (c) => c.json(await view(c.get("user"))));

  const oauthCookie = config.secureCookies ? "__Host-norinote_oauth" : "norinote_oauth";
  r.get("/providers", (c) => c.json({ google }));
  r.get("/google/start", (c) => {
    limit(c, "oauth", 30, HOUR / 4);
    if (!google) throw new HttpError(503, "Google sign-in is not configured.");
    const secrets = { state: randomBytes(32).toString("base64url"), verifier: randomBytes(48).toString("base64url"), nonce: randomBytes(32).toString("base64url") };
    const next = c.req.query("next")?.slice(0, 500) ?? null;
    const expires = ctx.now().getTime() + 600_000;
    // Ties Google's answer to this browser.
    setCookie(c, oauthCookie, JSON.stringify({ ...secrets, next, expires }), {
      httpOnly: true, sameSite: "Lax", secure: config.secureCookies, path: "/", maxAge: 600,
    });
    return c.redirect(googleAuthorizeUrl(ctx, secrets));
  });

  r.get("/google/callback", async (c) => {
    limit(c, "callback", 30, HOUR / 4);
    const raw = getCookie(c, oauthCookie);
    deleteCookie(c, oauthCookie, { path: "/", secure: config.secureCookies });
    const fail = (reason = "google_failed") => c.redirect(`${site}/signin?oauth_error=${reason}`);
    const code = c.req.query("code");
    if (c.req.query("error") === "access_denied") return fail("google_cancelled");
    if (google && !raw) return fail("google_state");
    if (!google || !raw || !code || c.req.query("error")) return fail();
    try {
      const saved = oauthState.parse(JSON.parse(raw));
      if (saved.expires <= ctx.now().getTime() || !safeEqual(c.req.query("state") ?? "", saved.state)) return fail("google_state");
      const tokens = await exchangeGoogleCode(ctx, code, saved.verifier);
      // Supabase checks Google's signature, our client ID and the nonce, then finds or creates the account.
      const pair = await grant(ctx, "/token?grant_type=id_token", {
        body: { provider: "google", id_token: tokens.id_token, access_token: tokens.access_token, nonce: saved.nonce },
        agent: c.req.header("user-agent"),
      });
      // Google has proved who owns the inbox, so an earlier disputed password is replaced and the account opens.
      const who = identity.parse(await authRequest(ctx, "/user", { method: "GET", token: pair.access_token }));
      if (who.app_metadata?.signup_conflict) {
        await updatePassword(pair.access_token, randomBytes(32).toString("base64url"));
        await setSignupConflict(ctx, who.id, false);
      }
      const user = await startSession(ctx, c, pair);
      const onboarded = readOnboarding(await ensureProfile(db, user.id)).step === "done";
      const destination = saved.next?.startsWith("/") ? new URL(saved.next, site) : null;
      const next = destination?.origin === new URL(site).origin
        ? destination.pathname + destination.search + destination.hash : "/dashboard";
      return c.redirect(site + (onboarded ? next : "/onboarding"));
    } catch {
      return fail();
    }
  });

  for (const action of ["forgot-password", "resend-verification"] as const) {
    r.post(`/${action}`, async (c) => {
      limit(c, action, 10);
      const { email } = await parseBody(c, Forgot);
      enforce(ctx.limiter, `mail:${action}:${email}`, 1, MAIL_WAIT, "Please wait a minute before asking for another email.");
      enforce(ctx.limiter, `${action}:${email}`, 3, HOUR, "Too many requests. Try again later.");
      const recovery = action === "forgot-password";
      const secret = signupSecret(c);
      // The new link lasts another hour, so this browser stays recognised as long.
      if (!recovery && secret) keepSignup(c, secret);
      try {
        await evenly(authRequest(ctx, recovery ? "/recover" : "/resend", { body: recovery ? { email } : { email, type: "signup" } }));
      } catch (err) {
        if (!(err instanceof HttpError) || err.status === 503 || err.status === 429) throw err;
      }
      return c.json({ ok: true });
    });
  }

  r.post("/verify-email", async (c) => {
    limit(c, "verify", 30);
    const { token } = await parseBody(c, Verify);
    const pair = await grant(ctx, "/verify", { body: { token_hash: token, type: "signup" }, agent: c.req.header("user-agent"), failure: invalidLink });
    // The address is confirmed from here on, so nothing below may report that as failed.
    const who = identity.safeParse(await authRequest(ctx, "/user", { method: "GET", token: pair.access_token }).catch(() => null)).data;
    if (who?.app_metadata?.signup_conflict) {
      const reset = await resetToken(ctx, who.email).catch(() => null);
      await revoke(pair.access_token, "local");
      return c.json({ ok: true, signedIn: false, choosePassword: true, resetToken: reset });
    }
    // Only the browser that signed up is signed in, and never over another account: a forwarded link must not switch accounts.
    const secret = signupSecret(c);
    const proof = who?.user_metadata?.signup;
    if (who && secret && typeof proof === "string" && safeEqual(proof, signupProof(secret, who.email.toLowerCase())) && !(await hasSession(c))) {
      try {
        await startSession(ctx, c, pair);
        deleteCookie(c, signupCookie, { path: "/", secure: config.secureCookies });
        return c.json({ ok: true, signedIn: true });
      } catch {
        ctx.log("[accounts] sign-in after confirmation failed");
      }
    }
    await revoke(pair.access_token, "local");
    return c.json({ ok: true, signedIn: false });
  });

  /** Whether this browser is signed in already; when Supabase cannot say, assume it is. */
  const hasSession = (c: AppContext) => !getCookie(c, config.cookieName) ? Promise.resolve(false)
    : authenticate(ctx, c).then(() => true, (err: unknown) => !(err instanceof HttpError && err.status === 401));

  r.post("/reset-password", async (c) => {
    limit(c, "reset", 20);
    const body = await parseBody(c, Reset);
    const pair = await grant(ctx, "/verify", { body: { token_hash: body.token, type: "recovery" }, failure: invalidLink });
    try {
      const who = identity.safeParse(await updatePassword(pair.access_token, body.password)).data;
      if (who?.app_metadata?.signup_conflict) await setSignupConflict(ctx, who.id, false);
    } catch (err) {
      await revoke(pair.access_token, "local");
      if (err instanceof HttpError && err.status === 400) {
        throw new HttpError(422, "Password rejected. Request a new link and choose a different password.");
      }
      throw new HttpError(503, "Could not confirm the change. Request a new reset link.");
    }
    // Supabase already ended every other session with the password change; this ends the recovery session itself.
    await revoke(pair.access_token, "global");
    return c.json({ ok: true });
  });

  r.post("/change-password", auth, async (c) => {
    const user = c.get("user");
    enforce(ctx.limiter, `password:user:${user.id}`, 10, HOUR, "Too many attempts. Try again later.");
    const body = await parseBody(c, Change);
    const failure = new HttpError(403, "Your current password is not right");
    const proof = await grant(ctx, "/token?grant_type=password", { body: { email: user.email, password: body.current }, failure });
    try {
      const current = identity.safeParse(await authRequest(ctx, "/user", { method: "GET", token: proof.access_token }));
      if (!current.success || current.data.id !== user.id) throw failure;
    } finally {
      await signOut(ctx, proof.access_token, "local");
    }
    await updatePassword(c.get("accessToken"), body.next);
    await revoke(c.get("accessToken"), "others");
    return c.json({ ok: true });
  });

  const devices = (userId: string) => queryRows<{ id: string; agent: string | null; created: Date; expires: Date | null }>(db,
    sql`SELECT id, user_agent AS agent, created_at AS created, least(not_after, created_at + ${config.sessionDays}::int * interval '1 day') AS expires FROM auth.sessions
      WHERE user_id = ${userId} AND created_at + ${config.sessionDays}::int * interval '1 day' > now()
      AND (not_after IS NULL OR not_after > now()) ORDER BY created_at`);
  r.get("/sessions", auth, async (c) => {
    const rows = await devices(c.get("user").id);
    return c.json(rows.map((s) => ({
      id: s.id, current: s.id === c.get("sessionId"), device: deviceName(s.agent), createdAt: s.created, expiresAt: s.expires,
    })));
  });
  r.post("/sessions/revoke-others", auth, async (c) => {
    const rows = await devices(c.get("user").id);
    await signOut(ctx, c.get("accessToken"), "others");
    return c.json({ revoked: rows.filter((s) => s.id !== c.get("sessionId")).length });
  });

  r.get("/export", auth, async (c) => {
    enforce(ctx.limiter, `export:${c.get("user").id}`, 5, HOUR, "Too many exports. Try again later.");
    c.header("Content-Disposition", 'attachment; filename="nori-account.json"');
    return c.json(await exportAccount(db, c.get("user")));
  });

  r.delete("/account", auth, async (c) => {
    const user = c.get("user");
    const body = await parseBody(c, Delete);
    if (body.confirm.trim().toLowerCase() !== user.email) throw new HttpError(400, "Type your account email to confirm");
    if (!config.secretKey) throw new HttpError(503, "Account deletion is not configured.");
    try {
      await purgeAccountBackups(db, user.id);
    } catch {
      ctx.log("[accounts] backup purge failed");
      throw new HttpError(503, "Could not remove backup files. Please retry account deletion.");
    }
    // The cascade durably queues erasure before losing the account's file references.
    await deleteIdentity(ctx, user.id);
    await deleteAccountFiles({ db, target: "api", root: config.artifactsDir, files: ctx.files, production: config.production }, user.id)
      .catch(() => ctx.log("[accounts] cleanup deferred"));
    clearSessionCookie(ctx, c);
    return c.json({ ok: true });
  });

  return r;
}
