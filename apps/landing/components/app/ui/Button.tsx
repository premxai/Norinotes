"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";

/*
 * The dashboard's buttons. One main (dark green) button per page; beside it outlined ones, and soft green ones in lists.
 * 44 px tall where fingers press them (`act` in lists 40), 36 px (30) from 1024 px. A plain action is the `link` class (globals.css).
 */
export type Look = "main" | "outline" | "act" | "danger" | "plain";

const LOOKS: Record<Look, string> = {
  main: "bg-accent text-on-accent hover:bg-accent-hover",
  outline: "border border-edge bg-surface text-ink hover:bg-soft-2",
  act: "bg-accent-tint text-accent hover:bg-chosen",
  danger: "bg-danger text-surface hover:opacity-90",
  plain: "text-ink hover:bg-soft-2",
};
export const buttonLook = (look: Look = "outline", className = "") =>
  `inline-flex select-none items-center justify-center gap-1.5 text-center font-semibold ${look === "act" ? "min-h-10 rounded-[9px] px-3.5 text-sm laptop:min-h-7.5" : "min-h-11 rounded-input px-4 py-1.5 text-md laptop:min-h-9"} no-underline transition-colors disabled:cursor-default disabled:opacity-50 aria-disabled:cursor-default aria-disabled:opacity-60 ${LOOKS[look]} ${className}`;

type ButtonProps = Omit<ComponentProps<"button">, "onClick"> & {
  look?: Look;
  /** A promise keeps the button busy until it settles, so a second press does nothing. */
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => unknown;
  busy?: boolean;
  busyText?: string;
};

export function Button({ look, className, onClick, busy, busyText, children, type = "button", ...rest }: ButtonProps) {
  const [running, setRunning] = useState(false);
  const lock = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const waiting = busy || running;
  return (
    <button
      type={type}
      aria-disabled={waiting || undefined}
      className={buttonLook(look, className)}
      onClick={(e) => {
        if (waiting || lock.current) return e.preventDefault();
        const done = onClick?.(e);
        if (!(done instanceof Promise)) return;
        lock.current = true;
        setRunning(true);
        void done.finally(() => {
          lock.current = false;
          if (alive.current) setRunning(false);
        });
      }}
      {...rest}
    >
      {waiting && busyText ? busyText : children}
    </button>
  );
}

export function ButtonLink({ look, className, href, external, ...rest }: Omit<ComponentProps<typeof Link>, "href"> & { href: string; look?: Look; external?: boolean }) {
  if (external) {
    const { prefetch, replace, scroll, shallow, passHref, legacyBehavior, onNavigate, locale, ...plain } = rest;
    void [prefetch, replace, scroll, shallow, passHref, legacyBehavior, onNavigate, locale];
    return <a href={href} target="_blank" rel="noopener noreferrer" className={buttonLook(look, className)} {...plain} />;
  }
  return <Link href={href} className={buttonLook(look, className)} {...rest} />;
}

/** A square button (44 px for fingers, 36 px from 1024 px) with only an icon; its label is read out and shown on hover. */
export function IconButton({ label, className = "", children, ...rest }: ComponentProps<"button"> & { label: string; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} className={`grid size-11 flex-none place-items-center rounded-input text-ink-2 hover:text-ink laptop:size-9 transition-colors hover:bg-soft-2 disabled:opacity-40 ${className}`} {...rest}>
      {children}
    </button>
  );
}
