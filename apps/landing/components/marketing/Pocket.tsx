"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import styles from "./Pocket.module.css";

const controls = [
  {
    label: "Feed",
    row: "heart",
    message: "Mmm, peaches!",
    icon: "M12 8C3 2 0 17 9 21l3-1 3 1C24 17 21 2 12 8Zm0 0c0-4 2-6 6-6-1 4-3 5-6 6Z",
  },
  {
    label: "Explore",
    row: "search",
    message: "I spy a new job!",
    icon: "M15.5 15.5 21 21M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z",
  },
  {
    label: "Play",
    row: "hop",
    message: "One more jump!",
    icon: "m12 2 3 6.5 7 1-5 5 1 7-6-3.5-6 3.5 1-7-5-5 7-1Z",
  },
] as const;

export function Pocket() {
  const [reaction, setReaction] = useState<(typeof controls)[number] | null>(null);
  const [press, setPress] = useState(0);

  useEffect(() => {
    if (!reaction) return;
    const timer = window.setTimeout(() => setReaction(null), 3400);
    return () => window.clearTimeout(timer);
  }, [reaction, press]);

  return (
    <section id="pocket" className={styles.section} aria-labelledby="pocket-title">
      <div className={styles.layout}>
        <div className={styles.device} role="group" aria-label="Play with Nori">
          <div className={styles.shell}>
            <span className={styles.brand} aria-hidden="true">nori</span>
            <div className={styles.rim}>
              <div className={styles.screen}>
                <svg aria-hidden="true" viewBox="0 0 120 92" className={styles.scene}>
                  <path fill="currentColor" d="M7 7h2v1h1V7h2v1h1v2l-3.5 3.5L6 10V8h1Zm9 0h2v1h1V7h2v1h1v2l-3.5 3.5L15 10V8h1Zm9 0h2v1h1V7h2v1h1v2l-3.5 3.5L24 10V8h1ZM101 7h11v2h2v3h-2v2h-11zm1 1v5h9V8zm1 1h5v3h-5z" />
                  <path fill="#ffffe0" opacity=".65" d="M5 35v-3h4v-3h3v-3h8v3h3v3h5v3zm80-9v-3h5v-4h9v2h3v2h4v3z" />
                  <path fill="#92b37b" d="M0 51h6v-4h6v-3h9v3h6v4h4v4h8v4h43v-6h7v-5h5v-4h6v-4h12v4h8v34H0Z" />
                  <path fill="#c5d994" d="M0 58h22v4h74v-4h24v20H0Z" />
                  <path stroke="#648455" fill="none" d="M11 66h2v2h2v-3m11 6h2v2h2v-3m70-4h2v2h2v-3" />
                </svg>
                <span key={press} aria-hidden="true" className={styles.sprite} data-row={reaction?.row ?? "idle"} />
                <span className={styles.message} role="status">{reaction?.message ?? "Hi, I’m Nori!"}</span>
              </div>
            </div>
            <div className={styles.controls}>
              {controls.map((control) => (
                <button
                  type="button"
                  key={control.label}
                  onClick={() => {
                    setReaction(control);
                    setPress((count) => count + 1);
                  }}
                >
                  <span className={styles.key}>
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d={control.icon} />
                    </svg>
                  </span>
                  {control.label}
                </button>
              ))}
            </div>
            <span className={styles.speaker} aria-hidden="true" />
          </div>
        </div>
        <div className={styles.copy}>
          <h2 id="pocket-title">A little company<br /> for the job hunt.</h2>
          <p>Nori finds jobs that fit you and gets your resume ready. You decide where to apply.</p>
          <p>Between applications, try giving Nori a peach.</p>
          <Link href="/signup">Get started with Nori <span aria-hidden="true">→</span></Link>
        </div>
      </div>
    </section>
  );
}
