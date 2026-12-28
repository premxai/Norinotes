import type { MetadataRoute } from "next";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3400";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/dashboard", "/queue", "/profile", "/overview", "/jobs", "/resume", "/applications", "/tracker", "/inbox", "/insights", "/talk", "/nori", "/graph", "/settings", "/you", "/onboarding", "/reset-password", "/verify-email"],
    },
    sitemap: new URL("/sitemap.xml", SITE).toString(),
  };
}
