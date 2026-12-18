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
  const preview = picks && !base.data?.length && !base.error;
  // Best without lane restriction includes unscored jobs but still excludes dismissed picks.
  const recent = usePolling(preview ? "recent-jobs" : null,
    () => api.jobs({ view: "best", lanes: false, sort: "new", limit: Math.min(limit, 18) }), NORMAL);
  const source = preview ? recent : base;
  const query = view && filters ? { ...filters, view, lanes: picks && !preview, limit } : null;
  const filtered = usePolling(query && JSON.stringify(query), () => api.jobs(query!), NORMAL);
  const result = query ? filtered : source;
  const matching = preview && (base.loading || waiting);
  return {
    ...result,
    data: result.data ?? (result.loading ? source.data : null),
    preview,
    matching,
    loading: result.loading || (preview && base.loading && !result.data?.length),
  };
}
