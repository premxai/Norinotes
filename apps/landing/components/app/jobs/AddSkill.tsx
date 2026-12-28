"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { usePolling } from "@/lib/use-polling";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Over";
import { ErrorState, Loading, Note, Skeleton } from "../ui/States";
import { useToast } from "../ui/Toast";

/**
 * "Yes, add it": a skill the job asks for and the resume does not name. It goes on the job or project where the person
 * says they used it, so Nori never claims it without a place it came from.
 */
export function AddSkill({ skill, onAdded, onClose }: { skill: string; onAdded: () => void; onClose: () => void }) {
  const graph = usePolling("graph", api.graph, 600_000);
  const [error, setError] = useState<string | null>(null);
  const say = useToast();
  const places = (graph.data?.nodes ?? []).filter((n) => ["role", "project", "education"].includes(n.type)).sort((a, b) => Number(b.type === "role") - Number(a.type === "role") || (b.endDate ?? "9").localeCompare(a.endDate ?? "9")).slice(0, 8);
  async function add(run: () => Promise<{ ok: boolean; error?: string }>) {
    setError(null);
    const r = await run();
    if (!r.ok) return setError(r.error ?? "That did not work. Try again.");
    say(`Added ${skill} to your Career Graph.`);
    void graph.refresh();
    onAdded();
  }
  return (
    <Dialog title={`Where did you use ${skill}?`} onClose={onClose}>
      <p className="-mt-2 text-md text-ink-2">Nori adds it there, and can then use it on your resume.</p>
      {error && <Note tone="error">{error}</Note>}
      {graph.error && !graph.data ? (
        <ErrorState what="your Career Graph" error={graph.error} retry={graph.refresh} />
      ) : !graph.data ? (
        <>
          <Loading what="your jobs" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </>
      ) : (
        <div className="flex flex-col gap-2">
          {places.map((n) => (
            <Button key={n.id} busyText="Adding…" className="justify-start text-left" onClick={() => add(() => api.editNode(n.id, { skills: [...new Set([...(n.props.skills ?? []), skill])] }))}>
              <span className="min-w-0 truncate">{[n.props.org, n.props.title ?? n.label].filter(Boolean).join(", ")}</span>
            </Button>
          ))}
          <Button look={places.length ? "plain" : "outline"} busyText="Adding…" onClick={() => add(() => api.addFact(`I have used ${skill}.`))}>
            Somewhere else
          </Button>
        </div>
      )}
    </Dialog>
  );
}
