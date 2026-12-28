import type { Metadata } from "next";
import { Suspense } from "react";
import { Talk } from "@/components/app/nori/Talk";

export const metadata: Metadata = { title: "Talk to Nori", robots: { index: false, follow: false } };

export default function Page() {
  return (
    <Suspense>
      <Talk />
    </Suspense>
  );
}
