"use client";

import { api } from "@/lib/api";
import { daysToAsk, squares, thisWeek, WEEKS } from "@/lib/activity-grid";
import { usePolling } from "@/lib/use-polling";
import { count } from "@/lib/words";
import { Chip } from "../ui/Bits";
import { Card } from "../ui/Page";
import { Skeleton } from "../ui/States";

const LEFT = 40, STEP = 20, ROW = 19;
const FILL = ["fill-soft-2", "fill-heat-1", "fill-heat-2", "fill-heat-3", "fill-heat-4"] as const;
const long = (d: Date) => d.toLocaleDateString("en-US", { month: "long", day: "numeric" });

export function useActivity() {
  const today = new Date();
  const days = daysToAsk(today);
  return usePolling(`activity-${days}`, () => api.activity(days, Intl.DateTimeFormat().resolvedOptions().timeZone), 300_000);
}

/** One square for each day, darker the more was sent. On phones it scrolls, the newest weeks first. */
export function Activity({ className = "" }: { className?: string }) {
  const { data, error, refresh } = useActivity();
  const all = data ? squares(data.days, new Date()) : [];
  const week = thisWeek(all);
  const total = data?.total ?? 0;
  const months = all.filter((s) => s.day === 0 && (s.week === 0 ? s.date.getDate() <= 21 : s.date.getDate() <= 7));
  const newest = (all.find((s) => s.when === "today")?.week ?? 0) > WEEKS / 2;
  return (
    <Card
      title="Your activity"
      id="activity"
      className={className}
      action={data && (total === 0 ? <Chip tone="green">Your first square starts today</Chip> : week.sent > 0 && <Chip tone="green">{`${week.sent} this week${week.best ? ", your best yet" : ""}`}</Chip>)}
    >
      {error && !data ? (
        <p className="text-sm text-ink-2">
          Nori could not load this.{" "}
          <button type="button" className="link" onClick={() => void refresh()}>
            Try again
          </button>
        </p>
      ) : !data ? (
        <Skeleton className="mt-1 h-[182px] w-full" />
      ) : (
        <>
          <div tabIndex={0} role="group" aria-label="Your activity, day by day" className={`overflow-x-auto rounded-[8px] [scrollbar-width:none] ${newest ? "[direction:rtl]" : ""}`}>
            <svg viewBox={`0 0 ${LEFT + STEP * WEEKS - 3} 152`} role="img" aria-label={total ? `${count(total, "application")} sent, one square for each day. ${week.sent} this week.` : "A square for each day. None sent yet."} className="block w-full [direction:ltr] max-tablet:w-[680px]">
              {months.map((s) => (
                <text key={s.week} x={LEFT + s.week * STEP} y={11} className="fill-ink-2 text-xs">
                  {s.date.toLocaleDateString("en-US", { month: "short" })}
                </text>
              ))}
              {(["Mon", "Wed", "Fri"] as const).map((d, i) => (
                <text key={d} x={0} y={33 + (1 + i * 2) * ROW} className="fill-ink-2 text-xs">
                  {d}
                </text>
              ))}
              {all.map((s, i) => {
                const start = s.when === "today" && total === 0;
                const inset = start ? 1 : 0;
                return (
                  <rect key={i} x={LEFT + s.week * STEP + inset} y={21 + s.day * ROW + inset} width={16 - 2 * inset} height={16 - 2 * inset} rx={4} strokeWidth={2} className={start ? "fill-surface stroke-heat-3" : FILL[s.level]} opacity={s.when === "later" ? 0.6 : undefined}>
                    {s.when !== "later" && <title>{`${s.sent ? `${s.sent} sent` : "None sent"}, ${long(s.date)}`}</title>}
                  </rect>
                );
              })}
            </svg>
          </div>
          <p aria-hidden="true" className="mt-2 flex items-center justify-end gap-1 text-xs text-ink-2">
            Less
            {["bg-soft-2", "bg-heat-1", "bg-heat-2", "bg-heat-3", "bg-heat-4"].map((c) => (
              <i key={c} className={`size-3 rounded-[3px] ${c}`} />
            ))}
            More
          </p>
        </>
      )}
    </Card>
  );
}
