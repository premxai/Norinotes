import type { Metadata } from "next";
import { CareerGraphPage } from "@/components/app/you/Graph";

export const metadata: Metadata = { title: "Career Graph", robots: { index: false, follow: false } };

export default function Page() {
  return <CareerGraphPage />;
}
