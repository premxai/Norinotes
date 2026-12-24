"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type GraphEdge, type GraphNode, type ReviewPoint, type GraphSource } from "@/lib/api";
import { GRAPH_LINKS_ENABLED } from "@/lib/graph-links";
import {
  CheckIcon,
  EditIcon,
  NetworkIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  TrashIcon,
  XIcon,
} from "../Icons";
import {
  GRAPH_KINDS,
  ObsidianGraphCanvas,
  kindOfNode,
  titleOfNode,
  type GraphKind,
  type ObsidianGraphHandle,
} from "./ObsidianGraphCanvas";

type Kind = GraphKind;
const KINDS = GRAPH_KINDS.map((k) => ({ ...k, color: `var(${k.cssVar})` }));
const KIND_MAP = new Map(KINDS.map((k) => [k.kind, k]));
const kindOf = kindOfNode;
const titleOf = titleOfNode;

function formatDates(n: GraphNode) {
  if (!n.startDate && !n.endDate) return "";
  if (n.startDate && !n.endDate) return `${n.startDate} – Present`;
  if (!n.startDate && n.endDate) return n.endDate;
  return n.startDate === n.endDate ? n.startDate! : `${n.startDate} – ${n.endDate}`;
}

function History({ id }: { id: string }) {
  const [lines, setLines] = useState<string[]>([]);
  return <details onToggle={async (event) => {
    if (!event.currentTarget.open) return;
    const result = await api.pointHistory(id);
    setLines(result.ok ? result.data.revisions.map((r) =>
      `v${r.revision} · ${r.actor} · ${r.decision} · ${new Date(r.recordedAt).toLocaleDateString()}: ${r.text}`) : [result.error]);
  }}>
    <summary>Revision history</summary>
    {lines.map((line) => <p key={line} className="my-2">{line}</p>)}
  </details>;
}

