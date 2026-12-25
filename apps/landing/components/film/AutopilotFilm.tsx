"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import Image from "next/image";
import Link from "next/link";
import s from "./AutopilotFilm.module.css";
import type { LaptopState } from "./LaptopGL";
import { LAPTOP_RECT, LID_SEAT, SCREEN_RECT } from "./rig";
import { InteractiveNori, type NoriPose } from "./InteractiveNori";

/*
 * One uninterrupted shot at Elena's desk. The camera only ever moves over the room picture (1280 × 720, "photo px"),
 * so the desk never shifts or stretches between scenes or screen sizes. The laptop and the phone's lock screen are 3D
 * (LaptopGL.ts, three.js), drawn through the photo's own camera (rig.ts) so they sit on the desk at every zoom; until
 * that loads, a still of the same laptop stands in. Nori, the notifications and the captions are drawn on top, sharp at
 * any zoom.
 */
const ROOM_W = 1280;
const ROOM_H = 720;
const NORI = 80;
/** Nori sits on the notebook's corner, beside the keyboard, and later on the closed lid. */
const DESK_SEAT = { x: 286, y: 586 };
/** The top edge of the phone lying on the desk, where its notifications rise from. */
const PHONE_TOP = { x: 1013, y: 549 };

type Rect = { x: number; y: number; w: number; h: number };
type Shot = "hero" | "desk" | "screen" | "phone";

const HERO_TOP = LAPTOP_RECT.y - 12;
const SHOTS: Record<Shot, Rect> = {
  // The opening crop lets the keyboard run off the bottom edge so the laptop can be as large as the headline allows.
  hero: { x: 230, y: HERO_TOP, w: 820, h: LAPTOP_RECT.y + LAPTOP_RECT.h - 34 - HERO_TOP },
  desk: { x: 210, y: 215, w: 860, h: 480 },
  screen: { x: SCREEN_RECT.x - 3, y: SCREEN_RECT.y - 3, w: SCREEN_RECT.w + 6, h: SCREEN_RECT.h + 6 },
  phone: { x: 830, y: 400, w: 380, h: 250 },
};

/** Camera keyframes: [timeline position, shot]. Between two keyframes the camera glides from one framing to the next. */
const CUTS: [number, Shot][] = [
  [0, "hero"], [2, "hero"], [8, "screen"], [28.5, "screen"], [32, "desk"],
  [82, "desk"], [85.5, "phone"], [89.5, "phone"], [92.5, "desk"], [96, "desk"], [100, "screen"],
];

type Frame = { src: string; x: number; y: number };
type Beat = { at: number; chapter: string; caption: string; lid?: Frame; ws?: Frame };

