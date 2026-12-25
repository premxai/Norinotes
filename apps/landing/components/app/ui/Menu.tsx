"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/**
 * A button that opens a short list of actions. Arrow keys move, Escape closes and gives focus back, a press outside
 * closes. Children render as `role="menuitem"` links and buttons (use `menuItem` for their look).
 */
export function Menu({ button, named = false, label, buttonClass, title, children, align = "left", up = false, width = "w-64" }: { button: ReactNode; /** The button's own words are its name, so what is seen is what is said. */ named?: boolean; label?: string; title?: string; buttonClass: string; children: (close: () => void) => ReactNode; align?: "left" | "right"; up?: boolean; width?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const items = () => [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]') ?? [])];
  const close = (focus = true) => {
    setOpen(false);
    if (focus) document.getElementById(`${id}-button`)?.focus();
  };
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')?.focus();
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return (
    <div
      ref={box}
      className="relative"
      onKeyDown={(e) => {
        if (!open) return;
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
        }
        if (e.key === "Tab") setOpen(false);
        if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
          e.preventDefault();
          const all = items();
          const at = all.indexOf(document.activeElement as HTMLElement);
          const to = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : (at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length;
          all[to]?.focus();
        }
      }}
    >
      <button id={`${id}-button`} type="button" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={named ? undefined : label} title={title} onClick={() => setOpen((o) => !o)} className={buttonClass}>
        {button}
      </button>
      {open && (
        <div id={id} role="menu" aria-label={label} className={`absolute z-[70] ${width} max-w-[calc(100vw-2rem)] rounded-card border border-line bg-surface p-2 shadow-menu ${up ? "bottom-full mb-2" : "top-full mt-2"} ${align === "right" ? "right-0" : "left-0"}`}>
          {children(() => close())}
        </div>
      )}
    </div>
  );
}

export const menuItem = "flex min-h-11 w-full items-center gap-3 rounded-input px-3 text-left text-sm font-medium text-ink no-underline hover:bg-soft-2 focus-visible:bg-soft-2";
