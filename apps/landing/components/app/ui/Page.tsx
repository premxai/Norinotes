import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronLeftIcon } from "../Icons";

/**
 * A page of the dashboard: the title row, the content and, where it suits, the grass Nori stands on. One title size, one
 * side margin and one gap everywhere. Very wide screens keep the content readable: it stops growing at 1536 px.
 */
export function Page({ title, titleNote, back, actions, narrow = false, grass = false, onPhone, foot, children }: {
  title: ReactNode;
  /** Beside the title on wide screens, under it on phones: "Harbor and Pine · Chicago". */
  titleNote?: ReactNode;
  back?: { href: string; label: string };
  actions?: ReactNode;
  /** Forms and reading: one column, at most 880 px. */
  narrow?: boolean;
  grass?: boolean;
  /** "hidden": below 1024 px the title row is only read out (an open message is its own page there). */
  onPhone?: "hidden";
  /** A bar that stays at the bottom of the screen. */
  foot?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main id="main" tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">
      <div className={`mx-auto flex w-full flex-1 flex-col gap-(--gap) px-(--gutter) pt-4 ${grass ? "pb-4" : "pb-10"} tablet:pt-7 ${narrow ? "max-w-[calc(880px+2*var(--gutter))]" : "max-w-[calc(1536px+2*var(--gutter))]"}`}>
        <header className={`flex flex-col gap-1 ${onPhone ? "max-laptop:sr-only" : ""}`}>
          {back && (
            <Link href={back.href} className="-ml-1.5 relative inline-flex min-h-8 items-center gap-1 self-start after:absolute after:-inset-x-1 after:-inset-y-1.5 rounded-input pr-2 text-sm font-medium text-ink-2 no-underline hover:text-ink">
              <ChevronLeftIcon size={18} />
              {back.label}
            </Link>
          )}
          <div className="flex flex-col gap-3 tablet:min-h-12 tablet:flex-row tablet:items-center tablet:justify-between tablet:gap-6">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-0.5">
              <h1 className="font-serif text-page-sm text-ink [overflow-wrap:anywhere] tablet:text-page">{title}</h1>
              {titleNote && <p className="min-w-0 text-md text-ink-2 [overflow-wrap:anywhere]">{titleNote}</p>}
            </div>
            {actions && <div className="flex flex-none flex-wrap items-center gap-3 max-tablet:w-full">{actions}</div>}
          </div>
        </header>
        {children}
      </div>
      {grass && <Grass />}
      {foot && <div className="sticky bottom-(--tabs) z-30 border-t border-line bg-bg">{foot}</div>}
    </main>
  );
}

/** The strip of grass at the foot of a page, with room above it for Nori to stand. */
function Grass() {
  return (
    <div aria-hidden="true" className="mt-auto flex-none overflow-hidden pt-20">
      <div className="grass relative h-14">
        <span data-nori-seat="strip" className="absolute top-3 right-[88px] h-px w-px tablet:right-[150px]" />
      </div>
    </div>
  );
}

/** A box of content. `soft` is the grey one, for what needs the person; the white one has a thin edge. */
export function Card({ title, id, action, soft = false, className = "", children }: { title?: ReactNode; id?: string; action?: ReactNode; soft?: boolean; className?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={title && id ? id : undefined} className={`min-w-0 rounded-card p-5 tablet:px-6 ${soft ? "bg-soft" : "border border-line bg-surface"} ${className}`}>
      {(title || action) && (
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pb-3">
          {title && (
            <h2 id={id} className="font-serif text-card text-ink">
              {title}
            </h2>
          )}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}
