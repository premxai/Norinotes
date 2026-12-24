import Link from "next/link";
import type { NeedsItem } from "@/lib/api";
import { usePanel } from "./AppShell";

export function NeedActions({ item }: { item: NeedsItem }) {
  const { browser } = usePanel();
  const finish = item.status === "ready_to_finish" && item.needs !== "chrome";
  const primary = "inline-flex min-h-8 items-center rounded-[7px] bg-accent px-3 text-[12px] font-medium text-on-accent no-underline hover:bg-accent-hover disabled:opacity-50";
  return (
    <div className="flex flex-wrap items-center gap-2">
      {finish && (
        <button type="button" disabled={browser.busy} className={primary} onClick={() => void browser.finish([item.applicationId])}>
          {browser.activeFinish && browser.activeFinish !== item.applicationId ? "Resume other application first" : "Finish in Live Browser"}
        </button>
      )}
      <Link
        href={`/applications/${encodeURIComponent(item.applicationId)}`}
        className={finish ? "text-[12px] font-medium text-info" : primary}
      >
        {item.needs === "questions" ? "Review & answer questions" : item.needs === "chrome" ? "Send from my Chrome" : "View application"}
      </Link>
    </div>
  );
}
