"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, type GraphEdge, type GraphNode, type GraphSource, type Ingest } from "@/lib/api";
import { GRAPH_LINKS_ENABLED } from "@/lib/graph-links";
import { setNodes } from "@/lib/onboarding";
import {
  GRAPH_GROUPS, GraphCanvas, kindOfNode, titleOfNode, type GraphHandle,
} from "@/components/app/graph/GraphCanvas";
import { Dot } from "@/components/app/graph/Dot";
import { Button } from "@/components/app/ui/Button";
import { Skeleton } from "@/components/app/ui/States";
import { month } from "@/lib/graph-words";
import { count } from "@/lib/words";
import { StepFooter, StepShell } from "./controls";

const noMatches = new Set<string>();
const action = "link disabled:opacity-60";
type Contact = Pick<Ingest["profilePatch"], "github" | "linkedin" | "website">;

function factLabel(node: GraphNode) {
  const end = node.endDate ?? (node.type === "role" && node.startDate ? "now" : null);
  const dates = [node.startDate, end].filter(Boolean).map((d) => (d === "now" ? d : month(d!))).join(" to ");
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
    <section className="flex flex-col gap-2 text-sm text-ink-2">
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

/** "Nori found 2 jobs, 3 results and 7 skills." */
function foundWords(nodes: GraphNode[]) {
  const n = (kind: string) => nodes.filter((x) => x.type === kind).length;
  const parts = ([["role", "job"], ["project", "project"], ["metric", "result"], ["education", "school"], ["certification", "certificate"], ["skill", "skill"]] as const).filter(([k]) => n(k)).map(([k, word]) => count(n(k), word));
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "");
}

/** What Nori read, as the picture they will see again on Career Graph. */
export function ResumeGraph({ contact, note, failure, busy, onContinue, onReplace }: {
  contact: Contact & { fullName?: string | null };
  note?: string | null;
  failure: { text: string } | null;
  busy: boolean;
  onContinue: () => void;
  onReplace: () => void;
}) {
  const [graph, setGraph] = useState<{ nodes: GraphNode[]; edges: GraphEdge[] } | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [selectedId, select] = useState<string | null>(null);
  const refresh = useCallback(() => setRevision((n) => n + 1), []);
  const canvas = useRef<GraphHandle>(null);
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
  const nodes = graph?.nodes ?? [];
  const selected = nodes.find((n) => n.id === selectedId);
  const first = contact.fullName?.trim().split(/\s+/)[0];
  return (
    <StepShell
      index={0}
      wide
      title={first ? `This is you, ${first}` : "This is you"}
      lead={error ? "Your resume is saved." : !graph ? "Nori is putting it together…" : nodes.length ? `Nori found ${foundWords(nodes)}. You can fix anything later.` : "Nori found nothing it can use in that file. Try another one."}
      failure={failure}
      footer={<StepFooter back={onReplace} onContinue={onContinue} label="Looks right" busy={busy} main={nodes.length ? undefined : <Button look="main" className="laptop:min-h-11" onClick={onReplace}>Use another file</Button>} />}
    >
      {note && <p className="text-md text-ink-2">{note}</p>}
      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface p-4">
          <p className="min-w-0 flex-1 text-md text-ink">{error}</p>
          <Button onClick={refresh}>Try again</Button>
        </div>
      ) : !graph ? (
        <Skeleton className="h-[400px] w-full rounded-card" />
      ) : (
        nodes.length > 0 && (
          <div className="relative flex h-[min(52dvh,420px)] min-h-75 flex-col overflow-hidden rounded-card border border-line bg-surface">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4.5 pt-3.5 text-sm text-ink">
              {GRAPH_GROUPS.filter((g) => nodes.some((n) => g.kinds.includes(kindOfNode(n)))).map((g) => (
                <span key={g.id} className="flex items-center gap-2">
                  <Dot kind={g.kinds[0]!} />
                  {g.label}
                </span>
              ))}
              {/* The picture is a drawing, so this list is there for keyboards and screen readers; it shows only while focused. */}
              <select aria-label="Pick something Nori found" value={selected?.id ?? ""} className="sr-only focus:not-sr-only" onChange={(e) => {
                select(e.target.value);
                canvas.current?.flyTo(e.target.value);
              }}>
                <option value="" disabled>Pick one</option>
                {nodes.map((n) => <option key={n.id} value={n.id}>{factLabel(n)}</option>)}
              </select>
            </div>
            <GraphCanvas embedded ariaLabel="What Nori found in your resume, as dots and lines" ref={canvas} nodes={nodes} edges={graph.edges} selectedId={selectedId} searchQuery="" searchMatches={noMatches} onSelect={select} onClear={() => select(null)} className="min-h-0 flex-1 border-0!" />
            <div aria-live="polite" className="pointer-events-none absolute bottom-3 left-3 z-10 max-w-[min(26rem,calc(100%-9rem))]">
              {selected && (
                <div className="rounded-input border border-line bg-surface px-3.5 py-2.5 text-sm [overflow-wrap:anywhere]">
                  <p className="font-semibold text-ink">{factLabel(selected)}</p>
                  {selected.props.statement && selected.props.statement !== titleOfNode(selected) && <p className="line-clamp-3 text-ink-2">{selected.props.statement}</p>}
                </div>
              )}
            </div>
          </div>
        )
      )}
      {GRAPH_LINKS_ENABLED && <SourceLinks contact={contact} refresh={refresh} />}
    </StepShell>
  );
}
