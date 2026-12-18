"use client";

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import s from "./InteractiveNori.module.css";

/**
 * Nori as a character you can play with. It shows whatever it is doing (`pose`, its work in the current scene); when
 * you hover it looks at your pointer, when you tap it reacts and says a line that fits the scene (`line`), and then it
 * goes straight back to its work. It can also be picked up and dragged (with a mouse at once; on a touch screen after
 * a short press and hold, so a swipe still scrolls the page). Let go and it lands, hops back to its seat and carries on;
 * shake it hard and it is dizzy for a moment. Dragging only moves this element (a CSS transform set directly, no
 * React state per move), so the film and its 3D laptop never redraw for it. Rows and timings come from
 * nori-pet/assets/nori.json.
 */
const ROWS = {
  idle: [6, 1260], blink: [6, 1670], wave: [6, 860], hop: [6, 940], nod: [5, 820], bow: [5, 1220],
  search: [6, 1720], read: [6, 1820], scribble: [6, 780], papers: [6, 1580], laptop: [6, 800],
  "check-mail": [4, 1220], dash: [8, 720], celebrate: [8, 1170], sleep: [4, 2280], wake: [6, 1580],
  petted: [4, 720], heart: [4, 1260], dizzy: [6, 920], look: [4, 0], walk: [8, 880], "walk-left": [8, 880], dangle: [4, 560], land: [4, 530],
} as const;
export type NoriPose = keyof typeof ROWS;

/** Poses where Nori is free to watch your pointer rather than busy with something. */
const AT_EASE = new Set<NoriPose>(["idle", "blink", "wave"]);
const TAPS: NoriPose[] = ["petted", "heart", "hop"];

/**
 * A reaction plays once (or loops for `ms`); `then` queues the next one, `say` opens the bubble as it starts, and `move`
 * glides Nori to an offset from its seat over the reaction's time (0, 0 is home).
 */
type Move = { x: number; y: number; ease: string };
type Reaction = { pose: NoriPose; line: string; id: number; say?: string; ms?: number; move?: Move; then?: Omit<Reaction, "id">[] };
type Drag = {
  id: number; x0: number; y0: number; bx: number; by: number; x: number; y: number;
  active: boolean; touch: boolean; timer: number; lastX: number; lastVX: number; flips: number;
};
/** Rows that repeat while a timed reaction lasts. */
const LOOPS = new Set<NoriPose>(["walk", "walk-left", "dangle", "heart"]);

