"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { PDFPageProxy } from "unpdf/pdfjs";
import { API_URL, type ResumeView } from "@/lib/api";
import { count } from "@/lib/words";
import { Loading, Skeleton } from "../ui/States";
import { around, findLines, type Mark, type Piece } from "./resume-lines";

type Change = ResumeView["changes"][number];
type Sheet = { page: PDFPageProxy; width: number; height: number; pieces: Piece[] };

/** Fetches the PDF and reads its pages. The reader is a big file, so it comes only when a resume is on the screen. */
async function open(id: string, signal: AbortSignal): Promise<Sheet[]> {
  const [{ getDocument }, res] = await Promise.all([import("unpdf/pdfjs"), fetch(`${API_URL}/api/resumes/${encodeURIComponent(id)}.pdf`, { credentials: "include", signal })]);
  if (!res.ok) throw new Error(`The PDF answered ${res.status}`);
  const task = getDocument({ data: new Uint8Array(await res.arrayBuffer()) });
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

/**
 * The PDF that is sent, page by page, with every line Nori changed marked. `children` is the same resume as text: what a
 * screen reader reads, and what everyone sees when the PDF does not load.
 */
export function ResumePdf({ id, changes, children }: { id: string; changes: Change[]; children: ReactNode }) {
  const [sheets, setSheets] = useState<Sheet[] | "failed" | null>(null);
  const [on, setOn] = useState(true);
  useEffect(() => {
    const stop = new AbortController();
    open(id, stop.signal).then(
      (s) => !stop.signal.aborted && setSheets(s),
      () => !stop.signal.aborted && setSheets("failed"),
    );
    return () => stop.abort();
  }, [id]);
  const marks = useMemo(() => (Array.isArray(sheets) ? findLines(sheets.map((s) => s.pieces), changes.map((c) => c.after)) : []), [sheets, changes]);
  if (sheets === "failed")
    return (
      <>
        <p role="status" className="text-sm text-ink-2">The PDF did not load, so this is its text.</p>
        {children}
      </>
    );
  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm text-ink-2">
        {changes.length ? (
          <p className="flex items-center gap-2">
            <span aria-hidden="true" className="h-3 w-5 rounded-[3px] bg-grass/25" />
            {count(changes.length, "line")} changed
          </p>
        ) : (
          <p>Every line is in your own words. Nori only chose which ones to show, and in what order.</p>
        )}
        {marks.length > 0 && (
          <button type="button" className="link text-sm" onClick={() => setOn(!on)}>
            {on ? "Hide highlights" : "Show highlights"}
          </button>
        )}
      </div>
      {sheets ? (
        <>
          <div className="sr-only">{children}</div>
          {sheets.map((s, i) => (
            <Page key={i} sheet={s} marks={on ? marks.filter((m) => m.page === i) : []} changes={changes} />
          ))}
        </>
      ) : (
        <>
          <Loading what="your resume" />
          <Skeleton className="aspect-[8.5/11] w-full" />
        </>
      )}
    </div>
  );
}

function Page({ sheet: { page, width, height }, marks, changes }: { sheet: Sheet; marks: Mark[]; changes: Change[] }) {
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
      <canvas ref={canvas} aria-hidden="true" className="block w-full rounded-[4px] bg-white shadow-[0_0_0_1px_var(--color-line)]" style={{ aspectRatio: `${width} / ${height}` }} />
      {marks.map((m) => (
        <Highlight key={m.change} rows={m.rows} change={changes[m.change]!} width={width} height={height} />
      ))}
    </div>
  );
}

/** One changed line on the page. Pressing it says what it was before and why it changed. */
function Highlight({ rows, change, width, height }: { rows: Mark["rows"]; change: Change; width: number; height: number }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const note = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    note.current?.scrollIntoView({ block: "nearest" });
    const outside = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const escape = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  const b = around(rows);
  const pct = (n: number, of: number) => `${(100 * n) / of}%`;
  const low = b.y + b.h > height * 0.6;
  return (
    <div ref={box} onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={`Changed line: ${change.after}`}
        onClick={() => setOpen(!open)}
        className="group absolute cursor-pointer rounded-[3px] mix-blend-multiply"
        style={{ left: pct(b.x - 2, width), top: pct(b.y - 1, height), width: pct(b.w + 4, width), height: pct(b.h + 2, height) }}
      >
        {rows.map((r, i) => (
          <span
            key={i}
            className={`absolute rounded-[2px] transition-colors ${open ? "bg-grass/45" : "bg-grass/25 group-hover:bg-grass/40"}`}
            style={{ left: pct(r.x - b.x, b.w + 4), top: pct(r.y - b.y, b.h + 2), width: pct(r.w + 4, b.w + 4), height: pct(r.h + 2, b.h + 2) }}
          />
        ))}
      </button>
      {open && (
        <div
          ref={note}
          id={id}
          role="note"
          tabIndex={-1}
          className="absolute z-10 w-[24rem] max-w-[calc(100%-1rem)] scroll-my-24 rounded-row border border-line bg-surface p-4 shadow-menu outline-none"
          style={{ left: `max(0.5rem, min(${pct(b.x, width)}, calc(100% - 24.5rem)))`, ...(low ? { bottom: `calc(${pct(height - b.y, height)} + 0.5rem)` } : { top: `calc(${pct(b.y + b.h, height)} + 0.5rem)` }) }}
        >
          <BeforeNowWhy change={change} />
        </div>
      )}
    </div>
  );
}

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
