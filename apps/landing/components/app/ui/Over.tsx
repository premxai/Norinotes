"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { XIcon } from "../Icons";
import { Button, IconButton, type Look } from "./Button";

/*
 * What opens over a page: a panel from the right (a sheet across the screen on phones) and a small box (from the bottom
 * on phones). Native modal dialogs: the page behind is out of reach, Escape and a press outside close them, and focus
 * goes back to whatever opened them.
 */
function Over({ kind, label, onClose, children }: { kind: "side" | "box"; label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  useEffect(() => void (close.current = onClose));
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => {
      dialog.close();
      // The page may have redrawn the button that opened this; then focus stays with the page.
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  const pressed = useRef(false);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      className={`over ${kind}`}
      onCancel={(e) => {
        e.preventDefault();
        close.current();
      }}
      // A press that starts inside and ends outside (selecting text) must not close it.
      onPointerDown={(e) => void (pressed.current = e.target === e.currentTarget)}
      onClick={(e) => {
        if (e.target === e.currentTarget && pressed.current) close.current();
      }}
    >
      {children}
    </dialog>
  );
}

/** `bar` is the row beside the close button; `foot` stays at the bottom while the middle scrolls. */
export function SidePanel({ label, onClose, bar, foot, children, scrollKey }: { label: string; onClose: () => void; bar?: ReactNode; foot?: ReactNode; children: ReactNode; scrollKey?: string }) {
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => void body.current?.scrollTo(0, 0), [scrollKey]);
  return (
    <Over kind="side" label={label} onClose={onClose}>
      <div className="flex h-full flex-col">
        <div className="flex min-h-14 flex-none items-center gap-2 pt-2 pr-4.5 pl-2.5 tablet:pr-7 tablet:pl-5">
          <IconButton label="Close" onClick={onClose}>
            <XIcon size={18} />
          </IconButton>
          <div className="flex min-w-0 flex-1 items-center gap-2.5">{bar}</div>
        </div>
        <div ref={body} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4.5 pt-3 pb-6 tablet:px-7">
          {children}
        </div>
        {foot && <div className="flex-none border-t border-line px-4.5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] tablet:px-7">{foot}</div>}
      </div>
    </Over>
  );
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Over kind="box" label={title} onClose={onClose}>
      <div className="flex flex-col gap-4.5 p-5 tablet:p-6">
        <div className="flex items-start justify-between gap-3">
          <h2 className="pt-1 text-[1.125rem] leading-6 font-semibold text-ink">{title}</h2>
          <IconButton label="Close" onClick={onClose} className="-mt-1 -mr-2">
            <XIcon size={20} />
          </IconButton>
        </div>
        {children}
      </div>
    </Over>
  );
}

/** Asks before something that cannot be taken back. The safe answer comes last, nearest the thumb on phones. */
export function Confirm({ title, children, yes, no = "Keep it", look = "main", busyText, onYes, onClose, error }: { title: string; children?: ReactNode; yes: string; no?: string; look?: Look; busyText?: string; onYes: () => unknown; onClose: () => void; error?: string | null }) {
  return (
    <Dialog title={title} onClose={onClose}>
      {children && <div className="text-md text-ink-2">{children}</div>}
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button look={look} onClick={onYes} busyText={busyText} className="max-tablet:flex-1">
          {yes}
        </Button>
        <Button onClick={onClose} className="max-tablet:flex-1">
          {no}
        </Button>
      </div>
    </Dialog>
  );
}
