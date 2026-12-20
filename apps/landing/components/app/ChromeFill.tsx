"use client";

import { useEffect, useRef, useState } from "react";
import type { AppStatus, Job } from "@/lib/api";

export function ChromeFill({ application, job }: { application: { id: string; status: AppStatus }; job: Job }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const button = ref.current;
    const update = (e: Event) => setMessage((e as CustomEvent<string>).detail);
    button?.addEventListener("nori-status", update);
    return () => button?.removeEventListener("nori-status", update);
  }, [application.id, application.status]);
  if (application.status !== "ready_to_finish" && !(["needs_user", "failed"].includes(application.status)
    && /ashby|workday/i.test(job.atsType + " " + job.applyUrl))) return null;
  return (
    <div className="px-3 py-2 text-[13px]">
      <button type="button" ref={ref} data-nori-fill={application.id}
        onClick={e => {
          if (!e.currentTarget.hasAttribute("data-nori-connected")) setMessage("Install or enable Norinote in Chrome, then refresh this page.");
        }}
        className="rounded-md border border-line px-3 py-1.5 font-medium text-info hover:bg-tint">
        Fill in Chrome Extension
      </button>
      {message && <p role="status" className="mt-1 text-ink-2">{message}</p>}
    </div>
  );
}
