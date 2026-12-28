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
      <div className="grid min-w-0 grid-cols-1 items-start gap-(--gap) laptop:grid-cols-[176px_minmax(0,720px)] laptop:gap-8">
        <nav aria-label="Settings" className="min-w-0 laptop:sticky laptop:top-6">
          <ul ref={row} className="-mx-(--gutter) flex gap-1 overflow-x-auto px-(--gutter) [scrollbar-width:none] laptop:mx-0 laptop:flex-col laptop:gap-0 laptop:px-0">
            {SECTIONS.map((s) => {
              const on = s.href === path;
              return (
                <li key={s.href} className="flex-none">
                  <Link
                    href={s.href}
                    aria-current={on ? "page" : undefined}
                    className={`flex min-h-10 items-center rounded-[9px] px-3 text-md no-underline focus-visible:-outline-offset-2 laptop:min-h-8.5 ${on ? "bg-chosen font-semibold text-ink" : "text-ink-2 hover:bg-soft hover:text-ink"}`}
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
