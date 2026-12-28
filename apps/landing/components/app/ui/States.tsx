"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { Button } from "./Button";

/* What a page shows when it has no content to show: nothing yet, an error, or still loading. */

type Pose = "idle" | "search" | "comfort" | "papers" | "celebrate" | "check-mail" | "wave" | "point-right" | "read";

/** Nothing here yet, or nothing found: what it means, and the one thing to do about it. */
export function Empty({ title, children, action, nori, className = "" }: { title: string; children?: ReactNode; action?: ReactNode; nori?: Pose; className?: string }) {
  return (
    <div className={`flex flex-col items-center justify-center gap-1.5 rounded-card border border-line bg-surface px-6 py-14 text-center ${className}`}>
      {nori && (
        // eslint-disable-next-line @next/next/no-img-element -- a small local picture, already sized
        <img src={`/app/nori-${nori}.webp`} alt="" width={120} height={120} className="mb-1 h-23 w-auto" />
      )}
      <p className="font-semibold text-[1.125rem] leading-6 text-ink">{title}</p>
      {children && <div className="max-w-[44ch] text-md text-balance text-ink-2">{children}</div>}
      {action && <div className="mt-3 flex flex-wrap items-center justify-center gap-3">{action}</div>}
    </div>
  );
}

const subscribe = (fn: () => void) => {
  addEventListener("online", fn);
  addEventListener("offline", fn);
  return () => {
    removeEventListener("online", fn);
    removeEventListener("offline", fn);
  };
};
export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine, () => true);

/** Could not load. It says why in the API's own words, or that the connection is gone. */
export function ErrorState({ what, error, retry, className = "" }: { what: string; error?: string | null; retry: () => unknown; className?: string }) {
  const online = useOnline();
  return (
    <div role="alert" className={`flex flex-col items-center gap-1.5 rounded-card border border-line bg-surface px-6 py-12 text-center ${className}`}>
      <p className="font-semibold text-[1.125rem] leading-6 text-ink">{online ? `Nori could not load ${what}` : "You are offline"}</p>
      <p className="max-w-[46ch] text-md text-ink-2">{online ? error : "Nothing is lost. This page loads again when your connection is back."}</p>
      <Button look="main" className="mt-3" onClick={async () => void (await retry())} busyText="Trying…">
        Try again
      </Button>
    </div>
  );
}

export const Skeleton = ({ className = "" }: { className?: string }) => <span aria-hidden="true" className={`skeleton block ${className}`} />;

/** Loading, for screen readers; the shapes beside it are hidden from them. */
export const Loading = ({ what }: { what: string }) => (
  <p role="status" className="sr-only">
    Loading {what}…
  </p>
);

/** A line about what the last press did, beside the button. */
export function Note({ tone = "ok", children }: { tone?: "ok" | "error" | "plain"; children: ReactNode }) {
  return (
    <p role={tone === "error" ? "alert" : "status"} className={`text-sm font-medium ${tone === "error" ? "text-danger" : tone === "ok" ? "text-grass" : "text-ink-2"}`}>
      {children}
    </p>
  );
}
