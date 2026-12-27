import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ChromeStep } from "@/components/onboarding/ChromeStep";
import { STEP_COUNT, STORE } from "@/lib/extension";

export const metadata: Metadata = { title: `Step ${STEP_COUNT} of ${STEP_COUNT}: Chrome`, robots: { index: false, follow: false } };

export default function Page() {
  if (!STORE) redirect("/onboarding/done");
  return <ChromeStep />;
}
