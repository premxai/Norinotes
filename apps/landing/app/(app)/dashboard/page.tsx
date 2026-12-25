import type { Metadata } from "next";
import { Dashboard } from "@/components/app/dashboard/Dashboard";

export const metadata: Metadata = { title: "Dashboard", robots: { index: false, follow: false } };

export default function Page() {
  return <Dashboard />;
}
