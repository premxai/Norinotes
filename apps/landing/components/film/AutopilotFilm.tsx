"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import Image from "next/image";
import Link from "next/link";
import s from "./AutopilotFilm.module.css";

// The scroll position, autoplay and chapter controls all seek the same timeline.
const beats = [
  [0, "Start", "Close your laptop. Nori keeps applying."],
  [9, "Dashboard", "Elena opens Auto-Apply."],
  [15, "Preferences", "She sets a daily limit and names two companies to skip."],
  [24, "Sign off", "Elena closes her laptop."],
  [31, "Autopilot", "Nori keeps working on the schedule she chose."],
  [37, "Jobs", "Nori finds a role at Linear."],
  [43, "Match", "Here’s why the job fits."],
  [49, "Career Graph", "Nori checks Elena’s projects for relevant experience."],
  [55, "Resume", "Nori starts with her original resume."],
  [61, "Tailoring", "For Stripe, Nori puts her payments work first."],
  [67, "Application", "Linear has one question only Elena can answer."],
  [73, "Private inbox", "Notion’s verification email goes to her Nori inbox."],
  [79, "Receipt", "Brex has received her application."],
  [85, "Notification", "Her phone lights up."],
  [91, "Sunrise", "The next morning"],
  [100, "Applications", "Six applied. Two still need Elena."],
] as const;

// Points of interest are percentages of the original 1280 × 820 product viewport.
const screens = [
  ["/tour/dashboard-jobs.webp", 28, 44],
  ["/tour/workflow-fit-desktop.webp", 67, 31],
  ["/tour/dashboard-graph.webp", 50, 47],
  ["/film/resume.webp", 38, 12],
  ["/film/tailored.webp", 58, 50],
  ["/film/form.webp", 80, 77],
  ["/film/inbox.webp", 64, 45],
  ["/film/receipt.webp", 71, 25],
] as const;

const poses = {
  wave: 6, hop: 6, laptop: 6, sleep: 4, wake: 6, search: 6,
  "check-mail": 4, celebrate: 8, scribble: 6, read: 6, walk: 8,
};

