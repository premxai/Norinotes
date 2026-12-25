import type { Metadata } from "next";
import { Suspense } from "react";
import { JobsPage } from "@/components/app/jobs/JobsPage";

export const metadata: Metadata = { title: "Jobs", robots: { index: false, follow: false } };

export default function Page() {
  return (
    <Suspense>
      <JobsPage />
    </Suspense>
  );
}
