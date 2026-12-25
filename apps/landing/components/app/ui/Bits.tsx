"use client";

import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { CompanyLogo } from "../CompanyLogo";
import { CheckIcon, SearchIcon, XIcon } from "../Icons";

/* The small parts every page shares. */

/** The employer's tile: their logo, or their first letter. */
export const Tile = ({ name, url, small = false }: { name: string; url?: string | null; small?: boolean }) => (
  <CompanyLogo name={name} url={url} box={small ? "size-9 rounded-[10px] text-sm" : "size-10 rounded-input text-sm"} />
);

/** A green tick and one reason, in words. */
export function Reason({ children, className = "", clamp = false }: { children: ReactNode; className?: string; clamp?: boolean }) {
  return (
    <p className={`flex gap-2 text-sm text-ink ${className}`}>
      <CheckIcon size={18} strokeWidth={2.2} className="mt-0.5 text-grass" />
      <span className={clamp ? "line-clamp-2 min-w-0" : "min-w-0"}>{children}</span>
    </p>
  );
}

/** A state in words. Green only for good news (an interview, an offer). */
export function Chip({ tone = "plain", children }: { tone?: "plain" | "good" | "bad" | "strong"; children: ReactNode }) {
  const look = { plain: "bg-soft-2 text-ink", good: "bg-cheer text-ink", bad: "bg-danger-tint text-ink", strong: "bg-accent text-on-accent" }[tone];
  return <span className={`inline-flex min-h-7 items-center rounded-full px-3 text-[0.875rem] leading-5 font-semibold ${look}`}>{children}</span>;
}

/** Underlined tabs. Each is a button that changes the page's address, so Back and refresh keep it. */
export function Tabs<T extends string>({ label, tabs, current, onChange, className = "", children }: { label: string; tabs: { id: T; label: string; count?: number | null }[]; current: T; onChange: (id: T) => void; className?: string; children?: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  // On a phone the chosen one can be past the edge.
  useEffect(() => {
    const on = row.current?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (on) row.current!.scrollLeft = on.offsetLeft - row.current!.offsetLeft - 24;
  }, [current]);
  return (
    <div className={`flex items-end justify-between gap-4 border-b border-line ${className}`}>
      <div ref={row} role="group" aria-label={label} className="-mb-px flex min-w-0 gap-6 overflow-x-auto [scrollbar-width:none] tablet:gap-7">
        {tabs.map((t) => {
          const on = t.id === current;
          return (
            <button key={t.id} type="button" aria-pressed={on} onClick={() => onChange(t.id)} className={`flex min-h-11 min-w-11 flex-none items-center justify-center gap-2 border-b-[3px] text-sm whitespace-nowrap focus-visible:-outline-offset-3 ${on ? "border-grass font-semibold text-ink" : "border-transparent font-medium text-ink-2 hover:text-ink"}`}>
              {t.label}
              {t.count != null && <span className="font-normal text-ink-2 tabular-nums">{t.count.toLocaleString("en-US")}</span>}
            </button>
          );
        })}
      </div>
      {children && <div className="flex-none pb-2.5">{children}</div>}
    </div>
  );
}

/** Two or three choices side by side (Board or List). */
export function Segmented<T extends string>({ label, options, value, onChange, className = "" }: { label: string; options: { id: T; label: string; icon?: ReactNode }[]; value: T; onChange: (id: T) => void; className?: string }) {
  return (
    <div role="group" aria-label={label} className={`flex rounded-row bg-soft p-1 ${className}`}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onChange(o.id)} className={`flex min-h-10 flex-1 items-center justify-center gap-2 rounded-[10px] px-4 text-sm whitespace-nowrap tablet:px-5 transition-colors ${o.id === value ? "bg-surface font-semibold text-ink shadow-[0_0_0_1px_var(--color-line)]" : "font-medium text-ink-2 hover:text-ink"}`}>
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
      <SearchIcon size={20} className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-ink-2" />
      <input type="search" aria-label={label} value={value} enterKeyHint="search" autoComplete="off" className="h-12 w-full appearance-none truncate rounded-row border border-line-strong bg-surface pr-12 pl-12 text-md text-ink [&::-webkit-search-cancel-button]:hidden" {...rest} />
      {value && onClear && (
        <button type="button" aria-label="Clear search" onClick={onClear} className="absolute top-0.5 right-0.5 grid size-11 place-items-center rounded-input text-ink-2 hover:text-ink">
          <XIcon size={18} />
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
        className={`relative h-7 w-12 flex-none rounded-full border transition-colors ${on ? "border-grass bg-grass" : "border-line-strong bg-soft-2"}`}
      >
        <span className={`absolute top-1/2 left-[3px] size-5 -translate-y-1/2 rounded-full transition-transform duration-150 ${on ? "translate-x-5 bg-bg" : "bg-line-strong"}`} />
      </button>
    </label>
  );
}
