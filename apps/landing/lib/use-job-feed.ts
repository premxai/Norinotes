"use client";

import { api, type JobsQuery } from "./api";
import { usePolling } from "./use-polling";

export function useJobFeed(view: JobsQuery["view"] | null, limit: number, filters?: Omit<JobsQuery, "view" | "limit" | "lanes">) {
  const query = view && { sort: "best" as const, ...filters, view, lanes: view === "best", limit };
  return usePolling(query && JSON.stringify(query), () => api.jobs(query!),
    (rows) => view === "best" && !filters && rows?.length === 0 ? 30_000 : 120_000);
}
