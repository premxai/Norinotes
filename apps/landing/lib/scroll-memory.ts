"use client";

import { useEffect, useRef } from "react";

const key = () => `norinote-scroll:${location.pathname}${location.search}`;

/**
 * Keeps the place on a page across a refresh. Back and forward need nothing: the lists come from memory (use-polling), so
 * the browser finds the page as tall as it left it. `ready`: the content is drawn.
 */
export function useScrollMemory(ready: boolean) {
  const done = useRef(false);
  useEffect(() => {
    const keep = () => {
      try {
        sessionStorage.setItem(key(), String(Math.round(scrollY)));
      } catch {
        // Storage blocked: a refresh starts at the top.
      }
    };
    addEventListener("pagehide", keep);
    return () => removeEventListener("pagehide", keep);
  }, []);
  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    try {
      const at = Number(sessionStorage.getItem(key()));
      sessionStorage.removeItem(key());
      if (at > 0 && scrollY < 8) scrollTo({ top: at, behavior: "instant" });
    } catch {
      // Storage blocked.
    }
  }, [ready]);
}