const clamp = (n: number) => Math.max(0, Math.min(1, n));
function ease(p: number, start: number, end: number) {
  const t = clamp((p - start) / (end - start));
  return t * t * (3 - 2 * t);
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
    let frame = 0;
    const tick = (now: number) => {
      const value = from + (now - start) / 560;
      seek(value);
      if (value >= 100) stop();
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    window.addEventListener("wheel", stop, { passive: true });
    window.addEventListener("touchmove", stop, { passive: true });
    document.addEventListener("visibilitychange", stop);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("wheel", stop);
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
  return { reel, p, playing, still, size, jump, toggle };
}

function Pointer({ x, y, phase }: { x: number; y: number; phase: number }) {
  const reach = ease(phase, 0, 0.55);
  const pressing = phase > 0.58 && phase < 0.82;
  const click = clamp(1 - Math.abs(phase - 0.68) * 8);
  return (
    <div
      className={s.pointer}
      style={{
        left: `${x + (46 - x) * (1 - reach)}%`,
        top: `${y + (60 - y) * (1 - reach)}%`,
        opacity: ease(phase, 0, 0.12),
        transform: `scale(${pressing ? 0.9 : 1})`,
      }}
    >
      <svg viewBox="0 0 24 24" aria-hidden>
        <path
          fill="#111"
          stroke="#fff"
          strokeWidth="1.4"
          strokeLinejoin="round"
          d="M5.2 2.8v17.8l4.7-4.5 2.9 6.9 2.7-1.1-2.9-6.9H19Z"
        />
      </svg>
      <i style={{ opacity: click * 0.7, transform: `scale(${0.55 + click * 1.35})` }} />
    </div>
  );
}

function Nori({ pose, style }: { pose: keyof typeof poses; style: CSSProperties }) {
  const n = poses[pose];
  return (
    <div className={s.nori} aria-hidden style={style}>
      <div
        key={pose}
        style={{
          backgroundImage: `url(/nori/rows/${pose}.webp)`,
          backgroundSize: `${100 * n}% 100%`,
          animationTimingFunction: `steps(${n}, end)`,
          animationDuration: pose === "sleep" ? "2.4s" : pose === "walk" ? ".88s" : "1.18s",
          "--last": `${(100 * n) / (n - 1)}%`,
        } as CSSProperties}
      />
    </div>
  );
}

function lidScreen(p: number) {
  if (p >= 93) return { src: "/tour/dashboard-applications.webp", alt: "Elena’s Applications page" };
  if (p > 50) return { src: "/film/7.webp", alt: "Elena’s morning dashboard" };
  if (p >= 12) return { src: "/tour/autopilot.webp", alt: "Autopilot preferences" };
  return { src: "/film/20.webp", alt: "Elena’s evening dashboard" };
}

export function AutopilotFilm() {
  const { reel, p, playing, still, size: { w, h }, jump, toggle } = usePlayback();
  const mobile = w < 740;
  let index = 0;
  while (index < beats.length - 1 && p >= (beats[index + 1]![0] + beats[index]![0]) / 2) index++;
  const [, chapter, caption] = beats[index]!;

  const intro = 1 - ease(p, 0.5, 5);
  const push = ease(p, 1, 9) - ease(p, 17, 24) + ease(p, 93, 100);
  const shut = ease(p, 23, 31) - ease(p, 89, 96);
  const darkness = ease(p, 23, 39);
  const dawn = ease(p, 85, 92);
  const float = ease(p, 32, 37) - ease(p, 79, 84);
  const alert = ease(p, 81, 84) - ease(p, 87, 90);

  // Smaller laptop + lower hinge keeps hero copy in the sky band.
  const width = Math.min(w * (mobile ? 0.7 : 0.34), h * 0.52);
  const hinge = h * (mobile ? 0.78 : 0.79);
  const center = hinge - width * 0.335;
  const zoom = 1 + push * (Math.min(w * 0.9, h * 0.98) / width - 1);
  const lid = shut * 108;
  const jumpOff = ease(p, 20, 25);
  const ontoLid = ease(p, 26, 32);
  const closed = shut > 0.92;

  const pose: keyof typeof poses =
    p < 20 ? "wave" : p < 25 ? "hop" : p < 34 ? "walk" : p < 48 ? "search" :
    p < 55 ? "read" : p < 65 ? "scribble" : p < 70 ? "laptop" : p < 77 ? "check-mail" :
    p < 85 ? "celebrate" : p < 92 ? "sleep" : p < 95 ? "wake" : "wave";

  const screenIndex = Math.round(clamp((p - 37) / 42) * 7);
  const [src, x, y] = screens[screenIndex]!;
  const phase = clamp((p - 34 - screenIndex * 6) / 6);
  const atEnd = p >= 99.9;
  const header = intro > 0;
  const screen = lidScreen(p);

  // Desk left while open → hop → settle centered on the closed lid.
  const noriLeft = closed
    ? 38 + Math.sin(ontoLid * Math.PI) * 4
    : -18 + jumpOff * 22 + ontoLid * 34;
  const noriBottom = closed
    ? width * (0.02 + ontoLid * 0.01)
    : width * (-0.42 + jumpOff * 0.2 + Math.sin(jumpOff * Math.PI) * 0.32 + ontoLid * 0.22);
  const noriSize = mobile ? 20 : 18;

  return (
    <div className={s.reel} ref={reel} id="film" aria-label="How Norinote Autopilot works">
      <div className={s.stage} data-light={dawn > 0.68}>
        <div
          className={s.camera}
          style={{
            transformOrigin: `50% ${center}px`,
            transform: `translateY(${(h * 0.52 - center) * push}px) scale(${zoom})`,
          }}
        >
          <div className={`${s.room} ${s.evening}`} />
          <div className={`${s.room} ${s.night}`} style={{ opacity: darkness }} />
          <div className={`${s.room} ${s.day}`} style={{ opacity: dawn }} />
          <div className={s.shade} style={{ opacity: 1 - dawn }} />

          <div className={s.machine} style={{ width, top: hinge, perspective: width * 5.2 }}>
            <div className={s.deck} />
            <div className={s.hinge} aria-hidden />
            <div className={s.lid} style={{ transform: `rotateX(${-lid}deg)` }}>
              <div className={s.face}>
                <Image
                  unoptimized
                  priority
                  src={screen.src}
                  alt={screen.alt}
                  width={1600}
                  height={1025}
                />
                {p > 5 && p < 20 && (
                  <Pointer
                    x={p < 12 ? 94 : 77}
                    y={p < 12 ? 5 : 34}
                    phase={p < 12 ? (p - 6) / 6 : (p - 12) / 6}
                  />
                )}
                <div className={s.glass} style={{ opacity: 1 - push }} />
              </div>
              <div className={s.back} />
            </div>
            <Nori
              pose={pose}
              style={{
                width: `${noriSize}%`,
                left: `${noriLeft}%`,
                bottom: noriBottom,
                opacity: 1 - ease(push, 0.12, 0.55),
              }}
            />
          </div>

          {alert > 0 && (
            <div
              className={s.phone}
              style={{
                opacity: alert,
                transform: `translate(-50%, -50%) scale(${0.86 + alert * 0.28})`,
              }}
            >
              <div className={s.phoneScreen}>
                <div className={s.lockMeta}>
                  <strong>9:41</strong>
                  <span>Tuesday</span>
                </div>
                <div className={s.banner} style={{ opacity: ease(alert, 0.15, 0.55), transform: `translateY(${(1 - ease(alert, 0.15, 0.55)) * 10}px)` }}>
                  <Image src="/icon-32.png" width={28} height={28} alt="" />
                  <div>
                    <header>
                      <span>NORINOTE</span>
                      <span>now</span>
                    </header>
                    <strong>Application sent</strong>
                    <p>Brex received Elena’s resume.</p>
                  </div>
                </div>
                <div className={s.banner} style={{ opacity: ease(alert, 0.4, 0.9), transform: `translateY(${(1 - ease(alert, 0.4, 0.9)) * 12}px)` }}>
                  <Image src="/icon-32.png" width={28} height={28} alt="" />
                  <div>
                    <header>
                      <span>NORINOTE</span>
                      <span>now</span>
                    </header>
                    <strong>Needs your input</strong>
                    <p>Linear asked one question only you can answer.</p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        <header className={s.header} style={{ opacity: intro }} inert={!header}>
          <Link href="/" className={s.logo}>
            <Image src="/icon-32.png" width={30} height={30} alt="" />
            norinote
          </Link>
          <nav>
            <a href="#pricing">Pricing</a>
            <a href="#faq">FAQ</a>
            <Link href="/signin">Sign in</Link>
          </nav>
        </header>

        <div className={s.hero} style={{ opacity: intro, transform: `translateY(${(intro - 1) * -20}px)` }} inert={!header}>
          <h1>
            Close your laptop.
            <br />
            <em>Nori keeps applying.</em>
          </h1>
          <div className={s.actions}>
            <Link href="/signup">
              Get started free <span aria-hidden>↗</span>
            </Link>
            <button onClick={still ? () => jump(9) : toggle}>
              {still ? "Start tour" : playing ? "Pause" : "▶  Play story"}
            </button>
          </div>
        </div>

        {!header && (
          <a href="#get-started" className={s.skip} onClick={() => jump(100)}>
            Skip story ↓
          </a>
        )}
        {!header && (
          <div className={s.caption} key={chapter}>
            <small>{chapter} · Sample account</small>
            <h2>{caption}</h2>
          </div>
        )}

        {float > 0 && (
          <div
            className={s.workspace}
            style={{
              opacity: float,
              transform: `translate(-50%, -50%) translateY(${(1 - float) * h * 0.2}px) scale(${0.7 + float * 0.3})`,
            }}
          >
            <div
              className={s.viewport}
              style={mobile ? { transformOrigin: `${x}% ${y}%`, transform: "scale(1.52)" } : undefined}
            >
              <Image unoptimized width={1920} height={1230} src={src} alt={caption} />
              <Pointer x={x} y={y} phase={phase} />
            </div>
          </div>
        )}

        {header ? (
          <button className={s.scroll} onClick={() => jump(9)}>
            {still ? "Next scene" : "Scroll to explore"} ↓
          </button>
        ) : (
          <div className={s.transport}>
            <button aria-label="Previous scene" onClick={() => jump(beats[Math.max(0, index - 1)]![0])}>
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
              aria-valuetext={chapter}
              onChange={(e) => jump(Number(e.target.value))}
              style={{ "--played": `${p}%` } as CSSProperties}
            />
            {index === beats.length - 1 ? (
              <a href="#get-started">Finish ↓</a>
            ) : (
              <button aria-label="Next scene" onClick={() => jump(beats[index + 1]![0])}>
                →
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
