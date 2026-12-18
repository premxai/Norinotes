"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Autopilot } from "./Autopilot";
import { ObsidianGraphCanvas, type ObsidianGraphHandle } from "@/components/app/you/ObsidianGraphCanvas";
import type { GraphEdge, GraphNode } from "@/lib/api";
import s from "./Universe.module.css";

export type Opening = { company: string; title: string; location: string; published: string; url: string };
type Props = { jobs: Opening[]; workspace: ReactNode; story: ReactNode };

const paths = [
  { skill: "User research", project: "Customer interviews", role: "UX Researcher", company: "Figma", reason: "Maya interviewed 12 customers and spotted a problem they all shared. That’s the kind of listening a UX researcher does." },
  { skill: "Product design", project: "Customer insights dashboard", role: "Product Designer", company: "Linear", reason: "Maya turned messy customer feedback into a dashboard people could use. This design role needs someone who can make complex information feel simple." },
  { skill: "Data analysis", project: "Signup funnel study", role: "Product Analyst", company: "Stripe", reason: "Maya found where people got stuck during signup. A product analyst uses those same skills to help teams decide what to change." },
] as const;

function Arrow() {
  return <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden><path d="M3 10h14m-6-6 6 6-6 6" /></svg>;
}

function Brand() {
  return <Link href="/" className={s.brand}>
    <svg width="36" height="34" viewBox="0 0 40 38" aria-hidden>
      <path fill="#203f32" d="M2 24Q11 2 20 2t18 22q4 12-10 12H12Q-2 36 2 24" />
      <path fill="#fffdf8" d="M5 23Q13 5 20 5t15 18q3 9-9 9v-7H14v7Q2 32 5 23" />
      <circle cx="14" cy="18" r="1.6"/><circle cx="26" cy="18" r="1.6"/>
      <path d="M18 19q2 3 4 0" stroke="currentColor" fill="none" strokeWidth="1.4"/>
    </svg>nori
  </Link>;
}

function Mark({ company }: { company: string }) {
  if (company === "Figma") return <svg width="28" height="32" viewBox="0 0 20 30" aria-hidden>
    <path d="M10 0H5a5 5 0 0 0 0 10h5" fill="#f24e1e"/><path d="M10 0h5a5 5 0 0 1 0 10h-5" fill="#ff7262"/>
    <path d="M10 10H5a5 5 0 0 0 0 10h5" fill="#a259ff"/><circle cx="15" cy="15" r="5" fill="#1abcfe"/>
    <path d="M10 20H5a5 5 0 1 0 5 5" fill="#0acf83"/>
  </svg>;
  if (company === "Linear") return <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden>
    <circle cx="16" cy="16" r="15" fill="#555ad9"/><path d="M3 6l23 23M1 11l20 20M0 17l15 15" stroke="white" strokeWidth="1.8"/>
  </svg>;
  if (company === "Airbnb") return <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden>
    <path d="M16 23C5 13 27 13 16 23C9 32 0 29 5 19L12 5Q16 -1 20 5L27 19C32 29 23 32 16 23Z" fill="none" stroke="#ff5261" strokeWidth="2.4"/>
  </svg>;
  return <span aria-hidden className={s.stripe}>S</span>;
}

const animations = {
  wave: [6, 860], heart: [4, 1260], search: [6, 1720], celebrate: [8, 1170],
  walk: [8, 880], "walk-left": [8, 880], hop: [6, 940], idle: [6, 1260], read: [6, 1800],
} as const;

function Nori({ pose }: { pose: keyof typeof animations }) {
  const [frames, duration] = animations[pose];
  return <span key={pose} aria-hidden className={s.sprite} style={{
    backgroundImage: `url(/nori/rows/${pose}.webp)`, backgroundSize: `${frames * 100}% 100%`,
    animationDuration: `${duration}ms`, animationTimingFunction: `steps(${frames}, end)`,
    "--end": `${100 * frames / (frames - 1)}%`,
  } as React.CSSProperties} />;
}

// Feet travel only during the walk cycles. A pet or skill selection interrupts the walk.
const stroll = [
  ["wave", 0, 2], ["walk", 1, 2], ["search", 1, 1], ["hop", 1, 1],
  ["walk-left", 0, 2], ["idle", 0, 1], ["walk-left", -1, 2], ["read", -1, 1],
  ["wave", -1, 1], ["walk", 0, 2], ["hop", 0, 1],
] as const;

