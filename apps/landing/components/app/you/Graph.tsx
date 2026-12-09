"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type GraphEdge, type GraphNode, type GraphSource } from "@/lib/api";
import {
  CheckIcon,
  EditIcon,
  MaximizeIcon,
  NetworkIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  TrashIcon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "../Icons";

type Kind = "role" | "project" | "metric" | "education" | "certification" | "skill";

const KINDS: { kind: Kind; label: string; one: string; color: string; r: number }[] = [
  { kind: "role", label: "Roles", one: "Role", color: "var(--color-accent)", r: 22 },
  { kind: "project", label: "Projects", one: "Project", color: "var(--color-graph-project)", r: 19 },
  { kind: "metric", label: "Results", one: "Result", color: "var(--color-graph-result)", r: 17 },
  { kind: "education", label: "Education", one: "Education", color: "var(--color-warning)", r: 17 },
  { kind: "certification", label: "Certifications", one: "Certification", color: "var(--color-graph-cert)", r: 16 },
  { kind: "skill", label: "Skills", one: "Skill", color: "var(--color-info)", r: 13 },
];

const KIND_MAP = new Map(KINDS.map((k) => [k.kind, k]));
const kindOf = (n: GraphNode): Kind => (KIND_MAP.has(n.type as Kind) ? (n.type as Kind) : "project");
const titleOf = (n: GraphNode) => n.props.title ?? n.label;

function formatDates(n: GraphNode) {
  if (!n.startDate && !n.endDate) return "";
  if (n.startDate && !n.endDate) return `${n.startDate} – Present`;
  if (!n.startDate && n.endDate) return n.endDate;
  return n.startDate === n.endDate ? n.startDate! : `${n.startDate} – ${n.endDate}`;
}

/** Deterministic radial constellation layout (facts in inner/outer orbits, skills distributed cleanly around). */
function computeInitialPositions(nodes: GraphNode[], edges: GraphEdge[]): Record<string, { x: number; y: number }> {
  const cx = 440;
  const cy = 270;
  const pos: Record<string, { x: number; y: number }> = {};

  const roles = nodes.filter((n) => kindOf(n) === "role");
  const mid = nodes.filter((n) => ["project", "metric", "education", "certification"].includes(kindOf(n)));
  const skills = nodes.filter((n) => kindOf(n) === "skill");

  // Roles sit near the center
  roles.forEach((n, i) => {
    const a = (i / Math.max(1, roles.length)) * Math.PI * 2 - Math.PI / 2;
    const rad = roles.length === 1 ? 0 : 88;
    pos[n.id] = { x: cx + Math.cos(a) * rad, y: cy + Math.sin(a) * rad * 0.78 };
  });

  // Projects, Results, Education, Certifications form the middle orbit
  mid.forEach((n, i) => {
    const a = (i / Math.max(1, mid.length)) * Math.PI * 2 - Math.PI / 4;
    const rx = 215;
    const ry = 155;
    pos[n.id] = { x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry };
  });

  // Skills place near the centroid of their connected facts, pushed gently outward to avoid overlap
  skills.forEach((n, i) => {
    const neighbors = edges
      .filter((e) => e.src === n.id || e.dst === n.id)
      .map((e) => (e.src === n.id ? e.dst : e.src))
      .map((id) => pos[id])
      .filter((p): p is { x: number; y: number } => Boolean(p));

    if (neighbors.length > 0) {
      const avgX = neighbors.reduce((s, p) => s + p.x, 0) / neighbors.length;
      const avgY = neighbors.reduce((s, p) => s + p.y, 0) / neighbors.length;
      const dx = avgX - cx;
      const dy = avgY - cy;
      const angle = Math.atan2(dy || Math.sin(i * 1.7), dx || Math.cos(i * 1.7)) + (i % 2 === 0 ? 0.22 : -0.22);
      pos[n.id] = {
        x: Math.max(70, Math.min(810, cx + Math.cos(angle) * 320)),
        y: Math.max(55, Math.min(485, cy + Math.sin(angle) * 215)),
      };
    } else {
      const a = (i / Math.max(1, skills.length)) * Math.PI * 2;
      pos[n.id] = { x: cx + Math.cos(a) * 330, y: cy + Math.sin(a) * 215 };
    }
  });

  // Light 28-step repulsion relaxation so labels never pile on top of each other
  const ids = Object.keys(pos);
  for (let step = 0; step < 28; step++) {
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = pos[ids[i]!]!;
        const b = pos[ids[j]!]!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 1;
        const minD = 92;
        if (dist < minD) {
          const push = (minD - dist) * 0.28;
          const ux = dx / dist;
          const uy = dy / dist;
          a.x = Math.max(60, Math.min(820, a.x - ux * push));
          a.y = Math.max(50, Math.min(490, a.y - uy * push));
          b.x = Math.max(60, Math.min(820, b.x + ux * push));
          b.y = Math.max(50, Math.min(490, b.y + uy * push));
        }
      }
    }
  }

  return pos;
}

