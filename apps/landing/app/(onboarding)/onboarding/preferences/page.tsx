import type { Metadata } from "next";
import { STEP_COUNT } from "@/lib/extension";
import { PreferencesStep } from "@/components/onboarding/steps";

export const metadata: Metadata = { title: `Step 3 of ${STEP_COUNT}: Preferences`, robots: { index: false, follow: false } };

export default function Page() {
  return <PreferencesStep />;
}
