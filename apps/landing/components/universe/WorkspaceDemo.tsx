"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { BriefcaseIcon, ChartIcon, FileTextIcon, HomeIcon, MaximizeIcon, NetworkIcon } from "../app/Icons";
import s from "./WorkspaceDemo.module.css";

const views = [
  { id: "overview", label: "Overview", Icon: HomeIcon,
    caption: "Check today’s activity, interview counts and response rate at a glance." },
  { id: "jobs", label: "Jobs", Icon: BriefcaseIcon,
    caption: "Compare salary ranges and see why Nori picked each role for Elena." },
  { id: "graph", label: "Career Graph", Icon: NetworkIcon,
    caption: "See how Elena’s skills connect to projects and results from her past roles." },
  { id: "applications", label: "Applications", Icon: ChartIcon,
    caption: "Find out which applications went through and which need Elena’s help." },
  { id: "details", label: "Details", Icon: FileTextIcon,
    caption: "Follow Elena’s Notion application up to the step she needs to finish herself." },
] as const;

// Positions in the original 1280 × 820 desktop viewport; mobile uses the tabs.
const shortcuts = [
  { view: 0, top: 94 }, { view: 1, top: 128 }, { view: 3, top: 197 }, { view: 2, top: 332 },
];

export function WorkspaceDemo() {
  const [active, setActive] = useState(0);
  const [zoom, setZoom] = useState(false);
  const viewer = useRef<HTMLDialogElement>(null);
  const current = views[active] ?? views[0];
  const tabs = useRef<HTMLDivElement>(null);

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case "ArrowUp":
      case "ArrowLeft": next = (index + views.length - 1) % views.length; break;
      case "ArrowDown":
      case "ArrowRight": next = (index + 1) % views.length; break;
      case "Home": next = 0; break;
      case "End": next = views.length - 1; break;
      default: return;
    }
    event.preventDefault();
    setActive(next);
    tabs.current?.querySelectorAll("button")[next]?.focus();
  }

  return (
    <section id="demo" className={s.demo} aria-labelledby="demo-title">
      <div className={s.layout}>
      <div className={s.sidebar}>
      <h2 id="demo-title">Your search, in one place.</h2>
      <p className={s.intro}>Explore the real Norinote dashboard with Elena’s sample data.</p>
      <div ref={tabs} className={s.tabs} role="tablist" aria-label="Dashboard tour">
        {views.map(({ id, label, Icon }, i) => (
          <button key={id} id={`demo-tab-${id}`} role="tab" type="button"
            aria-selected={active === i} aria-controls={`demo-panel-${id}`}
            tabIndex={active === i ? 0 : -1} onClick={() => setActive(i)}
            onKeyDown={event => navigate(event, i)}>
            <Icon size={18} />{label}
          </button>
        ))}
      </div>
      </div>
      {views.map(({ id, label, caption }, i) => (
        <div key={id} id={`demo-panel-${id}`} role="tabpanel" aria-labelledby={`demo-tab-${id}`}
          hidden={active !== i} tabIndex={0} className={s.panel}>
          <div className={s.capture}>
            <div>
            <picture>
            <source media="(max-width: 740px)" srcSet={`/tour/dashboard-${id}-mobile.webp`} width="780" height="1620" />
            <img src={`/tour/dashboard-${id}.webp`} alt={`Elena’s dashboard: ${label}`}
              width="1920" height="1230" loading="lazy" />
            </picture>
            {shortcuts.filter(link => link.view !== active).map(({ view, top }) => (
              <button type="button" className={s.shortcut} key={view}
                aria-label={`Show ${views[view]?.label} in the dashboard tour`}
                style={{ top: `${top / 8.2}%` }} onClick={() => setActive(view)} />
            ))}
            {id === "overview" && <button type="button" className={s.shortcut}
              style={{ left: "79%", top: "2%", width: "10%" }}
              aria-label="Browse jobs in the tour" onClick={() => setActive(1)} />}
            {id === "applications" && <button type="button" className={s.shortcut}
              style={{ left: "21%", top: "43%", width: "26%", height: "9%" }}
              aria-label="Open Notion application details" onClick={() => setActive(4)} />}
            </div>
          </div>
          <div className={s.caption}>
            <p>{caption}</p>
            <button type="button" aria-haspopup="dialog" onClick={() => viewer.current?.showModal()}>
              <MaximizeIcon size={16} /> Expand
            </button>
          </div>
        </div>
      ))}
      </div>
      <dialog ref={viewer} className={s.viewer} aria-label={`${current.label} dashboard preview`}
        onClose={() => setZoom(false)}
        onClick={event => { if (event.target === viewer.current) viewer.current.close(); }}>
        <header>
          <strong>{current.label}</strong>
          <button type="button" onClick={() => setZoom(!zoom)}>{zoom ? "Fit to screen" : "Zoom in"}</button>
          <button type="button" aria-label="Close preview" onClick={() => viewer.current?.close()}>×</button>
        </header>
        <div data-zoom={zoom} tabIndex={0}>
          <picture>
            <source media="(max-width: 740px) and (orientation: portrait)" srcSet={`/tour/dashboard-${current.id}-mobile.webp`} />
            <img src={`/tour/dashboard-${current.id}.webp`} alt={`Elena’s dashboard: ${current.label}`} />
          </picture>
        </div>
      </dialog>
    </section>
  );
}
