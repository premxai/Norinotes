"use client";

import { usePathname } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { SetupFrame } from "@/components/SetupFrame";
import { STEP_COUNT } from "@/lib/extension";
import { STEPS, loadOnboarding } from "@/lib/onboarding";

export function OnboardingFrame({ children }: { children: ReactNode }) {
  const path = usePathname();
  useEffect(() => {
    void loadOnboarding({ fresh: true });
  }, []);
  const at = path === "/onboarding/chrome" ? STEPS.length : STEPS.findIndex((s) => s.path === path);
  return <SetupFrame aside={at >= 0 && <p className="text-sm text-ink-2 tabular-nums">Step {at + 1} of {STEP_COUNT}</p>}>{children}</SetupFrame>;
}
