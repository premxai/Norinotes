"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { api } from "./api";

const ROOM = "(min-width: 48rem)";
const canShow = () => navigator.pdfViewerEnabled && matchMedia(ROOM).matches;
function onRoom(changed: () => void) {
  const room = matchMedia(ROOM);
  room.addEventListener("change", changed);
  return () => room.removeEventListener("change", changed);
}
/** Whether to show a PDF inside the page: not on phones, which draw it tiny or not at all. */
export const usePdfViewer = () => useSyncExternalStore(onRoom, canShow, () => false);

/** The person's own PDF, as an address this page can show. Null while it loads; `failed` when it is not a PDF after all. */
export function useOriginal(id: string | null) {
  const [state, setState] = useState<{ id: string | null; url: string | null; failed: boolean }>({ id: null, url: null, failed: false });
  useEffect(() => {
    if (!id) return;
    let live = true;
    let made: string | null = null;
    void api.originalPdf(id).then((pdf) => {
      if (!live) return;
      made = pdf && URL.createObjectURL(pdf);
      setState({ id, url: made, failed: !made });
    });
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [id]);
  return state.id === id ? state : { url: null, failed: false };
}
