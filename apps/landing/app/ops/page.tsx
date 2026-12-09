import type { Metadata } from "next";
import { OpsDashboard } from "@/components/ops/OpsDashboard";

export const metadata: Metadata = {
  title: "Ops Control · Norinote",
  robots: { index: false, follow: false },
};

export default function OpsPage() {
  return <OpsDashboard />;
}
