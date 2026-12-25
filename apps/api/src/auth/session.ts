import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { MiddlewareHandler } from "hono";
import { and, eq, profiles, queryRows, sql, users, type Db } from "@norinote/db";
import { parseProfileContact } from "@norinote/shared";
import { HttpError, isUuid } from "../http.js";
import { clientIp, enforce } from "../security.js";
import type { AppContext, AppEnv, Ctx, SessionUser } from "../types.js";
import { authRequest, grant, identity, unauthorized, type Tokens } from "./supabase.js";

export function clearSessionCookie(ctx: Ctx, c: AppContext) {
  deleteCookie(c, ctx.config.cookieName, { path: "/", secure: ctx.config.secureCookies });
}

function save(ctx: Ctx, c: AppContext, pair: Tokens) {
  const value = `${pair.access_token}:${pair.refresh_token}`;
  if (value.length > 3900) throw new HttpError(503, "Session too large");
  setCookie(c, ctx.config.cookieName, value, {
    httpOnly: true, sameSite: "Lax", secure: ctx.config.secureCookies, path: "/", maxAge: ctx.config.sessionDays * 86_400,
  });
}

async function verified(ctx: Ctx, token: string) {
  const parsed = identity.safeParse(await authRequest(ctx, "/user", { method: "GET", token }));
  // A password chosen before the inbox owner confirmed must not open the account (setSignupConflict).
  if (!parsed.success || parsed.data.app_metadata?.signup_conflict) throw unauthorized();
  // Only decode after Supabase validated this exact JWT. Check revocation even before JWT expiry.
  let sessionId: string;
  try {
    const claims = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString());
    if (claims.sub !== parsed.data.id || !isUuid(claims.session_id)) throw unauthorized();
    sessionId = claims.session_id;
  } catch {
    throw unauthorized();
  }
  const [live] = await queryRows(ctx.db, sql`SELECT 1 FROM auth.sessions
    WHERE id = ${sessionId} AND user_id = ${parsed.data.id} AND created_at + ${ctx.config.sessionDays}::int * interval '1 day' > now()
      AND (not_after IS NULL OR not_after > now())`);
  if (!live) throw unauthorized();
  return { ...parsed.data, sessionId };
}

export async function startSession(ctx: Ctx, c: AppContext, pair: Tokens) {
  const auth = await verified(ctx, pair.access_token);
  const email = auth.email.toLowerCase();
  const emailVerifiedAt = new Date(auth.email_confirmed_at);
  const [user] = await ctx.db.insert(users).values({ id: auth.id, authId: auth.id, email, emailVerifiedAt })
    .onConflictDoNothing().returning();
  if (user) {
    const name = auth.user_metadata?.name;
    await ctx.db.insert(profiles).values({ userId: user.id, contact: typeof name === "string" ? { name: name.slice(0, 200) } : {} }).onConflictDoNothing();
  }
  const row = user ?? await linkedUser(ctx, auth.id, email);
  save(ctx, c, pair);
  return row;
}

async function linkedUser(ctx: Ctx, id: string, email: string) {
  const [user] = await ctx.db.select({ id: users.id, email: users.email, emailVerifiedAt: users.emailVerifiedAt, createdAt: users.createdAt })
    .from(users).where(and(eq(users.id, id), eq(users.authId, id)));
  if (!user) throw new HttpError(403, "Account is not linked. Contact support.");
  if (user.email !== email) {
    await ctx.db.update(users).set({ email }).where(eq(users.id, id));
    user.email = email;
  }
  return user;
}

export async function authenticate(ctx: Ctx, c: AppContext) {
  const raw = getCookie(c, ctx.config.cookieName);
  if (!raw || raw.length > 3900) throw unauthorized();
  const [access, refresh] = raw.split(":");
  if (!access || !refresh) throw unauthorized();
  let token = access;
  let auth;
  try {
    auth = await verified(ctx, token);
  } catch (err) {
    if (!(err instanceof HttpError && err.status === 401)) throw err;
    enforce(ctx.limiter, `refresh:${clientIp(c, ctx.config)}`, 60, 60_000, "Try signing in again later.");
    const pair = await grant(ctx, "/token?grant_type=refresh_token", { body: { refresh_token: refresh } });
    token = pair.access_token;
    auth = await verified(ctx, token);
    save(ctx, c, pair);
  }
  const user = await linkedUser(ctx, auth.id, auth.email.toLowerCase());
  c.set("user", user);
  c.set("sessionId", auth.sessionId);
  c.set("accessToken", token);
  return user;
}

export function requireUser(ctx: Ctx): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await authenticate(ctx, c);
    await next();
  };
}

/** The profile row, created empty when the account has none yet. */
export async function ensureProfile(db: Db, userId: string): Promise<typeof profiles.$inferSelect> {
  await db.insert(profiles).values({ userId }).onConflictDoNothing();
  const [row] = await db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);
  if (!row) throw new Error("profile missing after insert");
  return row;
}

/** The name shown for the account: the profile's contact name. */
export async function accountName(db: Db, userId: string): Promise<string | null> {
  const [row] = await db.select({ contact: profiles.contact }).from(profiles).where(eq(profiles.userId, userId)).limit(1);
  return row ? parseProfileContact(row.contact).name : null;
}

/** Nori sends applications only for a confirmed email: 403 until the person opens the link we emailed them. */
export function requireConfirmedEmail(user: SessionUser): void {
  if (!user.emailVerifiedAt) throw new HttpError(403, "Confirm your email first", "Nori sends applications once your email is confirmed. Open the link we emailed you, or send it again.");
}
