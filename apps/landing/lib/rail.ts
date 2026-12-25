"use client";

import { useSyncExternalStore } from "react";

/* Whether the person folded the sidebar down to its icons. Kept on <html> so the first paint already has it (the script
   in app/layout.tsx), and so its width is plain CSS. */

const KEY = "norinote-rail";
const subs = new Set<() => void>();
const folded = () => document.documentElement.getAttribute("data-rail") === "icons";

export function toggleRail() {
  const next = !folded();
  if (next) document.documentElement.setAttribute("data-rail", "icons");
  else document.documentElement.removeAttribute("data-rail");
  try {
    localStorage.setItem(KEY, next ? "icons" : "open");
  } catch {
    // Storage blocked: the choice lasts until the page is closed.
  }
  subs.forEach((fn) => fn());
}
export const useRailFolded = () =>
  useSyncExternalStore((fn) => {
    subs.add(fn);
    return () => void subs.delete(fn);
  }, folded, () => false);
