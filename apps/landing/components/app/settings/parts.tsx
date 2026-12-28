"use client";

import { useState, type ComponentProps, type ReactNode } from "react";
import type { Result } from "@/lib/api";
import { Button } from "../ui/Button";
import { SidePanel } from "../ui/Over";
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

/** Rows in a card, with a line between them. */
export const Rows = ({ children }: { children: ReactNode }) => <div className="-my-1 divide-y divide-line">{children}</div>;

/** What it is on the left, and the one thing to press or fill in on the right. `htmlFor` names a field there. */
export function Row({ label, hint, htmlFor, wide = false, children }: { label: ReactNode; hint?: ReactNode; htmlFor?: string; wide?: boolean; children?: ReactNode }) {
  const Name = htmlFor ? "label" : "p";
  return (
    <div className={`flex min-h-14 justify-between gap-x-5 gap-y-2 py-2.5 ${wide ? "flex-col tablet:flex-row tablet:items-center" : "items-center"}`}>
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <Name htmlFor={htmlFor} className="block text-md font-medium text-ink">{label}</Name>
        {hint && <p className="text-sm text-ink-2">{hint}</p>}
      </div>
      {children && <div className="flex max-w-full flex-none flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

const BOX = "h-11 max-w-full rounded-input border border-edge bg-surface text-md text-ink laptop:h-9";

export function RowSelect({ id, label, hint, value, options, onChange }: { id: string; label: string; hint?: ReactNode; value: string; options: readonly { value: string; label: string }[]; onChange: (v: string) => unknown }) {
  return (
    <Row label={label} hint={hint} htmlFor={id} wide>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={`${BOX} px-2.5 max-tablet:w-full tablet:max-w-72`}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Row>
  );
}

/** A small field that saves when they leave it or press Enter. `wrong` says what is not right about it. */
export function RowField({ id, label, hint, value, wrong, onSave, ...input }: Omit<ComponentProps<"input">, "value" | "onChange"> & { id: string; label: string; hint?: string; value: string; wrong?: (v: string) => string | null; onSave: (v: string) => unknown }) {
  // Null: as it was saved. Their own words stay until they are saved.
  const [text, setText] = useState<string | null>(null);
  const now = text ?? value;
  const problem = wrong?.(now) ?? null;
  const done = async () => {
    if (text === null || problem) return;
    if (text.trim() !== value) await onSave(text.trim());
    setText(null);
  };
  return (
    <Row label={label} hint={problem ? <span id={`${id}-note`} role="alert" className="text-danger">{problem}</span> : hint && <span id={`${id}-note`}>{hint}</span>} htmlFor={id}>
      <input
        id={id}
        value={now}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem || hint ? `${id}-note` : undefined}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => void done()}
        onKeyDown={(e) => {
          if (e.key === "Enter") void done();
        }}
        className={`${BOX} w-22 px-3 aria-invalid:border-danger`}
        {...input}
      />
    </Row>
  );
}

/** What is saved, two beside each other: read here, changed in a panel. */
export const Facts = ({ facts }: { facts: [string, ReactNode][] }) => (
  <dl className="-mb-1 grid grid-cols-1 gap-x-8 tablet:grid-cols-2">
    {facts.map(([k, v], i) => (
      <div key={k} className={`flex min-w-0 items-baseline justify-between gap-4 border-line py-2.5 ${i ? "border-t" : ""} ${i === 1 ? "tablet:border-t-0" : ""}`}>
        <dt className="flex-none text-sm text-ink-2">{k}</dt>
        <dd className="min-w-0 text-right text-md text-ink [overflow-wrap:anywhere]">{v || <span className="text-ink-2">Not said yet</span>}</dd>
      </div>
    ))}
  </dl>
);

/** The link in a card's corner that opens its form. */
export const Change = ({ of, onClick, label = "Change" }: { of: string; onClick: () => void; label?: string }) => (
  <button type="button" aria-haspopup="dialog" aria-label={`${label}: ${of}`} className="link text-sm" onClick={onClick}>
    {label}
  </button>
);

/** The panel a card's form opens in. Its Save button is the form's (`SaveRow`). */
export const FormPanel = ({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) => (
  <SidePanel label={title} onClose={onClose} bar={<h2 className="text-card font-semibold text-ink">{title}</h2>}>
    {children}
  </SidePanel>
);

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