export function InteractiveNori({
  pose,
  line,
  greet,
  className,
  style,
}: {
  pose: NoriPose;
  /** What Nori says when tapped now. */
  line: string;
  /** Said once, a moment after Nori first appears, so people know it can be tapped. */
  greet?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const el = useRef<HTMLButtonElement>(null);
  const [reaction, setReaction] = useState<Reaction | null>(null);
  const [bubble, setBubble] = useState<{ text: string; id: number; ms?: number } | null>(null);
  const [look, setLook] = useState<number | null>(null);
  const [align, setAlign] = useState<"center" | "start" | "end">("center");
  const taps = useRef<number[]>([]);
  const tapIndex = useRef(0);
  const ids = useRef(0);
  const drag = useRef<Drag | null>(null);
  const [held, setHeld] = useState(false);
  const ignoreClickUntil = useRef(0);

  // A reaction plays once, then the next queued one, then Nori goes back to its work.
  useEffect(() => {
    if (!reaction) return;
    const say = reaction.say;
    const bubbleTimer = say ? window.setTimeout(() => setBubble({ text: say, id: reaction.id }), 0) : undefined;
    const [, rowMs] = ROWS[reaction.pose];
    const ms = reaction.ms ?? (reaction.pose === "heart" ? rowMs * 1.5 : rowMs + 60);
    if (reaction.move && el.current) {
      const { x, y, ease } = reaction.move;
      el.current.style.transition = `transform ${ms}ms ${ease}`;
      el.current.style.transform = x || y ? `translate(${x}px, ${y}px)` : "";
    }
    const t = window.setTimeout(
      () => {
        const [next, ...rest] = reaction.then ?? [];
        setReaction(next ? { ...next, id: ++ids.current, then: rest } : null);
      },
      ms,
    );
    return () => { clearTimeout(t); clearTimeout(bubbleTimer); };
  }, [reaction]);

  // While Nori is held on a touch screen, the finger moves Nori instead of scrolling the page.
  useEffect(() => {
    const node = el.current;
    if (!node) return;
    const hold = (e: TouchEvent) => {
      if (drag.current?.active) e.preventDefault();
    };
    node.addEventListener("touchmove", hold, { passive: false });
    return () => node.removeEventListener("touchmove", hold);
  }, []);

  useEffect(() => {
    if (!bubble) return;
    const t = window.setTimeout(() => setBubble(null), bubble.ms ?? Math.max(2800, bubble.text.length * 55));
    return () => clearTimeout(t);
  }, [bubble]);

  // Keep the speech bubble on screen when Nori sits near an edge.
  useEffect(() => {
    if (!bubble || !el.current) return;
    const r = el.current.getBoundingClientRect();
    const mid = r.left + r.width / 2;
    setAlign(mid < 130 ? "start" : mid > window.innerWidth - 130 ? "end" : "center");
  }, [bubble]);

  const greeted = useRef(false);
  useEffect(() => {
    if (!greet || greeted.current) return;
    const t = window.setTimeout(() => {
      greeted.current = true;
      setBubble({ text: greet, id: ++ids.current, ms: 5200 });
    }, 1400);
    return () => clearTimeout(t);
  }, [greet]);

  // At ease, Nori turns toward a pointer that comes near.
  const free = AT_EASE.has(pose) && !reaction && !held;
  useEffect(() => {
    if (!free) return;
    let raf = 0;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const box = el.current?.getBoundingClientRect();
        if (!box || box.width === 0) return;
        const dx = e.clientX - (box.left + box.width / 2);
        const dy = e.clientY - (box.top + box.height / 2);
        if (Math.hypot(dx, dy) > Math.max(220, box.width * 2.2)) return setLook(null);
        // Frames: left, right, up, down.
        setLook(Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 0 : 1) : dy < 0 ? 2 : 3);
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(raf);
      setLook(null);
    };
  }, [free]);

  function lift() {
    const d = drag.current;
    if (!d || d.active || !el.current) return;
    d.active = true;
    try {
      el.current.setPointerCapture(d.id);
    } catch {
      // The pointer may already be gone.
    }
    // If Nori was on its way home, pick it up from where it is now.
    const m = new DOMMatrixReadOnly(getComputedStyle(el.current).transform);
    d.bx = m.m41;
    d.by = m.m42;
    d.x = d.bx;
    d.y = d.by;
    el.current.style.transition = "none";
    el.current.style.transform = `translate(${d.bx}px, ${d.by}px)`;
    setHeld(true);
    setBubble(null);
    setReaction(null);
    if (d.touch) navigator.vibrate?.(8);
  }

  function onPointerDown(e: ReactPointerEvent) {
    if (e.button !== 0) return;
    const touch = e.pointerType !== "mouse";
    drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, bx: 0, by: 0, x: 0, y: 0, active: false, touch, timer: 0, lastX: e.clientX, lastVX: 0, flips: 0 };
    // Keep receiving this pointer's moves even if it leaves Nori quickly.
    try {
      el.current?.setPointerCapture(e.pointerId);
    } catch {
      // Not every pointer can be captured.
    }
    if (touch) drag.current.timer = window.setTimeout(lift, 380);
  }

  function onPointerMove(e: ReactPointerEvent) {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (!d.active) {
      // A touch that moves before the hold completes is a scroll, not a pick-up.
      if (d.touch) {
        if (Math.hypot(dx, dy) > 8) {
          clearTimeout(d.timer);
          drag.current = null;
        }
        return;
      }
      if (Math.hypot(dx, dy) < 5) return;
      lift();
    }
    const vx = e.clientX - d.lastX;
    if (Math.abs(vx) > 10 && Math.sign(vx) !== Math.sign(d.lastVX)) d.flips++;
    if (vx) d.lastVX = vx;
    d.lastX = e.clientX;
    const tilt = Math.max(-16, Math.min(16, vx * 0.8));
    d.x = d.bx + dx;
    d.y = d.by + dy;
    el.current!.style.transform = `translate(${d.x}px, ${d.y}px) rotate(${tilt}deg)`;
  }

  function onPointerEnd(e: ReactPointerEvent) {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    drag.current = null;
    clearTimeout(d.timer);
    if (!d.active) return;
    ignoreClickUntil.current = performance.now() + 350;
    setHeld(false);
    if (el.current) el.current.style.transform = `translate(${d.x}px, ${d.y}px)`;
    const dizzy = d.flips >= 6;
    const say = dizzy ? "Whoa… the room is spinning." : pose === "sleep" ? "Hey, I was sleeping… back to bed." : "Whee! Okay, back to work.";
    taps.current = [];
    // Back to its seat the way a small creature would: drop to the desk, land, then walk home at its own pace.
    const size = el.current?.offsetWidth || 80;
    const steps: Omit<Reaction, "id">[] = [];
    if (d.y < -size * 0.08) {
      const fall = Math.min(650, 220 + Math.sqrt(-d.y) * 16);
      steps.push({ pose: "dangle", line: say, ms: fall, move: { x: d.x, y: 0, ease: "cubic-bezier(0.5, 0, 0.9, 0.5)" } });
    } else if (d.y > size * 0.08) {
      steps.push({ pose: "hop", line: say, ms: 520, move: { x: d.x, y: 0, ease: "cubic-bezier(0.2, 0.9, 0.4, 1)" } });
    }
    steps.push({ pose: "land", line: say });
    if (Math.abs(d.x) > 4) {
      // About two of its own widths a second.
      const walk = Math.max(700, Math.min(4200, (Math.abs(d.x) / (size * 2)) * 1000));
      steps.push({ pose: d.x > 0 ? "walk-left" : "walk", line: say, ms: walk, move: { x: 0, y: 0, ease: "linear" } });
    }
    steps.push(dizzy ? { pose: "dizzy", line: say, say } : { pose: "nod", line: say, say });
    const [first, ...rest] = steps;
    setReaction({ ...first!, id: ++ids.current, then: rest });
  }

  function tap() {
    if (performance.now() < ignoreClickUntil.current) return;
    const now = performance.now();
    taps.current = [...taps.current.filter((t) => now - t < 2000), now];
    let next: NoriPose;
    let say = line;
    if (taps.current.length >= 5) {
      next = "dizzy";
      say = "Whoa… the room is spinning.";
      taps.current = [];
    } else if (pose === "sleep") {
      next = "wake";
    } else {
      next = TAPS[tapIndex.current++ % TAPS.length]!;
    }
    const id = ++ids.current;
    // Tapped on its way home: stop where it is, react, then finish the walk.
    const then: Omit<Reaction, "id">[] = [];
    if (el.current) {
      const m = new DOMMatrixReadOnly(getComputedStyle(el.current).transform);
      if (Math.abs(m.m41) > 4 || Math.abs(m.m42) > 4) {
        el.current.style.transition = "none";
        el.current.style.transform = `translate(${m.m41}px, ${m.m42}px)`;
        const size = el.current.offsetWidth || 80;
        const walk = Math.max(700, Math.min(4200, (Math.abs(m.m41) / (size * 2)) * 1000));
        then.push({ pose: m.m41 > 0 ? "walk-left" : "walk", line: say, ms: walk, move: { x: 0, y: 0, ease: "linear" } });
      }
    }
    setReaction({ pose: next, line: say, id, then });
    setBubble({ text: say, id });
  }

  const shown: NoriPose = held ? "dangle" : (reaction?.pose ?? (look !== null ? "look" : pose));
  const [frames, ms] = ROWS[shown];
  const still = shown === "look";
  return (
    <button
      ref={el}
      type="button"
      className={`${s.nori} ${className ?? ""}`}
      style={style}
      onClick={tap}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onContextMenu={(e) => e.preventDefault()}
      data-held={held || undefined}
      aria-label={`Nori. Tap to say hi, or drag to move. ${line}`}
    >
      <span
        key={`${shown}-${reaction?.id ?? 0}`}
        className={s.sprite}
        style={{
          backgroundImage: `url(/nori/rows/${shown}.webp)`,
          backgroundSize: `${frames * 100}% 100%`,
          backgroundPosition: still ? `${((look ?? 0) / (frames - 1)) * 100}% 0` : undefined,
          animationName: still ? "none" : undefined,
          animationDuration: `${ms}ms`,
          animationTimingFunction: `steps(${frames}, jump-none)`,
          animationIterationCount: reaction && !LOOPS.has(reaction.pose) && !held ? 1 : "infinite",
        }}
      />
      {bubble && (
        <span key={bubble.id} className={s.bubble} data-align={align} role="status">
          {bubble.text}
        </span>
      )}
    </button>
  );
}
