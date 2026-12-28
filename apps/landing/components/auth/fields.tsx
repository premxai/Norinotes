"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode, type Ref } from "react";
import { buttonLook } from "@/components/app/ui/Button";

/* The form parts every page shares, and what the auth pages are made of. */

const WIDE = "w-full laptop:min-h-11";

const ICON_ALERT = (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" className="mt-0.5 flex-none">
    <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <path d="M8 4.5v4.5M8 11v.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

/** A text field or a select, everywhere in the app. */
export const INPUT = "h-11 w-full rounded-input border border-edge bg-surface px-3.5 text-md text-ink placeholder:text-ink-2 aria-invalid:border-danger";

/** Nori, the headline and the line under it, at the top of every auth page. */
export function AuthHeading({ title, lead, headingRef }: { title: string; lead: ReactNode; headingRef?: Ref<HTMLHeadingElement> }) {
  return (
    <div className="flex flex-col items-center text-center">
      {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture, already sized */}
      <img src="/app/nori-idle.webp" alt="" width={120} height={120} className="h-21 w-auto" />
      <h1 ref={headingRef} tabIndex={headingRef ? -1 : undefined} className="mt-3 text-[1.625rem] leading-8 font-semibold tracking-[-0.01em] text-balance text-ink outline-none">
        {title}
      </h1>
      <p className="mt-1.5 text-[0.9375rem] leading-5.5 text-balance text-ink-2">{lead}</p>
    </div>
  );
}

/** The white card under the headline. */
export const AuthCard = ({ children }: { children: ReactNode }) => <div className="flex flex-col gap-4.5 rounded-card border border-line bg-surface p-4.5 tablet:p-5">{children}</div>;

type FieldProps = Omit<ComponentProps<"input">, "id" | "ref"> & {
  id: string;
  label: ReactNode;
  error?: string | null;
  hint?: string;
  /** Beside the label on the right, such as "Forgot password?". */
  aside?: ReactNode;
  inputRef?: Ref<HTMLInputElement>;
  /** Inside the field on the right, such as the Show button. */
  trailing?: ReactNode;
};

/** A labelled input; the hint gives way to the error, and both are read with the field. */
export function Field({ id, label, error, hint, aside, inputRef, trailing, className = "", ...input }: FieldProps) {
  const note = error || hint ? `${id}-note` : undefined;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-4">
        <label htmlFor={id} className="text-md font-medium text-ink">
          {label}
        </label>
        {aside}
      </div>
      <div className="relative">
        <input id={id} ref={inputRef} aria-invalid={error ? true : undefined} aria-describedby={note} className={`${INPUT} ${className}`} {...input} />
        {trailing}
      </div>
      {error ? (
        <p id={note} className="flex gap-1.5 text-sm text-danger">
          {ICON_ALERT}
          {error}
        </p>
      ) : hint ? (
        <p id={note} className="text-sm text-ink-2">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/**
 * A password field with Show / Hide. The button keeps focus in the field when pressed with a pointer, so a phone
 * keyboard stays open.
 */
export function PasswordField(props: Omit<FieldProps, "type" | "trailing">) {
  const [shown, setShown] = useState(false);
  // Switching an input's type moves the caret to the start in Chrome, so typing after Show would land in front.
  const caret = useRef<[number | null, number | null] | null>(null);
  useLayoutEffect(() => {
    const input = document.getElementById(props.id);
    const at = caret.current;
    if (!(input instanceof HTMLInputElement) || !at) return;
    caret.current = null;
    input.setSelectionRange(at[0], at[1]);
    // After a real (trusted) click Chrome moves the caret again once the event is over, so put it back once more.
    const t = window.setTimeout(() => document.activeElement === input && input.setSelectionRange(at[0], at[1]), 0);
    return () => clearTimeout(t);
  }, [shown, props.id]);
  const toggle = () => {
    const input = document.getElementById(props.id);
    if (input instanceof HTMLInputElement) caret.current = [input.selectionStart, input.selectionEnd];
    setShown((s) => !s);
  };
  return (
    <Field
      {...props}
      type={shown ? "text" : "password"}
      className="pr-[72px]"
      trailing={
        <button
          type="button"
          aria-pressed={shown}
          aria-controls={props.id}
          aria-label={shown ? "Hide password" : "Show password"}
          onPointerDown={(e) => e.preventDefault()}
          onClick={toggle}
          className="absolute inset-y-0 right-0 min-w-14 rounded-input px-3 text-sm font-semibold text-accent"
        >
          {shown ? "Hide" : "Show"}
        </button>
      }
    />
  );
}

/** The error box above the button: the API's answer in words, sometimes with a way out. */
export function FormError({ children, link }: { children: ReactNode; link?: { href: string; label: string } }) {
  return (
    <div role="alert" className="flex gap-2.5 rounded-input bg-danger-tint px-3.5 py-3 text-md text-ink">
      <span className="text-danger">{ICON_ALERT}</span>
      <p>
        {children}{" "}
        {link && (
          <Link href={link.href} className="font-semibold text-ink underline underline-offset-[3px]">
            {link.label}
          </Link>
        )}
      </p>
    </div>
  );
}

/** The submit button: while busy it shows the busy wording and ignores presses, at the same width. */
export function SubmitButton({ busy, label, busyLabel }: { busy: boolean; label: string; busyLabel: string }) {
  return (
    <button type="submit" aria-disabled={busy || undefined} className={buttonLook("main", WIDE)}>
      {busy ? busyLabel : label}
    </button>
  );
}

/** What is happening, read out politely; the button shows it. */
export const StatusLine = ({ text }: { text: string }) => (
  <p aria-live="polite" className="sr-only">
    {text}
  </p>
);

export const PlanChip = () => (
  <p className="text-center text-sm text-ink-2">
    <span className="font-semibold text-ink">Pro selected.</span> Free until Pro launches.
  </p>
);

/** The panel that replaces a form once it's done (or a link page's answer). Focus moves to its headline. */
export function ResultPanel({ title, body, action }: { title: string; body: ReactNode; action: { label: string; href?: string; onClick?: () => void } }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="flex flex-col items-stretch gap-5">
      <AuthHeading title={title} lead={body} headingRef={heading} />
      {action.href ? (
        <Link href={action.href} className={buttonLook("main", WIDE)}>
          {action.label}
        </Link>
      ) : (
        <button type="button" onClick={action.onClick} className={buttonLook("main", WIDE)}>
          {action.label}
        </button>
      )}
    </div>
  );
}

/** Focuses a field on laptops and up only: on a phone the keyboard would cover half the page. */
export function useDesktopAutofocus(ref: { current: HTMLInputElement | null }) {
  useEffect(() => {
    if (matchMedia("(min-width: 1024px)").matches) ref.current?.focus();
  }, [ref]);
}
