"use client";

import { useEffect, type ReactNode } from "react";
import Link from "next/link";
import { loadOnboarding } from "@/lib/onboarding";

export function OnboardingFrame({ children }: { children: ReactNode }) {
  useEffect(() => {
    void loadOnboarding({ fresh: true });
  }, []);
  return (
    <div className="app-theme min-h-svh bg-bg px-4 pb-28 text-ink tablet:pb-12">
      <header className="relative mx-auto flex h-24 max-w-[640px] items-center justify-between">
        <Link href="/" className="flex min-h-10 items-center text-[18px] font-semibold">Nori</Link>
        <span data-nori-seat="onboarding" className="absolute bottom-0 left-1/2" />
        <span className="text-label text-ink-2">Saved as you go</span>
      </header>
      <main id="main" className="onboarding-card mx-auto max-w-[640px] rounded-[12px] border border-line bg-surface p-5 tablet:p-7">
        {children}
      </main>
    </div>
  );
}
