"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { MaximizeIcon } from "../app/Icons";
import styles from "./ApplicationStory.module.css";

const steps = [
  {
    id: "jobs", label: "Jobs", title: "Compare top picks",
    description: "Linear leads the list at 94%, just ahead of Stripe at 91%.",
    alt: "Nori’s Picks sorted by best match, with Linear and Stripe side by side.",
  },
  {
    id: "role", label: "Role", title: "Open the Linear role",
    description: "Check the salary range, remote options and what the team is building.",
    alt: "Linear’s Senior Product Engineer overview lists US remote work and $195k–$235k a year.",
  },
  {
    id: "fit", label: "Fit", title: "Look behind the score",
    description: "See how cutting dashboard latency from 240ms to 38ms fits the role.",
    alt: "Fit Breakdown matches TypeScript, React, latency improvements and design systems to the job.",
  },
  {
    id: "tracker", label: "Tracker", title: "Check other applications",
    description: "Ramp needs help and Notion is ready to send from your Chrome. Nothing was sent to Linear.",
    alt: "The Applications tracker shows existing sample applications at Ramp, Notion and Retool.",
  },
] as const;

const duration = 6000;
const end = duration * steps.length;
const desktop = {
  jobs: "/tour/dashboard-jobs.webp",
  role: "/tour/workflow-role-desktop.webp",
  fit: "/tour/workflow-fit-desktop.webp",
  tracker: "/tour/dashboard-applications.webp",
};

export function ApplicationStory() {
  const viewer = useRef<HTMLDialogElement>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const step = Math.min(Math.floor(time / duration), steps.length - 1);
  const current = steps[step] ?? steps[0];
  const finished = time === end;

  useEffect(() => {
    if (!playing || finished) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setTime((value) => Math.min(value + 100, end));
    }, 100);
    return () => window.clearInterval(timer);
  }, [playing, finished]);

  function replay() {
    setTime(0);
    setPlaying(true);
  }

  return (
    <section id="story" aria-labelledby="story-heading" className={styles.story}>
      <div className={styles.layout}>
        <div>
          <h2 id="story-heading">Watch Nori work.</h2>
          <p className={styles.intro}>Why is Linear a 94% match? Follow the evidence in Nori’s dashboard.</p>
          <ol className={styles.steps}>
            {steps.map(({ id, label, title, description }, index) => (
              <li key={id}>
                <button
                  type="button"
                  aria-current={step === index ? "step" : undefined}
                  aria-label={`${label}: ${title}. ${description}`}
                  onClick={() => {
                    setTime(index * duration);
                    setPlaying(false);
                  }}
                >
                  <span className={styles.number}>0{index + 1}</span>
                  <span className={styles.short}>{label}</span>
                  <span className={styles.long}>{title}<small>{description}</small></span>
                </button>
              </li>
            ))}
          </ol>
          <p className={styles.caption}>{current.description}</p>
        </div>
        <div className={styles.player}>
          <div className={styles.bar}>
            <strong>Product tour · Sample data</strong>
            <span aria-live="polite" aria-atomic="true">{current.label} · {step + 1}/{steps.length}</span>
          </div>
          <div className={styles.frames}>
            {steps.map(({ id, alt }, index) => (
              <picture key={id} data-active={index === step}>
                <source media="(min-width: 761px)" srcSet={desktop[id]} width={1920} height={1230} />
                <Image src={`/tour/workflow-${id}.webp`} width={1120} height={1152} unoptimized alt={index === step ? alt : ""} />
              </picture>
            ))}
          </div>
          <div className={styles.track}>
            <span style={{ transform: `scaleX(${time / end})` }} />
          </div>
          <div className={styles.controls}>
            <button type="button" onClick={finished ? replay : () => setPlaying(!playing)}>
              <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
                <path d={playing && !finished ? "M2 1h3v12H2zM9 1h3v12H9z" : "M2 1l11 6-11 6z"} />
              </svg>
              {finished ? "Replay" : playing ? "Pause" : "Play"}
            </button>
            {!finished && (
              <button type="button" onClick={replay} aria-label="Replay from the beginning" title="Replay">
                <svg width="19" height="19" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 3v5h5M3 8a7.2 7.2 0 1 1 .5 5" />
                </svg>
              </button>
            )}
            <button type="button" className={styles.expand} onClick={() => {
              setPlaying(false);
              viewer.current?.showModal();
            }}><MaximizeIcon size={16} /> Expand</button>
          </div>
        </div>
      </div>
      <dialog ref={viewer} className={styles.viewer} aria-label={current.title}
        onClick={e => { if (e.target === viewer.current) viewer.current.close(); }}>
        <header>{current.title}<button type="button" aria-label="Close preview" onClick={() => viewer.current?.close()}>×</button></header>
        <Image src={desktop[current.id]} width={1920} height={1230} alt={current.alt} unoptimized />
      </dialog>
    </section>
  );
}
