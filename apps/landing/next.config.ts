import type { NextConfig } from "next";

const dev = process.env.NODE_ENV !== "production";
/** apps/api, which sign-in and sign-up call from the browser (auth-design-spec.md section 9). */
const API = new URL(process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000").origin;

/**
 * The site is static and loads from its own origin (fonts, scenes and Nori's sprites are all self-hosted), except the
 * dashboard's company logos (Brandfetch's CDN); the auth pages and the dashboard also call the API. Next's bootstrap scripts are inline, hence 'unsafe-inline'; 'unsafe-eval' and
 * unrestricted websockets only in dev (hot reload).
 */
const CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "frame-src 'self' blob:",
  "object-src 'none'",
  // Company logos come from Brandfetch's CDN, shown as plain <img> (dashboard 4a and 4b specs, CompanyLogo).
  "img-src 'self' data: blob: https://cdn.brandfetch.io https://www.google.com https://*.gstatic.com",
  "font-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  `connect-src 'self' ${API} ${API.replace(/^http/, "ws")}${dev ? " ws: wss:" : ""}`,
  // Only on an https site: on http://localhost, Safari would upgrade every asset to https and load nothing.
  ...(!dev && (process.env.NEXT_PUBLIC_SITE_URL ?? "").startsWith("https://") ? ["upgrade-insecure-requests"] : []),
].join("; ");

const nextConfig: NextConfig = {
  // QA builds into its own folder so `next dev` (which uses .next) can keep running beside it.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  poweredByHeader: false,
  transpilePackages: ["@norinote/nori-pet"],
  // Sign-in and onboarding send people to /dashboard; the dashboard opens on Queue. You's
  // pages moved to Career graph and Settings. These are the old dashboard's addresses, which reach this site through
  // jobs.norinote.xyz (docs/deploy.md). The old /jobs?job=<id> needs none: the Jobs page opens that job.
  async redirects() {
    return [
      // Pages from before the new dashboard. Links in old emails, Telegram messages and bookmarks still lead somewhere.
      ...["/overview", "/queue"].map((source) => ({ source, destination: "/dashboard", permanent: false })),
      // Telegram's "Batch finished" opens /nori: what Nori got ready is on Applications.
      { source: "/nori", destination: "/applications", permanent: false },
      { source: "/tracker/results", destination: "/insights", permanent: false },
      { source: "/profile", destination: "/graph", permanent: false },
      // A Telegram link to one job (/today?job=…) still opens that job.
      { source: "/today", has: [{ type: "query", key: "job" }], destination: "/jobs", permanent: false },
      { source: "/today", destination: "/dashboard", permanent: false },
      { source: "/login", destination: "/signin", permanent: false },
      { source: "/you", destination: "/graph", permanent: false },
      { source: "/you/search", destination: "/settings/search", permanent: false },
      { source: "/you/nori", destination: "/settings/profile", permanent: false },
      { source: "/you/account", destination: "/settings", permanent: false },
      { source: "/resume/:id", destination: "/tracker", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: CSP },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          ...(!dev ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }] : []),
        ],
      },
      // The email links carry a one-time token in the query string: never pass the URL on to anyone.
      ...["/reset-password", "/verify-email"].map((source) => ({ source, headers: [{ key: "Referrer-Policy", value: "no-referrer" }] })),
    ];
  },
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
};

export default nextConfig;
