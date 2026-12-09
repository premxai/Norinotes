/**
 * Lightweight, bounded in-process HTTP request telemetry for `/api/ops`.
 * Keeps at most 5,000 samples over a rolling 1-hour window with zero external dependencies.
 */

export type RouteMetricSummary = {
  route: string;
  requests: number;
  errors5xx: number;
  rate429: number;
  p50Ms: number;
  p95Ms: number;
};

export type ApiMetricsSnapshot = {
  uptimeSec: number;
  requests1h: number;
  status2xx: number;
  status4xx: number;
  status429: number;
  status5xx: number;
  errorRate5xxPct: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  topRoutes: RouteMetricSummary[];
};

type Sample = {
  ts: number;
  route: string;
  status: number;
  ms: number;
};

const MAX_SAMPLES = 5_000;
const WINDOW_MS = 3_600_000;

/** Collapses UUIDs, hex tokens, and numeric IDs so route metrics never explode in cardinality. */
export function normalizeRoute(method: string, path: string): string {
  const clean = path
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id")
    .replace(/\/[0-9a-f]{16,}/gi, "/:token")
    .replace(/\/\d+(?=\/|$)/g, "/:id");
  return `${method.toUpperCase()} ${clean}`;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] ?? 0);
}

export class ApiMetrics {
  private readonly startedAt = Date.now();
  private samples: Sample[] = [];

  record(method: string, path: string, status: number, ms: number, nowMs = Date.now()): void {
    // Skip polling of /api/ops itself so the dashboard doesn't skew API latency stats
    if (path.startsWith("/api/ops")) return;
    this.samples.push({
      ts: nowMs,
      route: normalizeRoute(method, path),
      status,
      ms: Math.max(0, ms),
    });
    if (this.samples.length > MAX_SAMPLES) {
      this.samples.splice(0, this.samples.length - MAX_SAMPLES);
    }
  }

  snapshot(nowMs = Date.now()): ApiMetricsSnapshot {
    const cutoff = nowMs - WINDOW_MS;
    if (this.samples.length > 0 && (this.samples[0]?.ts ?? 0) < cutoff) {
      this.samples = this.samples.filter((s) => s.ts >= cutoff);
    }

    let status2xx = 0;
    let status4xx = 0;
    let status429 = 0;
    let status5xx = 0;
    const allLat: number[] = [];
    const byRoute = new Map<string, { latencies: number[]; errors5xx: number; rate429: number }>();

    for (const s of this.samples) {
      allLat.push(s.ms);
      if (s.status >= 500) status5xx++;
      else if (s.status === 429) {
        status429++;
        status4xx++;
      } else if (s.status >= 400) status4xx++;
      else status2xx++;

      let entry = byRoute.get(s.route);
      if (!entry) {
        entry = { latencies: [], errors5xx: 0, rate429: 0 };
        byRoute.set(s.route, entry);
      }
      entry.latencies.push(s.ms);
      if (s.status >= 500) entry.errors5xx++;
      if (s.status === 429) entry.rate429++;
    }

    allLat.sort((a, b) => a - b);
    const total = this.samples.length;

    const topRoutes: RouteMetricSummary[] = [...byRoute.entries()]
      .map(([route, v]) => {
        v.latencies.sort((a, b) => a - b);
        return {
          route,
          requests: v.latencies.length,
          errors5xx: v.errors5xx,
          rate429: v.rate429,
          p50Ms: percentile(v.latencies, 50),
          p95Ms: percentile(v.latencies, 95),
        };
      })
      .sort((a, b) => b.errors5xx - a.errors5xx || b.requests - a.requests || b.p95Ms - a.p95Ms)
      .slice(0, 8);

    return {
      uptimeSec: Math.max(0, Math.round((nowMs - this.startedAt) / 1000)),
      requests1h: total,
      status2xx,
      status4xx,
      status429,
      status5xx,
      errorRate5xxPct: total > 0 ? Number(((status5xx / total) * 100).toFixed(2)) : 0,
      p50Ms: percentile(allLat, 50),
      p95Ms: percentile(allLat, 95),
      p99Ms: percentile(allLat, 99),
      topRoutes,
    };
  }
}
