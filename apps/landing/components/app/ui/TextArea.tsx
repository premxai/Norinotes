import type { ComponentProps, ReactNode } from "react";

/** A labelled box for more than a line; it grows with the text. */
export function TextArea({ id, label, hint, error, className = "", ...rest }: Omit<ComponentProps<"textarea">, "id"> & { id: string; label: ReactNode; hint?: ReactNode; error?: string | null }) {
  const note = error || hint ? `${id}-note` : undefined;
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-md font-semibold text-ink">
        {label}
      </label>
      <textarea id={id} rows={3} aria-invalid={error ? true : undefined} aria-describedby={note} className={`field-sizing-content max-h-[50dvh] min-h-24 w-full resize-y rounded-input border-[1.5px] border-line-strong bg-surface px-3.5 py-3 text-md text-ink aria-invalid:border-danger ${className}`} {...rest} />
      {(error || hint) && (
        <p id={note} className={`text-sm ${error ? "font-medium text-danger" : "text-ink-2"}`}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}
