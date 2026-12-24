"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { noriFields, noriReact, safeNext, signedInHome } from "@/lib/auth-flow";

type Failure = { text: ReactNode; link?: { href: string; label: string } };

/** Nori's short line for an API answer; the full message is always in the form (auth spec section 8). */
function noriLine(status: number) {
  if (status === 401) return "That didn't match.";
  if (status === 403) return "One thing first.";
  if (status === 409) return "You already have an account!";
  if (status === 429) return "Let's wait a little.";
  if (status === 400) return "That link is too old.";
  if (status === 0) return "I can't connect right now.";
  return "Something went wrong.";
}

/**
 * The state every auth form shares: checks on submit (focus goes to the first problem), the busy and done phases,
 * the error box, and Nori's reactions to each.
 */
export function useAuthForm() {
  const [phase, setPhase] = useState<"idle" | "busy" | "done">("idle");
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const [failure, setFailure] = useState<Failure | null>(null);

  // `phase` changes only on the next render, so two quick presses would both send.
  const sent = useRef(false);

  // Nori re-wires reading along and covering its eyes whenever the fields on screen change.
  useEffect(() => {
    noriFields();
  }, [phase]);

  return {
    phase,
    busy: phase === "busy",
    errors,
    failure,
    /** Clears a field's error as soon as it's edited. */
    edited(key: string) {
      if (errors[key]) setErrors((e) => ({ ...e, [key]: null }));
    },
    /** Returns true when every field passes; otherwise shows the errors and focuses the first. */
    check(fields: [key: string, error: string | null, ref: RefObject<HTMLInputElement | null>][]) {
      const bad = fields.filter(([, error]) => error);
      setErrors(Object.fromEntries(fields.map(([k, error]) => [k, error])));
      if (!bad.length) return true;
      setFailure(null);
      bad[0]?.[2].current?.focus();
      void noriReact({ event: "auth-failed", say: "Just one thing to fix." });
      return false;
    },
    /** False when a request is already on its way. */
    start() {
      if (sent.current) return false;
      sent.current = true;
      setFailure(null);
      setPhase("busy");
      void noriReact({ event: "signing-in" });
      return true;
    },
    fail(failure: Failure, status: number) {
      sent.current = false;
      setFailure(failure);
      setPhase("idle");
      void noriReact({ event: "auth-failed", say: noriLine(status) });
    },
    succeed: () => setPhase("done"),
  };
}

const never = () => () => {};

/** A query parameter, read after hydration (the pages are prerendered without one). */
export function useQueryParam(name: string) {
  return useSyncExternalStore(never, () => new URLSearchParams(location.search).get(name), () => null);
}

/*
 * The one-time token in an email link (#token=…). It's read once after hydration and taken out of the address bar at
 * once (auth spec section 9), so it isn't left in history or passed on. A later visit with a new link replaces it.
 */
let linkToken: string | null | undefined;
const linkSubs = new Set<() => void>();
const linkStore = {
  subscribe(fn: () => void) {
    linkSubs.add(fn);
    return () => void linkSubs.delete(fn);
  },
  read() {
    const fresh = new URLSearchParams(location.hash.slice(1)).get("token");
    if (fresh) history.replaceState(history.state, "", location.pathname + location.search);
    if (fresh !== null || linkToken === undefined) linkToken = fresh || null;
    linkSubs.forEach((fn) => fn());
  },
};

/** undefined until read, then the token, or null when the link had none. */
export function useLinkToken() {
  const token = useSyncExternalStore(linkStore.subscribe, () => linkToken, () => undefined);
  useEffect(() => linkStore.read(), []);
  return token;
}

let google: Promise<boolean> | null = null;
/** Whether this server offers Google sign-in; asked once per visit. */
export function useGoogle() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let live = true;
    google ??= api.authProviders().then((r) => {
      if (!r.ok) google = null;
      return r.ok && r.data.google;
    });
    void google.then((on) => live && setEnabled(on));
    return () => {
      live = false;
    };
  }, []);
  return enabled;
}

/**
 * Sign-in and sign-up send someone who's already signed in on to where signing in would take them. Checked again when
 * the tab comes back, so "Check your email" moves on once the link was opened in another tab, and so does Back.
 */
export function useSignedInRedirect() {
  const router = useRouter();
  useEffect(() => {
    let live = true;
    let asking = false;
    const look = async () => {
      if (asking || document.hidden) return;
      asking = true;
      const r = await api.session();
      if (r.ok && live) {
        const home = await signedInHome(safeNext(new URLSearchParams(location.search).get("next")));
        if (live) router.replace(home);
      }
      asking = false;
    };
    void look();
    const back = (e: PageTransitionEvent) => e.persisted && void look();
    addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    addEventListener("pageshow", back);
    return () => {
      live = false;
      removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
      removeEventListener("pageshow", back);
    };
  }, [router]);
}
