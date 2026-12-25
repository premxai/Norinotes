"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, useState, forwardRef } from "react";
import type { GraphEdge, GraphNode } from "@/lib/api";
import { MaximizeIcon, ZoomInIcon, ZoomOutIcon } from "../Icons";

export type GraphKind = "role" | "project" | "metric" | "education" | "certification" | "skill";

export interface KindMeta {
  kind: GraphKind;
  label: string;
  one: string;
  cssVar: string;
  r: number;
}

export const GRAPH_KINDS: KindMeta[] = [
  { kind: "role", label: "Work", one: "Job", cssVar: "--color-graph-role", r: 10 },
  { kind: "project", label: "Projects", one: "Project", cssVar: "--color-graph-project", r: 8.5 },
  { kind: "metric", label: "Results", one: "Result", cssVar: "--color-graph-result", r: 7.5 },
  { kind: "education", label: "Education", one: "Education", cssVar: "--color-graph-education", r: 8 },
  { kind: "certification", label: "Certificates", one: "Certificate", cssVar: "--color-graph-cert", r: 7.5 },
  { kind: "skill", label: "Skills", one: "Skill", cssVar: "--color-graph-skill", r: 6 },
];

export const GRAPH_KIND_MAP = new Map(GRAPH_KINDS.map((k) => [k.kind, k]));
export const kindOfNode = (n: GraphNode): GraphKind =>
  GRAPH_KIND_MAP.has(n.type as GraphKind) ? (n.type as GraphKind) : "project";
export const titleOfNode = (n: GraphNode) => n.type === "metric" ? n.label : n.props.title ?? n.label;

export interface GraphHandle {
  flyTo: (nodeId: string) => void;
  fitView: () => void;
}

/** How the dots settle: how hard they push apart, how long a line likes to be, and the pull to the middle. */
const FORCES = { repel: 5.5, linkDistance: 105, centerForce: 1 };
/** Frames to keep drawing after the last change; then the loop rests until something moves again. */
const AWAKE = 45;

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
      role: v("--color-graph-role", "#059669"),
      project: v("--color-graph-project", "#6366f1"),
      metric: v("--color-graph-result", "#ec4899"),
      education: v("--color-graph-education", "#d97706"),
      certification: v("--color-graph-cert", "#8b5cf6"),
      skill: v("--color-graph-skill", "#2563eb"),
    },
  };
}

interface Props {
  /** On a long page, leave wheel scrolling and vertical swipes to the document. */
  embedded?: boolean;
  /** Only the chosen dot and what it is joined to. */
  only?: boolean;
  /** A press on the empty part. */
  onClear?: () => void;
  className?: string;
  ariaLabel?: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  selectedId: string | null;
  searchQuery: string;
  searchMatches: Set<string>;
  onSelect: (id: string) => void;
}

