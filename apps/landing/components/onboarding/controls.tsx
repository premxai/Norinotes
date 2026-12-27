"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { buttonClass } from "@/components/Button";
import { FormError } from "@/components/auth/fields";
import { ATTESTATIONS, type Attestation } from "@/lib/api";
import { STEP_COUNT } from "@/lib/extension";
import { STEPS, loadOnboarding, takeFocusNext, useOnboarding } from "@/lib/onboarding";

/* Onboarding's parts (onboarding spec section 6). Text fields reuse the auth pages' Field. */

/** A label with "(optional)" after it, and the "From your resume" tag while the value is the resume's. */
export function Label({ children, optional = false, fromResume = false }: { children: ReactNode; optional?: boolean; fromResume?: boolean }) {
  return (
    <>
      {children}
      {optional && <span className="font-normal text-ink-2"> (optional)</span>}
      {/* Geist, not Mono: the mono font (70 KB) would otherwise load on every step's first screen. */}
      {fromResume && <span className="ml-2 rounded-full bg-accent-tint px-2 py-0.5 align-[2px] text-tag font-semibold text-accent">From your resume</span>}
    </>
  );
}

/** `index`: which step, from 0. Without one: all steps are done. */
type Step = { index?: number; title: string; lead: string };

/**
 * A step: the progress header, headline and lead, the step's content, the error box and the footer. The headline takes
 * focus after a save moved here. Below 768 px the footer is fixed to the bottom of the screen.
 */
export function StepShell({
  index,
  title,
  lead,
  children,
  failure,
  footer,
}: Step & { children: ReactNode; failure?: { text: string } | null; footer?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (takeFocusNext()) heading.current?.focus();
  }, []);
  return (
    <div className="flex flex-col gap-5">
      {index !== undefined && (
        <div className="flex flex-col gap-2 tablet:gap-2.5">
          <p className="text-[0.8125rem] font-medium text-ink-2 tabular-nums">
            Step {index + 1} of {STEP_COUNT} · {STEPS[index]?.name ?? "Chrome"}
          </p>
          <div role="progressbar" aria-label="Onboarding progress" aria-valuemin={0} aria-valuemax={STEP_COUNT} aria-valuenow={index + 1} className="flex gap-1.5">
            {Array.from({ length: STEP_COUNT }, (_, i) => (
              <span key={i} className={`h-1 flex-1 rounded-full ${i <= index ? "bg-accent" : "bg-line"}`} />
            ))}
          </div>
        </div>
      )}
      <div className="flex flex-col gap-2 tablet:gap-2.5">
        <h1 ref={heading} tabIndex={-1} className="text-h3 font-semibold text-ink outline-none">
          {title}
        </h1>
        <p className="text-small text-ink-2">{lead}</p>
      </div>
      {children}
      {failure && <FormError>{failure.text}</FormError>}
      {footer}
    </div>
  );
}

/** Back and Continue (`quiet`: the page has its own main button). Below 768 px they're a bar fixed to the bottom of the screen. */
export function StepFooter({ back, onContinue, label = "Continue", busy = false, extra, onSkip, quiet = false }: { quiet?: boolean; back?: string; onContinue: () => void; label?: string; busy?: boolean; extra?: ReactNode; onSkip?: () => void }) {
  return (
    <div
      data-step-footer
      className="flex items-center justify-between gap-2.5 border-line max-tablet:fixed max-tablet:inset-x-0 max-tablet:bottom-0 max-tablet:z-[40] max-tablet:h-[76px] max-tablet:border-t-[1.5px] max-tablet:bg-bg max-tablet:px-4 tablet:mt-2 tablet:border-t-[1.5px] tablet:pt-6"
    >
      {back ? (
        <Link href={back} className={buttonClass("outline", "min-h-12 max-tablet:flex-1")}>
          Back
        </Link>
      ) : (
        <span className="max-tablet:hidden" />
      )}
      <div className="flex items-center gap-2.5 max-tablet:flex-[2]">
        {extra}
        {onSkip && (
          <button type="button" onClick={onSkip} aria-disabled={busy || undefined} className="min-h-10 px-2 text-small font-medium text-ink-2 hover:underline">
            Skip
          </button>
        )}
        <button type="button" onClick={onContinue} aria-disabled={busy || undefined} className={buttonClass(quiet ? "outline" : "primary", `min-h-12 max-tablet:flex-1 ${busy ? "opacity-80" : ""}`)}>
          {busy ? "Saving…" : label}
        </button>
      </div>
    </div>
  );
}

