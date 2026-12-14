"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import s from "./Autopilot.module.css";

const log = [
  ["8:12 PM", "Found a match at Linear"],
  ["8:14 PM", "Tailored your resume"],
  ["8:16 PM", "Sent your application"],
  ["9:32 PM", "Skipped a company on your list"],
  ["10:05 PM", "Saved a question for you"],
];
const scenes = ["Setup", "Overnight", "Recap"];
const stops = [0, 0.55, 1];
const range = (value: number, from: number, to: number) =>
  Math.max(0, Math.min(1, (value - from) / (to - from)));

export function Autopilot() {
  const section = useRef<HTMLElement>(null);
  const [progress, setProgress] = useState(0);
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce), (max-height: 519px)");
    let frame = 0;
    const measure = () => {
      frame = 0;
      const el = section.current;
      if (!el || media.matches) return;
      const distance = el.offsetHeight - el.firstElementChild!.clientHeight;
      if (distance > 0) setProgress(range(-el.getBoundingClientRect().top, 0, distance));
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const sync = () => { setReduced(media.matches); schedule(); };
    sync();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    media.addEventListener("change", sync);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      media.removeEventListener("change", sync);
    };
  }, []);

  function go(index: number) {
    const el = section.current;
    if (!el) return;
    const target = stops[index] ?? 0;
    if (reduced) return setProgress(target);
    const distance = el.offsetHeight - el.firstElementChild!.clientHeight;
    window.scrollBy({top: el.getBoundingClientRect().top + distance * target, behavior: "smooth"});
  }
  const stage = progress < .28 ? 0 : progress < .77 ? 1 : 2;
  const closed = range(progress, .09, .32) - range(progress, .74, .94);
  const night = range(progress, .16, .34) - range(progress, .68, .85);
  const jump = range(progress, .02, .18);
  const pose = progress < .03 ? "wave" : jump < 1 ? "hop" : progress < .58 ? "laptop" : progress < .8 ? "sleep" : progress < .93 ? "wake" : "wave";
  const frames = pose === "sleep" ? 4 : 6;
  const count = 1 + Math.floor(4 * range(progress, .29, .54));
  return (
    <section id="autopilot" className={s.sequence} ref={section} aria-label="Autopilot walkthrough">
      <div className={s.scene} data-dark={night > .53}>
        <div className={s.dusk} style={{ opacity: night }} />
        <div className={s.copy} key={stage}>
          <span>Autopilot · Sample day</span>
          {stage === 0 ? <>
            <h2>Close your laptop.<br/><em>Nori keeps applying.</em></h2>
            <p>Choose the jobs you want, set a daily limit, and tell Nori when to apply.</p>
          </> : stage === 1 ? <>
            <h2>While you’re away</h2>
            <ol className={s.log}>
              {log.slice(0, count).map(([time, action]) => <li key={time}><time>{time}</time>{action}</li>)}
            </ol>
          </> : <>
            <h2>Six applications sent.<br/><em>Two need your input.</em></h2>
            <Link href="/signup">Set up Autopilot ↗</Link>
          </>}
        </div>
        <div className={s.computer}>
          <div className={s.base}/>
          <div className={s.lid} style={{transform:`rotateX(${-closed * 90}deg)`}}>
            <Image src={`/tour/autopilot${progress > .54 ? "-recap" : ""}.webp`}
              alt={progress > .54 ? "Sample dashboard showing six sent and two needing input" : "Autopilot settings showing daily limit, schedule and skipped companies"}
              width={1600} height={1025} unoptimized />
          </div>
          <div className={s.edge} style={{opacity:range(closed,.86,1)}}/>
          <div className={s.pet} aria-hidden key={pose} style={{
            left:`${77 + jump * 26}%`,
            bottom:`${(1-jump)*7 + Math.sin(jump*Math.PI)*58}%`,
            backgroundImage:`url(/nori/rows/${pose}.webp)`,
            backgroundSize:`${frames*100}% 100%`,
            animationTimingFunction:`steps(${frames},end)`,
            "--last":`${frames * 100 / (frames-1)}%`,
          } as React.CSSProperties}/>
        </div>
        <div className={s.controls} role="group" aria-label="Autopilot scenes">
          {scenes.map((label,i) => <button key={label} aria-pressed={stage === i} onClick={() => go(i)}>{label}</button>)}
        </div>
        <button className={s.next} onClick={() => go((stage+1)%3)}>
          {["Close laptop ↓", "Open laptop ↓", "Replay ↺"][stage]}
        </button>
      </div>
    </section>
  );
}