export function CareerGraphPage({ profile = false }: { profile?: boolean }) {
  const [graph, setGraph] = useState<{ nodes: GraphNode[]; edges: GraphEdge[] } | null>(null);
  const [pending, setPending] = useState<ReviewPoint[]>([]);
  const [busy, setBusy] = useState(false);
  const [periods, setPeriods] = useState<NonNullable<GraphNode["periods"]>>([]);
  const [sources, setSources] = useState<GraphSource[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"visual" | "list">("visual");
  const [kindFilter, setKindFilter] = useState<"all" | Kind>("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const graphRef = useRef<ObsidianGraphHandle | null>(null);

  // Add Fact / Edit Node / Add Source state
  const [factDraft, setFactDraft] = useState("");
  const [addingFact, setAddingFact] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [savingNode, setSavingNode] = useState(false);
  const latestLoad = useRef(0);
  const [editDraft, setEditDraft] = useState({ title: "", org: "", statement: "" });
  const [showSources, setShowSources] = useState(false);
  const [sourceKind, setSourceKind] = useState<GraphSource["kind"]>(GRAPH_LINKS_ENABLED ? "github" : "linkedin");
  const [sourceBusy, setSourceBusy] = useState(false);
  const [sourceVal, setSourceVal] = useState("");

  const loadAll = useCallback(async (initial = false) => {
    const request = ++latestLoad.current;
    const [g, s, review] = await Promise.all([api.graph(), api.graphSources(), api.reviewPoints()]);
    if (request !== latestLoad.current) return;
    if (review.ok) setPending(review.data.points);
    if (s.ok) setSources(s.data.sources);
    if (!g.ok) {
      setError(g.error);
      return;
    }
    setError(!review.ok ? review.error : !s.ok ? s.error : null);
    setGraph(g.data);
    if (initial) setSelectedId((id) => id ?? g.data.nodes[0]?.id ?? null);
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => loadAll(true));
  }, [loadAll]);

  useEffect(() => {
    if (!sources.some((s) => s.status === "pending" || s.status === "reading")) return;
    const timer = setTimeout(() => void loadAll(), 4000);
    return () => clearTimeout(timer);
  }, [sources, loadAll]);

  async function decide(point: ReviewPoint, statement: string | null) {
    setBusy(true);
    const result = statement === null ? await api.decidePoint(point.id, "reject")
      : statement === point.text ? await api.decidePoint(point.id, "approve")
      : await api.decidePoint(point.id, "edit", { statement });
    setStatusMsg(result.ok ? (result.data.verified ? "Evidence approved." : "Suggestion rejected.") : result.error);
    await loadAll();
    setBusy(false);
  }

  const nodes = useMemo(() => graph?.nodes ?? [], [graph]);
  const edges = useMemo(() => graph?.edges ?? [], [graph]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const visibleNodes = useMemo(() => {
    return nodes.filter((n) => kindFilter === "all" || kindOf(n) === kindFilter);
  }, [nodes, kindFilter]);

  const visibleIdSet = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);

  const visibleEdges = useMemo(() => {
    return edges.filter((e) => visibleIdSet.has(e.src) && visibleIdSet.has(e.dst));
  }, [edges, visibleIdSet]);

  const q = query.trim().toLowerCase();
  const searchMatches = useMemo(() => {
    if (!q) return new Set<string>();
    return new Set(
      visibleNodes
        .filter((n) => `${titleOf(n)} ${n.props.org ?? ""} ${n.props.statement ?? ""}`.toLowerCase().includes(q))
        .map((n) => n.id)
    );
  }, [visibleNodes, q]);
  const listedNodes = q ? visibleNodes.filter((n) => searchMatches.has(n.id)) : visibleNodes;

  // Adjacency lookup for inspector
  const neighborsOf = useCallback(
    (id: string | null) => {
      const set = new Set<string>();
      if (!id) return set;
      set.add(id);
      for (const e of edges) {
        if (e.src === id) set.add(e.dst);
        if (e.dst === id) set.add(e.src);
      }
      return set;
    },
    [edges]
  );

  const selectedNode = selectedId ? (byId.get(selectedId) ?? null) : null;
  const editing = !!selectedNode && editingId === selectedNode.id;
  const resumeResult = selectedNode?.type === "metric" && selectedNode.origin?.kind === "resume";
  const connectedNodes = useMemo(() => {
    if (!selectedNode) return [];
    const ids = neighborsOf(selectedNode.id);
    ids.delete(selectedNode.id);
    return [...ids].map((id) => byId.get(id)).filter((n): n is GraphNode => Boolean(n));
  }, [selectedNode, neighborsOf, byId]);

  const handleSelectNode = useCallback((id: string) => {
    setSelectedId(id);
    setEditingId((current) => current === id ? current : null);
  }, []);

  async function addFact() {
    if (addingFact || factDraft.trim().length < 3) return;
    if (factDraft.trim().length > 2000) return setStatusMsg("Keep your fact to 2,000 characters or fewer.");
    setAddingFact(true);
    const r = await api.addFact(factDraft.trim());
    setAddingFact(false);
    if (!r.ok) return setStatusMsg(r.error);
    setFactDraft("");
    setStatusMsg(r.data.note ?? "Verified fact added to your Career Graph. Matching will refresh.");
    await loadAll();
  }

  async function saveNodeEdit() {
    if (!selectedNode) return;
    const statement = editDraft.statement.trim();
    if (resumeResult && !statement) return setStatusMsg("Enter the complete result.");
    if (!resumeResult && !editDraft.title.trim()) return setStatusMsg("Enter a title.");
    if (periods.some((p) => p.endDate && !p.startDate)) return setStatusMsg("Enter a start month for each end month.");
    setSavingNode(true);
    const r = await api.editNode(selectedNode.id, {
      // The server titles a resume result from its statement.
      ...(resumeResult ? {} : { title: editDraft.title.trim() }),
      org: editDraft.org.trim() || null,
      statement, periods: periods.filter((p) => p.startDate),
    });
    if (r.ok) {
      setEditingId(null);
      await loadAll();
    }
    setStatusMsg(r.ok ? "Saved node changes." : r.error);
    setSavingNode(false);
  }

  async function deleteSelected() {
    if (!selectedNode || !window.confirm(`Delete “${titleOf(selectedNode)}” from your Career Graph?`)) return;
    setSavingNode(true);
    const r = await api.removeNode(selectedNode.id);
    if (r.ok) {
      setSelectedId((id) => id === selectedNode.id ? null : id);
      setEditingId(null);
      await loadAll();
    }
    setStatusMsg(r.ok ? "Removed fact from Career Graph." : r.error);
    setSavingNode(false);
  }

  async function addSource() {
    if (sourceBusy || !sourceVal.trim()) return;
    setSourceBusy(true);
    const r = await api.addGraphSource(sourceKind, sourceVal.trim());
    setSourceBusy(false);
    if (!r.ok) return setStatusMsg(r.error);
    setSourceVal("");
    setStatusMsg(sourceKind === "linkedin" ? "LinkedIn link saved. Nori won’t read this link."
      : "Source connected. Review suggestions before Nori uses them.");
    await loadAll();
  }

  const skillCount = nodes.filter((n) => kindOf(n) === "skill").length;
  const factCount = nodes.length - skillCount;

  return (
    <main id="main" className="mx-auto flex w-full max-w-[1360px] flex-col gap-4 px-4 py-5 tablet:px-6 laptop:px-8 laptop:py-6">
      {profile && (
        <div className="flex flex-col gap-3">
          <h1 className="text-[22px] font-semibold tracking-tight">Profile</h1>
          <nav aria-label="Profile tools" className="grid gap-2 tablet:grid-cols-2 laptop:grid-cols-4">
            {[
              ["/resume?tab=answers", "Answer Vault", "Saved answers and resumes"],
              ["/settings/search", "Search preferences", "Salary floor and blocked companies"],
              ["/nori", "Auto Apply", "Daily cap and schedule"],
              ["/settings/profile", "Personal details", "Contact and work authorization"],
            ].map(([href, title, detail]) => (
              <Link key={href} href={href!} className="rounded-xl border border-line bg-surface p-4 text-sm text-ink no-underline hover:border-info">
                <strong>{title} →</strong>
                <span className="mt-1 block text-[13px] text-ink-2">{detail}</span>
              </Link>
            ))}
          </nav>
        </div>
      )}
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            {profile ? <h2 className="text-lg font-semibold">Career Graph</h2> : <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-ink">Career Graph</h1>}
            <span className="rounded-full bg-tint px-2 py-0.5 font-mono text-[12px] font-medium text-ink-2 tabular-nums">
              {factCount} facts · {skillCount} skills · {edges.length} links
            </span>
          </div>
          <p className="mt-0.5 text-[13px] text-ink-2">
            Interactive map of every verified experience, project, metric, and skill Nori can cite on your tailored resumes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-[7px] border border-line bg-surface p-0.5">
            {(
              [
                ["visual", "Visual Graph"],
                ["list", "List View"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setViewMode(id)}
                className={`rounded-[5px] px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  viewMode === id ? "bg-tint text-ink" : "text-ink-2 hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setShowSources((s) => !s)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-[7px] border px-3 text-[13px] font-medium transition-colors ${
              showSources ? "border-info/40 bg-info-tint text-info" : "border-line bg-surface text-ink hover:bg-tint"
            }`}
          >
            <NetworkIcon size={14} />
            Sources ({sources.length})
          </button>
        </div>
      </div>

      {pending.length > 0 && (
        <section aria-label="Evidence inbox" className="rounded-[10px] border border-line bg-surface p-4 text-sm">
          <h2 className="font-semibold">Review evidence ({pending.length})</h2>
          <p className="text-ink-2">Only approved facts can be used for matches, resumes and applications.</p>
          <div className="mt-3 grid gap-3 tablet:grid-cols-2">
            {pending.map((p) => (
              <form key={p.id} className="min-w-0 space-y-2 rounded-lg border border-line bg-bg p-3 wrap-anywhere"
                onSubmit={(event) => {
                  event.preventDefault();
                  void decide(p, String(new FormData(event.currentTarget).get("statement")).trim());
                }}>
                <p className="text-xs text-ink-2">{p.replaces ? "Changed · " : ""}{p.source} · {p.sourceRef}</p>
                <strong>{[p.title, p.org, p.startDate, p.endDate].filter(Boolean).join(" · ")}</strong>
                {p.sourceQuote && <blockquote className="border-l-2 border-line pl-2 text-ink-2">{p.sourceQuote}</blockquote>}
                <textarea aria-label="Fact to approve" name="statement" required={!!p.text} defaultValue={p.text} className="w-full rounded border border-line bg-surface p-2" />
                <p>{p.skills.join(" · ")}</p>
                <button disabled={busy} className="rounded bg-accent px-3 py-1 text-on-accent">Approve</button>
                <button disabled={busy} type="button" className="px-3 py-1 text-danger" onClick={() => void decide(p, null)}>Reject</button>
              </form>
            ))}
          </div>
        </section>
      )}

      {/* Quick Add Fact Bar + Filter Bar */}
      <div className="flex flex-col gap-2.5 rounded-[10px] border border-line bg-surface p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[240px] flex-1">
            <input
              type="text"
              disabled={addingFact}
              value={factDraft}
              onChange={(e) => setFactDraft(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void addFact()}
              placeholder="Add a verified career fact (e.g. 'Migrated checkout to Postgres 16, cutting p99 latency 42%')..."
              className="h-8 w-full rounded-[7px] border border-line bg-bg px-3 text-[13px] text-ink placeholder:text-ink-2/70 focus:border-accent focus:outline-none"
            />
          </div>
          <button
            type="button"
            disabled={addingFact || factDraft.trim().length < 3}
            onClick={() => void addFact()}
            className="inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-accent px-3 text-[13px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50"
          >
            <PlusIcon size={14} />
            {addingFact ? "Adding…" : "Add Fact"}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setKindFilter("all")}
              className={`inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium transition-colors ${
                kindFilter === "all" ? "bg-ink text-bg" : "bg-tint text-ink-2 hover:text-ink"
              }`}
            >
              All ({nodes.length})
            </button>
            {KINDS.map((k) => {
              const count = nodes.filter((n) => kindOf(n) === k.kind).length;
              const active = kindFilter === k.kind;
              return (
                <button
                  key={k.kind}
                  type="button"
                  onClick={() => setKindFilter(active ? "all" : k.kind)}
                  className={`inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium transition-colors ${
                    active ? "bg-ink text-bg" : "bg-tint text-ink-2 hover:text-ink"
                  }`}
                >
                  <span className="size-2 rounded-full" style={{ background: k.color }} />
                  {k.label}
                  <span className="font-mono text-[12px] opacity-75">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full tablet:w-56">
            <SearchIcon size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-2" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && searchMatches.size > 0) {
                  const firstId = [...searchMatches][0]!;
                  handleSelectNode(firstId);
                  graphRef.current?.flyTo(firstId);
                }
              }}
              aria-label="Search career graph"
              placeholder={viewMode === "list" ? "Find node or skill..." : "Highlight node or skill..."}
              className="h-7 w-full rounded-[6px] border border-line bg-bg pr-2.5 pl-8 text-[12px] text-ink placeholder:text-ink-2/70 focus:border-accent focus:outline-none"
            />
          </div>
        </div>
      </div>

      {statusMsg && (
        <div className="flex items-center justify-between rounded-[8px] border border-info/25 bg-info-tint px-3 py-2 text-[13px] text-info">
          <span role="status">{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg(null)} aria-label="Dismiss">
            <XIcon size={14} />
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-[8px] border border-danger/30 bg-danger-tint px-3 py-2 text-[13px] text-danger" role="alert">
          {error} <button type="button" className="underline" onClick={() => void loadAll(true)}>Retry</button>
        </div>
      )}

      {/* Collapsible Connected Sources Panel */}
      {showSources && (
        <section className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-[15px] font-semibold text-ink">Connected graph sources</h2>
              <p className="text-[12px] text-ink-2">{GRAPH_LINKS_ENABLED ? "GitHub repos and public portfolio sites are read automatically; LinkedIn links are stored for forms."
                : "Your graph is built from your resume. You can add your LinkedIn export; a LinkedIn link is only stored for forms."}</p>
            </div>
            <button type="button" aria-label="Close sources" onClick={() => setShowSources(false)} className="text-ink-2 hover:text-ink">
              <XIcon size={15} />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {GRAPH_LINKS_ENABLED && (["github", "site", "linkedin"] as const).map((k) => (
              <button
                key={k}
                type="button"
                disabled={sourceBusy}
                aria-pressed={sourceKind === k}
                onClick={() => setSourceKind(k)}
                className={`h-7 rounded-[6px] border px-2.5 text-[12px] font-medium ${
                  sourceKind === k ? "border-info/40 bg-info-tint text-info" : "border-line text-ink-2 hover:text-ink"
                }`}
              >
                {k === "github" ? "GitHub" : k === "site" ? "Website" : "LinkedIn"}
              </button>
            ))}
            <input
              type="text"
              aria-label={GRAPH_LINKS_ENABLED ? "Source username or link" : "LinkedIn link"}
              disabled={sourceBusy}
              value={sourceVal}
              onChange={(e) => setSourceVal(e.target.value)}
              placeholder={sourceKind === "github" ? "username (e.g. elena-vance)" : sourceKind === "linkedin" ? "https://www.linkedin.com/in/..." : "https://..."}
              className="h-7 min-w-[200px] flex-1 rounded-[6px] border border-line bg-bg px-2.5 text-[13px] text-ink focus:border-accent focus:outline-none"
            />
            <button
              type="button"
              disabled={sourceBusy || !sourceVal.trim()}
              onClick={() => void addSource()}
              className="h-7 rounded-[6px] bg-accent px-3 text-[12px] font-medium text-on-accent hover:bg-accent-hover"
            >
              {GRAPH_LINKS_ENABLED ? "Connect" : "Save link"}
            </button>
          </div>
          <label className="block text-sm">
            Upload a LinkedIn export for review (PDF or ZIP)
            <input type="file" disabled={sourceBusy} accept=".pdf,.zip" className="block max-w-full py-2" onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              setSourceBusy(true);
              const result = await api.uploadLinkedIn(file);
              setSourceBusy(false);
              if (!result.ok) return setStatusMsg(result.error);
              setStatusMsg("LinkedIn export read. Review any new suggestions above.");
              await loadAll();
            }} />
          </label>
          <div className="grid grid-cols-1 gap-2 tablet:grid-cols-3">
            {sources.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-2 rounded-[8px] border border-line bg-bg px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-ink">{s.value}</p>
                  <p className="text-[12px] text-ink-2">
                    {s.incomplete && "Partial scan · "}{s.kind.toUpperCase()} · {s.status === "done" && s.kind !== "linkedin" ? `${s.factsAdded} suggested on last scan` : s.status}
                    {s.status === "failed" && s.error && `: ${s.error}`}
                  </p>
                </div>
                <button
                  type="button"
                  hidden={["linkedin", "linkedin_export"].includes(s.kind)}
                  aria-label="Refresh source"
                  onClick={async () => {
                    const result = await api.refreshGraphSource(s.id);
                    if (!result.ok) return setStatusMsg(result.error);
                    setStatusMsg("Refresh requested.");
                    await loadAll();
                  }}><RefreshIcon size={14} /></button>
                <button type="button"
                  onClick={async () => {
                    if (!window.confirm(`Remove ${s.value} and its evidence from your Career Graph?`)) return;
                    const result = await api.removeGraphSource(s.id);
                    if (!result.ok) return setStatusMsg(result.error);
                    setStatusMsg("Source removed. Nori will no longer use its evidence.");
                    await loadAll();
                  }}
                  aria-label="Remove source"
                  className="text-ink-2 hover:text-danger"
                >
                  <TrashIcon size={13} />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Main Split Workspace: Interactive Visual Graph (or List) + Node Inspector */}
      <div className="grid grid-cols-1 gap-4 laptop:grid-cols-[minmax(0,1.55fr)_340px]">
        {viewMode === "visual" ? (
          <ObsidianGraphCanvas
            ref={graphRef}
            nodes={visibleNodes}
            edges={visibleEdges}
            selectedId={selectedId}
            searchQuery={query}
            searchMatches={searchMatches}
            onSelect={handleSelectNode}
          />
        ) : (
          /* List View Alternative */
          <section className="flex flex-col divide-y divide-line overflow-hidden rounded-[10px] border border-line bg-surface">
            {graph && !listedNodes.length && <p className="p-4 text-sm text-ink-2">No matching nodes.</p>}
            {listedNodes.map((n) => {
              const meta = KIND_MAP.get(kindOf(n)) ?? KINDS[1]!;
              const active = selectedId === n.id;
              return (
                <button
                  key={n.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleSelectNode(n.id)}
                  className={`flex items-start justify-between gap-3 px-4 py-3 text-left transition-colors ${
                    active ? "bg-tint" : "hover:bg-tint/50"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="size-2 rounded-full" style={{ background: meta.color }} />
                      <span className={`text-[15px] font-medium text-ink ${n.type === "metric" ? "wrap-anywhere" : "truncate"}`}>{titleOf(n)}</span>
                    </div>
                    {n.props.org && <p className="mt-0.5 text-[12px] text-ink-2">{n.props.org} · {formatDates(n)}</p>}
                    {n.props.statement && n.props.statement !== titleOf(n) && <p className="mt-1 line-clamp-2 text-[13px] text-ink-2">{n.props.statement}</p>}
                  </div>
                  <span className="rounded-full bg-bg px-2 py-0.5 text-[12px] font-medium text-ink-2">{meta.one}</span>
                </button>
              );
            })}
          </section>
        )}

        {/* Right Node Inspector */}
        <aside className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-4">
          {!selectedNode ? (
            <div className="flex flex-1 flex-col items-center justify-center py-12 text-center text-[13px] text-ink-2">
              <NetworkIcon size={24} className="mb-2 opacity-50" />
              Select any node on the graph to inspect or edit its verified details.
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-tint px-2.5 py-0.5 text-[12px] font-medium text-ink">
                  <span
                    className="size-2 rounded-full"
                    style={{ background: (KIND_MAP.get(kindOf(selectedNode)) ?? KINDS[1]!).color }}
                  />
                  {(KIND_MAP.get(kindOf(selectedNode)) ?? KINDS[1]!).one}
                </span>
                {kindOf(selectedNode) !== "skill" && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setPeriods(selectedNode.periods ?? []);
                        setEditDraft({
                          title: titleOf(selectedNode),
                          org: selectedNode.props.org ?? "",
                          statement: selectedNode.props.statement ?? "",
                        });
                        setEditingId(editing ? null : selectedNode.id);
                      }}
                      className="grid size-7 place-items-center rounded-[6px] text-ink-2 hover:bg-tint hover:text-ink"
                      disabled={savingNode}
                      title="Edit fact"
                    >
                      <EditIcon size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteSelected()}
                      className="grid size-7 place-items-center rounded-[6px] text-ink-2 hover:bg-danger-tint hover:text-danger"
                      disabled={savingNode}
                      title="Delete fact"
                    >
                      <TrashIcon size={14} />
                    </button>
                  </div>
                )}
              </div>

              {!!selectedNode.supports?.length && <details className="text-xs wrap-anywhere">
                <summary>Sources ({selectedNode.supports.length})</summary>
                {selectedNode.supports.map((s) => <div key={s.id + s.revision} className="my-2">{s.source} · Revision {s.revision} · {s.sourceRef} {s.sourceQuote}
                  <History id={s.id} /></div>)}
              </details>}
              {editing ? (
                <fieldset disabled={savingNode} className="flex min-w-0 flex-col gap-2.5">
                  {!resumeResult && <input
                    type="text"
                    value={editDraft.title}
                    onChange={(e) => setEditDraft((d) => ({ ...d, title: e.target.value }))}
                    className="h-8 rounded-[6px] border border-line bg-bg px-2.5 text-[13px] text-ink"
                    placeholder="Title"
                  />}
                  <input
                    type="text"
                    value={editDraft.org}
                    onChange={(e) => setEditDraft((d) => ({ ...d, org: e.target.value }))}
                    className="h-8 rounded-[6px] border border-line bg-bg px-2.5 text-[13px] text-ink"
                    placeholder="Organization"
                  />
                  {selectedNode.props.skills?.map((skill) => {
                    const period = periods.find((p) => p.skill === skill);
                    return <fieldset key={skill} className="text-xs">
                      <legend>{skill} use · leave end blank if current</legend>
                      {(["startDate", "endDate"] as const).map((field) => <input key={field} type="month" aria-label={skill + " " + field}
                        className="w-1/2 bg-bg" value={period?.[field] ?? ""} onChange={(event) => {
                          const next = { skill, startDate: "", endDate: null, ...period, [field]: event.target.value || (field === "startDate" ? "" : null) };
                          setPeriods([...periods.filter((p) => p.skill !== skill), next]);
                        }} />)}
                    </fieldset>;
                  })}
                  <textarea
                    aria-label="Fact statement"
                    rows={4}
                    value={editDraft.statement}
                    onChange={(e) => setEditDraft((d) => ({ ...d, statement: e.target.value }))}
                    className="rounded-[6px] border border-line bg-bg p-2.5 text-[13px] text-ink"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void saveNodeEdit()}
                      className="inline-flex h-8 items-center gap-1 rounded-[6px] bg-accent px-3 text-[12px] font-medium text-on-accent"
                    >
                      <CheckIcon size={13} />
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="h-8 rounded-[6px] border border-line px-3 text-[12px] text-ink-2 hover:text-ink"
                    >
                      Cancel
                    </button>
                  </div>
                </fieldset>
              ) : (
                <>
                  <div>
                    <h2 className="text-[15px] font-semibold tracking-[-0.015em] wrap-anywhere text-ink">{titleOf(selectedNode)}</h2>
                    {(selectedNode.props.org || formatDates(selectedNode)) && (
                      <p className="mt-0.5 text-[13px] text-ink-2">
                        {[selectedNode.props.org, formatDates(selectedNode)].filter(Boolean).join(" · ")}
                      </p>
                    )}
                    {kindOf(selectedNode) === "skill" && selectedNode.props.years !== undefined && (
                      <p className="mt-0.5 font-mono text-[12px] text-ink-2">
                        {selectedNode.props.years} yrs · {selectedNode.props.current ? "Used currently" : `Last used ${selectedNode.props.lastUsed ?? "recently"}`}
                      </p>
                    )}
                  </div>

                  {selectedNode.props.statement && selectedNode.props.statement !== titleOf(selectedNode) && (
                    <div className="rounded-[8px] border border-line bg-bg p-3 text-[13px] leading-relaxed text-ink">
                      {selectedNode.props.statement}
                    </div>
                  )}

                  {selectedNode.origin && (
                    <div className="flex items-center justify-between text-[12px] text-ink-2">
                      <span>Verified source</span>
                      <span className="font-mono text-ink">
                        {resumeResult ? "Resume" :
                          selectedNode.origin.label ?? (selectedNode.origin.kind === "user" ? "Added by you" : selectedNode.origin.kind)}
                      </span>
                    </div>
                  )}
                  {resumeResult && selectedNode.sourceQuote && (
                    <details className="text-[12px] wrap-anywhere text-ink-2">
                      <summary className="cursor-pointer">Original resume text</summary>
                      {selectedNode.sourceQuote}
                    </details>
                  )}
                </>
              )}

              <div className="border-t border-line pt-3">
                <p className="mb-2 text-[12px] font-semibold tracking-[0.07em] text-ink-2 uppercase">
                  Connected nodes ({connectedNodes.length})
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {connectedNodes.map((cn) => (
                    <button
                      key={cn.id}
                      type="button"
                      onClick={() => {
                        setKindFilter("all");
                        setQuery("");
                        handleSelectNode(cn.id);
                        graphRef.current?.flyTo(cn.id);
                      }}
                      title={titleOf(cn)}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-line bg-bg px-2.5 py-1 text-[12px] text-ink hover:border-accent"
                    >
                      <span
                        className="size-1.5 shrink-0 rounded-full"
                        style={{ background: (KIND_MAP.get(kindOf(cn)) ?? KINDS[1]!).color }}
                      />
                      <span className="truncate">{titleOf(cn)}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-auto border-t border-line pt-3">
                <button
                  type="button"
                  onClick={() => void loadAll()}
                  className="inline-flex items-center gap-1.5 text-[12px] font-medium text-ink-2 hover:text-ink"
                >
                  <RefreshIcon size={12} />
                  Refresh graph
                </button>
              </div>
            </>
          )}
        </aside>
      </div>
    </main>
  );
}
