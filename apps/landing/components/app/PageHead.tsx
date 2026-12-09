import type { ReactNode } from "react";

/** Crisp Linear-style page header row with tight vertical rhythm. */
export function PageHead({ children }: { children: ReactNode }) {
  return <div className="page-head flex flex-col gap-1">{children}</div>;
}