/** Radio pills for a single choice, checkboxes for multiple choices. */
export function ChoiceGroup<T extends string>({
  legend,
  name,
  options,
  value,
  onChange,
  error,
}: {
  legend: ReactNode;
  name: string;
  options: { value: T; label: string }[];
  value: T | null | T[];
  onChange: (v: T) => void;
  error?: string | null;
}) {
  const note = useId();
  const selected = (option: T) => Array.isArray(value) ? value.includes(option) : value === option;
  return (
    <fieldset aria-describedby={error ? note : undefined} className="flex flex-col gap-2.5">
      <legend className="mb-2.5 text-ui leading-[1.3] font-semibold text-ink">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.value}
            className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-input border bg-surface px-3 text-small has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-3 has-[:focus-visible]:outline-ink ${selected(o.value) ? "border-accent" : error ? "border-danger" : "border-line-strong"}`}
          >
            <input type={Array.isArray(value) ? "checkbox" : "radio"} name={name} value={o.value} checked={selected(o.value)} onChange={() => onChange(o.value)} className="size-4 accent-accent outline-none" />
            {o.label}
          </label>
        ))}
      </div>
      {error && (
        <p id={note} className="text-small text-danger">
          {error}
        </p>
      )}
    </fieldset>
  );
}

/** What each kind of attestation agrees to, as the person reads it. */
export const ATTESTATION_LABELS: Record<Attestation, string> = {
  privacy: "The company using your personal data to consider your application",
  demographic_data: "The company keeping your self-identification answers",
  retention: "Keeping your details on file for future roles",
  accuracy: "Confirming that what you submit is true and complete",
  background_check: "A background check, if the company runs one",
  ai_policy: "The company's AI policy, or AI tools reviewing your application",
  recording: "Interviews being recorded or transcribed, including by AI notetakers",
  arbitration: "Settling disputes by arbitration instead of in court",
  contact: "Being contacted by the company, including about other roles",
  terms: "The company's terms and conditions",
};

export type AttestationAnswers = Record<Attestation, "yes" | "no" | null>;

export const attestationAnswers = (saved: Record<Attestation, boolean | null> | undefined) =>
  Object.fromEntries(ATTESTATIONS.map((k) => [k, saved?.[k] === true ? "yes" : saved?.[k] === false ? "no" : null])) as AttestationAnswers;

/** For `attestations` in a profile save: yes, no, or null (forget it, so Nori asks). */
export const attestationPatch = (v: AttestationAnswers) => Object.fromEntries(ATTESTATIONS.map((k) => [k, v[k] ? v[k] === "yes" : null]));

/**
 * One Yes/No per kind of attestation. Nothing is chosen until the person picks, and "Ask me each time" takes an answer
 * back, so each kind is answered once or left to the person on every form.
 */
export function AttestationChoices({ name, value, onChange }: { name: string; value: AttestationAnswers; onChange: (k: Attestation, v: "yes" | "no" | null) => void }) {
  return (
    <div className="flex flex-col gap-5">
      {ATTESTATIONS.map((k) => (
        <div key={k} className="flex flex-col gap-1">
          <ChoiceGroup
            legend={ATTESTATION_LABELS[k]}
            name={`${name}-${k}`}
            options={[
              { value: "yes", label: "I agree" },
              { value: "no", label: "I don't agree" },
            ]}
            value={value[k]}
            onChange={(v) => onChange(k, v)}
          />
          {value[k] && (
            <button type="button" onClick={() => onChange(k, null)} className="min-h-11 self-start text-small font-medium text-ink-2 underline underline-offset-[3px]">
              Ask me each time
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

/** A labelled native select, styled like the text fields. With `placeholder`, an empty value shows it and nothing is chosen. */
export function SelectField({ id, label, value, onChange, options, placeholder, error }: { id: string; label: ReactNode; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; placeholder?: string; error?: string | null }) {
  const note = useId();
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <label htmlFor={id} className="text-ui leading-[1.3] font-semibold text-ink">
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? note : undefined} className={`h-12 w-full rounded-input border-[1.5px] bg-surface px-3 text-body text-ink ${error ? "border-danger" : "border-line-strong"}`}>
        {placeholder !== undefined && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {error && (
        <p id={note} className="text-small text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * A list of short values (job titles, locations, companies): chips above a text input. Enter or a comma adds; Backspace
 * in an empty input removes the last. Additions and removals are announced.
 */
export function ChipsInput({
  id,
  label,
  values,
  onChange,
  placeholder,
  error,
  onFocus,
  onBlur,
  after,
  suggest,
  validate,
}: {
  id: string;
  label: ReactNode;
  values: string[];
  onChange: (v: string[]) => void;
  placeholder?: string;
  error?: string | null;
  onFocus?: () => void;
  onBlur?: () => void;
  after?: ReactNode;
  suggest?: (text: string) => string[];
  validate?: (text: string) => string | null;
}) {
  const [text, setText] = useState("");
  const [said, setSaid] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [invalid, setInvalid] = useState<string | null>(null);
  const contains = (v: string) => values.some((x) => x.toLowerCase() === v.toLowerCase());
  const options = open && suggest ? suggest(text).filter((option) => !contains(option)) : [];
  const message = invalid ?? error;
  const add = (raw: string) => {
    setOpen(false);
    setActive(-1);
    setInvalid(null);
    const v = raw.trim().replace(/,$/, "").trim().replace(/\s+/g, " ");
    if (!v || contains(v)) return setText("");
    const problem = validate?.(v);
    if (problem) return setInvalid(problem);
    onChange([...values, v]);
    setSaid(`Added ${v}`);
    setText("");
  };
  const remove = (v: string) => {
    onChange(values.filter((x) => x !== v));
    setSaid(`Removed ${v}`);
  };
  const note = `${id}-note`;
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-ui leading-[1.3] font-semibold text-ink">
        {label}
      </label>
      {values.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={typeof label === "string" ? label : undefined}>
          {values.map((v) => (
            <li key={v} className="flex h-[34px] items-center gap-1 rounded-full bg-tint pr-1 pl-3 text-small text-ink">
              {v}
              <button type="button" aria-label={`Remove ${v}`} onClick={() => remove(v)} className="relative grid size-6 place-items-center rounded-full text-ink-2 after:absolute after:-inset-y-2.5 after:-inset-x-1.5 hover:bg-surface">
                <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                  <path d="M2 2l6 6M8 2l-6 6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        id={id}
        value={text}
        placeholder={placeholder}
        autoComplete="off"
        role={suggest ? "combobox" : undefined}
        aria-autocomplete={suggest ? "list" : undefined}
        aria-expanded={suggest ? !!options.length : undefined}
        aria-controls={options.length ? id + "-list" : undefined}
        aria-activedescendant={options[active] ? id + "-option-" + active : undefined}
        aria-invalid={message ? true : undefined}
        aria-describedby={message ? note : undefined}
        onChange={(e) => {
          const next = e.target.value;
          if (next.endsWith(",") && !suggest) return add(next);
          setText(next);
          setInvalid(null);
          setOpen(true);
          setActive(-1);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (options.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setActive(e.key === "ArrowDown" ? (active + 1) % options.length : active <= 0 ? options.length - 1 : active - 1);
          } else if (e.key === "Escape") {
            setOpen(false);
            setActive(-1);
          } else if (e.key === "Enter") {
            e.preventDefault();
            add(options[active] ?? text);
          } else if (e.key === "Backspace" && !text && values.length) remove(values[values.length - 1] ?? "");
        }}
        onFocus={() => { setOpen(true); onFocus?.(); }}
        onBlur={() => {
          setOpen(false);
          if (text.trim()) add(text);
          onBlur?.();
        }}
        className="h-12 w-full rounded-input border-[1.5px] border-line-strong bg-surface px-3.5 text-body text-ink aria-invalid:border-danger"
      />
      {!!options.length && (
        <ul id={id + "-list"} role="listbox" aria-label="Suggestions" className="rounded-input border border-line-strong bg-surface py-1">
          {options.map((option, i) => (
            <li key={option} role="option" aria-selected={i === active} id={id + "-option-" + i}
              className="cursor-pointer px-3.5 py-2 text-ui text-ink hover:bg-tint aria-selected:bg-tint"
              onMouseDown={(e) => e.preventDefault()} onClick={() => add(option)}>
              {option}
            </li>
          ))}
        </ul>
      )}
      {message && (
        <p id={note} role="alert" className="text-small text-danger">
          {message}
        </p>
      )}
      {after}
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
    </div>
  );
}

/** Shown while the saved profile loads (the steps are prerendered without it). */
export function StepLoading() {
  const s = useOnboarding();
  return (
    <p aria-live="polite" className="text-body text-ink-2">
      {s.status === "failed" ? <>
        {s.error ?? "Something went wrong."}{" "}
        <button type="button" className="font-semibold underline" onClick={() => void loadOnboarding()}>Retry</button>
      </> : "Loading your details…"}
    </p>
  );
}
