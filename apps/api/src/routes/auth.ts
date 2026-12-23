import { randomBytes } from "node:crypto";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { and, authTokens, eq, gt, isNull, profiles, sessions, users } from "@norinote/db";
import { safeEqual } from "@norinote/telegram";
import { clearSessionCookie, accountName, consumeToken, createSession, issueToken, requireUser, revokeSessions, setSessionCookie } from "../auth/session.js";
import { dummyPasswordHash, hashPassword, sha256, verifyPassword } from "../auth/password.js";
import { HttpError, iso, parseBody } from "../http.js";
import { resetEmail, verificationEmail } from "../mailer.js";
import { readOnboarding } from "../profile-model.js";
import { clientIp, enforce } from "../security.js";
import type { AppEnv, Ctx, SessionUser } from "../types.js";
import { accountFiles, deleteAccountFiles } from "./files.js";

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

async function sendVerification(ctx: Ctx, userId: string, to: string): Promise<boolean> {
  try {
    const token = await issueToken(ctx, userId, "email_verification", 3 * 24 * HOUR);
    await ctx.mailer.send({ to, ...verificationEmail(`${ctx.config.landingUrl ?? ctx.config.webUrl}/verify-email?token=${encodeURIComponent(token)}`) });
    return true;
  } catch (err) {
    ctx.log(`[api] could not send verification email: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

export function authRoutes(ctx: Ctx): Hono<AppEnv> {
  const r = new Hono<AppEnv>();
  const auth = requireUser(ctx);
  const { db } = ctx;

  // Serialize session issuance with password rotation, without holding a lock during scrypt.
  function passwordSession(user: typeof users.$inferSelect, userAgent: string | undefined) {
    return db.transaction(async (tx) => {
      const [current] = await tx.select({ id: users.id }).from(users)
        .where(and(eq(users.id, user.id), eq(users.passwordHash, user.passwordHash))).for("update");
      if (!current) throw new HttpError(401, "Incorrect email or password");
      return createSession({ ...ctx, db: tx }, user.id, userAgent);
    });
  }

  r.post("/signup", async (c) => {
    enforce(ctx.limiter, `signup:${clientIp(c, ctx.config)}`, 8, HOUR, "Too many accounts created from this address. Try again later.");
    const body = await parseBody(c, Signup);
    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, body.email)).limit(1);
    if (existing) throw new HttpError(409, "An account with this email already exists. Sign in instead.");
    const passwordHash = await hashPassword(body.password);
    let created: typeof users.$inferSelect | undefined;
    try {
      [created] = await db.insert(users).values({ email: body.email, passwordHash, createdAt: ctx.now() }).returning();
    } catch {
      // Two signups with the same address at once: the unique index let one through.
      throw new HttpError(409, "An account with this email already exists. Sign in instead.");
    }
    if (!created) throw new Error("user insert returned nothing");
    await db.insert(profiles).values({ userId: created.id, contact: body.name ? { name: body.name } : {} }).onConflictDoNothing();
    const token = await passwordSession(created, c.req.header("user-agent"));
    setSessionCookie(ctx, c, token);
    const verificationSent = await sendVerification(ctx, created.id, created.email);
    return c.json({ verificationSent, user: userView({ id: created.id, email: created.email, emailVerifiedAt: null, createdAt: created.createdAt }, body.name ?? null) }, 201);
  });

  r.post("/login", async (c) => {
    const ip = clientIp(c, ctx.config);
    enforce(ctx.limiter, `login:ip:${ip}`, 20, 15 * 60_000, "Too many sign-in attempts. Wait a few minutes and try again.");
    const body = await parseBody(c, Login);
    enforce(ctx.limiter, `login:email:${body.email}`, 8, 15 * 60_000, "Too many sign-in attempts for this account. Wait a few minutes and try again.");
    const [user] = await db.select().from(users).where(eq(users.email, body.email)).limit(1);
    // Same work whether or not the account exists, so timing does not reveal it.
    const ok = await verifyPassword(body.password, user?.passwordHash ?? (await dummyPasswordHash()));
    if (!user || !ok) throw new HttpError(401, "Incorrect email or password");
    const token = await passwordSession(user, c.req.header("user-agent"));
    setSessionCookie(ctx, c, token);
    return c.json({ user: userView(user, await accountName(db, user.id)) });
  });

  r.post("/logout", async (c) => {
    const token = getCookie(c, ctx.config.cookieName);
    if (token) await db.delete(sessions).where(eq(sessions.id, sha256(token)));
    clearSessionCookie(ctx, c);
    return c.json({ ok: true });
  });

  r.get("/session", auth, async (c) => {
    const user = c.get("user");
    return c.json({ user: userView(user, await accountName(db, user.id)) });
  });

  // ---- Google OAuth 2.0 ("Continue with Google") -----------------------------------------------------------------

  const OAUTH_COOKIE = "norinote_oauth_state";
  const googleEnabled = () => Boolean(ctx.config.googleClientId && ctx.config.googleClientSecret);
  const webBase = () => ctx.config.landingUrl ?? ctx.config.webUrl;
  const googleCallbackUrl = (reqUrl: string) => {
    const base = ctx.config.apiUrl ?? new URL(reqUrl).origin;
    return `${base.replace(/\/+$/, "")}/api/auth/google/callback`;
  };
  const safeRedirectPath = (raw: string | undefined): string | null => {
    if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return null;
    return raw;
  };

  r.get("/providers", (c) => c.json({ google: googleEnabled() }));

  r.get("/google/start", (c) => {
    enforce(ctx.limiter, `oauth:ip:${clientIp(c, ctx.config)}`, 30, 15 * 60_000, "Too many sign-in attempts. Wait a few minutes.");
    if (!googleEnabled()) throw new HttpError(503, "Google sign-in is not configured on this server.");
    const state = randomBytes(24).toString("hex");
    const next = safeRedirectPath(c.req.query("next"));
    const payload = JSON.stringify({ state, next });
    setCookie(c, OAUTH_COOKIE, payload, {
      httpOnly: true,
      sameSite: "Lax",
      secure: ctx.config.secureCookies,
      path: "/api/auth/google",
      maxAge: 600,
    });
    const params = new URLSearchParams({
      client_id: ctx.config.googleClientId!,
      redirect_uri: googleCallbackUrl(c.req.url),
      response_type: "code",
      scope: "openid email profile",
      state,
      prompt: "select_account",
    });
    return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`, 302);
  });

  r.get("/google/callback", async (c) => {
    const failRedirect = (reason: string) => c.redirect(`${webBase()}/signin?oauth_error=${encodeURIComponent(reason)}`, 302);
    if (!googleEnabled()) return failRedirect("Google sign-in is not configured.");

    const oauthErr = c.req.query("error");
    if (oauthErr) {
      deleteCookie(c, OAUTH_COOKIE, { path: "/api/auth/google" });
      return failRedirect("Google sign-in was cancelled.");
    }

    const code = c.req.query("code") ?? "";
    const state = c.req.query("state") ?? "";
    const rawCookie = getCookie(c, OAUTH_COOKIE);
    deleteCookie(c, OAUTH_COOKIE, { path: "/api/auth/google" });

    let saved: { state?: string; next?: string | null } = {};
    try {
      if (rawCookie) saved = JSON.parse(rawCookie) as { state?: string; next?: string | null };
    } catch {
      return failRedirect("Sign-in session expired. Please try again.");
    }
    if (!code || !state || !saved.state || !safeEqual(state, saved.state)) {
      return failRedirect("Sign-in verification failed. Please try again.");
    }

    try {
      const tokenRes = await ctx.previewFetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: ctx.config.googleClientId!,
          client_secret: ctx.config.googleClientSecret!,
          redirect_uri: googleCallbackUrl(c.req.url),
          grant_type: "authorization_code",
        }).toString(),
      });
      if (!tokenRes.ok) return failRedirect("Could not complete Google sign-in. Try again.");
      const tokenJson = (await tokenRes.json()) as { access_token?: string };
      if (!tokenJson.access_token) return failRedirect("Could not complete Google sign-in. Try again.");

      const infoRes = await ctx.previewFetch("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { authorization: `Bearer ${tokenJson.access_token}` },
      });
      if (!infoRes.ok) return failRedirect("Could not read your Google account email.");
      const info = (await infoRes.json()) as { email?: string; email_verified?: boolean; name?: string };
      const normalizedEmail = info.email?.trim().toLowerCase();
      if (!normalizedEmail || info.email_verified !== true) {
        return failRedirect("Your Google account needs a verified email address.");
      }

      const now = ctx.now();
      let [user] = await db.select().from(users).where(eq(users.email, normalizedEmail)).limit(1);
      let isNew = false;

      if (!user) {
        isNew = true;
        const randomHash = await hashPassword(randomBytes(32).toString("hex"));
        const [created] = await db
          .insert(users)
          .values({ email: normalizedEmail, passwordHash: randomHash, emailVerifiedAt: now, createdAt: now })
          .returning();
        if (!created) return failRedirect("Could not create account. Please try again.");
        user = created;
        const contact: Record<string, string> = { email: normalizedEmail };
        const googleName = info.name?.trim();
        if (googleName) contact.name = googleName;
        await db.insert(profiles).values({ userId: user.id, contact }).onConflictDoNothing();
      } else if (!user.emailVerifiedAt) {
        // The unconfirmed signup may belong to someone other than the mailbox owner.
        const userId = user.id;
        const passwordHash = await hashPassword(randomBytes(32).toString("hex"));
        await db.transaction(async (tx) => {
          const [claimed] = await tx.update(users).set({ emailVerifiedAt: now, passwordHash })
            .where(and(eq(users.id, userId), isNull(users.emailVerifiedAt)))
            .returning({ id: users.id });
          if (claimed) await revokeSessions(tx, userId);
        });
      }

      const sessionToken = await createSession(ctx, user.id, c.req.header("user-agent"));
      setSessionCookie(ctx, c, sessionToken);

      if (isNew) return c.redirect(`${webBase()}/onboarding`, 302);
      const [prof] = await db.select().from(profiles).where(eq(profiles.userId, user.id)).limit(1);
      const onboarded = prof ? readOnboarding(prof).step === "done" : false;
      const target = onboarded ? (safeRedirectPath(saved.next ?? undefined) ?? "/queue") : "/onboarding";
      return c.redirect(`${webBase()}${target}`, 302);
    } catch (err) {
      ctx.log(`[api] google oauth failed: ${err instanceof Error ? err.message : String(err)}`);
      return failRedirect("Google sign-in encountered an error. Please try again.");
    }
  });

  r.post("/forgot-password", async (c) => {
    enforce(ctx.limiter, `password:ip:${clientIp(c, ctx.config)}`, 10, HOUR, "Too many password requests. Try again in an hour.");
    const body = await parseBody(c, Forgot);
    enforce(ctx.limiter, `password:email:${body.email}`, 3, HOUR, "Too many password requests for this address. Try again in an hour.");
    try {
      // Lock the user before reset tokens, in the same order as password rotation.
      const token = await db.transaction(async (tx) => {
        const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.email, body.email)).for("update");
        return user ? issueToken({ ...ctx, db: tx }, user.id, "password_reset", HOUR) : null;
      });
      if (token) await ctx.mailer.send({ to: body.email, ...resetEmail(`${ctx.config.landingUrl ?? ctx.config.webUrl}/reset-password?token=${encodeURIComponent(token)}`) });
    } catch (err) {
      ctx.log(`[api] could not send reset email: ${err instanceof Error ? err.message : String(err)}`);
    }
    // The same answer for every address, so this cannot be used to find out who has an account.
    return c.json({ ok: true });
  });

  r.post("/reset-password", async (c) => {
    enforce(ctx.limiter, `reset:ip:${clientIp(c, ctx.config)}`, 20, HOUR, "Too many attempts. Try again in an hour.");
    const body = await parseBody(c, Reset);
    const [pending] = await db.select({ userId: authTokens.userId }).from(authTokens)
      .where(and(eq(authTokens.tokenHash, sha256(body.token)), eq(authTokens.kind, "password_reset"), isNull(authTokens.usedAt), gt(authTokens.expiresAt, ctx.now())));
    const invalid = () => new HttpError(400, "This reset link is invalid or has expired. Ask for a new one.");
    if (!pending) throw invalid();
    const passwordHash = await hashPassword(body.password);
    await db.transaction(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, pending.userId)).for("update");
      const userId = await consumeToken({ ...ctx, db: tx }, "password_reset", body.token);
      if (userId !== pending.userId) throw invalid();
      await tx.update(users).set({ passwordHash }).where(eq(users.id, userId));
      await revokeSessions(tx, userId);
    });
    return c.json({ ok: true });
  });

  r.post("/verify-email", async (c) => {
    enforce(ctx.limiter, `verify:ip:${clientIp(c, ctx.config)}`, 30, HOUR, "Too many attempts. Try again later.");
    const body = await parseBody(c, Verify);
    const userId = await consumeToken(ctx, "email_verification", body.token);
    if (!userId) throw new HttpError(400, "This confirmation link is invalid or has expired. Request a new one from your account.");
    await db.update(users).set({ emailVerifiedAt: ctx.now() }).where(eq(users.id, userId));
    return c.json({ ok: true });
  });

  r.post("/resend-verification", auth, async (c) => {
    const user = c.get("user");
    if (user.emailVerifiedAt) return c.json({ ok: true, verified: true });
    enforce(ctx.limiter, `verification:email:${user.email}`, 3, HOUR, "Too many requests. Try again in an hour.");
    if (!(await sendVerification(ctx, user.id, user.email))) throw new HttpError(503, "Couldn’t send the confirmation email. Please try again later.");
    return c.json({ ok: true, verified: false });
  });

  r.post("/change-password", auth, async (c) => {
    const user = c.get("user");
    enforce(ctx.limiter, `password:user:${user.id}`, 10, HOUR, "Too many attempts. Try again in an hour.");
    const body = await parseBody(c, Change);
    const [row] = await db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, user.id)).limit(1);
    if (!row || !(await verifyPassword(body.current, row.hash))) throw new HttpError(403, "Your current password is not right");
    const passwordHash = await hashPassword(body.next);
    await db.transaction(async (tx) => {
      const [changed] = await tx.update(users).set({ passwordHash })
        .where(and(eq(users.id, user.id), eq(users.passwordHash, row.hash))).returning({ id: users.id });
      if (!changed) throw new HttpError(403, "Your current password is not right");
      await tx.delete(authTokens).where(and(eq(authTokens.userId, user.id), eq(authTokens.kind, "password_reset"), isNull(authTokens.usedAt)));
      await revokeSessions(tx, user.id, c.get("sessionId"));
    });
    return c.json({ ok: true });
  });

  r.get("/sessions", auth, async (c) => {
    const user = c.get("user");
    const rows = await db.select().from(sessions)
      .where(and(eq(sessions.userId, user.id), gt(sessions.expiresAt, ctx.now()))).orderBy(sessions.createdAt);
    const current = c.get("sessionId");
    return c.json(rows.map((s) => ({
      id: s.id, current: s.id === current, device: deviceName(s.userAgent), createdAt: s.createdAt.toISOString(), expiresAt: s.expiresAt.toISOString(),
    })));
  });

  r.post("/sessions/revoke-others", auth, async (c) => {
    const revoked = await revokeSessions(db, c.get("user").id, c.get("sessionId"));
    return c.json({ revoked });
  });

  r.delete("/sessions/:id", auth, async (c) => {
    const gone = await db.delete(sessions).where(and(eq(sessions.id, c.req.param("id")), eq(sessions.userId, c.get("user").id))).returning({ id: sessions.id });
    if (gone.length === 0) throw new HttpError(404, "Session not found");
    if (gone[0]?.id === c.get("sessionId")) clearSessionCookie(ctx, c);
    return c.json({ ok: true });
  });

  r.delete("/account", auth, async (c) => {
    const user = c.get("user");
    const body = await parseBody(c, Delete);
    if (body.confirm.trim().toLowerCase() !== user.email) throw new HttpError(400, "Type your account email to confirm");
    // The files go too: screenshots and traces of filled-in forms, and resumes. Their paths are read before the rows go.
    const files = await accountFiles(db, user.id, ctx.config.artifactsDir);
    // Every table that holds the user's data cascades from users.
    await db.delete(users).where(eq(users.id, user.id));
    await deleteAccountFiles(ctx, user.id, files);
    clearSessionCookie(ctx, c);
    return c.json({ ok: true });
  });

  return r;
}
