import { z } from "zod";
import { HttpError } from "../http.js";
import type { Ctx } from "../types.js";

export const tokens = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1) });
export type Tokens = z.infer<typeof tokens>;
export const identity = z.object({
  id: z.uuid(), email: z.email(), email_confirmed_at: z.string().datetime({ offset: true }),
  user_metadata: z.object({ name: z.unknown().optional(), signup: z.unknown().optional() }).nullish(),
  app_metadata: z.object({ signup_conflict: z.unknown().optional() }).nullish(),
});
export const unauthorized = () => new HttpError(401, "Not signed in");
const unavailable = () => new HttpError(503, "Account service unavailable. Try again later.");

export function authUrl(ctx: Ctx) {
  const { supabaseUrl, publishableKey, production } = ctx.config;
  if (!supabaseUrl || !publishableKey || (production && !supabaseUrl.startsWith("https://"))) throw unavailable();
  return `${supabaseUrl}/auth/v1`;
}

type Options = { body?: unknown; token?: string; agent?: string; method?: "GET" | "PUT" | "POST"; failure?: HttpError; unconfirmed?: HttpError };

// Never include provider responses, credentials or request bodies in errors.
async function request(ctx: Ctx, path: string, key: string | undefined, method: string, opts: Options) {
  if (!key) throw unavailable();
  try {
    return await ctx.authFetch(authUrl(ctx) + path, {
      method, redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: {
        apikey: key, "content-type": "application/json",
        ...(opts.agent ? { "user-agent": opts.agent.slice(0, 300) } : {}),
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      },
      ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
    });
  } catch {
    throw unavailable();
  }
}

export async function authRequest(ctx: Ctx, path: string, opts: Options = {}): Promise<unknown> {
  const res = await request(ctx, path, ctx.config.publishableKey, opts.method ?? "POST", opts);
  if (res.status === 429) throw new HttpError(429, "Too many requests. Try again later.");
  if (res.status >= 500) throw unavailable();
  if (!res.ok) {
    // Supabase only says this after the password matched, so it tells a stranger nothing.
    if (opts.unconfirmed && ((await res.json().catch(() => null)) as { error_code?: string } | null)?.error_code === "email_not_confirmed") throw opts.unconfirmed;
    throw opts.failure ?? unauthorized();
  }
  return res.status === 204 ? null : res.json().catch(() => { throw unavailable(); });
}

export async function grant(ctx: Ctx, path: string, opts: Options): Promise<Tokens> {
  const result = tokens.safeParse(await authRequest(ctx, path, opts));
  if (!result.success) throw unauthorized();
  return result.data;
}

export async function signOut(ctx: Ctx, token: string, scope: "local" | "others" | "global") {
  await authRequest(ctx, `/logout?scope=${scope}`, { token });
}

// The only operations using the API-only secret. No user-supplied paths.
async function adminRequest(ctx: Ctx, path: string, method: string, body?: unknown): Promise<unknown> {
  const res = await request(ctx, `/admin/${path}`, ctx.config.secretKey, method, { body });
  if (!res.ok) throw unavailable();
  return res.json().catch(() => null);
}

export async function deleteIdentity(ctx: Ctx, id: string) {
  await adminRequest(ctx, `users/${z.uuid().parse(id)}`, "DELETE");
}

/**
 * Marks an unconfirmed account that was signed up for again with a different password. Supabase keeps the first
 * password, which may belong to a stranger, so the account stays shut until its inbox owner chooses one.
 */
export async function setSignupConflict(ctx: Ctx, id: string, conflict: boolean) {
  await adminRequest(ctx, `users/${z.uuid().parse(id)}`, "PUT", { app_metadata: { signup_conflict: conflict || null } });
}

/** A one-use reset token, without an email. Only for someone who has just proved they own the inbox. */
export async function resetToken(ctx: Ctx, email: string): Promise<string> {
  const link = z.object({ hashed_token: z.string().min(10) }).safeParse(await adminRequest(ctx, "generate_link", "POST", { type: "recovery", email }));
  if (!link.success) throw unavailable();
  return link.data.hashed_token;
}
