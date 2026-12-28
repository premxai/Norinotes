"use client";

import { useState, type ReactNode } from "react";
import type { Result } from "@/lib/api";
import { ChevronDownIcon } from "../Icons";
import { Button } from "../ui/Button";
import { ErrorState, Loading, Note, Skeleton } from "../ui/States";

/** One group's Save: sends once, then says how it went until something changes again. */
export function useSave() {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  async function save<T>(ask: () => Promise<Result<T>>, then?: (data: T) => unknown, saved = "Saved.") {
    if (busy) return;
    setBusy(true);
    setNote(null);
    const r = await ask();
    if (r.ok) await then?.(r.data);
    setBusy(false);
    setNote(r.ok ? { tone: "ok", text: saved } : { tone: "error", text: r.error });
  }
  return { busy, note, save, fail: (text: string) => setNote({ tone: "error", text }), clear: () => setNote(null) };
}
export type Saving = ReturnType<typeof useSave>;

export function SaveRow({ s, label = "Save", disabled = false, children }: { s: Saving; label?: string; disabled?: boolean; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <Button type="submit" look="main" busy={s.busy} disabled={disabled} busyText="Saving…">
        {label}
      </Button>
      {children}
      {s.note && <Note tone={s.note.tone}>{s.note.text}</Note>}
    </div>
  );
}

/** A group of questions that folds, with what it says now beside its name. */
export function Fold({ title, summary, open = false, children }: { title: string; summary?: string; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group rounded-card border border-line bg-surface">
      <summary className="flex min-h-16 cursor-pointer items-center gap-4 rounded-card px-5 py-3 tablet:px-6">
        <span className="flex min-w-0 flex-1 flex-col tablet:flex-row tablet:items-center tablet:justify-between tablet:gap-4">
          <h2 className="flex-none font-semibold text-card text-ink">{title}</h2>
          <span className="min-w-0 text-sm text-ink-2 group-open:hidden tablet:truncate">{summary}</span>
        </span>
        <ChevronDownIcon size={20} className="flex-none text-ink-2 transition-transform group-open:rotate-180" />
      </summary>
      <div className="px-5 pt-1 pb-6 tablet:px-6">{children}</div>
    </details>
  );
}

export function Waiting({ what, error, retry }: { what: string; error: string | null; retry: () => unknown }) {
  if (error) return <ErrorState what={what} error={error} retry={retry} />;
  return (
    <>
      <Loading what={what} />
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-44 w-full rounded-card" />
      ))}
    </>
  );
}