// The scroll position, autoplay and chapter controls all seek this one timeline (0 to 100).
// lid: what the laptop shows, with the point the cursor clicks (percent of the screenshot).
// ws: the floating dashboard shown above the closed laptop while Nori works.
const beats: Beat[] = [
  { at: 0, chapter: "Start", caption: "Close your laptop. Nori keeps working.", lid: { src: "/film/20.webp", x: 93, y: 6 } },
  { at: 8, chapter: "1 · Set your rules", caption: "Elena opens the Auto-Apply page in Nori.", lid: { src: "/film/20.webp", x: 93, y: 6 } },
  { at: 13, chapter: "1 · Set your rules", caption: "She asks for up to 20 applications a day.", lid: { src: "/tour/autopilot.webp", x: 80, y: 35 } },
  { at: 18, chapter: "1 · Set your rules", caption: "She sets how picky Nori is and blocks two companies.", lid: { src: "/tour/autopilot.webp", x: 84, y: 55 } },
  { at: 23, chapter: "2 · Turn on Autopilot", caption: "One click, and Nori starts getting applications ready.", lid: { src: "/tour/autopilot.webp", x: 93, y: 6 } },
  { at: 31, chapter: "3 · Walk away", caption: "Elena closes her laptop for the night." },
  { at: 37, chapter: "Overnight", caption: "Nori keeps working on its own, on the schedule she set." },
  { at: 42, chapter: "Finds jobs", caption: "Nori scans employers’ career pages and finds a role at Linear.", ws: { src: "/tour/dashboard-jobs.webp", x: 28, y: 44 } },
  { at: 47, chapter: "Checks the fit", caption: "A 94% match. Nori shows exactly which of her skills fit.", ws: { src: "/tour/workflow-fit-desktop.webp", x: 67, y: 31 } },
  { at: 52, chapter: "Checks the facts", caption: "It backs each skill with proof from Elena’s past projects.", ws: { src: "/tour/dashboard-graph.webp", x: 50, y: 47 } },
  { at: 57, chapter: "Answers the form", caption: "Nori has 17 of 18 answers ready. The personal one waits for Elena.", ws: { src: "/film/form.webp", x: 80, y: 89 } },
  { at: 62, chapter: "Tailors the resume", caption: "Every resume starts from Elena’s real one. Nothing is made up.", ws: { src: "/film/resume.webp", x: 38, y: 12 } },
  { at: 67, chapter: "Tailors the resume", caption: "For a payments role at Stripe, her payments work moves to the top.", ws: { src: "/film/tailored.webp", x: 58, y: 50 } },
  { at: 72, chapter: "Handles the email", caption: "Codes and replies go to a private Nori inbox, not hers.", ws: { src: "/film/inbox.webp", x: 64, y: 45 } },
  { at: 77, chapter: "Gets it ready", caption: "The resume and answers wait for Elena’s OK. Nothing goes out without her.", ws: { src: "/film/form.webp", x: 80, y: 38 } },
  { at: 84, chapter: "Keeps her posted", caption: "Her phone lights up: one is ready, one has a question for her." },
  { at: 90, chapter: "Next morning", caption: "Morning. Nori wakes up with news." },
  { at: 95, chapter: "Next morning", caption: "Elena opens her laptop to see the night’s work.", lid: { src: "/tour/dashboard-applications.webp", x: 50, y: 50 } },
  { at: 100, chapter: "She sends them", caption: "She checks each one and sends it from her own Chrome, with the form already filled.", lid: { src: "/tour/dashboard-applications.webp", x: 50, y: 50 } },
];
// A caption arrives just before its scene starts.
const LEAD = 1;

type Pose = NoriPose;

