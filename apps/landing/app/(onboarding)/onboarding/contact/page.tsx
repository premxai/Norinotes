import type { Metadata } from "next";
import { STEP_COUNT } from "@/lib/extension";
import { ContactStep } from "@/components/onboarding/steps";

export const metadata: Metadata = { title: `Step 2 of ${STEP_COUNT}: Contact`, robots: { index: false, follow: false } };

export default function Page() {
  return <ContactStep />;
}
