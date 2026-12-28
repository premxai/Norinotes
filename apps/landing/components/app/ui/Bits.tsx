"use client";

import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { CompanyLogo } from "../CompanyLogo";
import { CheckIcon, SearchIcon, XIcon } from "../Icons";

/* The small parts every page shares. */

/** The employer's tile: their logo, or their first letter. */
export const Tile = ({ name, url, small = false }: { name: string; url?: string | null; small?: boolean }) => (
  <CompanyLogo name={name} url={url} box={small ? "size-8 rounded-[10px] text-md" : "size-9 rounded-[10px] text-[0.9375rem]"} />
);

/** A green tick and one reason, in words. */
export function Reason({ children, className = "", clamp = false }: { children: ReactNode; className?: string; clamp?: boolean }) {
  return (
    <p className={`flex gap-2 text-sm text-ink ${className}`}>
      <CheckIcon size={16} strokeWidth={2.2} className="mt-px text-grass" />
      <span className={clamp ? "line-clamp-2 min-w-0" : "min-w-0"}>{children}</span>
    </p>
  );
}

/** A state in words: rose for news from people, gold for a question to them, green when it is done or on. */
export type Tone = "plain" | "green" | "gold" | "rose" | "bad";
export function Chip({ tone = "plain", children }: { tone?: Tone; children: ReactNode }) {
  const look = { plain: "bg-soft text-ink-2", green: "bg-accent-tint text-accent", gold: "bg-gold-tint text-gold", rose: "bg-rose-tint text-rose-ink", bad: "bg-danger-tint text-danger" }[tone];
  return <span className={`inline-flex min-h-6 flex-none items-center rounded-full px-2.5 text-sm font-semibold whitespace-nowrap ${look}`}>{children}</span>;
}

/** A row of choices. Each is a button that changes the page's address, so Back and refresh keep it. */
export function Tabs<T extends string>({ label, tabs, current, onChange, className = "", children }: { label: string; tabs: { id: T; label: string; count?: number | null }[]; current: T; onChange: (id: T) => void; className?: string; children?: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  // On a phone the chosen one can be past the edge.
  useEffect(() => {
    const on = row.current?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (on) row.current!.scrollLeft = on.offsetLeft - row.current!.offsetLeft - 24;
  }, [current]);
  return (
    <div className={`flex items-center justify-between gap-4 ${className}`}>
      <div ref={row} role="group" aria-label={label} className="flex min-w-0 gap-0.5 overflow-x-auto [scrollbar-width:none]">
        {tabs.map((t) => {
          const on = t.id === current;
          return (
            <button key={t.id} type="button" aria-pressed={on} onClick={() => onChange(t.id)} className={`flex min-h-10 flex-none items-center justify-center gap-1.5 rounded-[9px] px-3 text-sm whitespace-nowrap focus-visible:-outline-offset-2 laptop:min-h-7.5 ${on ? "bg-chosen font-semibold text-ink" : "font-medium text-ink-2 hover:text-ink"}`}>
              {t.label}
              {t.count != null && <span className="font-normal text-ink-2 tabular-nums">{t.count.toLocaleString("en-US")}</span>}
            </button>
          );
        })}
      </div>
      {children && <div className="flex-none">{children}</div>}
    </div>
  );
}

/** Two or three choices side by side (Board or List). */
export function Segmented<T extends string>({ label, options, value, onChange, className = "" }: { label: string; options: { id: T; label: string; icon?: ReactNode }[]; value: T; onChange: (id: T) => void; className?: string }) {
  return (
    <div role="group" aria-label={label} className={`flex gap-0.5 ${className}`}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onChange(o.id)} className={`flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-[9px] px-3 text-sm whitespace-nowrap transition-colors laptop:min-h-7.5 ${o.id === value ? "bg-chosen font-semibold text-ink" : "font-medium text-ink-2 hover:text-ink"}`}>
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** The search box. `onClear` shows the cross once something is typed. */
export function Search({ label, value, onClear, className = "", ...rest }: Omit<ComponentProps<"input">, "type"> & { label: string; value: string; onClear?: () => void }) {
  return (
    <div className={`relative ${className}`}>
      <SearchIcon size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-2" />
      <input type="search" aria-label={label} value={value} enterKeyHint="search" autoComplete="off" className="h-11 w-full appearance-none truncate rounded-input border border-edge bg-surface pr-10 pl-9 text-md laptop:h-9 text-ink [&::-webkit-search-cancel-button]:hidden" {...rest} />
      {value && onClear && (
        <button type="button" aria-label="Clear search" onClick={onClear} className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-input text-ink-2 hover:text-ink">
          <XIcon size={16} />
        </button>
      )}
    </div>
  );
}

/** On or off. The label and any hint sit beside it and are pressed with it. */
export function Switch({ on, onChange, label, hint, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: ReactNode; disabled?: boolean }) {
  return (
    <label className={`flex min-h-11 items-center justify-between gap-5 ${disabled ? "opacity-60" : "cursor-pointer"}`}>
      <span className="min-w-0">
        <span className="block text-md font-medium text-ink">{label}</span>
        {hint && <span className="block text-sm text-ink-2">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!on)}
        className={`relative h-6 w-10 flex-none rounded-full transition-colors after:absolute after:-inset-2.5 ${on ? "bg-accent" : "bg-line-strong"}`}
      >
        <span className={`absolute top-1/2 left-[3px] size-4.5 -translate-y-1/2 rounded-full bg-surface transition-transform duration-150 ${on ? "translate-x-4" : ""}`} />
      </button>
    </label>
  );
}

/** A small square with a picture of what the row is about. */
export const Mark = ({ tone = "green", children }: { tone?: "green" | "gold" | "rose"; children: ReactNode }) => (
  <span aria-hidden="true" className={`grid size-8 flex-none place-items-center rounded-[10px] ${{ green: "bg-accent-tint text-accent", gold: "bg-gold-tint text-gold", rose: "bg-rose-tint text-rose" }[tone]}`}>{children}</span>
);

/** What fits, in a word or two each, with a green tick. */
export const Fits = ({ words, className = "" }: { words: string[]; className?: string }) => (
  <ul className={`flex flex-wrap gap-1.5 ${className}`}>
    {words.map((w) => (
      <li key={w} className="flex h-6 max-w-full items-center gap-1 rounded-[7px] bg-soft px-2 text-xs font-medium text-ink">
        <CheckIcon size={12} strokeWidth={2.6} className="flex-none text-grass" />
        <span className="truncate">{w}</span>
      </li>
    ))}
  </ul>
);
