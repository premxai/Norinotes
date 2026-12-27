import type { Metadata } from "next";
import { STEP_COUNT } from "@/lib/extension";
import { ResumeStep } from "@/components/onboarding/ResumeStep";

export const metadata: Metadata = { title: `Step 1 of ${STEP_COUNT}: Resume`, robots: { index: false, follow: false } };

export default function Page() {
  return <ResumeStep />;
}