function MeadowNori({ pet, searching, onPet }: { pet: boolean; searching: boolean; onPet: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [step, setStep] = useState(0);
  const [pose, direction, repeats] = stroll[step] ?? stroll[0];
  const duration = animations[pose][1] * repeats;
  useEffect(() => {
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    const update = () => setRunning(visible && !document.hidden && !preference.matches);
    const observer = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
      update();
    });
    observer.observe(ref.current!);
    document.addEventListener("visibilitychange", update);
    preference.addEventListener("change", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
      preference.removeEventListener("change", update);
    };
  }, []);
  useEffect(() => {
    // Pause the horizontal travel as well as the sprite, including mid-stride.
    for (const animation of ref.current?.getAnimations() ?? []) {
      if (paused || !running || pet || searching) animation.pause();
      else animation.play();
    }
  }, [paused, running, pet, searching]);
  useEffect(() => {
    if (!running || paused || pet || searching) return;
    const timer = window.setTimeout(() => setStep(current => (current + 1) % stroll.length), duration);
    return () => clearTimeout(timer);
  }, [step, duration, running, paused, pet, searching]);
  return <>
    <button ref={ref} className={s.mascot} aria-label="Pet Nori" aria-pressed={pet} onClick={onPet}
      data-paused={paused || !running}
      style={{ transform: `translateX(calc(${direction} * var(--stride)))`, transitionDuration: `${duration}ms` }}>
      <Nori pose={pet ? "heart" : searching ? "search" : pose} />
    </button>
    <button className={s.motion} aria-label={paused ? "Resume Nori’s walk" : "Pause Nori’s walk"} onClick={() => setPaused(!paused)}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
        <path d={paused ? "M4 2L14 8 4 14Z" : "M3 2h3v12H3zM10 2h3v12h-3z"}/>
      </svg>
    </button>
  </>;
}

const links = [["Autopilot", "autopilot"], ["Explore demo", "demo"], ["Career graph", "graph"], ["How it works", "story"], ["Pricing", "pricing"]];

function JobRecording() {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  return <>
    <button className={s.secondary} aria-haspopup="dialog" onClick={() => {
      dialog.current?.showModal();
      void video.current?.play().catch(() => { /* Native controls remain available. */ });
    }}><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M4 2L14 8 4 14Z" fill="currentColor"/></svg>Watch demo</button>
    <dialog className={s.recording} aria-labelledby="tour-heading" ref={dialog}
      onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}
      onClose={() => {
        if (!video.current) return;
        video.current.pause();
        video.current.currentTime = 0;
      }}>
      <div>
        <header>
          <h2 id="tour-heading">A job search in Nori · Sample data</h2>
          <button aria-label="Close recording" onClick={() => dialog.current?.close()}>×</button>
        </header>
        <video width={1280} height={820} ref={video} src="/tour/job-search.mp4" controls playsInline muted preload="none" aria-describedby="tour-summary"/>
        <p id="tour-summary">Elena opens a job at Linear, checks why it fits, then reviews the answers Nori filled in. One question needs her input. Nothing is submitted.</p>
        <a href="#demo" onClick={() => dialog.current?.close()}>Explore the dashboard <Arrow/></a>
      </div>
    </dialog>
  </>;
}

function Hero({ onExplore }: { onExplore: (index: number) => void }) {
  const [menu, setMenu] = useState(false);
  const [selected, select] = useState<number | null>(null);
  const [pet, setPet] = useState(false);
  const active = selected === null ? null : paths[selected];
  useEffect(() => {
    if (!pet) return;
    const timeout = window.setTimeout(() => setPet(false), 5000);
    return () => clearTimeout(timeout);
  }, [pet]);
  function choose(i: number) {
    select(i === selected ? null : i);
    setPet(false);
  }
  return <section id="hero" className={s.hero} aria-label="Meet Nori">
    <header className={s.header} onKeyDown={e => { if (e.key === "Escape") setMenu(false); }}>
      <Brand />
      <nav id="home-links" className={menu ? s.open : undefined} aria-label="Main">
        {links.map(([label, id]) => <a key={id} href={`#${id}`} onClick={() => setMenu(false)}>{label}</a>)}
        <Link className={s.mobile} href="/signin">Sign in</Link>
      </nav>
      <div className={s.account}>
        <Link href="/signin">Sign in</Link>
        <Link className={s.primary} href="/signup">Get started <Arrow /></Link>
        <button className={s.mobile} aria-label="Navigation menu" aria-expanded={menu} aria-controls="home-links" onClick={() => setMenu(!menu)}>{menu ? "×" : "☰"}</button>
      </div>
    </header>
    <div className={s.intro}>
      <h1>Your next job is<br/><em>closer than you think.</em></h1>
      <p>Nori finds jobs that fit your experience, tailors your resume, and helps you apply on your terms.</p>
      <div className={s.actions}>
        <Link className={s.primary} href="/signup">Get started free <Arrow /></Link>
        <JobRecording/>
      </div>
    </div>
    <div className={s.field} aria-label="Sample career connections">
      <svg className={s.trails} viewBox="0 0 1000 300" preserveAspectRatio="none" fill="none" aria-hidden>
        <path d="M-50 230Q90 260 158 147T304 70Q410 99 500 228Q574 116 712 165T850 60Q885 -10 1050 76"/>
        <path d="M-20 2Q135 -5 158 147Q200 254 315 216T500 228Q648 295 712 165Q835 46 1008 288"/>
        <path d="M304 70Q278 149 315 216M712 165Q716 245 891 235"/>
        {[[62,26],[158,147],[304,70],[315,216],[712,165],[850,60],[891,235],[923,199]].map(([x,y]) => <circle key={x} cx={x} cy={y} r="5" />)}
      </svg>
      {([0,1] as const).map(i => <button key={i} className={`${s.role} ${i ? s.right : s.left}`} onClick={() => choose(i)} aria-pressed={selected === i}>
        <Mark company={paths[i].company}/><span>{paths[i].role}<small>{paths[i].company}</small></span><span aria-hidden>↗</span>
      </button>)}
      {paths.map(({ skill }, i) => <button key={skill} className={s.skill} data-index={i} onClick={() => choose(i)} aria-pressed={selected === i}>{skill}</button>)}
      <MeadowNori pet={pet} searching={!!active} onPet={() => { setPet(!pet); select(null); }} />
      <div aria-live="polite" className={s.message}>
        {active ? <a href="#graph" onClick={() => onExplore(paths.indexOf(active))}>See how {active.skill.toLowerCase()} connects to a role at {active.company} <Arrow /></a> : pet ? <a href="#demo">Explore the dashboard <Arrow /></a> : null}
      </div>
    </div>
  </section>;
}

