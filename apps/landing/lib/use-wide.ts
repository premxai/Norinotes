"use client";

import { useSyncExternalStore } from "react";

const query = () => matchMedia("(min-width: 64rem)");
const subscribe = (fn: () => void) => {
  const q = query();
  q.addEventListener("change", fn);
  return () => q.removeEventListener("change", fn);
};
/** 1024 px and up: there is room for a second column. */
export const useWide = () => useSyncExternalStore(subscribe, () => query().matches, () => true);
