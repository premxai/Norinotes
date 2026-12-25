"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { Page } from "../ui/Page";

export const SECTIONS = [
  { href: "/settings", label: "Account" },
  { href: "/settings/profile", label: "About you" },
  { href: "/settings/search", label: "Job search" },
  { href: "/settings/nori", label: "Nori" },
  { href: "/settings/connections", label: "Mail and Telegram" },
] as const;

/** Settings: the sections on the left on a computer, in a row that scrolls on a phone. */
export function SettingsFrame({ children }: { children: ReactNode }) {
  const path = usePathname();
  const row = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const on = row.current?.querySelector<HTMLElement>("[aria-current]");
    if (on) row.current!.scrollLeft = on.offsetLeft - row.current!.offsetLeft - 24;
  }, [path]);
  return (
    <Page title="Settings">
      <div className="grid min-w-0 grid-cols-1 items-start gap-(--gap) laptop:grid-cols-[200px_minmax(0,760px)] laptop:gap-12">
        <nav aria-label="Settings" className="min-w-0 border-b border-line laptop:sticky laptop:top-6 laptop:border-b-0">
          <ul ref={row} className="-mb-px flex gap-6 overflow-x-auto [scrollbar-width:none] laptop:mb-0 laptop:-ml-3 laptop:flex-col laptop:gap-1">
            {SECTIONS.map((s) => {
              const on = s.href === path;
              return (
                <li key={s.href} className="flex-none">
                  <Link
                    href={s.href}
                    aria-current={on ? "page" : undefined}
                    className={`flex min-h-11 min-w-11 items-center justify-center border-b-[3px] laptop:justify-start text-sm no-underline focus-visible:-outline-offset-3 laptop:rounded-input laptop:border-b-0 laptop:px-3 laptop:text-md ${on ? "border-grass font-semibold text-ink laptop:bg-soft-2" : "border-transparent font-medium text-ink-2 hover:text-ink laptop:hover:bg-soft"}`}
                  >
                    {s.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="flex min-w-0 flex-col gap-(--gap)">{children}</div>
      </div>
    </Page>
  );
}
