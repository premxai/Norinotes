"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { SetupFrame } from "@/components/SetupFrame";
import { AUTH_SWITCH } from "@/lib/auth-flow";

/** At the foot of the card: the way to the other page, such as "Have an account? Sign in". */
export function SwitchLink() {
  const other = AUTH_SWITCH[usePathname()];
  if (!other) return null;
  return (
    <p className="text-center text-sm text-ink-2">
      {other.text}{" "}
      <Link href={other.href} className="link relative after:absolute after:-inset-x-2 after:-inset-y-3">
        {other.label}
      </Link>
    </p>
  );
}

/** The auth pages' shell: one column with Nori, the headline and a white card. */
export const AuthFrame = ({ children }: { children: ReactNode }) => (
  <SetupFrame>
    <div className="flex w-full max-w-[400px] flex-col gap-5">{children}</div>
  </SetupFrame>
);
