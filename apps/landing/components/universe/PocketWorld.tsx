"use client";

import { useEffect, useState } from "react";
import styles from "./PocketWorld.module.css";

const jobs = [
  {
    action: "Find a job", row: "search", position: 25,
    title: "Product designer", detail: "Remote · Full time",
    icon: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6",
  },
  {
    action: "Read résumé", row: "read", position: 51,
    title: "Résumé highlights", detail: "Prototyping · Research",
    icon: "M5 2h10l4 4v16H5zM14 2v5h5M9 12h6m-6 5h4",
  },
  {
    action: "Bring back draft", row: "check-mail", position: 78,
    title: "Application draft", detail: "Ready for your review",
    icon: "M2 5h20v14H2zM2 6l10 8L22 6",
  },
] as const;

const travelTime = 1500;

function visit(from: number, to: number) {
  return { index: to, walk: from === to ? null : from > to ? "walk-left" : "walk" };
}

export function PocketWorld() {
  const [scene, setScene] = useState(() => visit(0, 0));
  const [paused, setPaused] = useState(false);
  const [reduced, setReduced] = useState(false);
  const job = jobs[scene.index] ?? jobs[0];
  const walking = !paused && !reduced && scene.walk;

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(preference.matches);
    sync();
    preference.addEventListener("change", sync);
    return () => preference.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (paused || reduced) return;
    const timer = window.setTimeout(() => {
      const next = scene.walk ? scene.index : (scene.index + 1) % jobs.length;
      setScene(visit(scene.index, next));
    }, scene.walk ? travelTime : 5200);
    return () => window.clearTimeout(timer);
  }, [scene, paused, reduced]);

  return (
    <section id="pocket" className={styles.pocket} aria-labelledby="pocket-title">
      <div className={styles.layout}>
        <div className={styles.copy}>
          <h2 id="pocket-title">A little help<br />on your desktop.</h2>
          <p>Give Nori a task in this sample job search. Follow along from the first opening to a draft you get to review.</p>
        </div>
        <div className={styles.stage} data-paused={paused}>
          <div className={styles.note} key={job.row}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={job.icon} /></svg>
            <strong>{job.title}</strong>
            <span>{job.detail}</span>
          </div>
          <div className={styles.pet} aria-hidden="true"
            style={{ left: `${job.position}%`, transitionDuration: `${travelTime}ms` }}>
            <div className={styles.sprite} data-row={walking || job.row}
              style={{ backgroundImage: `url(/nori/rows/${walking || job.row}.webp)` }} />
            <span className={styles.glint}>✦</span>
          </div>
          <button type="button" className={styles.pause} onClick={() => {
            setScene(visit(scene.index, scene.index));
            setPaused(!paused);
          }}
            aria-label={paused ? "Resume Nori’s routine" : "Pause Nori’s routine"}>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path fill="currentColor" d={paused ? "M5 3v14l12-7z" : "M5 4h3v12H5zm7 0h3v12h-3z"} />
            </svg>
          </button>
        </div>
        <div className={styles.tasks} role="group" aria-label="Give Nori a sample task">
          {jobs.map((task, index) => (
            <button key={task.row} type="button" aria-pressed={scene.index === index}
              onClick={() => setScene(visit(paused || reduced ? index : scene.index, index))}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d={task.icon} /></svg>
              {task.action}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
