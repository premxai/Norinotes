import type { Metadata } from "next";
import { Suspense } from "react";
import { GraphPage } from "@/components/app/graph/GraphPage";

export const metadata: Metadata = { title: "Career Graph", robots: { index: false, follow: false } };

export default function Page() {
  return (
    <Suspense>
      <GraphPage />
    </Suspense>
  );
}