export const GraphCanvas = forwardRef<GraphHandle, Props>(function GraphCanvas(
  { nodes, edges, selectedId, searchQuery, searchMatches, onSelect, onClear, ariaLabel, embedded = false, only = false, className = "h-[560px] laptop:h-[600px]" },
  ref
) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [hoverResult, setHoverResult] = useState<string | null>(null);
  const [cursorStyle, setCursorStyle] = useState<"grab" | "grabbing" | "pointer">("grab");

  // Mutable simulation & camera state (kept in refs for 60fps zero-re-render physics)
  const simNodesRef = useRef<SimNode[]>([]);
  const simEdgesRef = useRef<SimEdge[]>([]);
  const nodeMapRef = useRef<Map<string, SimNode>>(new Map());
  const adjRef = useRef<Map<string, Set<string>>>(new Map());
  const paletteRef = useRef<Palette | null>(null);

  const alphaRef = useRef(1);
  const awakeRef = useRef(AWAKE);
  const fontRef = useRef("system-ui, sans-serif");
  const sizeRef = useRef({ w: 800, h: 560, dpr: 1 });
  const camRef = useRef({ x: 0, y: 0, k: 1 });
  const targetCamRef = useRef<{ x: number; y: number; k: number } | null>(null);

  const hoverIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(selectedId);
  const searchQueryRef = useRef(searchQuery);
  const searchMatchesRef = useRef(searchMatches);
  const onlyRef = useRef(only);
  const onSelectRef = useRef(onSelect);
  const onClearRef = useRef(onClear);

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
    awakeRef.current = AWAKE;
  }, [selectedId]);
  useEffect(() => {
    searchQueryRef.current = searchQuery.trim().toLowerCase();
    awakeRef.current = AWAKE;
  }, [searchQuery]);
  useEffect(() => {
    searchMatchesRef.current = searchMatches;
    awakeRef.current = AWAKE;
  }, [searchMatches]);
  useEffect(() => {
    onSelectRef.current = onSelect;
    onClearRef.current = onClear;
  }, [onSelect, onClear]);

  // Works the graph out again when `only` or the nodes and edges change
  const rebuildGraph = useCallback(() => {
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

    if (onlyRef.current && sel && fullAdj.has(sel)) {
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

  // Choosing another dot only changes the picture when nothing but its neighbours shows.
  const around = only ? selectedId : null;
  useEffect(() => {
    onlyRef.current = only;
    rebuildGraph();
    awakeRef.current = AWAKE;
  }, [rebuildGraph, only, around]);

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
    awakeRef.current = AWAKE;
    targetCamRef.current = computeFitCamera();
  }, [computeFitCamera]);

  const flyTo = useCallback((nodeId: string) => {
    const n = nodeMapRef.current.get(nodeId);
    if (!n) return;
    awakeRef.current = AWAKE;
    targetCamRef.current = { x: n.x, y: n.y, k: Math.max(1.15, Math.min(1.65, camRef.current.k)) };
  }, []);

  useImperativeHandle(ref, () => ({ flyTo, fitView }), [flyTo, fitView]);

  const zoomBy = useCallback((factor: number) => {
    awakeRef.current = AWAKE;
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
    const invK = 1 / camRef.current.k;
    for (let i = list.length - 1; i >= 0; i--) {
      const n = list[i]!;
      const r = n.baseR + Math.max(5, 7 * invK);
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
      fontRef.current = getComputedStyle(el).fontFamily;
      awakeRef.current = AWAKE;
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
      const w = Math.max(240, Math.floor(rect.width));
      const h = Math.max(200, Math.floor(rect.height));
      const before = sizeRef.current;
      sizeRef.current = { w, h, dpr };
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      awakeRef.current = AWAKE;
      if (Math.abs(before.w - w) > 40 || Math.abs(before.h - h) > 40) targetCamRef.current = computeFitCamera();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [computeFitCamera]);

  // The wheel zooms at the pointer. While the page itself can scroll it keeps scrolling the page; a pinch still zooms.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || embedded) return;
    const onWheel = (e: WheelEvent) => {
      const page = document.documentElement;
      if (!e.ctrlKey && page.scrollHeight > page.clientHeight + 8) return;
      e.preventDefault();
      awakeRef.current = AWAKE;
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
      const f = FORCES;
      const dragging = dragRef.current?.type === "node";
      const alpha = alphaRef.current;

      if (list.length === 0) return;

      if (alpha > 0.006 || dragging) {
        const repelStrength = f.repel * 420;
        const centerPull = f.centerForce * 0.014;
        const springK = 0.048;
        const restLen = f.linkDistance;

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
            const minDist = (a.baseR + b.baseR) * 2.1 + 18;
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

        // 2. Hooke's law springs along edges (neighbours follow a dragged dot)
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

        const r = n.baseR;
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

        // A filled dot with surface border ring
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

      // 3. Names: more of them as you zoom in, and never two on top of each other
      {
        // Never under 11 px on the screen, however far out the picture is; names without room are left out below.
        const fontSize = Math.max(11 / cam.k, Math.min(13, 11.5 / Math.pow(cam.k, 0.22)));
        ctx.font = `500 ${fontSize}px ${fontRef.current}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.lineJoin = "round";

        // The dot under the pointer, the chosen one and their neighbours get their names first.
        const priority = (n: SimNode) => n.id === hoverId ? 4 : n.id === selId ? 3 :
          focusNeighbors?.has(n.id) ? 2 : n.kind === "role" ? 1 : 0;
        const labels = [...list].sort((a, b) => priority(b) - priority(a) || b.degree - a.degree);
        const taken: { id: string; left: number; right: number; top: number; bottom: number }[] = list.map((n) => ({ id: n.id, left: n.x - n.baseR, right: n.x + n.baseR, top: n.y - n.baseR, bottom: n.y + n.baseR }));
        for (const n of labels) {
          const isHover = hoverId === n.id;
          const isSel = selId === n.id;
          const isMatch = matches.has(n.id);
          const isFocusNeighbor = focusId !== null && Boolean(focusNeighbors?.has(n.id));

          // Semantic zoom threshold: hubs & active nodes stay visible when zoomed out
          let labelFade = 1;
          if (!isHover && !isSel && !isMatch && !isFocusNeighbor) {
            const minZoom = n.kind === "role" ? 0.1 : n.degree >= 3 ? 0.15 : 0.25;
            labelFade = Math.max(0, Math.min(1, (cam.k - minZoom) / 0.28));
          }
          const finalAlpha = n.opacity * labelFade;
          if (finalAlpha < 0.04) continue;

          const r = n.baseR;
          const shortLabel = n.label.length <= 26 ? n.label : `${n.label.slice(0, 24).trim()}…`;
          // Under the dot, else over it, else (with no room) not at all until it is chosen or pointed at.
          const half = ctx.measureText(shortLabel).width / 2 + 3;
          const free = (top: number) => !taken.some((box) => box.id !== n.id && box.left < n.x + half && box.right > n.x - half && box.top < top + fontSize + 2 && box.bottom > top);
          const below = n.y + r + 5;
          const above = n.y - r - 6 - fontSize;
          const ty = free(below) || isHover || isSel ? below : free(above) ? above : null;
          if (ty === null) continue;
          taken.push({ id: "", left: n.x - half, right: n.x + half, top: ty, bottom: ty + fontSize + 2 });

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

    // With reduced motion the dots take their places at once.
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      for (let i = 0; i < 400; i++) stepPhysics();
      camRef.current = computeFitCamera();
      targetCamRef.current = null;
      fittedInitial = true;
      alphaRef.current = 0;
    }
    const tick = () => {
      if (alphaRef.current > 0.006 || dragRef.current || targetCamRef.current) awakeRef.current = AWAKE;
      if (awakeRef.current > 0) {
        awakeRef.current--;
        stepPhysics();
        stepCamera();
        draw();
      }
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
    awakeRef.current = AWAKE;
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
      awakeRef.current = AWAKE;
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
          // Release pin with gentle momentum so graph settles softly
          node.fx = null;
          node.fy = null;
          node.vx = Math.max(-12, Math.min(12, drag.vx));
          node.vy = Math.max(-12, Math.min(12, drag.vy));
        }
        if (e.type !== "pointercancel" && !drag.moved) onSelectRef.current(drag.nodeId);
      } else if (e.type === "pointerup" && !drag.moved) onClearRef.current?.();
      dragRef.current = null;
    }
    setCursorStyle(hoverIdRef.current ? "pointer" : "grab");
  };

  const onPointerLeave = () => {
    setHoverResult(null);
    awakeRef.current = AWAKE;
    if (!dragRef.current) {
      hoverIdRef.current = null;
      setCursorStyle("grab");
    }
  };

  return (
    <section
      ref={wrapRef}
      className={`relative overflow-hidden rounded-card border border-line bg-surface ${className}`}
    >
      <div className="absolute right-2 bottom-2 z-10 flex rounded-row border border-line bg-surface">
        {(
          [
            ["Zoom in", ZoomInIcon, () => zoomBy(1.25)],
            ["Zoom out", ZoomOutIcon, () => zoomBy(0.8)],
            ["Show all of it", MaximizeIcon, fitView],
          ] as const
        ).map(([label, Icon, run]) => (
          <button key={label} type="button" onClick={run} aria-label={label} title={label} className="grid size-11 place-items-center rounded-row text-ink-2 hover:bg-tint hover:text-ink">
            <Icon size={18} />
          </button>
        ))}
      </div>

      {hoverResult && (
        <div className="pointer-events-none absolute inset-x-3 top-3 z-10 rounded-row border border-line bg-surface p-3 text-sm wrap-anywhere text-ink">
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
        aria-label={ariaLabel ?? "Your Career Graph as dots and lines. The list shows the same things in words."}
      />
    </section>
  );
});
