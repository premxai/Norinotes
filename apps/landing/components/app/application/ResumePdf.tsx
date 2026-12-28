"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { PDFPageProxy } from "unpdf/pdfjs";
import type { ResumeView } from "@/lib/api";
import { isDevPreview } from "@/lib/dev-preview";
import { Loading, Skeleton } from "../ui/States";
import { findWords, type Mark, type Piece } from "./resume-lines";

type Change = ResumeView["changes"][number];
type Sheet = { page: PDFPageProxy; width: number; height: number; pieces: Piece[] };

async function bytes(url: string, signal: AbortSignal) {
  if (process.env.NODE_ENV === "development" && isDevPreview()) return new TextEncoder().encode((await import("@/lib/dev-sample")).PDF);
  const res = await fetch(url, { credentials: "include", signal });
  if (!res.ok) throw new Error(`The PDF answered ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Fetches a PDF and reads its pages. The reader is a big file, so it comes only when a resume is on the screen. */
async function open(url: string, signal: AbortSignal): Promise<Sheet[]> {
  const [{ getDocument }, data] = await Promise.all([import("unpdf/pdfjs"), bytes(url, signal)]);
  const task = getDocument({ data });
  signal.addEventListener("abort", () => void task.destroy());
  const doc = await task.promise;
  return Promise.all(
    Array.from({ length: doc.numPages }, async (_, i) => {
      const page = await doc.getPage(i + 1);
      const { width, height } = page.getViewport({ scale: 1 });
      const pieces = (await page.getTextContent()).items.flatMap((t): Piece[] => {
        if (!("str" in t) || !t.str.trim()) return [];
        // A PDF measures from the bottom left and gives the line the letters stand on; a fifth of their height hangs under it.
        const h = t.height || Math.abs(t.transform[3]!);
        return [{ text: t.str, x: t.transform[4]!, y: height - t.transform[5]! - h * 0.8, w: t.width, h }];
      });
      return { page, width, height, pieces };
    }),
  );
}

const NONE: string[] = [];

/** How wide words are next to each other, in a letter much like the resume's. */
function measurer() {
  const pen = document.createElement("canvas").getContext("2d")!;
  pen.font = "100px Helvetica, Arial, sans-serif";
  return (text: string) => pen.measureText(text).width;
}

/**
 * A resume's PDF, page by page, with `words` (those that are also in the job post) marked green. `children` is the same
 * resume as text: what a screen reader reads, and what everyone sees when the PDF does not load.
 */
export function ResumePdf({ url, words = NONE, failed = "The PDF did not load, so this is its text.", children }: { url: string; words?: string[]; failed?: string; children: ReactNode }) {
  const [sheets, setSheets] = useState<Sheet[] | "failed" | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    open(url, stop.signal).then(
      (s) => !stop.signal.aborted && setSheets(s),
      () => !stop.signal.aborted && setSheets("failed"),
    );
    return () => stop.abort();
  }, [url]);
  const marks = useMemo(() => (Array.isArray(sheets) && words.length ? findWords(sheets.map((s) => s.pieces), words, measurer()) : []), [sheets, words]);
  if (sheets === "failed")
    return (
      <>
        <p role="status" className="text-sm text-ink-2">{failed}</p>
        {children}
      </>
    );
  if (!sheets)
    return (
      <>
        <Loading what="your resume" />
        <Skeleton className="aspect-[8.5/11] w-full" />
      </>
    );
  return (
    <div className="flex flex-col gap-3">
      <div className="sr-only">{children}</div>
      {sheets.map((s, i) => (
        <Page key={i} sheet={s} marks={marks.filter((m) => m.page === i)} />
      ))}
    </div>
  );
}

function Page({ sheet: { page, width, height }, marks }: { sheet: Sheet; marks: Mark[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setShown(Math.round(e!.contentRect.width)));
    watch.observe(canvas.current!);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (!shown) return;
    // Two dots for each point at least, so it stays sharp when a phone zooms in. Drawn aside first: no white flash.
    const viewport = page.getViewport({ scale: (shown / width) * Math.max(2, devicePixelRatio) });
    const aside = Object.assign(document.createElement("canvas"), { width: Math.round(viewport.width), height: Math.round(viewport.height) });
    const drawing = page.render({ canvas: aside, viewport });
    drawing.promise.then(
      () => {
        const c = canvas.current;
        if (!c) return;
        c.width = aside.width;
        c.height = aside.height;
        c.getContext("2d")!.drawImage(aside, 0, 0);
      },
      () => {}, // Stopped, because the size changed or the page is gone.
    );
    return () => drawing.cancel();
  }, [page, width, shown]);
  return (
    <div className="relative">
      <canvas ref={canvas} aria-hidden="true" className="block w-full rounded-[10px] border border-line bg-[#fff]" style={{ aspectRatio: `${width} / ${height}` }} />
      {marks.map((m, i) => (
        <span key={i} aria-hidden="true" className="pointer-events-none absolute rounded-[3px] bg-[#dcebcd] mix-blend-multiply" style={{ left: pct(m.x - 1.5, width), top: pct(m.y - 1, height), width: pct(m.w + 3, width), height: pct(m.h + 2, height) }} />
      ))}
    </div>
  );
}

const pct = (n: number, of: number) => `${(100 * n) / of}%`;

export function BeforeNowWhy({ change: c }: { change: Change }) {
  return (
    <dl className="grid grid-cols-[3.75rem_minmax(0,1fr)] gap-x-1 gap-y-1 text-sm [overflow-wrap:anywhere]">
      <dt className="text-ink-2">Before</dt>
      <dd className="text-ink-2">{c.before || "Not there"}</dd>
      <dt className="font-semibold text-ink">Now</dt>
      <dd className="text-ink">{c.after}</dd>
      {c.reason && (
        <>
          <dt className="text-ink-2">Why</dt>
          <dd className="text-ink-2">{c.reason}</dd>
        </>
      )}
    </dl>
  );
}
