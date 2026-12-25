import type { Metadata } from "next";
import { Suspense } from "react";
import { Tracker } from "@/components/app/tracker/Tracker";

export const metadata: Metadata = { title: "Tracker", robots: { index: false, follow: false } };

export default function Page() {
  return (
    <Suspense>
      <Tracker />
    </Suspense>
  );
}
