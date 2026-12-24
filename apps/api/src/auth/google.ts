import { createHash } from "node:crypto";
import { z } from "zod";
import { HttpError } from "../http.js";
import type { Ctx } from "../types.js";

const AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const hash = (value: string) => createHash("sha256").update(value);
const googleTokens = z.object({ id_token: z.string().min(1), access_token: z.string().min(1) });

export type GoogleSecrets = { state: string; verifier: string; nonce: string };

export const googleReady = ({ config }: Ctx) => !!(config.googleEnabled && config.googleClientId && config.googleClientSecret
  && config.apiUrl && config.supabaseUrl && config.publishableKey);

// Google shows the host of this address on its sign-in screen, so it is Nori's own and not Supabase's.
const redirectUri = (ctx: Ctx) => `${ctx.config.apiUrl}/api/auth/google/callback`;

export function googleAuthorizeUrl(ctx: Ctx, { state, verifier, nonce }: GoogleSecrets): string {
  return `${AUTHORIZE}?${new URLSearchParams({
    client_id: ctx.config.googleClientId!, redirect_uri: redirectUri(ctx), response_type: "code", scope: "openid email profile", state,
    // Google copies this hash into the ID token. Supabase hashes the raw nonce we send it (hex) and compares.
    nonce: hash(nonce).digest("hex"),
    code_challenge: hash(verifier).digest("base64url"), code_challenge_method: "S256",
  })}`;
}

/** Swaps Google's one-time code for its tokens. Supabase verifies the ID token. Never put Google's answer in an error or a log. */
export async function exchangeGoogleCode(ctx: Ctx, code: string, verifier: string) {
  const failed = new HttpError(503, "Google sign-in failed");
  const res = await ctx.authFetch(TOKEN, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirectUri(ctx),
      client_id: ctx.config.googleClientId!, client_secret: ctx.config.googleClientSecret!,
    }).toString(),
  }).catch(() => { throw failed; });
  const parsed = googleTokens.safeParse(res.ok ? await res.json().catch(() => null) : null);
  if (!parsed.success) throw failed;
  return parsed.data;
}