function JobStream({ jobs }: { jobs: Opening[] }) {
  const [paused, setPaused] = useState(false);
  if (!jobs.length) return null;
  return <section className={s.stream} aria-label="Open roles from company job boards">
    <div className={s.jobs} data-paused={paused}>
      <div className={s.track} style={{ animationDuration: `${jobs.length * 12}s` }}>
        {[false, true].map(copy => (
          <div key={String(copy)} aria-hidden={copy}>
            {jobs.map(job => <a key={job.url} href={job.url} target="_blank" rel="noopener noreferrer"
              tabIndex={copy ? -1 : undefined} title={`${job.company} · ${job.title} · ${job.location}`}>
              <Mark company={job.company} />
              <strong>{job.company}</strong>
              <span>{job.title}</span>
              <small>{job.location}</small>
            </a>)}
          </div>
        ))}
      </div>
    </div>
    <button className={s.pauseJobs} aria-label={paused ? "Resume job scrolling" : "Pause job scrolling"} onClick={() => setPaused(!paused)}>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
        <path d={paused ? "M4 2L14 8 4 14Z" : "M3 2h3v12H3zM10 2h3v12h-3z"}/>
      </svg>
    </button>
  </section>;
}

const evidence = [
  ["12 interviews", "Survey design", "Usability tests"],
  ["Faster reporting", "Prototyping", "Design systems"],
  ["Signup drop-off", "SQL", "Data visualization"],
] as const;
const nodes: (GraphNode & { branch: number })[] = [];
const edges: GraphEdge[] = [];
function connect(src: string, dst: string) {
  edges.push({ id: `${src}-${dst}`, src, dst, type: "related" });
}
paths.forEach(({ project, role, skill }, branch) => {
  const add = (type: string, label: string, prefix = type) => {
    nodes.push({ id: `${prefix}${branch}`, type, label, props: {}, startDate: null, endDate: null, branch });
  };
  add("role", role);
  add("project", project);
  add("skill", skill);
  connect(`project${branch}`, `skill${branch}`);
  connect(`role${branch}`, `skill${branch}`);
  connect(`project${branch}`, `skill${(branch+1)%3}`);
  evidence[branch]?.forEach((label, i) => {
    add(i === 0 ? "metric" : "skill", label, `detail${i}`);
    connect(`detail${i}${branch}`, `project${branch}`);
    if (i) connect(`detail${i}${branch}`, `skill${branch}`);
  });
});
const noSearch = new Set<string>();

