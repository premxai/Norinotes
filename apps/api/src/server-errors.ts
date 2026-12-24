import type { OperatorAlert } from "@norinote/telegram";

const WINDOW_MS = 10 * 60_000;
const API_LIMIT = 5;
/** Sign-in and account emails run through one outside service, and nobody can use Nori without them. */
const ACCOUNT_LIMIT = 3;

/**
 * Tells the operator when requests keep failing on our side (5xx). `route` is the route pattern, never the address
 * called, and `reason` a `safeReason`. Health checks answer 503 on purpose and are not counted; neither is a wrong
 * password or a rate limit (4xx).
 */
export function createServerErrorAlert(alert: OperatorAlert, now: () => number = () => Date.now()) {
  const recent: Record<"api" | "account", number[]> = { api: [], account: [] };
  return (method: string, route: string, status: number, reason: string): void => {
    if (status < 500 || route.startsWith("/api/health")) return;
    const kind = route.startsWith("/api/auth") ? "account" : "api";
    const t = now();
    const times = recent[kind] = [...recent[kind].filter((at) => t - at < WINDOW_MS), t].slice(-1000);
    if (times.length < (kind === "account" ? ACCOUNT_LIMIT : API_LIMIT)) return;
    const what = kind === "account" ? "sign-in or account requests" : "requests";
    alert(`server-errors:${kind}`, `Nori API: ${times.length} ${what} failed in the last 10 minutes. Latest: ${method} ${route}, ${reason || `HTTP ${status}`}.`);
  };
}
