import { api } from "@/lib/api";
import { isAuthPath } from "@/lib/routes";

/*
 * What the auth pages share (auth-design-spec.md section 9): which scene and switch link each page gets, the checks on
 * submit, where to go after signing in, and the few things carried between pages. Carried values live in this module
 * only, so they survive client-side navigation but never reach the URL or storage.
 */

export type AuthScene = "gate" | "nook";

export const AUTH_PAGES: Record<string, { scene: AuthScene; switch: { text: string; label: string; href: string } | null }> = {
  "/signup": { scene: "gate", switch: { text: "Have an account?", label: "Sign in", href: "/signin" } },
  "/signin": { scene: "nook", switch: { text: "New here?", label: "Create an account", href: "/signup" } },
  "/forgot-password": { scene: "nook", switch: { text: "Remembered it?", label: "Sign in", href: "/signin" } },
  "/reset-password": { scene: "nook", switch: { text: "Remembered it?", label: "Sign in", href: "/signin" } },
  "/verify-email": { scene: "gate", switch: null },
};

export { isAuthPath };

/**
 * The email typed on one auth page, offered on the next (WCAG 3.3.7), the plan picked on the landing page, and a line
 * for the sign-in page about what just happened.
 */
export const carried = { email: "", plan: null as "pro" | null, notice: "" };

/** A wait in words: "42 seconds", "about 12 minutes". */
export function waitText(seconds: number): string {
  if (seconds <= 90) return seconds === 1 ? "1 second" : `${seconds} seconds`;
  return `about ${Math.ceil(seconds / 60)} minutes`;
}

/** An API failure in words, with how long to wait when the API says. */
export const failureText = (r: { error: string; retryAfter?: number }) =>
  r.retryAfter ? `${r.error.replace(/ ?Try again later\.$/, "")} Try again in ${waitText(r.retryAfter)}.` : r.error;

export const checkEmail = (v: string) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? null : "Enter an email address, like name@example.com");
export const checkNewPassword = (v: string) => (v.length >= 8 ? null : "Use at least 8 characters");
export const checkPassword = (v: string) => (v ? null : "Enter your password");

/** A `?next=` path to return to after signing in, if it's one of ours: one leading slash, and not an auth page. */
export function safeNext(raw: string | null): string | null {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return null;
  const path = raw.split(/[?#]/)[0] ?? raw;
  return isAuthPath(path) ? null : raw;
}

/** Where a signed-in person goes: `next` if given, the dashboard once onboarding is done, onboarding before that. */
export async function signedInHome(next: string | null = null): Promise<string> {
  if (next) return next;
  return (await api.onboardingStep()) === "done" ? "/dashboard" : "/onboarding";
}

/** Human-readable error for `?oauth_error=` returned from `/api/auth/google/callback`. */
export function oauthErrorMessage(code: string | null): string | null {
  if (!code) return null;
  switch (code) {
    case "google_cancelled":
      return "Google sign-in was cancelled. Try again or use email and password.";
    case "google_state":
      return "Google sign-in took too long, or your browser blocked our cookies. Allow cookies for Nori and try again.";
    case "google_unverified":
      return "Your Google account email must be verified before you can sign in.";
    case "google_not_configured":
      return "Google sign-in isn't enabled on this server yet.";
    default:
      return "Couldn't complete Google sign-in. Try again or use email and password.";
  }
}

/** Reads a query parameter once, and optionally removes it from the address bar (email-link tokens). */
export function takeParam(name: string, { remove = false } = {}): string | null {
  const url = new URL(location.href);
  const value = url.searchParams.get(name);
  if (remove && value !== null) {
    url.searchParams.delete(name);
    history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  }
  return value;
}

type NoriWindow = Window & { __noriSeated?: boolean; __noriPending?: { detail: { event?: string; row?: string; say?: string }; at: number } };

/**
 * Asks Nori to react, through the page's seat controller (lib/seat-nori.ts). Resolves when the reaction has played, or
 * after `wait` ms, whichever is first, so a missing or tucked Nori never holds a page up. Asked before Nori has arrived
 * (data can beat the sprites to the page), the latest request waits for it; see `takePendingReaction`.
 */
export function noriReact(detail: { event?: string; row?: string; say?: string }, wait = 1200): Promise<void> {
  return new Promise((resolve) => {
    const w = window as NoriWindow;
    if (!w.__noriSeated) w.__noriPending = { detail, at: Date.now() };
    const t = window.setTimeout(resolve, wait);
    const done = () => {
      clearTimeout(t);
      resolve();
    };
    dispatchEvent(new CustomEvent("norinote:react", { detail: { ...detail, done } }));
  });
}

/** The seat controller arriving: from now on reactions go straight to it, and the last one it missed (in the last 8 s) plays. */
export function takePendingReaction(seated: boolean) {
  const w = window as NoriWindow;
  w.__noriSeated = seated;
  const p = w.__noriPending;
  w.__noriPending = undefined;
  return seated && p && Date.now() - p.at < 8000 ? p.detail : null;
}

/** Tells the seat controller the form's fields changed, so Nori re-wires reading along and covering its eyes. */
export const noriFields = () => dispatchEvent(new Event("norinote:fields"));

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