export function CareerGraphPage() {
  const [graph, setGraph] = useState<{ nodes: GraphNode[]; edges: GraphEdge[] } | null>(null);
  const [sources, setSources] = useState<GraphSource[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"visual" | "list">("visual");
  const [kindFilter, setKindFilter] = useState<"all" | Kind>("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);

  // Interactive pan / zoom / drag state
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragNode, setDragNode] = useState<string | null>(null);
  const [panning, setPanning] = useState<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  // Add Fact / Edit Node / Add Source state
  const [factDraft, setFactDraft] = useState("");
  const [addingFact, setAddingFact] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState({ title: "", org: "", statement: "" });
  const [showSources, setShowSources] = useState(false);
  const [sourceKind, setSourceKind] = useState<GraphSource["kind"]>("github");
  const [sourceVal, setSourceVal] = useState("");

  const loadAll = useCallback(async () => {
    const [g, s] = await Promise.all([api.graph(), api.graphSources()]);
    if (!g.ok) {
      setError(g.error);
      return;
    }
    setError(null);
    setGraph(g.data);
    setPositions(computeInitialPositions(g.data.nodes, g.data.edges));
    if (!selectedId && g.data.nodes[0]) setSelectedId(g.data.nodes[0].id);
    if (s.ok) setSources(s.data.sources);
  }, [selectedId]);

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const nodes = graph?.nodes ?? [];
  const edges = graph?.edges ?? [];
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
      nodes
        .filter((n) => `${titleOf(n)} ${n.props.org ?? ""} ${n.props.statement ?? ""}`.toLowerCase().includes(q))
        .map((n) => n.id)
    );
  }, [nodes, q]);

  // Adjacency lookup for spotlight hover & inspector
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

  // Spotlight dims unrelated nodes only while actively hovering a node, keeping the full constellation vibrant at rest
  const spotlight = useMemo(() => neighborsOf(hoverId), [hoverId, neighborsOf]);
  const selectedNode = selectedId ? (byId.get(selectedId) ?? null) : null;
  const connectedNodes = useMemo(() => {
    if (!selectedNode) return [];
    const ids = neighborsOf(selectedNode.id);
    ids.delete(selectedNode.id);
    return [...ids].map((id) => byId.get(id)).filter((n): n is GraphNode => Boolean(n));
  }, [selectedNode, neighborsOf, byId]);

  // Pointer drag/pan helpers
  const clientToSvg = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 440, y: 270 };
    const rect = svg.getBoundingClientRect();
    const vbW = 880 / zoom;
    const vbH = 540 / zoom;
    const vbX = 440 - vbW / 2 - pan.x;
    const vbY = 270 - vbH / 2 - pan.y;
    return {
      x: vbX + ((clientX - rect.left) / rect.width) * vbW,
      y: vbY + ((clientY - rect.top) / rect.height) * vbH,
    };
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragNode) {
      const pt = clientToSvg(e.clientX, e.clientY);
      setPositions((prev) => ({ ...prev, [dragNode]: { x: pt.x, y: pt.y } }));
    } else if (panning) {
      const dx = (e.clientX - panning.startX) / zoom;
      const dy = (e.clientY - panning.startY) / zoom;
      setPan({ x: panning.origX + dx, y: panning.origY + dy });
    }
  };

  const handleSvgPointerUp = () => {
    setDragNode(null);
    setPanning(null);
  };

  async function addFact() {
    if (factDraft.trim().length < 3) return;
    setAddingFact(true);
    const r = await api.addFact(factDraft.trim());
    setAddingFact(false);
    if (!r.ok) return setStatusMsg(r.error);
    setFactDraft("");
    setStatusMsg("Verified fact added to your Career Graph — matching refreshed.");
    await loadAll();
  }

  async function saveNodeEdit() {
    if (!selectedNode) return;
    const r = await api.editNode(selectedNode.id, {
      title: editDraft.title.trim() || titleOf(selectedNode),
      org: editDraft.org.trim() || null,
      statement: editDraft.statement.trim(),
    });
    if (!r.ok) return setStatusMsg(r.error);
    setEditing(false);
    setStatusMsg("Saved node changes.");
    await loadAll();
  }

  async function deleteSelected() {
    if (!selectedNode) return;
    const r = await api.removeNode(selectedNode.id);
    if (!r.ok) return setStatusMsg(r.error);
    setSelectedId(null);
    setEditing(false);
    setStatusMsg("Removed fact from Career Graph.");
    await loadAll();
  }

  async function addSource() {
    if (!sourceVal.trim()) return;
    const r = await api.addGraphSource(sourceKind, sourceVal.trim());
    if (!r.ok) return setStatusMsg(r.error);
    setSourceVal("");
    setStatusMsg("Connected source — Nori will extract verified facts.");
    await loadAll();
  }

  const vbW = 880 / zoom;
  const vbH = 540 / zoom;
  const vbX = 440 - vbW / 2 - pan.x;
  const vbY = 270 - vbH / 2 - pan.y;

  const skillCount = nodes.filter((n) => kindOf(n) === "skill").length;
  const factCount = nodes.length - skillCount;

  return (
    <main id="main" className="mx-auto flex w-full max-w-[1360px] flex-col gap-4 px-4 py-5 tablet:px-6 laptop:px-8 laptop:py-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-ink">Career Graph</h1>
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
              showSources ? "border-accent bg-accent-tint text-accent" : "border-line bg-surface text-ink hover:bg-tint"
            }`}
          >
            <NetworkIcon size={14} />
            Sources ({sources.length})
          </button>
        </div>
      </div>

      {/* Quick Add Fact Bar + Filter Bar */}
      <div className="flex flex-col gap-2.5 rounded-[10px] border border-line bg-surface p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[240px] flex-1">
            <input
              type="text"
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
              placeholder="Highlight node or skill..."
              className="h-7 w-full rounded-[6px] border border-line bg-bg pr-2.5 pl-8 text-[12px] text-ink placeholder:text-ink-2/70 focus:border-accent focus:outline-none"
            />
          </div>
        </div>
      </div>

      {statusMsg && (
        <div className="flex items-center justify-between rounded-[8px] border border-line bg-accent-tint px-3 py-2 text-[13px] text-accent">
          <span>{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg(null)} aria-label="Dismiss">
            <XIcon size={14} />
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-[8px] border border-danger/30 bg-danger-tint px-3 py-2 text-[13px] text-danger">{error}</div>
      )}

      {/* Collapsible Connected Sources Panel */}
      {showSources && (
        <section className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-[15px] font-semibold text-ink">Connected graph sources</h2>
              <p className="text-[12px] text-ink-2">GitHub repos and public portfolio sites are read automatically; LinkedIn links are stored for forms.</p>
            </div>
            <button type="button" onClick={() => setShowSources(false)} className="text-ink-2 hover:text-ink">
              <XIcon size={15} />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(["github", "site", "linkedin"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setSourceKind(k)}
                className={`h-7 rounded-[6px] border px-2.5 text-[12px] font-medium ${
                  sourceKind === k ? "border-accent bg-accent-tint text-accent" : "border-line text-ink-2 hover:text-ink"
                }`}
              >
                {k === "github" ? "GitHub" : k === "site" ? "Website" : "LinkedIn"}
              </button>
            ))}
            <input
              type="text"
              value={sourceVal}
              onChange={(e) => setSourceVal(e.target.value)}
              placeholder={sourceKind === "github" ? "username (e.g. elena-vance)" : "https://..."}
              className="h-7 min-w-[200px] flex-1 rounded-[6px] border border-line bg-bg px-2.5 text-[13px] text-ink focus:border-accent focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void addSource()}
              className="h-7 rounded-[6px] bg-accent px-3 text-[12px] font-medium text-on-accent hover:bg-accent-hover"
            >
              Connect
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2 tablet:grid-cols-3">
            {sources.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-2 rounded-[8px] border border-line bg-bg px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-ink">{s.value}</p>
                  <p className="text-[12px] text-ink-2">
                    {s.kind.toUpperCase()} · {s.factsAdded > 0 ? `${s.factsAdded} facts` : s.status}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await api.removeGraphSource(s.id);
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
          <section className="relative flex min-h-[520px] flex-col overflow-hidden rounded-[10px] border border-line bg-surface">
            {/* Floating Graph Controls */}
            <div className="pointer-events-none absolute top-3 right-3 left-3 z-10 flex items-center justify-between gap-2">
              <div className="pointer-events-auto rounded-[7px] border border-line bg-surface/90 px-2.5 py-1 text-[12px] text-ink-2 backdrop-blur-sm">
                Drag nodes to rearrange · Drag background to pan · Click to inspect
              </div>
              <div className="pointer-events-auto flex items-center gap-1 rounded-[7px] border border-line bg-surface/90 p-1 backdrop-blur-sm">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(2.2, +(z + 0.2).toFixed(2)))}
                  title="Zoom in"
                  className="grid size-7 place-items-center rounded-[5px] text-ink-2 hover:bg-tint hover:text-ink"
                >
                  <ZoomInIcon size={14} />
                </button>
                <span className="min-w-[40px] text-center font-mono text-[12px] text-ink-2 tabular-nums">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.55, +(z - 0.2).toFixed(2)))}
                  title="Zoom out"
                  className="grid size-7 place-items-center rounded-[5px] text-ink-2 hover:bg-tint hover:text-ink"
                >
                  <ZoomOutIcon size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                    setPositions(computeInitialPositions(nodes, edges));
                  }}
                  title="Reset layout & zoom"
                  className="grid size-7 place-items-center rounded-[5px] text-ink-2 hover:bg-tint hover:text-ink"
                >
                  <MaximizeIcon size={14} />
                </button>
              </div>
            </div>

            {/* Interactive SVG Graph Canvas */}
            <svg
              ref={svgRef}
              viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
              className={`h-[540px] w-full select-none ${panning ? "cursor-grabbing" : "cursor-grab"}`}
              onWheel={(e) => {
                e.preventDefault();
                const delta = e.deltaY < 0 ? 0.12 : -0.12;
                setZoom((z) => Math.max(0.55, Math.min(2.2, +(z + delta).toFixed(2))));
              }}
              onPointerDown={(e) => {
                if ((e.target as Element).closest("[data-node]")) return;
                setPanning({ startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y });
              }}
              onPointerMove={handleSvgPointerMove}
              onPointerUp={handleSvgPointerUp}
              onPointerLeave={handleSvgPointerUp}
              role="img"
              aria-label="Interactive career graph canvas"
            >
              {/* Subtle dot grid background */}
              <defs>
                <pattern id="norinote-dot-grid" width="24" height="24" patternUnits="userSpaceOnUse">
                  <circle cx="1.5" cy="1.5" r="1" fill="var(--color-line)" opacity="0.65" />
                </pattern>
              </defs>
              <rect x={vbX - 400} y={vbY - 400} width={vbW + 800} height={vbH + 800} fill="url(#norinote-dot-grid)" />

              {/* Curved Edges */}
              <g>
                {visibleEdges.map((edge) => {
                  const a = positions[edge.src];
                  const b = positions[edge.dst];
                  if (!a || !b) return null;
                  const isHoverEdge = hoverId !== null && (edge.src === hoverId || edge.dst === hoverId);
                  const isSelectedEdge = selectedId !== null && (edge.src === selectedId || edge.dst === selectedId);
                  const highlighted = isHoverEdge || (hoverId === null && isSelectedEdge);
                  const mx = (a.x + b.x) / 2;
                  const my = (a.y + b.y) / 2 - 14;
                  return (
                    <path
                      key={edge.id}
                      d={`M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`}
                      fill="none"
                      stroke={highlighted ? "var(--color-accent)" : "var(--color-line-strong)"}
                      strokeWidth={highlighted ? 1.8 : 1.15}
                      opacity={hoverId !== null ? (isHoverEdge ? 0.9 : 0.14) : isSelectedEdge ? 0.85 : 0.42}
                      className="transition-opacity duration-150"
                    />
                  );
                })}
              </g>

              {/* Draggable Interactive Nodes */}
              <g>
                {visibleNodes.map((n) => {
                  const pt = positions[n.id];
                  if (!pt) return null;
                  const meta = KIND_MAP.get(kindOf(n)) ?? KINDS[1]!;
                  const isSelected = selectedId === n.id;
                  const isHover = hoverId === n.id;
                  const isMatch = searchMatches.has(n.id);
                  const dimmed = (hoverId !== null && !spotlight.has(n.id)) || (q && !isMatch);
                  const r = meta.r;
                  const shortLabel = titleOf(n).length > 26 ? `${titleOf(n).slice(0, 24)}…` : titleOf(n);

                  return (
                    <g
                      key={n.id}
                      data-node="true"
                      transform={`translate(${pt.x}, ${pt.y})`}
                      style={{ opacity: dimmed ? 0.22 : 1 }}
                      className="cursor-pointer transition-opacity duration-150"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSelectedId(n.id);
                        setEditing(false);
                        setDragNode(n.id);
                      }}
                      onMouseEnter={() => setHoverId(n.id)}
                      onMouseLeave={() => setHoverId(null)}
                    >
                      {/* Outer selection / search halo */}
                      {(isSelected || isHover || isMatch) && (
                        <circle
                          r={r + 6}
                          fill="none"
                          stroke={meta.color}
                          strokeWidth={isSelected ? 2 : 1.4}
                          strokeDasharray={isMatch && !isSelected ? "3 3" : undefined}
                          opacity={0.7}
                        />
                      )}
                      {/* Main node circle */}
                      <circle
                        r={r}
                        fill="var(--color-surface)"
                        stroke={meta.color}
                        strokeWidth={isSelected ? 2.6 : 1.8}
                      />
                      <circle r={Math.max(4.5, r * 0.38)} fill={meta.color} />

                      {/* Crisp pill label below node */}
                      <text
                        y={r + 14}
                        textAnchor="middle"
                        className="fill-ink text-[12px] font-medium [paint-order:stroke] [stroke:var(--color-surface)] [stroke-width:3.5px]"
                      >
                        {shortLabel}
                      </text>
                      {n.props.org && kindOf(n) !== "skill" && (
                        <text
                          y={r + 26}
                          textAnchor="middle"
                          className="fill-ink-2 text-[9.5px] [paint-order:stroke] [stroke:var(--color-surface)] [stroke-width:3px]"
                        >
                          {n.props.org}
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>
            </svg>
          </section>
        ) : (
          /* List View Alternative */
          <section className="flex flex-col divide-y divide-line overflow-hidden rounded-[10px] border border-line bg-surface">
            {visibleNodes.map((n) => {
              const meta = KIND_MAP.get(kindOf(n)) ?? KINDS[1]!;
              const active = selectedId === n.id;
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(n.id);
                    setEditing(false);
                  }}
                  className={`flex items-start justify-between gap-3 px-4 py-3 text-left transition-colors ${
                    active ? "bg-tint" : "hover:bg-tint/50"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="size-2 rounded-full" style={{ background: meta.color }} />
                      <span className="truncate text-[15px] font-medium text-ink">{titleOf(n)}</span>
                    </div>
                    {n.props.org && <p className="mt-0.5 text-[12px] text-ink-2">{n.props.org} · {formatDates(n)}</p>}
                    {n.props.statement && <p className="mt-1 line-clamp-2 text-[13px] text-ink-2">{n.props.statement}</p>}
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
                        setEditDraft({
                          title: titleOf(selectedNode),
                          org: selectedNode.props.org ?? "",
                          statement: selectedNode.props.statement ?? "",
                        });
                        setEditing((e) => !e);
                      }}
                      className="grid size-7 place-items-center rounded-[6px] text-ink-2 hover:bg-tint hover:text-ink"
                      title="Edit fact"
                    >
                      <EditIcon size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteSelected()}
                      className="grid size-7 place-items-center rounded-[6px] text-ink-2 hover:bg-danger-tint hover:text-danger"
                      title="Delete fact"
                    >
                      <TrashIcon size={14} />
                    </button>
                  </div>
                )}
              </div>

              {editing ? (
                <div className="flex flex-col gap-2.5">
                  <input
                    type="text"
                    value={editDraft.title}
                    onChange={(e) => setEditDraft((d) => ({ ...d, title: e.target.value }))}
                    className="h-8 rounded-[6px] border border-line bg-bg px-2.5 text-[13px] text-ink"
                    placeholder="Title"
                  />
                  <input
                    type="text"
                    value={editDraft.org}
                    onChange={(e) => setEditDraft((d) => ({ ...d, org: e.target.value }))}
                    className="h-8 rounded-[6px] border border-line bg-bg px-2.5 text-[13px] text-ink"
                    placeholder="Organization"
                  />
                  <textarea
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
                      onClick={() => setEditing(false)}
                      className="h-8 rounded-[6px] border border-line px-3 text-[12px] text-ink-2 hover:text-ink"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div>
                    <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-ink">{titleOf(selectedNode)}</h2>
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

                  {selectedNode.props.statement && (
                    <div className="rounded-[8px] border border-line bg-bg p-3 text-[13px] leading-relaxed text-ink">
                      {selectedNode.props.statement}
                    </div>
                  )}

                  {selectedNode.origin && (
                    <div className="flex items-center justify-between text-[12px] text-ink-2">
                      <span>Verified source</span>
                      <span className="font-mono text-ink">
                        {selectedNode.origin.label ?? (selectedNode.origin.kind === "user" ? "Added by you" : selectedNode.origin.kind)}
                      </span>
                    </div>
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
                        setSelectedId(cn.id);
                        setEditing(false);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full border border-line bg-bg px-2.5 py-1 text-[12px] text-ink hover:border-accent"
                    >
                      <span
                        className="size-1.5 rounded-full"
                        style={{ background: (KIND_MAP.get(kindOf(cn)) ?? KINDS[1]!).color }}
                      />
                      {titleOf(cn)}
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
