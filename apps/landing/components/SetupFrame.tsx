import Link from "next/link";
import type { ReactNode } from "react";
import { Figtree, FigtreeExt } from "@/app/(app)/fonts";

/** The page around signing in, signing up and the first steps: the logo, and one thing to do in the middle. */
export function SetupFrame({ aside, children }: { aside?: ReactNode; children: ReactNode }) {
  return (
    <div className={`desk ${Figtree.variable} ${FigtreeExt.variable} flex min-h-dvh flex-col`}>
      <header className="flex h-14 flex-none items-center justify-between px-4 tablet:h-16 tablet:px-7">
        {/* No prefetch: the home page's payload carries image preloads this page does not need. */}
        <Link href="/" prefetch={false} aria-label="Nori, home" className="flex min-h-11 items-center gap-2.5 text-card font-semibold text-ink no-underline">
          {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture, already sized */}
          <img src="/app/nori-idle.webp" alt="" width={120} height={120} className="h-6.5 w-auto" />
          Nori
        </Link>
        {aside}
      </header>
      <main id="main" tabIndex={-1} className="flex flex-1 flex-col items-center px-4 pt-2 pb-12 outline-none tablet:justify-center tablet:pb-20">
        {children}
      </main>
    </div>
  );
}
