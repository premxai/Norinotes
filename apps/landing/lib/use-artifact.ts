"use client";

import { useEffect, useState } from "react";

/** A receipt image or resume PDF, fetched with the session and shown through an object URL (the site's CSP). */
export function useArtifact(url: string | null, kind: "image" | "pdf") {
  const [state, setState] = useState<{ source: string | null; url: string | null; failed: boolean }>({ source: null, url: null, failed: false });
  useEffect(() => {
    if (!url) return;
    let live = true;
    let made: string | null = null;
    fetch(url, { credentials: "include" })
      .then(async (r) => {
        const type = r.headers.get("content-type") ?? "";
        const valid = kind === "pdf" ? type.split(";")[0] === "application/pdf" : type.startsWith("image/");
        if (!r.ok || !valid) throw new Error(String(r.status));
        const blob = await r.blob();
        if (!live) return;
        made = URL.createObjectURL(blob);
        setState({ source: url, url: made, failed: false });
      })
      .catch(() => live && setState({ source: url, url: null, failed: true }));
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [url, kind]);
  return state.source === url ? state : { url: null, failed: false };
}
