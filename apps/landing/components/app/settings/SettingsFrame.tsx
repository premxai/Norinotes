"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

export const SETTINGS_TABS = [
  { href: "/settings", label: "Account", hint: "Email, password, devices, theme" },
  { href: "/settings/profile", label: "Profile & Work Auth", hint: "Contact, authorization, screening" },
  { href: "/settings/search", label: "Job Lanes & Search", hint: "Target lanes, places, salary, skips" },
  { href: "/settings/connections", label: "Connections", hint: "Private Nori Inbox & Telegram" },
] as const;

export function SettingsFrame({ children }: { children: ReactNode }) {
  const path = usePathname();
  const current = SETTINGS_TABS.find((t) => t.href === path) ?? SETTINGS_TABS[0];

  return (
    <main id="main" className="mx-auto flex w-full max-w-[1160px] flex-col gap-5 px-4 py-5 tablet:px-6 laptop:px-8 laptop:py-6">
      <div>
        <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-ink">Settings</h1>
        <p className="mt-0.5 text-[13px] text-ink-2">
          Manage your profile, work authorization, target job lanes, Private Inbox, and Telegram sync.
        </p>
      </div>

      <div className="flex flex-col gap-5 laptop:grid laptop:grid-cols-[240px_minmax(0,1fr)] laptop:items-start laptop:gap-6">
        <nav aria-label="Settings" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] tablet:mx-0 tablet:px-0 laptop:sticky laptop:top-6 laptop:overflow-visible">
          <ul className="flex gap-1.5 laptop:flex-col">
            {SETTINGS_TABS.map((t) => {
              const on = t === current;
              return (
                <li key={t.href} className="flex-none">
                  <Link
                    href={t.href}
                    aria-current={on ? "page" : undefined}
                    className={`flex flex-col rounded-[8px] border px-3 py-2 no-underline transition-colors ${
                      on
                        ? "border-line bg-surface font-medium text-ink shadow-[0_1px_2px_rgb(0_0_0/0.04)]"
                        : "border-transparent text-ink-2 hover:bg-tint/60 hover:text-ink"
                    }`}
                  >
                    <span className="text-[13px]">{t.label}</span>
                    <span className="hidden text-[12px] font-normal text-ink-2 laptop:block">{t.hint}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="flex min-w-0 flex-col gap-4">{children}</div>
      </div>
    </main>
  );
}