function Graph({ selected, onSelect }: { selected: string; onSelect: (id: string) => void }) {
  const graph = useRef<ObsidianGraphHandle>(null);
  const node = nodes.find(n => n.id === selected)!;
  const active = paths[node.branch] ?? paths[1];
  const related = edges.filter(e => e.src === selected || e.dst === selected)
    .map(e => nodes.find(n => n.id === (e.src === selected ? e.dst : e.src))!);
  function focus(id: string) {
    onSelect(id);
    graph.current?.flyTo(id);
  }
  return <section id="graph" className={s.graph}>
    <div className={s.wrap}>
      <div>
        <h2 className={s.title}>You’re more than a resume.</h2>
        <p>Explore Maya’s sample career map. Pick a skill or drag a dot to see how her work connects to a new role.</p>
        <div className={s.branches}>
          {paths.map(({skill}, i) => <button key={skill} aria-pressed={node.branch === i}
            onClick={() => focus(`skill${i}`)}>{skill}</button>)}
        </div>
        <div className={s.insight} aria-live="polite">
          <strong><Mark company={active.company}/>{active.role} · {active.company}</strong>
          <p>{active.reason}</p>
        </div>
        <Link className={s.secondary} href="/signup" aria-describedby="resume-next">
          <svg width="18" height="18" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.6" fill="none" aria-hidden>
            <path d="M10 13V2m-5 5 5-5 5 5M3 12v5h14v-5"/>
          </svg>
          Upload your resume to build your graph
        </Link>
        <p id="resume-next" className="text-small">Create a free account first, then upload your resume. Nori connects your skills, projects and past roles.</p>
      </div>
      <div className={s.network}>
        <ObsidianGraphCanvas embedded ariaLabel="Maya’s sample career graph" ref={graph} nodes={nodes} edges={edges} selectedId={selected}
          onSelect={onSelect} searchQuery="" searchMatches={noSearch}/>
        <div className={s.connections}>
          <Nori pose="search"/>
          <div>
            <strong aria-live="polite">{node.label} connects to</strong>
            <div className={s.branches}>
              {related.map(n => <button key={n.id} onClick={() => focus(n.id)}>{n.label} ↗</button>)}
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>;
}

const faqs = [
  ["Will Nori apply without asking me?", "You can review applications yourself. If you choose automatic applications, Nori follows the preferences and limits you set."],
  ["Can I use my existing resume?", "Yes. Upload it to get started, then review the experience, skills and projects Nori found before using them."],
  ["Where do the jobs come from?", "Nori checks employers’ own careers pages. The openings above link directly to those employers. The dashboard demo uses sample jobs so you can explore without sending an application."],
  ["Can I see what changed on my resume?", "Yes. Open the tailored resume to check the wording and details before you apply."],
  ["Can I apply from my phone?", "Yes. Connect Telegram in Settings to see job matches, apply or skip, and get interview alerts."],
  ["What happens to my information?", "Nori uses your profile to find matches and prepare applications. When you apply, your application details go to the employer. Our privacy policy explains what’s stored and how to request deletion."],
];

function Extras() {
  const [review, setReview] = useState(true);
  const [paused, setPaused] = useState(false);
  return <>
    <section className={s.extras} aria-label="Salary ranges, reminders and application settings">
      <div className={s.tiles}>
        <article><h3>Know the pay range.</h3><p>Compare listed salaries before you spend time applying.</p>
          <div className={s.chart} aria-hidden>{[12,22,27,39,50,75,80,98,89,75,71,50,36,20,18,10].map((n, i) => <i key={i} style={{height:`${n}%`}}/>)}</div>
          <small>Example salary range · $120k – $160k</small>
        </article>
        <article><h3>Remember to follow up.</h3><p>Keep the next step in sight, even on a busy week.</p>
          <div className={s.reminder}><Mark company="Linear"/><span>Product Designer<small>Follow up with Linear</small></span><b>Today</b></div>
        </article>
        <article><h3>Application settings</h3><p>Try these controls without changing your account.</p>
          <button role="switch" aria-checked={review} onClick={() => setReview(!review)}>Review before sending<i/></button>
          <button role="switch" aria-checked={paused} onClick={() => setPaused(!paused)}>Pause applications<i/></button>
        </article>
      </div>
    </section>
    <section className={s.info} id="pricing">
      <div><h2 className={s.title}>Free to start.</h2><p>Explore the demo without an account, or sign up to start your own search.</p>
        <Link className={s.primary} href="/signup">Get started free <Arrow /></Link>
      </div>
      <div id="faq"><h2>Common questions</h2>
        {faqs.map(([q,a]) => <details name="questions" key={q}><summary>{q}</summary><p>{a} {q === "What happens to my information?" && <Link href="/privacy">Read the privacy policy.</Link>}</p></details>)}
      </div>
    </section>
  </>;
}

export function Universe({ jobs, workspace, story }: Props) {
  const [selected, setSelected] = useState("skill1");
  return <div className={s.page}>
    <main id="main">
      <Hero onExplore={i => setSelected(`skill${i}`)}/>
      <JobStream jobs={jobs}/>
      <Autopilot/>
      {workspace}
      <Graph selected={selected} onSelect={setSelected}/>
      {story}
      <Extras/>
      <section className={s.sunrise}>
        <h2 className={s.title}>Let’s see where your<br/>experience takes you.</h2>
        <Link className={s.primary} href="/signup">Meet my Nori <Arrow /></Link>
        <Nori pose="celebrate"/>
      </section>
    </main>
    <footer className={s.footer}><Brand/><a href="#demo">Demo</a><a href="#faq">FAQ</a><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><span>© Nori</span></footer>
  </div>;
}
