"use client";

import { useEffect, useState } from "react";
import { api, type JobsQuery } from "@/lib/api";
import { usePolling } from "@/lib/use-polling";

const NORMAL = 120_000;

export function useJobFeed(view: JobsQuery["view"] | null, limit: number, filters?: Omit<JobsQuery, "view" | "limit">) {
  const picks = view === "best";
  const [waiting, setWaiting] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setWaiting(false), 60_000);
    return () => clearTimeout(timer);
  }, []);

  // Keep an unfiltered page for instant local filtering and clearing. A filtered
  // miss must never trigger a switch from personal picks to general listings.
  const base = usePolling(view && `jobs-${view}-${limit}`,
    () => api.jobs({ view: view!, limit, sort: "best" }),
    (rows) => picks && rows?.length === 0 ? (waiting ? 3000 : 30_000) : NORMAL);
  // An empty Picks list is not permission to surface unvetted listings.
  const query = view && filters ? { ...filters, view, lanes: picks, limit } : null;
  const filtered = usePolling(query && JSON.stringify(query), () => api.jobs(query!), NORMAL);
  const result = query ? filtered : base;
  return {
    ...result,
    data: result.data ?? (result.loading ? base.data : null),
    matching: picks && !base.data?.length && !base.error && (base.loading || waiting),
  };
}
