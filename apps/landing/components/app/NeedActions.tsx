import Link from "next/link";
import type { NeedsItem } from "@/lib/api";

export function NeedActions({ item }: { item: NeedsItem }) {
  return (
    <Link
      href={`/applications/${encodeURIComponent(item.applicationId)}`}
      className="inline-flex min-h-8 items-center self-start rounded-[7px] bg-accent px-3 text-[12px] font-medium text-on-accent no-underline hover:bg-accent-hover"
    >
      {item.needs === "questions" ? "Review & answer questions" : item.needs === "chrome" ? "Send from my Chrome" : "View application"}
    </Link>
  );
}
