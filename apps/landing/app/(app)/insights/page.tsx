import type { Metadata } from "next";
import { Suspense } from "react";
import { Insights } from "@/components/app/insights/Insights";

export const metadata: Metadata = { title: "Insights", robots: { index: false, follow: false } };

export default function Page() {
  return (
    <Suspense>
      <Insights />
    </Suspense>
  );
}
