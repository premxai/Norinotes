"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, useState, forwardRef } from "react";
import type { GraphEdge, GraphNode } from "@/lib/api";
import { MaximizeIcon, SlidersIcon, XIcon, ZoomInIcon, ZoomOutIcon } from "../Icons";

export type GraphKind = "role" | "project" | "metric" | "education" | "certification" | "skill";

export interface KindMeta {
  kind: GraphKind;
  label: string;
  one: string;
  cssVar: string;
  r: number;
}

export const GRAPH_KINDS: KindMeta[] = [
  { kind: "role", label: "Roles", one: "Role", cssVar: "--color-success", r: 10 },
  { kind: "project", label: "Projects", one: "Project", cssVar: "--color-graph-project", r: 8.5 },
  { kind: "metric", label: "Results", one: "Result", cssVar: "--color-graph-result", r: 7.5 },
  { kind: "education", label: "Education", one: "Education", cssVar: "--color-warning", r: 8 },
  { kind: "certification", label: "Certifications", one: "Certification", cssVar: "--color-graph-cert", r: 7.5 },
  { kind: "skill", label: "Skills", one: "Skill", cssVar: "--color-info", r: 6 },
];

export const GRAPH_KIND_MAP = new Map(GRAPH_KINDS.map((k) => [k.kind, k]));
export const kindOfNode = (n: GraphNode): GraphKind =>
  GRAPH_KIND_MAP.has(n.type as GraphKind) ? (n.type as GraphKind) : "project";
export const titleOfNode = (n: GraphNode) => n.type === "metric" ? n.label : n.props.title ?? n.label;

export interface ObsidianGraphHandle {
  flyTo: (nodeId: string) => void;
  fitView: () => void;
}

interface ForceSettings {
  repel: number;        // 1..10
  linkDistance: number; // 55..190
  centerForce: number;  // 0.2..3
  nodeScale: number;    // 0.7..1.6
  showLabels: boolean;
  localOnly: boolean;
}

const DEFAULT_FORCES: ForceSettings = {
  repel: 5.5,
  linkDistance: 105,
  centerForce: 1.0,
  nodeScale: 1.0,
  showLabels: true,
  localOnly: false,
};

interface SimNode {
  id: string;
  kind: GraphKind;
  label: string;
  org: string;
  degree: number;
  baseR: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  fx: number | null;
  fy: number | null;
  opacity: number;
}

interface SimEdge {
  id: string;
  src: string;
  dst: string;
  opacity: number;
}

interface Palette {
  surface: string;
  bg: string;
  line: string;
  lineStrong: string;
  ink: string;
  ink2: string;
  info: string;
  byKind: Record<GraphKind, string>;
}

function readPalette(el: HTMLElement): Palette {
  const cs = getComputedStyle(el);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  return {
    surface: v("--color-surface", "#ffffff"),
    bg: v("--color-bg", "#fafafa"),
    line: v("--color-line", "#e4e4e7"),
    lineStrong: v("--color-line-strong", "#d4d4d8"),
    ink: v("--color-ink", "#09090b"),
    ink2: v("--color-ink-2", "#71717a"),
    info: v("--color-info", "#2563eb"),
    byKind: {
      role: v("--color-success", "#059669"),
      project: v("--color-graph-project", "#6366f1"),
      metric: v("--color-graph-result", "#ec4899"),
      education: v("--color-warning", "#d97706"),
      certification: v("--color-graph-cert", "#8b5cf6"),
      skill: v("--color-info", "#2563eb"),
    },
  };
}

interface Props {
  /** On a long page, leave wheel scrolling and vertical swipes to the document. */
  embedded?: boolean;
  ariaLabel?: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  selectedId: string | null;
  searchQuery: string;
  searchMatches: Set<string>;
  onSelect: (id: string) => void;
}

