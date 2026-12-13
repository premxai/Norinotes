"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/* The frames of the pages that came from You (4c spec section 2, dashboard v2 plan sections 7 and 8): Career graph is
   one page; Settings has a row of sub-tabs. Paper Linear layout. */

const SETTINGS_TABS = [
  { href: "/settings", label: "Account" },
  { href: "/settings/profile", label: "Profile" },
  { href: "/settings/search", label: "Job search" },
] as const;

function Frame({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <main id="main" className="mx-auto flex w-full max-w-[1000px] flex-col gap-5 px-5 py-6 pb-24 tablet:px-8 tablet:py-7 tablet:pb-12">
      <div className="flex flex-col gap-1">
        <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-ink">{title}</h1>
        {subtitle && <p className="text-[13px] text-ink-2">{subtitle}</p>}
      </div>
      {children}
    </main>
  );
}

export function GraphFrame({ children }: { children: ReactNode }) {
  return <Frame title="Career graph" subtitle="Skills, roles, and stories Nori uses to score fit and tailor your resume.">{children}</Frame>;
}

export function SettingsFrame({ children }: { children: ReactNode }) {
  const path = usePathname();
  return (
    <Frame title="Settings">
      <nav aria-label="Settings" className="-mx-5 flex gap-1.5 overflow-x-auto border-b border-line px-5 pb-3 [scrollbar-width:none] tablet:mx-0 tablet:px-0 [&::-webkit-scrollbar]:hidden">
        {SETTINGS_TABS.map((t) => {
          const current = path === t.href;
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={current ? "page" : undefined}
              className={`inline-flex h-8 flex-none items-center rounded-[7px] px-3 text-[13px] font-medium no-underline transition-colors ${
                current
                  ? "bg-accent text-on-accent"
                  : "border border-line bg-surface text-ink-2 hover:bg-tint hover:text-ink"
              }`}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
      {children}
    </Frame>
  );
}

/** A polite status line for what the last action did ("Saved.", "Added 3 to your graph."). */
export function Status({ children, tone = "ok" }: { children: ReactNode; tone?: "ok" | "error" }) {
  return (
    <p role={tone === "error" ? "alert" : "status"} className={`text-[13px] font-medium ${tone === "error" ? "text-danger" : "text-success"}`}>
      {children}
    </p>
  );
}

/** A labelled on/off switch (Linear toggle). */
export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative h-6 w-10 flex-none rounded-full border transition-colors ${on ? "border-info bg-info" : "border-line-strong bg-line"}`}
    >
      <span className={`absolute top-[2px] left-[2px] size-[18px] rounded-full bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.14)] transition-transform duration-150 ${on ? "translate-x-4" : ""}`} />
    </button>
  );
}

/** Linear-style section card & form controls used across Settings subpages. */
export const CARD = "flex flex-col gap-3.5 rounded-[10px] border border-line bg-surface p-5";
export const H2 = "text-[15px] font-semibold tracking-[-0.01em] text-ink";
export const HINT = "text-[12px] text-ink-2";
export const LINEAR_BTN = "inline-flex h-8 items-center justify-center gap-1.5 rounded-[7px] bg-accent px-3.5 text-[13px] font-medium text-on-accent no-underline transition-colors hover:bg-accent-hover disabled:opacity-50 aria-disabled:opacity-50";
export const LINEAR_OUTLINE = "inline-flex h-8 items-center justify-center gap-1.5 rounded-[7px] border border-line bg-surface px-3 text-[13px] font-medium text-ink no-underline transition-colors hover:bg-tint disabled:opacity-50 aria-disabled:opacity-50";
export const LINEAR_INPUT = "h-9 rounded-[7px] border border-line bg-bg px-3 text-[13px] text-ink placeholder:text-ink-2/70 focus:border-ink focus:outline-none";
export const TEXT_BUTTON = "inline-flex h-8 items-center text-[13px] font-medium text-ink-2 hover:text-ink underline underline-offset-[3px]";
export const DANGER_BUTTON = "inline-flex h-8 items-center text-[13px] font-medium text-danger hover:underline underline-offset-[3px]";
/** The confirming button of a destructive action (Remove, Delete). */
export const DANGER_FILL = "inline-flex h-8 items-center justify-center rounded-[7px] bg-danger px-3.5 text-[13px] font-medium text-on-accent transition-opacity hover:opacity-90";
