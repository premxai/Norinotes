import type { Metadata } from "next";
import { Suspense } from "react";
import { Results } from "@/components/app/tracker/Results";

export const metadata: Metadata = { title: "Your results", robots: { index: false, follow: false } };

export default function Page() {
  return (
    <Suspense>
      <Results />
    </Suspense>
  );
}
