import type { ReactNode } from "react";

/** Linear-style split-pane container: crisp 1px border panes side-by-side on laptop+, clean stacked drill-down below. */
export function ListDetail({
  list,
  detail,
  open,
  listLabel,
  backLabel,
  onBack,
  compact = false,
  listWidth = "380px",
}: {
  list: ReactNode;
  detail: ReactNode;
  open: boolean;
  listLabel: string;
  backLabel: string;
  onBack: () => void;
  compact?: boolean;
  listWidth?: string;
}) {
  return (
    <div
      className="laptop:grid laptop:min-h-0 laptop:flex-1 laptop:gap-3"
      style={{ gridTemplateColumns: compact ? "minmax(0, 1fr)" : `${listWidth} minmax(0, 1fr)` }}
    >
      <section
        aria-label={listLabel}
        className={`flex min-h-0 flex-col overflow-hidden rounded-[10px] border border-line bg-surface ${
          open ? compact ? "hidden" : "max-laptop:hidden" : ""
        }`}
      >
        {list}
      </section>
      <section
        className={`flex min-h-0 flex-col overflow-hidden rounded-[10px] border border-line bg-surface ${
          open ? "" : compact ? "hidden" : "max-laptop:hidden"
        }`}
      >
        <button
          type="button"
          onClick={onBack}
          className={`flex h-10 items-center gap-1.5 self-start border-b border-line px-3.5 text-[13px] font-medium text-ink-2 hover:text-ink ${compact ? "" : "laptop:hidden"}`}
        >
          <svg width="14" height="14" viewBox="0 0 18 18" aria-hidden="true">
            <path d="M11 3L5 9l6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {backLabel}
        </button>
        {detail}
      </section>
    </div>
  );
}
