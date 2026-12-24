import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context, MiddlewareHandler } from "hono";
import type { ApiConfig } from "./config.js";
import { HttpError } from "./http.js";

type Bucket = { count: number; resetAt: number };

/** Cap in-memory rate-limit buckets so a distributed IP flood cannot exhaust RAM. */
const MAX_BUCKETS = 50_000;

/** Fixed-window in-memory counters. One process owns the API, so memory is enough. */
export class RateLimiter {
  private buckets = new Map<string, Bucket>();
  private lastSweep = 0;
  constructor(private readonly now: () => number = Date.now) {}

  /** Counts one hit. Returns 0 when allowed, else the seconds to wait. */
  hit(key: string, max: number, windowMs: number): number {
    const t = this.now();
    if (t - this.lastSweep > 60_000) {
      this.lastSweep = t;
      for (const [k, b] of this.buckets) if (b.resetAt <= t) this.buckets.delete(k);
    }
    let b = this.buckets.get(key);
    if (!b || b.resetAt <= t) {
      if (!b && this.buckets.size >= MAX_BUCKETS) {
        const oldest = this.buckets.keys().next().value;
        if (oldest !== undefined) this.buckets.delete(oldest);
      }
      b = { count: 0, resetAt: t + windowMs };
      this.buckets.set(key, b);
    }
    b.count += 1;
    return b.count > max ? Math.max(1, Math.ceil((b.resetAt - t) / 1000)) : 0;
  }

  /** Takes back one hit, for an attempt that failed before it did anything. */
  undo(key: string): void {
    const b = this.buckets.get(key);
    if (b && b.count > 0) b.count -= 1;
  }

  reset(): void { this.buckets.clear(); }
}

/** Throws 429 (with Retry-After) when `key` has used up `max` hits in the window. */
export function enforce(limiter: RateLimiter, key: string, max: number, windowMs: number, message: string): void {
  const wait = limiter.hit(key, max, windowMs);
  if (wait > 0) throw new HttpError(429, message, undefined, { "Retry-After": String(wait) });
}

/**
 * The client address for rate limiting. Forwarding headers are the client's to write unless a proxy in front overwrites
 * them, so they count only when TRUST_PROXY=true. `fly-client-ip` is only trusted on Fly (`FLY_APP_NAME` set) so
 * attackers on Railway/other hosts cannot spoof it to bypass rate limits.
 */
export function clientIp(c: Context, config: Pick<ApiConfig, "trustProxy">): string {
  if (config.trustProxy) {
    const onFly = Boolean(process.env.FLY_APP_NAME);
    const hops = c.req.header("x-forwarded-for")?.split(",").map((h) => h.trim()).filter(Boolean) ?? [];
    const ip =
      (onFly ? c.req.header("fly-client-ip")?.trim() : undefined) ||
      hops[hops.length - 1];
    if (ip) return ip;
  }
  try {
    return getConnInfo(c).remote.address ?? "local";
  } catch {
    return "local";
  }
}

export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "SAMEORIGIN");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  if (process.env.NODE_ENV === "production" || c.req.header("x-forwarded-proto") === "https") {
    c.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
};

/**
 * Unsafe requests that carry an Origin must come from the web app (or the API itself). A browser always sends Origin on
 * cross-site POSTs, so this closes the gap SameSite=Lax leaves for sibling sites. We also block Sec-Fetch-Site: cross-site
 * and verify Referer on multipart uploads without Origin. Server-to-server callers & webhooks are exempt.
 */
/** Browser origins allowed to call the API with credentials: the dashboard and, when set, the landing site. */
export function browserOrigins(config: Pick<ApiConfig, "webUrl" | "landingUrl">): string[] {
  return [config.webUrl, config.landingUrl].filter((v): v is string => !!v);
}

const isWebhookPath = (p: string) =>
  p === "/api/inbound/email" || p.startsWith("/api/inbox/webhook/") || p === "/api/channels/telegram/webhook";

export function originGuard(config: Pick<ApiConfig, "webUrl" | "landingUrl" | "apiUrl">): MiddlewareHandler {
  const allowed = new Set([...browserOrigins(config), config.apiUrl].filter((v): v is string => !!v));
  return async (c, next) => {
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && c.req.method !== "OPTIONS" && !isWebhookPath(c.req.path)) {
      const fetchSite = c.req.header("sec-fetch-site")?.toLowerCase();
      if (fetchSite === "cross-site") throw new HttpError(403, "Cross-site request not allowed");
      const origin = c.req.header("origin");
      if (origin && !allowed.has(origin.replace(/\/+$/, ""))) {
        throw new HttpError(403, "Request origin not allowed");
      }
      if (!origin && (c.req.header("content-type") ?? "").toLowerCase().includes("multipart/form-data")) {
        const referer = c.req.header("referer");
        if (referer) {
          let refOrigin = "";
          try { refOrigin = new URL(referer).origin; } catch { throw new HttpError(403, "Request origin not allowed"); }
          if (!allowed.has(refOrigin)) throw new HttpError(403, "Request origin not allowed");
        }
      }
    }
    await next();
  };
}
