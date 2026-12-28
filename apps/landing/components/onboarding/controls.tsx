"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { FormError, INPUT } from "@/components/auth/fields";
import { Button, ButtonLink } from "@/components/app/ui/Button";
import { Loading, Skeleton } from "@/components/app/ui/States";
import { ATTESTATIONS, type Attestation } from "@/lib/api";
import { STEP_COUNT } from "@/lib/extension";
import { loadOnboarding, takeFocusNext, useOnboarding } from "@/lib/onboarding";

/* Onboarding's parts, and the form controls the dashboard shares with it. Text fields are the auth pages' Field. */

/** A label with "(optional)" after it. */
export const Label = ({ children, optional = false }: { children: ReactNode; optional?: boolean }) => (
  <>
    {children}
    {optional && <span className="font-normal text-ink-2"> (optional)</span>}
  </>
);

/**
 * A step: how far along it is, the headline and the line under it, the step's content, the error box and the buttons. The
 * headline takes focus after a save moved here.
 */
export function StepShell({ index, title, lead, wide = false, children, failure, footer }: { /** From 0. */ index: number; title: string; lead: ReactNode; /** For the picture of the Career Graph. */ wide?: boolean; children: ReactNode; failure?: { text: string } | null; footer?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (takeFocusNext()) heading.current?.focus();
  }, []);
  return (
    <div className={`flex w-full flex-col gap-5 ${wide ? "max-w-[860px]" : "max-w-[520px]"}`}>
      <div role="progressbar" aria-label="Setting up" aria-valuemin={0} aria-valuemax={STEP_COUNT} aria-valuenow={index + 1} className="flex gap-1.5">
        {Array.from({ length: STEP_COUNT }, (_, i) => (
          <span key={i} className={`h-1 flex-1 rounded-full ${i <= index ? "bg-leaf" : "bg-line"}`} />
        ))}
      </div>
      <div className="mt-0.5">
        <h1 ref={heading} tabIndex={-1} className="text-[1.625rem] leading-8 font-semibold tracking-[-0.01em] text-ink outline-none">
          {title}
        </h1>
        <div className="mt-1.5 text-[0.9375rem] leading-5.5 text-ink-2">{lead}</div>
      </div>
      {children}
      {failure && <FormError>{failure.text}</FormError>}
      {footer}
    </div>
  );
}

/** Back on the left, and Continue on the right. `main` takes Continue's place; `extra` is a quieter way on beside it. */
export function StepFooter({ back, onContinue, label = "Continue", busy = false, extra, main }: { back?: string | (() => void); onContinue?: () => void; label?: string; busy?: boolean; extra?: ReactNode; main?: ReactNode }) {
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2.5">
      {typeof back === "string" ? (
        <ButtonLink href={back} className="laptop:min-h-11">Back</ButtonLink>
      ) : (
        back && <Button className="laptop:min-h-11" onClick={back}>Back</Button>
      )}
      <div className="flex flex-1 items-center justify-end gap-5">
        {extra}
        {main ?? (
          <Button look="main" busy={busy} busyText="Saving…" onClick={onContinue} className="px-5 max-tablet:flex-1 laptop:min-h-11">
            {label}
          </Button>
        )}
      </div>
    </div>
  );
}

/** One choice, or several (`value` is a list), as buttons beside each other. Real radio buttons and checkboxes underneath. */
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
    <fieldset aria-describedby={error ? note : undefined} className="min-w-0">
      <legend className="pb-1.5 text-md font-medium text-ink">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.value}
            className={`flex min-h-11 cursor-pointer items-center rounded-input border px-3.5 text-md text-ink has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-grass laptop:min-h-9 ${selected(o.value) ? "border-accent bg-accent-tint font-semibold" : `bg-surface hover:bg-soft ${error ? "border-danger" : "border-edge"}`}`}
          >
            <input type={Array.isArray(value) ? "checkbox" : "radio"} name={name} value={o.value} checked={selected(o.value)} onChange={() => onChange(o.value)} className="sr-only" />
            {o.label}
          </label>
        ))}
      </div>
      {error && (
        <p id={note} className="pt-1.5 text-sm text-danger">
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

/** Yes, no, or "Ask me each time" for each kind. Nothing is agreed to until the person picks it. */
export const AttestationChoices = ({ name, value, onChange }: { name: string; value: AttestationAnswers; onChange: (k: Attestation, v: "yes" | "no" | null) => void }) => (
  <div className="flex flex-col gap-5">
    {ATTESTATIONS.map((k) => (
      <ChoiceGroup
        key={k}
        legend={ATTESTATION_LABELS[k]}
        name={`${name}-${k}`}
        options={[
          { value: "yes", label: "I agree" },
          { value: "no", label: "I do not agree" },
          { value: "ask", label: "Ask me each time" },
        ]}
        value={value[k] ?? "ask"}
        onChange={(v) => onChange(k, v === "ask" ? null : (v as "yes" | "no"))}
      />
    ))}
  </div>
);

/** A labelled native select, styled like the text fields. With `placeholder`, an empty value shows it and nothing is chosen. */
export function SelectField({ id, label, value, onChange, options, placeholder, error }: { id: string; label: ReactNode; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; placeholder?: string; error?: string | null }) {
  const note = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-md font-medium text-ink">
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? note : undefined} className={INPUT}>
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
        <p id={note} className="pt-1.5 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * A list of short values (job titles, locations, companies) inside one box, with room to type the next. Enter or a comma adds; Backspace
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
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-md font-medium text-ink">
        {label}
      </label>
      <div className={`flex min-h-11 flex-wrap items-center gap-1.5 rounded-input border bg-surface p-1.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-grass ${message ? "border-danger" : "border-edge"}`}>
      {values.length > 0 && (
        <ul className="contents" aria-label={typeof label === "string" ? label : undefined}>
          {values.map((v) => (
            <li key={v} className="flex min-h-7.5 max-w-full items-center gap-0.5 rounded-[8px] bg-accent-tint pr-0.5 pl-2.5 text-sm text-ink">
              {v}
              <button type="button" aria-label={`Remove ${v}`} onClick={() => remove(v)} className="relative grid size-6 flex-none place-items-center rounded-[6px] text-ink-2 after:absolute after:-inset-y-2.5 after:-inset-x-1 hover:text-ink">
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
        className="h-7.5 min-w-32 flex-1 bg-transparent px-2 text-md text-ink outline-none! placeholder:text-ink-2"
      />
      </div>
      {!!options.length && (
        <ul id={id + "-list"} role="listbox" aria-label="Suggestions" className="rounded-input border border-line bg-surface p-1">
          {options.map((option, i) => (
            <li key={option} role="option" aria-selected={i === active} id={id + "-option-" + i}
              className="cursor-pointer rounded-[8px] px-2.5 py-2 text-md text-ink hover:bg-soft aria-selected:bg-chosen"
              onMouseDown={(e) => e.preventDefault()} onClick={() => add(option)}>
              {option}
            </li>
          ))}
        </ul>
      )}
      {message && (
        <p id={note} role="alert" className="text-sm text-danger">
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
  if (s.status === "failed")
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface p-4">
        <p className="min-w-0 flex-1 text-md text-ink">{s.error ?? "Something went wrong."}</p>
        <Button onClick={() => loadOnboarding()}>Try again</Button>
      </div>
    );
  return (
    <>
      <Loading what="your details" />
      <Skeleton className="h-60 w-full rounded-card" />
    </>
  );
}
