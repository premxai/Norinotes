import type { Metadata } from "next";
import { Queue } from "@/components/app/Queue";

export const metadata: Metadata = { title: "Queue", robots: { index: false, follow: false } };

export default function Page() {
  return <Queue />;
}
