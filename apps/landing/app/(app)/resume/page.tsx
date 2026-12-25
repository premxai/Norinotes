import type { Metadata } from "next";
import { Suspense } from "react";
import { ResumePage } from "@/components/app/resume/ResumePage";

export const metadata: Metadata = { title: "Resume", robots: { index: false, follow: false } };

export default function Page() {
  return (
    <Suspense>
      <ResumePage />
    </Suspense>
  );
}
