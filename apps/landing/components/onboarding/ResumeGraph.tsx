"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, type GraphEdge, type GraphNode, type GraphSource, type Ingest } from "@/lib/api";
import { GRAPH_LINKS_ENABLED } from "@/lib/graph-links";
import { setNodes } from "@/lib/onboarding";
import {
  GRAPH_KINDS, ObsidianGraphCanvas, titleOfNode, type ObsidianGraphHandle,
} from "@/components/app/you/ObsidianGraphCanvas";
import { StepFooter } from "./controls";

const noMatches = new Set<string>();
const action = "font-semibold text-ink underline underline-offset-4 disabled:opacity-60";
type Contact = Pick<Ingest["profilePatch"], "github" | "linkedin" | "website">;

function factLabel(node: GraphNode) {
  const end = node.endDate ?? (node.type === "role" && node.startDate ? "Present" : null);
  const dates = [node.startDate, end].filter(Boolean).join(" – ");
  return [titleOfNode(node), node.props.org, dates].filter(Boolean).join(" · ");
}

function sourceKey(kind: GraphSource["kind"], value: string) {
  if (kind === "github") return value.replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, "").split("/")[0]?.toLowerCase();
  return value.split("#")[0]?.replace(/\/$/, "");
}

function SourceLinks({ contact, refresh }: { contact: Contact; refresh: () => void }) {
  const [sources, setSources] = useState<GraphSource[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let live = true;
    let timer: number;
    async function check(attempt: number, previous: GraphSource[] = []) {
      const result = await api.graphSources();
      if (!live) return;
      if (!result.ok) {
        setLoadError(result.error);
        return;
      }
      setLoadError("");
      const next = result.data.sources;
      setSources(next);
      const finished = next.some((s) =>
        s.status === "done" && previous.some((p) => p.id === s.id && p.status !== "done")
      );
      if (finished || (revision > 0 && attempt === 0)) refresh();
      if (attempt < 20 && next.some((s) => s.status === "reading" || s.status === "pending")) {
        timer = window.setTimeout(() => void check(attempt + 1, next), 3000);
      }
    }
    void check(0);
    return () => { live = false; clearTimeout(timer); };
  }, [revision, refresh]);

  async function connect(kind: "github" | "site", value: string) {
    setBusy(true);
    setError("");
    const result = await api.addGraphSource(kind, value);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setRevision((n) => n + 1);
  }

  const links = GRAPH_LINKS_ENABLED ? ([["github", contact.github], ["site", contact.website]] as const).filter(([, value]) => value) : [];
  if (!links.length && !contact.linkedin && !sources.length && !loadError) return null;
  return (
    <section className="flex flex-col gap-2 text-small text-ink-2">
      <h2 className="font-semibold text-ink">Profile links</h2>
      {links.length > 0 && <p>Connect your public GitHub repositories or portfolio to suggest facts for your approval. Review them on your dashboard.</p>}
      {links.map(([kind, value]) => {
        if (!value) return null;
        const key = sourceKey(kind, value);
        if (sources.some((s) => s.kind === kind && sourceKey(kind, s.value) === key)) return null;
        return (
          <div key={kind} className="flex flex-wrap items-center justify-between gap-2">
            <span className="break-all">{value}</span>
            <button type="button" className={action} disabled={busy} onClick={() => void connect(kind, value)}>
              Connect {kind === "github" ? "GitHub" : "portfolio"}
            </button>
          </div>
        );
      })}
      {sources.filter((s) => s.kind !== "linkedin").map((s) => (
        <p key={s.id} className="wrap-anywhere" role="status">
          {s.kind === "github" ? "GitHub · " : ""}{s.value} — {s.status === "done" ? `${s.factsAdded} ${s.factsAdded === 1 ? "suggestion" : "suggestions"} from the last scan` : s.status === "failed" ? "Couldn’t read this source. Retry from your dashboard." : "Reading…"}
        </p>
      ))}
      {contact.linkedin && <p className="wrap-anywhere">{contact.linkedin} — LinkedIn is saved for forms only, never read.</p>}
      {loadError && (
        <p role="alert">
          {loadError} <button type="button" className={action} onClick={() => setRevision((n) => n + 1)}>Retry sources</button>
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

export function ResumeGraph({ contact, reduced, busy, onContinue, onReplace }: {
  contact: Contact;
  reduced: boolean;
  busy: boolean;
  onContinue: () => void;
  onReplace: () => void;
}) {
  const [graph, setGraph] = useState<{ nodes: GraphNode[]; edges: GraphEdge[] } | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [selectedId, select] = useState<string | null>(null);
  const refresh = useCallback(() => setRevision((n) => n + 1), []);
  const canvas = useRef<ObsidianGraphHandle>(null);
  const [showMap, setShowMap] = useState(!reduced);
  const details = useRef<HTMLDivElement>(null);

  // The details sit under the map, often below the fold: bring them into view when a dot is picked.
  useEffect(() => {
    if (selectedId) details.current?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [selectedId, reduced]);

  useEffect(() => {
    let live = true;
    void api.graph().then((result) => {
      if (!live) return;
      if (!result.ok) return setError(result.error);
      setError("");
      setGraph(result.data);
      setNodes(result.data.nodes);
    });
    return () => { live = false; };
  }, [revision]);

  const selected = graph?.nodes.find((n) => n.id === selectedId);
  const hasFacts = Boolean(graph?.nodes.length);
  const quote = selected?.sourceQuote ?? selected?.origin?.label;
  const neighbors = new Set(graph?.edges.flatMap(({ src, dst }) => src === selected?.id ? [dst] : dst === selected?.id ? [src] : []));
  const related = graph?.nodes.filter((n) => neighbors.has(n.id)).map(titleOfNode);
  return (
    <>
      {error ? (
        <p role="alert" className="text-small text-ink">Your resume is saved. {error} <button type="button" className={action} onClick={refresh}>Retry graph</button></p>
      ) : !graph ? <p role="status">Loading your graph…</p> : !hasFacts ? <p>No facts yet. Try another resume.</p> : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-small text-ink-2">
            {GRAPH_KINDS.map(({ kind, label, cssVar }) => {
              const count = graph.nodes.filter((n) => n.type === kind).length;
              return count > 0 && (
                <span key={kind} className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-full" style={{ background: `var(${cssVar})` }} />
                  {label} {count}
                </span>
              );
            })}
            <span>{graph.edges.length} links</span>
          </div>
          {showMap ? (
            <ObsidianGraphCanvas embedded ariaLabel="Your career graph" ref={canvas} nodes={graph.nodes} edges={graph.edges}
              selectedId={selectedId} searchQuery="" searchMatches={noMatches} onSelect={select} />
          ) : <button type="button" className={action} onClick={() => setShowMap(true)}>Show interactive graph</button>}
          <div ref={details} className="flex scroll-mb-24 flex-col gap-2 rounded-row border border-line bg-surface p-3 text-small text-ink">
            {/* The map is a drawing, so this list stays for keyboards and screen readers; it shows only while focused. */}
            <select aria-label="Explore career facts and skills" value={selected?.id ?? ""} className="sr-only focus:not-sr-only" onChange={(e) => {
              select(e.target.value);
              canvas.current?.flyTo(e.target.value);
            }}>
              <option value="" disabled>Choose a fact or skill</option>
              {graph.nodes.map((n) => <option key={n.id} value={n.id}>{factLabel(n)}</option>)}
            </select>
            <div aria-live="polite" className="wrap-anywhere text-ink-2">
              {selected ? (
                <>
                  <p className="font-semibold text-ink">{factLabel(selected)}</p>
                  {selected.props.statement && selected.props.statement !== titleOfNode(selected) && <p>{selected.props.statement}</p>}
                  {selected.source && <p>From {selected.source}{quote && selected.type !== "metric" && `: ${quote}`}</p>}
                  {!!related?.length && <p>Connected to: {related.join(", ")}</p>}
                </>
              ) : <p>{showMap ? "Click a dot to see its details." : "Show the graph, then click a dot to see its details."}</p>}
            </div>
          </div>
        </div>
      )}
      <SourceLinks contact={contact} refresh={refresh} />
      <button type="button" disabled={busy} onClick={onReplace} className={`self-start py-1.5 text-[0.9375rem] ${action}`}>
        Use a different file
      </button>
      {hasFacts && !error && <StepFooter onContinue={onContinue} busy={busy} />}
    </>
  );
}
