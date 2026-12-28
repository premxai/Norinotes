import type { Metadata } from "next";
import { Suspense } from "react";
import { ApplicationsPage } from "@/components/app/applications/ApplicationsPage";

export const metadata: Metadata = { title: "Applications", robots: { index: false, follow: false } };

export default function Page() {
  return (
    <Suspense>
      <ApplicationsPage />
    </Suspense>
  );
}
