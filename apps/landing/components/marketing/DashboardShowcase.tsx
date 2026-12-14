"use client";

import { useState } from "react";
import { StatusChip } from "../app/v2/StatusChip";
import s from "./DashboardShowcase.module.css";

const jobs = [
  {
    company: "Foldway", role: "Product Designer", location: "Remote, US",
    salary: "$145k–$175k", fit: 96, minutes: 38,
    color: "#354d88", mark: "M4 6 18 2v6L4 12zm0 9 10-3v6L4 22z",
    need: "Make it easier for new customers to finish setting up their accounts.",
    before: "Redesigned account setup after 12 user interviews. Completion rose from 68% to 84%.",
    after: "Raised account setup completion from 68% to 84% by redesigning onboarding around findings from 12 user interviews.",
  },
  {
    company: "Sunpatch", role: "Senior UX Designer", location: "New York, NY",
    salary: "$160k–$190k", fit: 93, minutes: 12,
    color: "#bc7030", mark: "M10 1h4v6l4-4 3 3-4 4h6v4h-6l4 4-3 3-4-4v6h-4v-6l-4 4-3-3 4-4H1v-4h6L3 6l3-3 4 4z",
    need: "Use research to help shoppers get through checkout on mobile.",
    before: "Worked on mobile checkout. Ran 8 usability tests and cut the flow from 5 steps to 3.",
    after: "Simplified mobile checkout from 5 steps to 3 using insights from 8 usability tests.",
  },
  {
    company: "Loomfern", role: "Design Systems Lead", location: "Remote, US",
    salary: "$165k–$195k", fit: 91, minutes: 54,
    color: "#276457", mark: "M2 4q10 0 10 10Q2 14 2 4m20-2q0 10-9 10Q13 2 22 2m0 11q0 9-11 9 0-9 11-9",
    need: "Build a shared component library for several product teams.",
    before: "Built 32 accessible components in Figma. Four product teams use the library.",
    after: "Built a shared Figma library of 32 accessible components used by four product teams.",
  },
  {
    company: "Arcwell Studio", role: "Interaction Designer", location: "Brooklyn, NY",
    salary: "$135k–$160k", fit: 88, minutes: 23,
    color: "#b94d34", mark: "M2 21V12a10 10 0 0 1 20 0v9h-5V12a5 5 0 0 0-10 0v9zm8 0v-9a2 2 0 0 1 4 0v9z",
    need: "Prototype and test new ways to navigate a mobile app.",
    before: "Tested 3 navigation prototypes with 15 people before our mobile app launch.",
    after: "Evaluated 3 mobile navigation prototypes with 15 participants before launch.",
  },
] as const;

export function DashboardShowcase() {
  const [job, setJob] = useState<(typeof jobs)[number]>(jobs[0]);
  const [newest, setNewest] = useState(false);
  const [step, setStep] = useState(0);
  const rows = newest ? [...jobs].sort((a, b) => a.minutes - b.minutes) : jobs;

  return (
    <section id="demo" className={s.section} aria-labelledby="demo-title">
      <h2 id="demo-title">From job match to application.</h2>
      <p className={s.intro}>Pick a job to see why it fits, compare resume edits, and review the application.</p>
      <div className={s.dashboard}>
        <div className={s.bar}>
          <strong>Norinote</strong>
          <span>Sample workspace</span>
          <span className={s.avatar}>AP</span>
        </div>
        <div className={s.columns}>
          <div className={s.stream}>
            <div className={s.toolbar}>
              <h3>Job stream</h3>
              <select aria-label="Sort jobs" value={newest ? "time" : "fit"}
                onChange={(event) => setNewest(event.target.value === "time")}>
                <option value="fit">Best match</option>
                <option value="time">Newest</option>
              </select>
            </div>
            {rows.map((item) => (
              <button key={item.company} type="button" className={s.row}
                aria-pressed={job === item}
                onClick={() => { setJob(item); setStep(0); }}>
                <svg aria-hidden="true" viewBox="0 0 24 24" style={{ background: item.color }}>
                  <path d={item.mark} fill="white" />
                </svg>
                <span>
                  <strong>{item.role}</strong>
                  <span>{item.company} · {item.location}</span>
                </span>
                <span className={s.score}>
                  <b>{item.fit}% fit</b>
                  <span>{item.minutes}m ago</span>
                </span>
              </button>
            ))}
          </div>
          <div className={s.detail}>
            <div className={s.steps} role="group" aria-label="Application steps">
              {["Match", "Resume", "Review"].map((label, index) => (
                <button key={label} type="button" aria-current={index === Math.min(step, 2) ? "step" : undefined}
                  onClick={() => setStep(index)}>
                  <span>{index + 1}</span>{label}
                </button>
              ))}
            </div>
            <div className={s.content} aria-live="polite" aria-atomic="true">
              <h3>{job.role} at {job.company}</h3>
              <p>{job.location} · {job.salary}</p>
              {step === 0 && (
                <>
                  <h4>What the team needs</h4>
                  <p>{job.need}</p>
                  <h4>Why you match</h4>
                  <p>{job.after}</p>
                </>
              )}
              {step === 1 && (
                <>
                  <h4>Before</h4>
                  <p>{job.before}</p>
                  <h4>Tailored for {job.company}</h4>
                  <p className={s.edit}>{job.after}</p>
                </>
              )}
              {step >= 2 && (
                <>
                  <h4>Applicant</h4>
                  <p>Alex Park · alex@example.com</p>
                  <h4>Resume excerpt</h4>
                  <p>{job.after}</p>
                  {step === 3 && <div className={s.done}>
                    <StatusChip tone="done" className={s.chip}>Approved</StatusChip>
                    Demo only. Nothing was sent.
                  </div>}
                </>
              )}
            </div>
            <button type="button" className={s.next} onClick={() => setStep((step + 1) % 4)}>
              {["Compare resume edits", "Review application", "Approve sample", "Try again"][step]}
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>
      </div>
      {process.env.NODE_ENV === "development" && (
        <a className={s.preview} href="/jobs?demo=1" target="_blank" rel="noopener noreferrer">
          Open the full local demo ↗
        </a>
      )}
    </section>
  );
}
