import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronLeftIcon } from "../Icons";

/**
 * A page of the dashboard: the title row and the content. One title size, one side margin and one gap everywhere. Very
 * wide screens keep the content readable: it stops growing at 1440 px.
 */
export function Page({ title, titleNote, back, tile, actions, narrow = false, fill = false, onPhone, foot, children }: {
  title: ReactNode;
  /** Beside the title on wide screens, under it on phones: "Harbor and Pine · Chicago". */
  titleNote?: ReactNode;
  back?: { href: string; label: string };
  /** The employer's tile, before the title of one application. */
  tile?: ReactNode;
  actions?: ReactNode;
  /** Forms and reading: one column, at most 880 px. */
  narrow?: boolean;
  /** From 1024 px the page is as tall as the screen and its parts scroll by themselves (Inbox, Career Graph, Talk to Nori). */
  fill?: boolean;
  /** "hidden": below 1024 px the title row is only read out (an open message is its own page there). */
  onPhone?: "hidden";
  /** A bar that stays at the bottom of the screen. */
  foot?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main id="main" tabIndex={-1} className={`flex min-w-0 flex-1 flex-col outline-none ${fill ? "laptop:h-dvh laptop:flex-none laptop:overflow-hidden" : ""}`}>
      <div className={`mx-auto flex w-full flex-1 flex-col gap-(--gap) px-(--gutter) pt-4 pb-6 tablet:pt-5.5 ${fill ? "min-h-0" : ""} ${narrow ? "max-w-[calc(880px+2*var(--gutter))]" : "max-w-[calc(1440px+2*var(--gutter))]"}`}>
        <header className={`flex items-center gap-3 ${onPhone ? "max-laptop:sr-only" : ""}`}>
          {back && (
            <Link href={back.href} aria-label={`Back to ${back.label}`} title={`Back to ${back.label}`} className="relative grid size-8 flex-none place-items-center rounded-[9px] border border-line bg-surface text-ink-2 no-underline after:absolute after:-inset-1.5 hover:text-ink max-tablet:self-start">
              <ChevronLeftIcon size={18} />
            </Link>
          )}
          {tile && <span className="max-tablet:self-start">{tile}</span>}
          <div className={`flex min-w-0 flex-1 gap-3 tablet:min-h-9 tablet:flex-row tablet:items-center tablet:justify-between tablet:gap-6 ${tile ? "justify-between" : "flex-col"}`}>
            <div className="min-w-0">
              <h1 className={`font-semibold text-ink [overflow-wrap:anywhere] ${back ? "text-[1.25rem] leading-[1.625rem]" : "text-page"}`}>{title}</h1>
              {titleNote && <p className="min-w-0 text-sm text-ink-2 [overflow-wrap:anywhere]">{titleNote}</p>}
            </div>
            {actions && <div className={`flex flex-none flex-wrap items-center gap-2.5 ${tile ? "" : "max-tablet:w-full"}`}>{actions}</div>}
          </div>
        </header>
        {children}
      </div>
      {foot && <div className="sticky bottom-(--tabs) z-30 border-t border-line bg-surface">{foot}</div>}
    </main>
  );
}

/** A box of content: white, with a thin edge. */
export function Card({ title, id, action, className = "", children }: { title?: ReactNode; id?: string; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={title && id ? id : undefined} className={`min-w-0 rounded-card border border-line bg-surface p-4 tablet:px-5 tablet:py-4.5 ${className}`}>
      {(title || action) && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pb-2">
          {title && (
            <h2 id={id} className="font-semibold text-card text-ink">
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
