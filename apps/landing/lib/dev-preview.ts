/**
 * Sample data for local work (`npm run dev`, then any dashboard page with `?demo=1`). Development builds only: production
 * builds drop the data and always talk to apps/api. The choice stays for the tab.
 *
 * ?demo=1       a person a month in, with a few things waiting for them
 * ?demo=states  the same, plus every rare state an application can be in
 * ?demo=many    hundreds of jobs and applications
 * ?demo=new     the first day: nothing sent yet, email not confirmed
 * ?demo=nochrome  the same as 1, without the Chrome extension
 * ?demo=slow    every answer takes three seconds
 * ?demo=error   every answer after signing in fails
 * ?demo=0       off
 */
export type Demo = "1" | "states" | "many" | "new" | "empty" | "nochrome" | "slow" | "error";
const DEMO_KEY = "norinote-local-demo";
const KINDS: readonly string[] = ["1", "states", "many", "new", "empty", "nochrome", "slow", "error"];

export function demoKind(): Demo | null {
  if (process.env.NODE_ENV !== "development" || typeof window === "undefined") return null;
  try {
    const asked = new URLSearchParams(window.location.search).get("demo");
    if (asked === "0") sessionStorage.removeItem(DEMO_KEY);
    else if (asked && KINDS.includes(asked)) sessionStorage.setItem(DEMO_KEY, asked);
    const kept = sessionStorage.getItem(DEMO_KEY);
    return kept && KINDS.includes(kept) ? (kept as Demo) : null;
  } catch {
    return null;
  }
}

export const isDevPreview = () => demoKind() !== null;

export function setDevPreview(on: boolean) {
  if (process.env.NODE_ENV !== "development" || typeof window === "undefined") return;
  try {
    if (on) sessionStorage.setItem(DEMO_KEY, "1");
    else sessionStorage.removeItem(DEMO_KEY);
  } catch {
    // Storage blocked: the sample data lasts until the page is closed.
  }
}
