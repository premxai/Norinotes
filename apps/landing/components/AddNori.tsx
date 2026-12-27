"use client";

import { useEffect, useRef, useState } from "react";
import { STORE } from "@/lib/extension";

const KEY = "nori-adding-extension";
/** Long enough to read the store's page and add it. */
const FOR_MS = 15 * 60_000;
function adding() {
  try {
    return Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < FOR_MS;
  } catch {
    return false; // storage blocked: "I added it" does the same
  }
}

/**
 * Opens Nori's page in the Chrome Web Store. Chrome starts a new extension only in pages that load after it was added, so this one loads
 * again when they come back from the store, unless they typed something here. `check` asks the server whether the extension is in touch.
 */
export function AddNori({ className, againClassName, check, label = "Add Nori to Chrome" }: { className: string; againClassName: string; check: () => unknown; label?: string }) {
  const [went, setWent] = useState(false);
  const latest = useRef(check);
  useEffect(() => {
    latest.current = check;
  });
  useEffect(() => {
    let typed = false;
    const onType = () => void (typed = true);
    const onShow = () => {
      if (!document.hidden && !typed && adding()) location.reload();
    };
    document.addEventListener("input", onType);
    document.addEventListener("visibilitychange", onShow);
    // An extension that has just started takes a moment to get in touch.
    const timer = setInterval(() => void (adding() && latest.current()), 5000);
    const once = setTimeout(() => void latest.current(), 3000);
    return () => {
      document.removeEventListener("input", onType);
      document.removeEventListener("visibilitychange", onShow);
      clearInterval(timer);
      clearTimeout(once);
    };
  }, []);
  if (!STORE) return null;
  return (
    <>
      <a
        href={STORE}
        target="_blank"
        rel="noopener noreferrer"
        className={className}
        onClick={() => {
          setWent(true);
          try {
            sessionStorage.setItem(KEY, String(Date.now()));
          } catch {}
        }}
      >
        {label}
      </a>
      {went && (
        <button type="button" onClick={() => location.reload()} className={againClassName}>
          I added it
        </button>
      )}
    </>
  );
}