/** What Nori says when tapped, by scene: its own view of the work it is doing. */
function noriLine(p: number) {
  if (p < 8) return "Hi, I’m Nori! Scroll down and I’ll show you how I get your applications ready.";
  if (p < 23) return "You set the rules. I stick to them.";
  if (p < 31) return "Autopilot’s on. I’ve got it from here.";
  if (p < 40) return "Go rest. I’ll keep working tonight.";
  if (p < 47) return "Looking through today’s openings…";
  if (p < 57) return "Checking every skill against Elena’s real work.";
  if (p < 62) return "17 answers done. The last one’s for Elena.";
  if (p < 72) return "Tailoring her resume. Nothing made up, promise.";
  if (p < 77) return "Codes and replies come to my inbox, not hers.";
  if (p < 82) return "Ready! That’s another one.";
  if (p < 89) return "Zzz… all done for tonight.";
  if (p < 95) return "Morning! Want to see what I did?";
  return "All filled in. Check them, then press Submit.";
}

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
function ease(p: number, start: number, end: number) {
  const t = clamp((p - start) / (end - start));
  return t * t * (3 - 2 * t);
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** The lid closing: it gathers speed, meets the base and settles with the slightest rebound. */
function closing(t: number) {
  return t < 0.86 ? easeInOut(t / 0.86) : 1 - 0.014 * Math.sin(((t - 0.86) / 0.14) * Math.PI);
}

/**
 * A pointer moving like a hand on a trackpad: it leaves the last thing it clicked, curves to the next target, settles,
 * then clicks. Positions are screenshot percent.
 */
function pointerAt(from: { x: number; y: number }, to: { x: number; y: number }, phase: number) {
  const m = easeInOut(clamp((phase - 0.04) / 0.5));
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const bend = Math.sin(Math.PI * m) * 0.12;
  return {
    x: from.x + dx * m - dy * bend,
    y: from.y + dy * m + dx * bend * 0.6,
    press: clamp(1 - Math.abs(phase - 0.66) / 0.07),
    ring: clamp((phase - 0.63) / 0.32),
  };
}

function usePlayback() {
  const reel = useRef<HTMLDivElement>(null);
  const [p, setP] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [still, setStill] = useState(false);
  const position = useRef(0);
  const [size, setSize] = useState({ w: 1280, h: 800 });

  function seek(value: number) {
    const el = reel.current;
    if (!el) return;
    const next = 100 * clamp(value / 100);
    position.current = next;
    setP(next);
    if (!still) {
      const y = el.getBoundingClientRect().top + window.scrollY;
      window.scrollTo({ top: y + (el.offsetHeight - size.h) * next / 100, behavior: "instant" });
    }
  }

  useEffect(() => {
    const el = reel.current!;
    const stage = el.firstElementChild as HTMLElement;
    const reduced = matchMedia("(prefers-reduced-motion: reduce), (max-height: 480px)");
    let raf = 0;
    const update = () => {
      raf = 0;
      if (reduced.matches) return;
      const distance = el.offsetHeight - stage.offsetHeight;
      if (distance < 1) return;
      const next = clamp(-el.getBoundingClientRect().top / distance) * 100;
      position.current = next;
      setP(next);
    };
    const scroll = () => { if (!raf) raf = requestAnimationFrame(update); };
    const resize = () => {
      setSize({ w: stage.offsetWidth, h: stage.offsetHeight });
      setStill(reduced.matches);
      setPlaying(false);
      scroll();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(stage);
    resize();
    reduced.addEventListener("change", resize);
    window.addEventListener("scroll", scroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", scroll);
      reduced.removeEventListener("change", resize);
      cancelAnimationFrame(raf);
    };
  }, []);

  useEffect(() => {
    if (!playing) return;
    const start = performance.now();
    const from = position.current;
    const stop = () => setPlaying(false);
    const stopForScrollKey = (event: KeyboardEvent) => {
      if (event.key === " " && event.target instanceof HTMLButtonElement) return;
      if (["Home", "End", "PageUp", "PageDown", "ArrowUp", "ArrowDown", " "].includes(event.key)) stop();
    };
    let frame = 0;
    const tick = (now: number) => {
      const value = from + (now - start) / 640;
      seek(value);
      if (value >= 100) stop();
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    window.addEventListener("wheel", stop, { passive: true });
    window.addEventListener("keydown", stopForScrollKey);
    window.addEventListener("touchmove", stop, { passive: true });
    document.addEventListener("visibilitychange", stop);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("keydown", stopForScrollKey);
      window.removeEventListener("touchmove", stop);
      document.removeEventListener("visibilitychange", stop);
    };
    // The timeline owns the scroll position only during automatic playback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, still, size]);

  const jump = (target: number) => { setPlaying(false); seek(target); };
  const toggle = () => {
    if (p >= 99.95) seek(0);
    setPlaying(!playing);
  };
  return { reel, p, playing, still, size, jump, toggle, pause: () => setPlaying(false) };
}

/** While the visitor reads the headline, Nori mostly sits still, now and then looks around or waves. */
function useIdle(active: boolean): Pose {
  const [pose, setPose] = useState<Pose>("idle");
  useEffect(() => {
    if (!active) return;
    const steps: [Pose, number][] = [["idle", 3800], ["blink", 1670], ["idle", 4400], ["wave", 1720]];
    let i = 0;
    let timer = 0;
    const next = () => {
      i = (i + 1) % steps.length;
      setPose(steps[i]![0]);
      timer = window.setTimeout(next, steps[i]![1]);
    };
    timer = window.setTimeout(next, steps[0]![1]);
    return () => {
      clearTimeout(timer);
      setPose("idle");
    };
  }, [active]);
  return pose;
}

/**
 * Fits a rectangle of the room picture into a band of the screen, keeping the picture's sides covered. On a tall phone
 * screen the picture is shorter than the screen: for the wide desk shots (`ground` 1) the desk's front edge then rests
 * on the band's bottom, so the room reads as a wall above the window rather than a strip floating mid-screen.
 */
function fit(r: Rect, top: number, bottom: number, w: number, h: number, ground: number) {
  const sc = Math.max(Math.min((w * 0.94) / r.w, (bottom - top) / r.h), w / ROOM_W);
  let tx = w / 2 - (r.x + r.w / 2) * sc;
  let ty = (top + bottom) / 2 - (r.y + r.h / 2) * sc;
  tx = Math.min(0, Math.max(w - ROOM_W * sc, tx));
  if (ROOM_H * sc >= h) ty = Math.min(0, Math.max(h - ROOM_H * sc, ty));
  else ty = mix(ty, Math.max(ty, bottom - 680 * sc), ground);
  return { sc, tx, ty };
}

function Pointer({ from, to, phase }: { from: { x: number; y: number }; to: { x: number; y: number }; phase: number }) {
  const c = pointerAt(from, to, phase);
  return (
    <div className={s.pointer} style={{ left: `${c.x}%`, top: `${c.y}%` }}>
      <i style={{ opacity: (1 - c.ring) * Math.min(1, c.ring * 6) * 0.6, transform: `translate(-50%, -50%) scale(${0.5 + c.ring * 1.6})` }} />
      <svg viewBox="0 0 24 24" aria-hidden style={{ transform: `scale(${1 - 0.14 * c.press})` }}>
        <path fill="#fff" stroke="#fff" strokeWidth="1.3" strokeLinejoin="round" d="M5.5 2.5v16.8l4.2-4.1 2.8 6.6 2.9-1.2-2.8-6.5h5.9Z" />
        <path fill="#0c0c0e" d="M6.9 5.8v10.2l2.9-2.8 2.9 6.9 1.1-.5-2.9-6.8h4.1Z" />
      </svg>
    </div>
  );
}

export function AutopilotFilm() {
  const { reel, p, playing, still, size: { w, h }, jump, toggle, pause } = usePlayback();
  const mobile = w < 740;
  const hero = useRef<HTMLDivElement>(null);
  const [heroBottom, setHeroBottom] = useState(260);
  useEffect(() => {
    const el = hero.current!;
    const measure = () => setHeroBottom(el.offsetTop + el.offsetHeight);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);

  let index = 0;
  while (index < beats.length - 1 && p + LEAD >= beats[index + 1]!.at) index++;
  const beat = beats[index]!;
  const nextAt = beats[index + 1]?.at ?? 101;
  const phase = clamp((p + LEAD - beat.at) / (nextAt - beat.at));

  // What the laptop shows: the latest beat that says so.
  let lidBeat = beats[0]!;
  for (let i = 0; i <= index; i++) if (beats[i]!.lid) lidBeat = beats[i]!;
  let wsBeat = beats.find((b) => b.ws)!;
  for (let i = 0; i <= index; i++) if (beats[i]!.ws) wsBeat = beats[i]!;
  const lid = lidBeat.lid!;
  const ws = wsBeat.ws!;
  const clicking = index >= 1 && index <= 4;

  const intro = 1 - ease(p, 0.5, 4);
  const header = intro > 0;
  const atEnd = p >= 99.9;
  const evening = 1 - ease(p, 30, 38);
  const darkness = ease(p, 33, 41);
  const dawn = ease(p, 87, 93);
  const float = ease(p, 38.5, 41.5) - ease(p, 79, 81.5);
  const alert = ease(p, 82.5, 85) - ease(p, 90, 92.5);
  // The lid: closed by 36, reopened in the morning; the display sleeps as it nears the base and wakes as it opens.
  const closed = p < 60 ? closing(clamp((p - 32) / 4.2)) : 1 - easeOut(clamp((p - 94) / 3.2));
  const brightness = clamp((0.72 - closed) / 0.4);
  const toast = index >= 4 && p < 36 ? ease(p, 27.2, 28) : 0;

  // The cursor on the laptop: from the last thing it clicked to this beat's target.
  const target = { x: lid.x, y: lid.y };
  const from = index > 1 && beats[index - 1]!.lid ? { x: beats[index - 1]!.lid!.x, y: beats[index - 1]!.lid!.y } : { x: 52, y: 58 };
  const cursor = clicking ? pointerAt(from, target, phase) : null;

  // The camera: glide between the two keyframes around p, each framed in the band of screen it may use.
  const captionBottom = mobile ? h * 0.08 + 118 : Math.min(152, h * 0.18);
  const barTop = h - (mobile ? 70 : 66);
  const bands: Record<Shot, [number, number]> = {
    hero: [heroBottom + 10, h - 6],
    desk: [captionBottom, barTop],
    screen: [captionBottom, barTop - 4],
    phone: [captionBottom, barTop],
  };
  const shotRect = (shot: Shot): Rect => {
    if (!mobile) return SHOTS[shot];
    // Narrower on a phone, a little left of center so Nori on the notebook stays in frame.
    if (shot === "hero") return { x: 236, y: HERO_TOP, w: 774, h: SHOTS.hero.h };
    if (shot === "phone") return { x: 896, y: 430, w: 224, h: 200 };
    if (shot !== "screen") return SHOTS[shot];
    // On a phone the dashboard is too small to read whole: follow the part the cursor is working on.
    const at = cursor ?? target;
    const S = SCREEN_RECT;
    const rw = S.w * 0.62;
    const rh = S.h * 0.62;
    const fx = S.x + (S.w * at.x) / 100;
    const fy = S.y + (S.h * at.y) / 100;
    return {
      x: Math.min(S.x + S.w - rw, Math.max(S.x, fx - rw / 2)),
      y: Math.min(S.y + S.h - rh, Math.max(S.y, fy - rh / 2)),
      w: rw,
      h: rh,
    };
  };
  let cut = 0;
  while (cut < CUTS.length - 2 && p >= CUTS[cut + 1]![0]) cut++;
  const [fromP, fromShot] = CUTS[cut]!;
  const [toP, toShot] = CUTS[cut + 1]!;
  const t = ease(p, fromP, toP);
  const ra = shotRect(fromShot);
  const rb = shotRect(toShot);
  const rect = { x: mix(ra.x, rb.x, t), y: mix(ra.y, rb.y, t), w: mix(ra.w, rb.w, t), h: mix(ra.h, rb.h, t) };
  const wide = (shot: Shot) => (shot === "hero" || shot === "desk" ? 1 : 0);
  const cam = fit(
    rect,
    mix(bands[fromShot][0], bands[toShot][0], t),
    mix(bands[fromShot][1], bands[toShot][1], t),
    w,
    h,
    mix(wide(fromShot), wide(toShot), t),
  );
  const toScreen = (x: number, y: number) => ({ x: cam.tx + x * cam.sc, y: cam.ty + y * cam.sc });

  // The 3D laptop: created once three.js has loaded, then told the film's state after every render.
  const canvas = useRef<HTMLCanvasElement>(null);
  const laptop = useRef<{ update(state: LaptopState): void; dispose(): void } | null>(null);
  const [ready, setReady] = useState(false);
  const state: LaptopState = {
    w,
    h,
    view: { x: -cam.tx / cam.sc, y: -cam.ty / cam.sc, w: w / cam.sc, h: h / cam.sc },
    closed,
    screen: lid.src,
    brightness,
    cursor: cursor && { ...cursor, show: ease(p, 7, 8.5) },
    toast,
    phone: alert,
    light: { evening: (1 - darkness) * (1 - dawn), night: darkness * (1 - dawn), dawn },
  };
  const latest = useRef(state);
  useEffect(() => {
    let alive = true;
    let made: typeof laptop.current = null;
    import("./LaptopGL")
      .then(({ createLaptop }) => {
        if (!alive || !canvas.current) return;
        made = createLaptop(canvas.current, () => setReady(true));
        laptop.current = made;
        made.update(latest.current);
      })
      .catch(() => {
        // No WebGL: the still of the laptop stays.
      });
    return () => {
      alive = false;
      made?.dispose();
      laptop.current = null;
    };
  }, []);
  useEffect(() => {
    latest.current = state;
    laptop.current?.update(state);
  });

  // Nori: on the notebook, hops onto the closed lid to work through the night, hops back down in the morning.
  const out = ease(p, 36, 40);
  const back = ease(p, 92, 94.5);
  const along = out * (1 - back);
  const arc = Math.sin(Math.PI * out) + Math.sin(Math.PI * back);
  const nori = toScreen(mix(DESK_SEAT.x, LID_SEAT.x, along) - NORI / 2, mix(DESK_SEAT.y, LID_SEAT.y, along) - arc * 70 - NORI);
  const idle = useIdle(p < 29);
  // Nori's work in each scene; after any tap it comes back to this.
  const pose: Pose =
    p < 23 ? idle : p < 29 ? "nod" : p < 36 ? "wave" : p < 40 ? "hop" : p < 46 ? "search" : p < 56 ? "read" :
    p < 61 ? "scribble" : p < 71 ? "papers" : p < 76 ? "check-mail" : p < 79.5 ? "dash" : p < 82 ? "celebrate" :
    p < 89 ? "sleep" : p < 92 ? "wake" : p < 94.5 ? "hop" : "wave";
  const noriSize = NORI * cam.sc;
  const noriVisible = nori.x < w && nori.x + noriSize > 0 && nori.y < h && nori.y + noriSize > 0;

  // The floating dashboard sits between the caption and Nori's head on the closed lid.
  const seatY = cam.ty + LID_SEAT.y * cam.sc - NORI * cam.sc - 10;
  const aspect = mobile ? 1.25 : 128 / 82;
  const wsH = Math.max(180, Math.min(seatY - captionBottom - 8, (mobile ? w * 0.92 : w * 0.7) / aspect));
  const wsW = wsH * aspect;
  const wsTop = Math.max(captionBottom + 4, Math.min(seatY - wsH, (captionBottom + seatY - wsH) / 2 + 20));
  const wsIndex = beats.indexOf(wsBeat);
  const wsFrom = beats[wsIndex - 1]?.ws ?? { x: 50, y: 60 };

  // The notifications rise from the phone on the desk, readable at any zoom.
  const phoneAt = toScreen(PHONE_TOP.x, PHONE_TOP.y);
  const noteW = Math.min(w - 24, mobile ? 360 : 344);
  const noteLeft = Math.max(12, Math.min(w - noteW - 12, phoneAt.x - noteW / 2));

  return (
    <div className={s.reel} ref={reel} id="film">
      <div className={s.stage} data-light={dawn > 0.68} role="region" aria-label="Demo: how Nori gets your job applications ready">
        <div className={s.scene} style={{ transform: `translate(${cam.tx}px, ${cam.ty}px) scale(${cam.sc})` }}>
          <div className={`${s.room} ${s.evening}`} />
          <div className={`${s.room} ${s.night}`} style={{ opacity: darkness }} />
          <div className={`${s.room} ${s.day}`} style={{ opacity: dawn }} />
          <div className={s.sun} style={{ opacity: evening * (1 - darkness) }} />
        </div>
        <div className={s.shade} style={{ opacity: (1 - dawn) * (0.55 + 0.45 * (1 - evening)) }} />
        {/* The same laptop rendered as a still, shown until the 3D one has drawn its first frame. */}
        {!ready && (
          <div className={s.scene} style={{ transform: `translate(${cam.tx}px, ${cam.ty}px) scale(${cam.sc})`, zIndex: 3 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className={s.poster} src="/film/laptop.webp" alt="" />
          </div>
        )}
        <canvas ref={canvas} className={s.gl} aria-hidden />

        {noriVisible && (
          <InteractiveNori
            pose={pose}
            line={noriLine(p)}
            greet={p < 4 ? "Hi, I’m Nori. Tap me!" : undefined}
            style={{ left: nori.x, top: nori.y, width: noriSize, height: noriSize }}
          />
        )}

        {alert > 0 && (
          <div className={s.notes} style={{ left: noteLeft, top: phoneAt.y - 14, width: noteW }} aria-hidden>
            {[
              ["Ready to send", "Brex: resume and answers are done.", ease(p, 84, 85.4)],
              ["Needs your input", "Linear asked one question only you can answer.", ease(p, 85.6, 87)],
            ].map(([title, body, show]) => (
              <div
                key={title as string}
                className={s.banner}
                style={{
                  opacity: Number(show) * alert,
                  transform: `translateY(${(1 - Number(show)) * 14}px) scale(${0.94 + Number(show) * 0.06})`,
                }}
              >
                <span className={s.appIcon}>
                  <Image src="/icon-32.png" width={32} height={32} alt="" />
                </span>
                <div>
                  <header>
                    <span>Nori</span>
                    <span>now</span>
                  </header>
                  <strong>{title}</strong>
                  <p>{body}</p>
                </div>
              </div>
            ))}
          </div>
        )}

        <header className={s.header} style={{ opacity: intro }} inert={!header}>
          <Link href="/" className={s.logo}>
            <Image src="/icon-32.png" width={30} height={30} alt="" />
            nori
          </Link>
          <nav>
            <a href="#pricing" onClick={pause}>Pricing</a>
            <a href="#faq" onClick={pause}>FAQ</a>
            <Link href="/signin">Sign in</Link>
          </nav>
        </header>

        <div
          ref={hero}
          className={s.hero}
          style={{ opacity: intro, transform: `translateY(${(intro - 1) * -20}px)` }}
          inert={!header}
        >
          <p className={s.kicker}>Tired of applying for jobs?</p>
          <h1>
            Close your laptop.
            <br />
            <em>Nori keeps working.</em>
          </h1>
          <div className={s.actions}>
            <Link href="/signup">
              Get started free <span aria-hidden>↗</span>
            </Link>
            <button onClick={still ? () => jump(8) : toggle}>
              {still ? "Start tour" : playing ? "Pause" : "Watch demo  ▷"}
            </button>
          </div>
        </div>

        {!header && (
          <a href="#get-started" className={s.skip} onClick={pause}>
            Skip the demo ↓
          </a>
        )}
        <div className={s.caption} key={beat.chapter + beat.at} hidden={header} aria-live="polite" aria-atomic>
          {!header && (
            <>
              <small>{beat.chapter} <span>· sample account</span></small>
              <h2>{beat.caption}</h2>
            </>
          )}
        </div>

        {float > 0 && (
          <div
            className={s.workspace}
            style={{
              top: wsTop,
              width: wsW,
              height: wsH,
              opacity: float,
              transform: `translateX(-50%) translateY(${(1 - float) * h * 0.12}px) scale(${0.8 + float * 0.2})`,
            }}
          >
            <div
              className={s.viewport}
              style={mobile ? { transformOrigin: `${ws.x}% ${ws.y}%`, transform: "scale(1.52)" } : undefined}
            >
              <Image key={ws.src} unoptimized width={1920} height={1230} src={ws.src} alt={wsBeat.caption} />
              <Pointer from={wsFrom} to={ws} phase={wsBeat === beat ? phase : 1} />
            </div>
          </div>
        )}

        {header ? (
          <button className={s.scroll} onClick={() => jump(8)}>
            {still ? "Next scene" : "Scroll to watch Nori work"} ↓
          </button>
        ) : (
          <div className={s.transport}>
            <button aria-label="Previous scene" onClick={() => jump(beats[Math.max(0, index - 1)]!.at)}>
              ←
            </button>
            {!still && (
              <button className={s.play} onClick={toggle}>
                {atEnd ? "Replay" : playing ? "Pause" : "Play"}
              </button>
            )}
            <input
              type="range"
              min={0}
              max={100}
              step={0.1}
              value={p}
              aria-label="Story progress"
              aria-valuetext={beat.chapter}
              onChange={(e) => jump(Number(e.target.value))}
              style={{ "--played": `${p}%` } as CSSProperties}
            />
            {index === beats.length - 1 ? (
              <a href="#get-started" onClick={pause}>Continue ↓</a>
            ) : (
              <button aria-label="Next scene" onClick={() => jump(beats[index + 1]!.at)}>
                →
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