export const ObsidianGraphCanvas = forwardRef<ObsidianGraphHandle, Props>(function ObsidianGraphCanvas(
  { nodes, edges, selectedId, searchQuery, searchMatches, onSelect, ariaLabel, embedded = false },
  ref
) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [forces, setForces] = useState<ForceSettings>(DEFAULT_FORCES);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);
  const [hoverResult, setHoverResult] = useState<string | null>(null);
  const [cursorStyle, setCursorStyle] = useState<"grab" | "grabbing" | "pointer">("grab");

  // Mutable simulation & camera state (kept in refs for 60fps zero-re-render physics)
  const simNodesRef = useRef<SimNode[]>([]);
  const simEdgesRef = useRef<SimEdge[]>([]);
  const nodeMapRef = useRef<Map<string, SimNode>>(new Map());
  const adjRef = useRef<Map<string, Set<string>>>(new Map());
  const paletteRef = useRef<Palette | null>(null);

  const alphaRef = useRef(1);
  const sizeRef = useRef({ w: 800, h: 560, dpr: 1 });
  const camRef = useRef({ x: 0, y: 0, k: 1 });
  const targetCamRef = useRef<{ x: number; y: number; k: number } | null>(null);

  const hoverIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(selectedId);
  const searchQueryRef = useRef(searchQuery);
  const searchMatchesRef = useRef(searchMatches);
  const forcesRef = useRef(forces);
  const onSelectRef = useRef(onSelect);

  const dragRef = useRef<{
    type: "node" | "pan";
    nodeId?: string;
    startClientX: number;
    startClientY: number;
    origCamX: number;
    origCamY: number;
    moved: boolean;
    lastWx: number;
    lastWy: number;
    vx: number;
    vy: number;
  } | null>(null);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);
  useEffect(() => {
    searchQueryRef.current = searchQuery.trim().toLowerCase();
  }, [searchQuery]);
  useEffect(() => {
    searchMatchesRef.current = searchMatches;
  }, [searchMatches]);
  useEffect(() => {
    forcesRef.current = forces;
    alphaRef.current = Math.max(alphaRef.current, 0.55);
  }, [forces]);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  // Compute filtered graph when localOnly is toggled or nodes/edges update
  const rebuildGraph = useCallback(() => {
    const f = forcesRef.current;
    const sel = selectedIdRef.current;

    // Build full adjacency first
    const fullAdj = new Map<string, Set<string>>();
    for (const n of nodes) fullAdj.set(n.id, new Set());
    for (const e of edges) {
      fullAdj.get(e.src)?.add(e.dst);
      fullAdj.get(e.dst)?.add(e.src);
    }

    let activeNodes = nodes;
    let activeEdges = edges;

    if (f.localOnly && sel && fullAdj.has(sel)) {
      const keep = new Set<string>([sel, ...(fullAdj.get(sel) ?? [])]);
      activeNodes = nodes.filter((n) => keep.has(n.id));
      activeEdges = edges.filter((e) => keep.has(e.src) && keep.has(e.dst));
    }

    const prevMap = nodeMapRef.current;
    const nextMap = new Map<string, SimNode>();
    const nextNodes: SimNode[] = [];

    const golden = Math.PI * (3 - Math.sqrt(5));
    activeNodes.forEach((n, idx) => {
      const kind = kindOfNode(n);
      const meta = GRAPH_KIND_MAP.get(kind) ?? GRAPH_KINDS[1]!;
      const degree = fullAdj.get(n.id)?.size ?? 0;
      const existing = prevMap.get(n.id);

      let x: number;
      let y: number;
      if (existing) {
        x = existing.x;
        y = existing.y;
      } else {
        // Roles start closer to origin; others spiral smoothly outward
        const radius = kind === "role" ? 35 + idx * 14 : 95 + Math.sqrt(idx + 1) * 44;
        const angle = idx * golden;
        x = Math.cos(angle) * radius;
        y = Math.sin(angle) * radius;
      }

      const sn: SimNode = {
        id: n.id,
        kind,
        label: titleOfNode(n),
        org: n.props.org ?? "",
        degree,
        baseR: meta.r + Math.min(7, Math.sqrt(degree) * 2.1),
        x,
        y,
        vx: existing?.vx ?? 0,
        vy: existing?.vy ?? 0,
        fx: existing?.fx ?? null,
        fy: existing?.fy ?? null,
        opacity: existing?.opacity ?? 1,
      };
      nextMap.set(n.id, sn);
      nextNodes.push(sn);
    });

    const nextAdj = new Map<string, Set<string>>();
    for (const n of nextNodes) nextAdj.set(n.id, new Set());
    const nextEdges: SimEdge[] = [];
    for (const e of activeEdges) {
      if (nextMap.has(e.src) && nextMap.has(e.dst)) {
        nextEdges.push({ id: e.id, src: e.src, dst: e.dst, opacity: 0.45 });
        nextAdj.get(e.src)!.add(e.dst);
        nextAdj.get(e.dst)!.add(e.src);
      }
    }

    simNodesRef.current = nextNodes;
    simEdgesRef.current = nextEdges;
    nodeMapRef.current = nextMap;
    adjRef.current = nextAdj;
    alphaRef.current = Math.max(alphaRef.current, prevMap.size === 0 ? 1.0 : 0.65);
  }, [nodes, edges]);

  useEffect(() => {
    rebuildGraph();
  }, [rebuildGraph, forces.localOnly, selectedId]);

  const computeFitCamera = useCallback(() => {
    const list = simNodesRef.current;
    const { w, h } = sizeRef.current;
    if (!list.length || w < 40 || h < 40) return { x: 0, y: 0, k: 1 };
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const n of list) {
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    }
    const pad = 90;
    const spanX = Math.max(120, maxX - minX + pad * 2);
    const spanY = Math.max(120, maxY - minY + pad * 2);
    const k = Math.max(0.42, Math.min(1.45, Math.min(w / spanX, h / spanY)));
    return { x: (minX + maxX) / 2, y: (minY + maxY) / 2, k };
  }, []);

  const fitView = useCallback(() => {
    targetCamRef.current = computeFitCamera();
  }, [computeFitCamera]);

  const flyTo = useCallback((nodeId: string) => {
    const n = nodeMapRef.current.get(nodeId);
    if (!n) return;
    targetCamRef.current = { x: n.x, y: n.y, k: Math.max(1.15, Math.min(1.65, camRef.current.k)) };
  }, []);

  useImperativeHandle(ref, () => ({ flyTo, fitView }), [flyTo, fitView]);

  const zoomBy = useCallback((factor: number) => {
    const base = targetCamRef.current ?? camRef.current;
    const nextK = Math.max(0.32, Math.min(3.2, base.k * factor));
    targetCamRef.current = { x: base.x, y: base.y, k: nextK };
  }, []);

  // Screen <-> World conversion
  const screenToWorld = (sx: number, sy: number) => {
    const { w, h } = sizeRef.current;
    const cam = camRef.current;
    return {
      x: (sx - w / 2) / cam.k + cam.x,
      y: (sy - h / 2) / cam.k + cam.y,
    };
  };

  const hitTest = (sx: number, sy: number): SimNode | null => {
    const pt = screenToWorld(sx, sy);
    const list = simNodesRef.current;
    const scale = forcesRef.current.nodeScale;
    const invK = 1 / camRef.current.k;
    for (let i = list.length - 1; i >= 0; i--) {
      const n = list[i]!;
      const r = n.baseR * scale + Math.max(5, 7 * invK);
      const dx = pt.x - n.x;
      const dy = pt.y - n.y;
      if (dx * dx + dy * dy <= r * r) return n;
    }
    return null;
  };

  // Sync theme palette & observe light/dark mode switches
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const refresh = () => {
      paletteRef.current = readPalette(el);
    };
    refresh();
    const mo = new MutationObserver(refresh);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", refresh);
    return () => {
      mo.disconnect();
      mq.removeEventListener("change", refresh);
    };
  }, []);

  // ResizeObserver for crisp Retina canvas
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(300, Math.floor(rect.width));
      const h = Math.max(460, Math.floor(rect.height));
      sizeRef.current = { w, h, dpr };
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);

  // Non-passive wheel listener for smooth Obsidian zoom-to-cursor
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || embedded) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      targetCamRef.current = null;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const before = screenToWorld(sx, sy);

      const factor = Math.exp(-e.deltaY * 0.0014);
      const cam = camRef.current;
      const nextK = Math.max(0.32, Math.min(3.2, cam.k * factor));
      cam.k = nextK;

      const { w, h } = sizeRef.current;
      cam.x = before.x - (sx - w / 2) / nextK;
      cam.y = before.y - (sy - h / 2) / nextK;
      setZoomPct(Math.round(nextK * 100));
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [embedded]);

  // Main 60fps simulation + render loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let fittedInitial = false;
    let frameCount = 0;

    const stepPhysics = () => {
      const list = simNodesRef.current;
      const edgeList = simEdgesRef.current;
      const map = nodeMapRef.current;
      const f = forcesRef.current;
      const dragging = dragRef.current?.type === "node";
      const alpha = alphaRef.current;

      if (list.length === 0) return;

      if (alpha > 0.006 || dragging) {
        const repelStrength = f.repel * 420;
        const centerPull = f.centerForce * 0.014;
        const springK = 0.048;
        const restLen = f.linkDistance;
        const scale = f.nodeScale;

        // 1. Repulsion + collision between all pairs
        for (let i = 0; i < list.length; i++) {
          const a = list[i]!;
          for (let j = i + 1; j < list.length; j++) {
            const b = list[j]!;
            let dx = b.x - a.x;
            let dy = b.y - a.y;
            let distSq = dx * dx + dy * dy;
            if (distSq < 1) {
              dx = (Math.random() - 0.5) * 2;
              dy = (Math.random() - 0.5) * 2;
              distSq = dx * dx + dy * dy + 1;
            }
            const dist = Math.sqrt(distSq);
            const ux = dx / dist;
            const uy = dy / dist;

            // Coulomb inverse-square repulsion
            const force = Math.min(28, repelStrength / (distSq + 45)) * alpha;
            if (a.fx === null) {
              a.vx -= ux * force;
              a.vy -= uy * force;
            }
            if (b.fx === null) {
              b.vx += ux * force;
              b.vy += uy * force;
            }

            // Soft collision padding so circles & halos never overlap
            const minDist = (a.baseR + b.baseR) * scale * 2.1 + 18;
            if (dist < minDist) {
              const overlap = (minDist - dist) * 0.14;
              if (a.fx === null) {
                a.vx -= ux * overlap;
                a.vy -= uy * overlap;
              }
              if (b.fx === null) {
                b.vx += ux * overlap;
                b.vy += uy * overlap;
              }
            }
          }
        }

        // 2. Hooke's law springs along edges (creates Obsidian's elastic drag feel!)
        for (let i = 0; i < edgeList.length; i++) {
          const e = edgeList[i]!;
          const a = map.get(e.src);
          const b = map.get(e.dst);
          if (!a || !b) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy) || 1;
          const stretch = dist - restLen;
          const strength = stretch * springK * Math.max(0.28, alpha);
          const fx = (dx / dist) * strength;
          const fy = (dy / dist) * strength;

          if (a.fx === null && b.fx === null) {
            a.vx += fx;
            a.vy += fy;
            b.vx -= fx;
            b.vy -= fy;
          } else if (a.fx !== null && b.fx === null) {
            // Dragging A pulls B twice as responsively
            b.vx -= fx * 1.65;
            b.vy -= fy * 1.65;
          } else if (b.fx !== null && a.fx === null) {
            a.vx += fx * 1.65;
            a.vy += fy * 1.65;
          }
        }

        // 3. Gentle center gravity + velocity integration with viscous damping
        for (let i = 0; i < list.length; i++) {
          const n = list[i]!;
          if (n.fx !== null && n.fy !== null) {
            n.x = n.fx;
            n.y = n.fy;
            n.vx = 0;
            n.vy = 0;
            continue;
          }
          n.vx -= n.x * centerPull * alpha;
          n.vy -= n.y * centerPull * alpha;
          n.vx *= 0.83;
          n.vy *= 0.83;
          // Speed clamp
          const spd = Math.hypot(n.vx, n.vy);
          if (spd > 28) {
            n.vx = (n.vx / spd) * 28;
            n.vy = (n.vy / spd) * 28;
          }
          n.x += n.vx;
          n.y += n.vy;
        }

        alphaRef.current = dragging ? Math.max(alpha * 0.99, 0.36) : alpha * 0.991;
      }

      // Auto-fit once initial layout has relaxed (~32 frames)
      frameCount++;
      if (!fittedInitial && list.length > 0 && frameCount === 36) {
        fittedInitial = true;
        targetCamRef.current = computeFitCamera();
      }
    };

    const stepCamera = () => {
      const target = targetCamRef.current;
      if (!target) return;
      const cam = camRef.current;
      const lerp = 0.16;
      cam.x += (target.x - cam.x) * lerp;
      cam.y += (target.y - cam.y) * lerp;
      cam.k += (target.k - cam.k) * lerp;
      if (
        Math.abs(target.x - cam.x) < 0.35 &&
        Math.abs(target.y - cam.y) < 0.35 &&
        Math.abs(target.k - cam.k) < 0.004
      ) {
        cam.x = target.x;
        cam.y = target.y;
        cam.k = target.k;
        targetCamRef.current = null;
      }
      setZoomPct(Math.round(cam.k * 100));
    };

    const draw = () => {
      const { w, h, dpr } = sizeRef.current;
      const cam = camRef.current;
      const pal = paletteRef.current ?? (wrapRef.current ? readPalette(wrapRef.current) : null);
      if (!pal) return;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Clear background
      ctx.fillStyle = pal.surface;
      ctx.fillRect(0, 0, w, h);

      // Subtle infinite dot grid in world space
      const gridSpacing = 28;
      const screenSpacing = gridSpacing * cam.k;
      if (screenSpacing >= 10) {
        const halfW = w / 2;
        const halfH = h / 2;
        const startWorldX = Math.floor((cam.x - halfW / cam.k) / gridSpacing) * gridSpacing;
        const endWorldX = cam.x + halfW / cam.k;
        const startWorldY = Math.floor((cam.y - halfH / cam.k) / gridSpacing) * gridSpacing;
        const endWorldY = cam.y + halfH / cam.k;

        ctx.fillStyle = pal.line;
        ctx.globalAlpha = Math.min(0.65, (screenSpacing - 10) / 18);
        for (let gx = startWorldX; gx <= endWorldX; gx += gridSpacing) {
          const sx = (gx - cam.x) * cam.k + halfW;
          for (let gy = startWorldY; gy <= endWorldY; gy += gridSpacing) {
            const sy = (gy - cam.y) * cam.k + halfH;
            ctx.fillRect(sx - 0.75, sy - 0.75, 1.5, 1.5);
          }
        }
        ctx.globalAlpha = 1;
      }

      // World transform
      ctx.translate(w / 2, h / 2);
      ctx.scale(cam.k, cam.k);
      ctx.translate(-cam.x, -cam.y);

      const list = simNodesRef.current;
      const edgeList = simEdgesRef.current;
      const map = nodeMapRef.current;
      const adj = adjRef.current;

      const hoverId = hoverIdRef.current;
      const selId = selectedIdRef.current;
      const q = searchQueryRef.current;
      const matches = searchMatchesRef.current;
      const f = forcesRef.current;

      const focusId = hoverId;
      const focusNeighbors = focusId ? adj.get(focusId) : null;

      // 1. Draw Edges
      for (let i = 0; i < edgeList.length; i++) {
        const e = edgeList[i]!;
        const a = map.get(e.src);
        const b = map.get(e.dst);
        if (!a || !b) continue;

        const isHoverEdge = focusId !== null && (e.src === focusId || e.dst === focusId);
        const isSelEdge = selId !== null && (e.src === selId || e.dst === selId);
        const isHighlighted = isHoverEdge || (focusId === null && isSelEdge);

        let targetOp = 0.42;
        if (focusId !== null) {
          targetOp = isHoverEdge ? 0.92 : 0.08;
        } else if (q) {
          targetOp = matches.has(e.src) || matches.has(e.dst) ? 0.72 : 0.1;
        } else if (isSelEdge) {
          targetOp = 0.85;
        }
        e.opacity += (targetOp - e.opacity) * 0.2;

        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.strokeStyle = isHighlighted ? pal.info : pal.lineStrong;
        ctx.lineWidth = (isHighlighted ? 1.65 : 1.0) / Math.sqrt(Math.max(0.6, cam.k));
        ctx.globalAlpha = e.opacity;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // 2. Draw Nodes
      const scale = f.nodeScale;
      for (let i = 0; i < list.length; i++) {
        const n = list[i]!;
        const isHover = hoverId === n.id;
        const isSel = selId === n.id;
        const isMatch = matches.has(n.id);
        const isNeighbor = focusId !== null && (n.id === focusId || Boolean(focusNeighbors?.has(n.id)));

        let targetOp = 1;
        if (focusId !== null && !isNeighbor) targetOp = 0.14;
        else if (q && !isMatch) targetOp = 0.16;
        n.opacity += (targetOp - n.opacity) * 0.2;

        const r = n.baseR * scale;
        const color = pal.byKind[n.kind];

        ctx.globalAlpha = n.opacity;

        // Outer soft halo for hover / selected / search match
        if (isSel || isHover || isMatch) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, r + 5.5, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.globalAlpha = n.opacity * (isSel ? 0.18 : 0.14);
          ctx.fill();

          ctx.beginPath();
          ctx.arc(n.x, n.y, r + 4.5, 0, Math.PI * 2);
          ctx.strokeStyle = color;
          ctx.lineWidth = isSel ? 1.8 : 1.25;
          ctx.globalAlpha = n.opacity * 0.85;
          ctx.stroke();
          ctx.globalAlpha = n.opacity;
        }

        // Crisp Obsidian-style filled dot with surface border ring
        ctx.beginPath();
        ctx.arc(n.x, n.y, r + 1.5, 0, Math.PI * 2);
        ctx.fillStyle = pal.surface;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // 3. Draw Labels (Obsidian semantic fade-in by zoom & degree)
      if (f.showLabels) {
        const fontSize = Math.max(9.5, Math.min(13, 11.5 / Math.pow(cam.k, 0.22)));
        ctx.font = `500 ${fontSize}px GeistSans, system-ui, -apple-system, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.lineJoin = "round";

        // In a narrow embed, reserve label space for the selected path before
        // drawing secondary labels. The full dashboard keeps its original layout.
        const priority = (n: SimNode) => n.id === hoverId ? 4 : n.id === selId ? 3 :
          focusNeighbors?.has(n.id) ? 2 : n.kind === "role" ? 1 : 0;
        const labels = embedded ? [...list].sort((a,b) => priority(b) - priority(a)) : list;
        const occupied: { left: number; right: number; y: number }[] = [];
        for (const n of labels) {
          const isHover = hoverId === n.id;
          const isSel = selId === n.id;
          const isMatch = matches.has(n.id);
          const isFocusNeighbor = focusId !== null && Boolean(focusNeighbors?.has(n.id));

          // Semantic zoom threshold: hubs & active nodes stay visible when zoomed out
          let labelFade = 1;
          if (!isHover && !isSel && !isMatch && !isFocusNeighbor) {
            const minZoom = n.kind === "role" ? 0.35 : n.degree >= 3 ? 0.55 : 0.72;
            labelFade = Math.max(0, Math.min(1, (cam.k - minZoom) / 0.28));
          }
          const finalAlpha = n.opacity * labelFade;
          if (finalAlpha < 0.04) continue;

          const r = n.baseR * scale;
          const shortLabel = n.label.length <= 26 ? n.label : n.kind === "metric" ? "Result" : `${n.label.slice(0, 24)}…`;
          const ty = n.y + r + 5;
          if (embedded) {
            const half = ctx.measureText(shortLabel).width / 2 + 3;
            const left = n.x - half, right = n.x + half;
            if (!isHover && occupied.some(box =>
              Math.abs(box.y - ty) < fontSize + 4 && box.left < right && box.right > left
            )) continue;
            occupied.push({ left, right, y: ty });
          }

          ctx.globalAlpha = finalAlpha;
          ctx.strokeStyle = pal.surface;
          ctx.lineWidth = 3.5;
          ctx.strokeText(shortLabel, n.x, ty);

          ctx.fillStyle = isHover || isSel ? pal.ink : pal.ink2;
          ctx.fillText(shortLabel, n.x, ty);
        }
      }

      ctx.restore();
    };

    const tick = () => {
      stepPhysics();
      stepCamera();
      draw();
      raf = requestAnimationFrame(tick);
    };

    if (!embedded) {
      raf = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(raf);
    }
    const visibility = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(raf);
      if (entry?.isIntersecting) raf = requestAnimationFrame(tick);
    }, { rootMargin: "160px" });
    visibility.observe(canvas);
    return () => {
      visibility.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [computeFitCamera, embedded]);

  // Pointer event handlers
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    targetCamRef.current = null;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const hit = hitTest(sx, sy);

    canvas.setPointerCapture(e.pointerId);

    if (hit) {
      const wpt = screenToWorld(sx, sy);
      hit.fx = wpt.x;
      hit.fy = wpt.y;
      alphaRef.current = Math.max(alphaRef.current, 0.55);
      dragRef.current = {
        type: "node",
        nodeId: hit.id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origCamX: camRef.current.x,
        origCamY: camRef.current.y,
        moved: false,
        lastWx: wpt.x,
        lastWy: wpt.y,
        vx: 0,
        vy: 0,
      };
      setCursorStyle("grabbing");
    } else {
      dragRef.current = {
        type: "pan",
        startClientX: e.clientX,
        startClientY: e.clientY,
        origCamX: camRef.current.x,
        origCamY: camRef.current.y,
        moved: false,
        lastWx: 0,
        lastWy: 0,
        vx: 0,
        vy: 0,
      };
      setCursorStyle("grabbing");
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const drag = dragRef.current;

    if (drag) {
      const dist = Math.hypot(e.clientX - drag.startClientX, e.clientY - drag.startClientY);
      if (dist > 4) drag.moved = true;

      if (drag.type === "node" && drag.nodeId) {
        const node = nodeMapRef.current.get(drag.nodeId);
        if (node) {
          const wpt = screenToWorld(sx, sy);
          drag.vx = (wpt.x - drag.lastWx) * 0.45;
          drag.vy = (wpt.y - drag.lastWy) * 0.45;
          drag.lastWx = wpt.x;
          drag.lastWy = wpt.y;
          node.fx = wpt.x;
          node.fy = wpt.y;
          alphaRef.current = Math.max(alphaRef.current, 0.42);
        }
      } else if (drag.type === "pan") {
        const cam = camRef.current;
        cam.x = drag.origCamX - (e.clientX - drag.startClientX) / cam.k;
        cam.y = drag.origCamY - (e.clientY - drag.startClientY) / cam.k;
      }
      return;
    }

    const hit = hitTest(sx, sy);
    const nextHover = hit?.id ?? null;
    if (hoverIdRef.current !== nextHover) {
      hoverIdRef.current = nextHover;
      setHoverResult(hit?.kind === "metric" ? hit.label : null);
      setCursorStyle(nextHover ? "pointer" : "grab");
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const drag = dragRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    if (drag) {
      if (drag.type === "node" && drag.nodeId) {
        const node = nodeMapRef.current.get(drag.nodeId);
        if (node) {
          // Release pin with gentle momentum so graph settles organically like Obsidian
          node.fx = null;
          node.fy = null;
          node.vx = Math.max(-12, Math.min(12, drag.vx));
          node.vy = Math.max(-12, Math.min(12, drag.vy));
        }
        if (e.type !== "pointercancel") onSelectRef.current(drag.nodeId);
      }
      dragRef.current = null;
    }
    setCursorStyle(hoverIdRef.current ? "pointer" : "grab");
  };

  const onPointerLeave = () => {
    setHoverResult(null);
    if (!dragRef.current) {
      hoverIdRef.current = null;
      setCursorStyle("grab");
    }
  };

  return (
    <section
      ref={wrapRef}
      className="relative h-[560px] overflow-hidden rounded-[10px] border border-line bg-surface laptop:h-[600px]"
    >
      {/* Top Floating Controls */}
      <div className="pointer-events-none absolute top-3 right-3 left-3 z-10 flex items-start justify-between gap-2">
        <div className="pointer-events-auto flex items-center gap-2 rounded-[7px] border border-line bg-surface/90 px-2.5 py-1 text-[12px] text-ink-2 backdrop-blur-sm">
          <span>{embedded ? "Tap or drag a dot" : "Drag nodes · Scroll to zoom · Drag canvas to pan"}</span>
          {forces.localOnly && (
            <span className="rounded bg-info-tint px-1.5 py-0.5 text-[11px] font-medium text-info">
              Local 1-hop
            </span>
          )}
        </div>

        <div className="pointer-events-auto flex items-center gap-1 rounded-[7px] border border-line bg-surface/90 p-1 backdrop-blur-sm">
          <button
            type="button"
            onClick={() => zoomBy(1.25)}
            title="Zoom in"
            className="grid size-7 place-items-center rounded-[5px] text-ink-2 hover:bg-tint hover:text-ink"
          >
            <ZoomInIcon size={14} />
          </button>
          <span className="min-w-[40px] text-center font-mono text-[12px] text-ink-2 tabular-nums">
            {zoomPct}%
          </span>
          <button
            type="button"
            onClick={() => zoomBy(0.8)}
            title="Zoom out"
            className="grid size-7 place-items-center rounded-[5px] text-ink-2 hover:bg-tint hover:text-ink"
          >
            <ZoomOutIcon size={14} />
          </button>
          <button
            type="button"
            onClick={fitView}
            title="Fit graph to view"
            className="grid size-7 place-items-center rounded-[5px] text-ink-2 hover:bg-tint hover:text-ink"
          >
            <MaximizeIcon size={14} />
          </button>
          {!embedded && <>
          <span className="mx-0.5 h-4 w-px bg-line" aria-hidden="true" />
          <button
            type="button"
            onClick={() => setSettingsOpen((o) => !o)}
            title="Graph physics & display settings"
            aria-expanded={settingsOpen}
            className={`grid size-7 place-items-center rounded-[5px] transition-colors ${
              settingsOpen ? "bg-info-tint text-info" : "text-ink-2 hover:bg-tint hover:text-ink"
            }`}
          >
            <SlidersIcon size={14} />
          </button>
          </>}
        </div>
      </div>

      {/* Obsidian-Style Forces & Display Popover */}
      {settingsOpen && (
        <div className="absolute top-14 right-3 z-20 flex w-[240px] flex-col gap-3 rounded-[10px] border border-line bg-surface/95 p-3.5 shadow-e2 backdrop-blur-md">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold tracking-[-0.01em] text-ink">Graph Settings</span>
            <button
              type="button"
              onClick={() => setSettingsOpen(false)}
              className="grid size-6 place-items-center rounded-[5px] text-ink-2 hover:bg-tint hover:text-ink"
              aria-label="Close graph settings"
            >
              <XIcon size={13} />
            </button>
          </div>

          <div className="flex flex-col gap-2.5 border-t border-line pt-2.5 text-[12px]">
            <label className="flex items-center justify-between gap-2 text-ink">
              <span>Show labels</span>
              <input
                type="checkbox"
                checked={forces.showLabels}
                onChange={(e) => setForces((f) => ({ ...f, showLabels: e.target.checked }))}
                className="size-3.5 accent-info"
              />
            </label>
            <label className="flex items-center justify-between gap-2 text-ink">
              <span>Local graph (1-hop)</span>
              <input
                type="checkbox"
                checked={forces.localOnly}
                onChange={(e) => setForces((f) => ({ ...f, localOnly: e.target.checked }))}
                className="size-3.5 accent-info"
              />
            </label>
          </div>

          <div className="flex flex-col gap-2.5 border-t border-line pt-2.5 text-[12px]">
            <label className="flex flex-col gap-1">
              <span className="flex justify-between text-ink-2">
                <span>Repel force</span>
                <span className="font-mono text-ink">{forces.repel.toFixed(1)}</span>
              </span>
              <input
                type="range"
                min={1.5}
                max={10}
                step={0.5}
                value={forces.repel}
                onChange={(e) => setForces((f) => ({ ...f, repel: Number(e.target.value) }))}
                className="h-1.5 w-full accent-info"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="flex justify-between text-ink-2">
                <span>Link distance</span>
                <span className="font-mono text-ink">{forces.linkDistance}px</span>
              </span>
              <input
                type="range"
                min={55}
                max={190}
                step={5}
                value={forces.linkDistance}
                onChange={(e) => setForces((f) => ({ ...f, linkDistance: Number(e.target.value) }))}
                className="h-1.5 w-full accent-info"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="flex justify-between text-ink-2">
                <span>Center force</span>
                <span className="font-mono text-ink">{forces.centerForce.toFixed(1)}</span>
              </span>
              <input
                type="range"
                min={0.2}
                max={3.0}
                step={0.2}
                value={forces.centerForce}
                onChange={(e) => setForces((f) => ({ ...f, centerForce: Number(e.target.value) }))}
                className="h-1.5 w-full accent-info"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="flex justify-between text-ink-2">
                <span>Node size</span>
                <span className="font-mono text-ink">{Math.round(forces.nodeScale * 100)}%</span>
              </span>
              <input
                type="range"
                min={0.7}
                max={1.6}
                step={0.1}
                value={forces.nodeScale}
                onChange={(e) => setForces((f) => ({ ...f, nodeScale: Number(e.target.value) }))}
                className="h-1.5 w-full accent-info"
              />
            </label>
          </div>

          <button
            type="button"
            onClick={() => {
              setForces(DEFAULT_FORCES);
              alphaRef.current = 1.0;
              setTimeout(fitView, 180);
            }}
            className="h-7 rounded-[6px] border border-line bg-bg text-[12px] font-medium text-ink-2 hover:bg-tint hover:text-ink"
          >
            Reset forces
          </button>
        </div>
      )}

      {/* 60fps Retina Force-Directed Canvas */}
      {hoverResult && (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 z-10 rounded-row border border-line bg-surface p-3 text-sm wrap-anywhere text-ink">
          {hoverResult}
        </div>
      )}
      <canvas
        ref={canvasRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={onPointerLeave}
        className="absolute inset-0 block h-full w-full touch-none select-none"
        style={{ cursor: cursorStyle, touchAction: embedded ? "pan-y pinch-zoom" : undefined }}
        role="img"
        aria-label={ariaLabel ?? "Interactive Obsidian-style force-directed career graph"}
      />
    </section>
  );
});
