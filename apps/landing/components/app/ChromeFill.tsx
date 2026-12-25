"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { rejectedSubmission, sendsFromChrome } from "@/lib/app-state";
import type { AppStatus, Application, Job } from "@/lib/api";

const plain = "rounded-md border border-line px-3 py-1.5 font-medium text-info hover:bg-tint disabled:opacity-50";

export const SENDING_NEEDS = "Sending needs Chrome on a computer: on a phone you can only review, and nothing goes out while your computer is off.";

/**
 * Hands an application to the Norinote extension in this Chrome (apps/extension), which listens for the person's own
 * click on it. `id` may hold several, joined by commas: it opens five and the next ones as those are sent. `before` saves what they see first; the extension opens the employer's page only when it returns true.
 */
export function ChromeButton({ id, children, before, onNews, disabled, className = plain }: {
  id: string; children: ReactNode; before?: () => Promise<boolean>; onNews?: () => void; disabled?: boolean; className?: string;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [message, setMessage] = useState("");
  const news = useRef(onNews);
  useEffect(() => { news.current = onNews; });
  useEffect(() => {
    const button = ref.current;
    const update = (e: Event) => setMessage((e as CustomEvent<string>).detail);
    const heard = () => news.current?.();
    button?.addEventListener("nori-status", update);
    button?.addEventListener("nori-news", heard);
    return () => {
      button?.removeEventListener("nori-status", update);
      button?.removeEventListener("nori-news", heard);
    };
  }, [id]);
  async function press(button: HTMLButtonElement) {
    if (!button.hasAttribute("data-nori-connected")) {
      setMessage("The Norinote extension isn’t on in this browser. In Chrome on a computer, turn it on at chrome://extensions, then refresh this page and press this again.");
    }
    if (!before) return;
    const ok = await before().catch(() => false);
    button.dispatchEvent(new CustomEvent("nori-ready", { detail: ok }));
  }
  return (
    <div>
      <button type="button" ref={ref} data-nori-fill={id} data-nori-wait={before ? "" : undefined} disabled={disabled} onClick={(e) => void press(e.currentTarget)} className={className}>
        {children}
      </button>
      {message && <p role="status" className="mt-1.5 text-ink-2">{message}</p>}
    </div>
  );
}

/** The person pressed Submit in their Chrome and the page never said whether it went through. */
export function ChromeUnsure({ application }: { application: Pick<Application, "status" | "receipt"> }) {
  const at = application.receipt?.chromeClickedAt;
  if (application.status === "submitted" || typeof at !== "string") return null;
  return (
    <p className="font-medium">
      You pressed Submit on {new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}, and Nori has not seen the employer confirm it. Check your email before sending it again.
    </p>
  );
}

export function ChromeFill({ application, job, onNews }: { application: { id: string; status: AppStatus; receipt?: Application["receipt"] }; job: Job; onNews?: () => void }) {
  const own = { status: application.status, receipt: application.receipt ?? null };
  const chrome = sendsFromChrome(own, job);
  const parked = ["needs_user", "failed"].includes(application.status);
  // Nori pressed Submit and cannot tell what came of it: they say first, so it never goes out twice.
  const unsure = parked && own.receipt?.submitClicked === true && !rejectedSubmission(own, job);
  if (application.status !== "ready_to_finish" && !(parked && !unsure && (chrome || /workday/i.test(job.atsType + " " + job.applyUrl)))) return null;
  return (
    <div className="px-3 py-2 text-[13px]">
      <ChromeButton id={application.id} onNews={onNews}>Send from my Chrome</ChromeButton>
    </div>
  );
}
