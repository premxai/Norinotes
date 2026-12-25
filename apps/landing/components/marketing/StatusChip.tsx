export type ChipTone = "working" | "waiting" | "needs" | "done" | "good" | "bad" | "neutral";

const TONE: Record<ChipTone, { bg: string; dot: string }> = {
  working: { bg: "bg-info-tint text-info", dot: "bg-info" },
  waiting: { bg: "bg-warning-tint text-warning", dot: "bg-warning" },
  needs: { bg: "bg-peach-tint text-needs", dot: "bg-needs" },
  done: { bg: "bg-success-tint text-success", dot: "bg-success" },
  good: { bg: "bg-success-tint text-success", dot: "bg-success" },
  bad: { bg: "bg-danger-tint text-danger", dot: "bg-danger" },
  neutral: { bg: "bg-tint text-ink-2", dot: "bg-ink-2" },
};

export function StatusChip({
  tone,
  children,
  busy = false,
  className = "",
}: {
  tone: ChipTone;
  children: React.ReactNode;
  busy?: boolean;
  className?: string;
}) {
  const t = TONE[tone];
  return (
    <span
      className={`inline-flex h-6 flex-none items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium whitespace-nowrap ${t.bg} ${className}`}
    >
      {busy ? (
        <span
          aria-hidden="true"
          className="size-2 animate-spin rounded-full border-[1.5px] border-current border-r-transparent motion-reduce:animate-none"
        />
      ) : (
        <span aria-hidden="true" className={`size-1.5 rounded-full ${t.dot}`} />
      )}
      {children}
    </span>
  );
}
