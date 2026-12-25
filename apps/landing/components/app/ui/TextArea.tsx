import type { ComponentProps, ReactNode } from "react";

/** What to say when a text is over `most`, or null. A paste is never cut to fit: the end would be lost without a word. */
export const tooLong = (text: string, most = 2000) => {
  const over = text.trim().length - most;
  return over > 0 ? `This is ${over.toLocaleString("en-US")} ${over === 1 ? "character" : "characters"} too long. It can have ${most.toLocaleString("en-US")}.` : null;
};

/** A labelled box for more than a line; it grows with the text. */
export function TextArea({ id, label, hint, error: said, most, className = "", ...rest }: Omit<ComponentProps<"textarea">, "id" | "maxLength"> & { id: string; label: ReactNode; hint?: ReactNode; error?: string | null; /** The most characters it takes; over that it says so, and the form should not send it (`tooLong`). */ most?: number }) {
  const error = said ?? (most ? tooLong(String(rest.value ?? ""), most) : null);
  const note = error || hint ? `${id}-note` : undefined;
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-md font-semibold text-ink">
        {label}
      </label>
      <textarea id={id} rows={3} aria-invalid={error ? true : undefined} aria-describedby={note} className={`field-sizing-content max-h-[50dvh] min-h-24 w-full resize-y rounded-input border-[1.5px] border-line-strong bg-surface px-3.5 py-3 text-md text-ink aria-invalid:border-danger ${className}`} {...rest} />
      {(error || hint) && (
        <p id={note} role={error ? "alert" : undefined} className={`text-sm ${error ? "font-medium text-danger" : "text-ink-2"}`}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}
