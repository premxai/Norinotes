"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Field } from "@/components/auth/fields";
import { api, type Profile, type User } from "@/lib/api";
import { buildStarterFromProfile, copyOf, fromLines, readSaved, resumeToLatex, resumeToPlainText, resumeToPrintHtml, toLines, uid, type SavedResume } from "@/lib/resume-doc";
import { useWide } from "@/lib/use-wide";
import { count } from "@/lib/words";
import { CheckIcon, ChevronDownIcon, DownloadIcon, MoreIcon, PlusIcon } from "../Icons";
import { Segmented } from "../ui/Bits";
import { Button } from "../ui/Button";
import { Menu, menuItem } from "../ui/Menu";
import { Confirm } from "../ui/Over";
import { Loading, Note, Skeleton } from "../ui/States";
import { TextArea } from "../ui/TextArea";
import { useToast } from "../ui/Toast";

/* A resume written here: the form on the left, the page as it prints on the right. Kept in this browser. */

const WIDTH = 816; // US Letter at 96 px an inch
const HEIGHT = 1056;

export function Editor({ me }: { me: { user: User; profile: Profile } }) {
  const key = `norinote_base_resumes_v1:${me.user.email}`;
  const [list, setList] = useState<SavedResume[] | null>(null);
  const [kept, setKept] = useState(true);
  const [side, setSide] = useState<"write" | "look">("write");
  const [removing, setRemoving] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const page = useRef<HTMLIFrameElement>(null);
  const wide = useWide();
  const say = useToast();
  const starter = useRef(me);
  useEffect(() => {
    let live = true;
    void (async () => {
      let saved: SavedResume[] | null = null;
      try {
        saved = readSaved(localStorage.getItem(key));
      } catch {
        // Storage blocked: start from the Career Graph.
      }
      if (!saved) {
        const g = await api.graph();
        saved = [buildStarterFromProfile(starter.current.profile, starter.current.user.email ?? undefined, g.ok ? g.data.nodes : [])];
      }
      if (live) setList(saved);
    })();
    return () => void (live = false);
  }, [key]);
  const change = (next: SavedResume[]) => {
    setList(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setKept(true);
    } catch {
      setKept(false);
    }
  };
  if (!list)
    return (
      <>
        <Loading what="your resume" />
        <Skeleton className="h-[60dvh] w-full rounded-card" />
      </>
    );
  const r = list.find((x) => x.isDefault) ?? list[0]!;
  const set = (patch: Partial<SavedResume>) => {
    setNote(null);
    change(list.map((x) => (x.id === r.id ? { ...x, ...patch, updatedAt: new Date().toISOString() } : x)));
  };
  const show = (next: SavedResume[], id: string) => change(next.map((x) => ({ ...x, isDefault: x.id === id })));
  const add = (one: SavedResume) => show([...list, one], one.id);
  const print = () => {
    const w = page.current?.contentWindow;
    if (!w) return;
    w.focus();
    w.print();
  };
  const latex = () => {
    const url = URL.createObjectURL(new Blob([resumeToLatex(r)], { type: "application/x-tex;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(r.name || "resume").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.tex`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const more: [string, () => void][] = [
    ["Make a copy", () => add(copyOf(r, `${r.name} copy`))],
    ["Start an empty one", () => add({ ...copyOf(r, `Resume ${list.length + 1}`), targetRole: "", summary: "", experience: [], projects: [], education: [], skills: [], certifications: [] })],
    ["Download for LaTeX", latex],
    ...(list.length > 1 ? ([["Delete this one", () => setRemoving(true)]] as [string, () => void][]) : []),
  ];
  return (
    <div className="flex flex-col gap-(--gap)">
      <div className="flex flex-wrap items-center gap-3">
        {list.length > 1 ? (
          <Menu
            button={
              <>
                <span className="truncate">{r.name || "Untitled"}</span>
                <ChevronDownIcon size={18} />
              </>
            }
            label={`${r.name || "Untitled"}, choose another resume`}
            buttonClass="flex min-h-11 max-w-72 items-center gap-2 rounded-input border border-line-strong px-4 text-md font-semibold text-ink hover:bg-soft"
          >
            {(close) =>
              list.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={x.id === r.id}
                  className={menuItem}
                  onClick={() => {
                    show(list, x.id);
                    close();
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">{x.name || "Untitled"}</span>
                  {x.id === r.id && <CheckIcon size={18} className="text-grass" />}
                </button>
              ))
            }
          </Menu>
        ) : (
          <p className="text-md text-ink-2">{kept ? "It starts from your Career Graph, and is kept in this browser." : ""}</p>
        )}
        <div className="flex flex-wrap items-center gap-3 tablet:ml-auto max-tablet:w-full">
          <Button
            busyText="Giving it to Nori…"
            onClick={async () => {
              const text = resumeToPlainText(r);
              if (text.trim().length < 20) return setNote({ tone: "error", text: "Write a little more first." });
              const done = await api.resumeText(text);
              setNote(done.ok ? { tone: "ok", text: done.data.note ?? "Nori read it. Your Career Graph has what is new." } : { tone: "error", text: done.error });
            }}
          >
            Use it in Nori
          </Button>
          <Button look="main" onClick={print}>
            <DownloadIcon size={18} />
            Save as PDF
          </Button>
          <Menu align="right" button={<MoreIcon size={20} />} label="More" buttonClass="grid size-11 place-items-center rounded-input text-ink hover:bg-soft">
            {(close) =>
              more.map(([label, run]) => (
                <button
                  key={label}
                  type="button"
                  role="menuitem"
                  className={menuItem}
                  onClick={() => {
                    close();
                    run();
                  }}
                >
                  {label}
                </button>
              ))
            }
          </Menu>
        </div>
      </div>
      {!kept && <Note tone="error">This browser did not keep your last change. Save it as a PDF before you leave.</Note>}
      {note && <Note tone={note.tone}>{note.text}</Note>}
      {!wide && (
        <Segmented
          label="Show"
          options={[
            { id: "write", label: "Write" },
            { id: "look", label: "See the page" },
          ]}
          value={side}
          onChange={setSide}
        />
      )}
      <div className="grid grid-cols-1 items-start gap-(--gap) laptop:grid-cols-2 desktop:gap-8">
        <div className={wide || side === "write" ? "" : "hidden"}>
          <Form key={r.id} r={r} set={set} />
        </div>
        <Sheet ref={page} html={resumeToPrintHtml(r)} hidden={!wide && side === "write"} />
      </div>
      {removing && (
        <Confirm
          title="Delete this resume?"
          yes="Delete it"
          look="danger"
          onClose={() => setRemoving(false)}
          onYes={() => {
            const rest = list.filter((x) => x.id !== r.id);
            show(rest, rest[0]!.id);
            setRemoving(false);
            say(`Deleted “${r.name}”.`, { action: { label: "Undo", run: () => change(list) } });
          }}
        >
          <p className="[overflow-wrap:anywhere]">“{r.name}” is only kept in this browser.</p>
        </Confirm>
      )}
    </div>
  );
}

/** The page as it prints, drawn small enough to fit its column. It keeps up a moment after the typing stops. */
function Sheet({ ref, html, hidden }: { ref: React.RefObject<HTMLIFrameElement | null>; html: string; hidden: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.6);
  const [tall, setTall] = useState(HEIGHT);
  const [shown, setShown] = useState(html);
  useEffect(() => {
    const t = setTimeout(() => setShown(html), 350);
    return () => clearTimeout(t);
  }, [html]);
  useEffect(() => {
    if (!box.current) return;
    const seen = new ResizeObserver(([e]) => e && e.contentRect.width && setScale(Math.min(1, e.contentRect.width / WIDTH)));
    seen.observe(box.current);
    return () => seen.disconnect();
  }, []);
  // A little over still prints on one page: the browser's text and its print differ by a hair.
  const pages = Math.max(1, Math.ceil((tall - 12) / HEIGHT));
  return (
    // Off to the side rather than not drawn, so it can always be printed.
    <div className={hidden ? "sr-only" : "min-w-0 laptop:sticky laptop:top-6"} aria-hidden={hidden || undefined}>
      <div ref={box} className="overflow-hidden rounded-input border border-line bg-[#ffffff]" style={{ height: Math.max(tall, HEIGHT) * scale }}>
        <iframe
          ref={ref}
          title="Your resume as it prints"
          sandbox="allow-same-origin allow-modals"
          srcDoc={shown}
          tabIndex={-1}
          onLoad={(e) => setTall(e.currentTarget.contentDocument?.body.scrollHeight ?? HEIGHT)}
          className="pointer-events-none block origin-top-left border-0"
          style={{ width: WIDTH, height: Math.max(tall, HEIGHT), transform: `scale(${scale})` }}
        />
      </div>
      <p className="pt-2 text-sm text-ink-2">{pages === 1 ? "It fits on one page." : `It takes ${count(pages, "page")}. Most employers like one or two.`}</p>
    </div>
  );
}

function Form({ r, set }: { r: SavedResume; set: (patch: Partial<SavedResume>) => void }) {
  const contact = (k: keyof SavedResume["contact"], label: string, type = "text") => <Field id={`c-${k}`} type={type} label={label} value={r.contact[k]} onChange={(e) => set({ contact: { ...r.contact, [k]: e.target.value } })} />;
  return (
    <div className="divide-y divide-line rounded-card border border-line">
      <Part title="About you" open>
        <Field id="r-name" label="Name of this resume" hint="Only you see this." value={r.name} onChange={(e) => set({ name: e.target.value })} />
        <Field id="r-full" label="Your name" autoComplete="name" value={r.fullName} onChange={(e) => set({ fullName: e.target.value })} />
        <Two>
          {contact("email", "Email", "email")}
          {contact("phone", "Phone", "tel")}
          {contact("location", "City and state")}
          {contact("linkedin", "LinkedIn", "url")}
          {contact("website", "Website", "url")}
          {contact("github", "GitHub", "url")}
        </Two>
        <TextArea id="r-summary" label="A few words about you" hint="Two or three lines. You can leave it out." value={r.summary} onChange={(e) => set({ summary: e.target.value })} />
      </Part>
      <Part title="Work" n={r.experience.length}>
        <Items
          items={r.experience}
          one="job"
          name={(x) => [x.title, x.company].filter(Boolean).join(", ")}
          blank={() => ({ id: uid(), company: "", companyUrl: "", title: "", titleUrl: "", location: "", start: "", end: "", bullets: [] })}
          onChange={(experience) => set({ experience })}
        >
          {(x, put) => (
            <>
              <Two>
                <Field id={`${x.id}-t`} label="Your job" value={x.title} onChange={(e) => put({ title: e.target.value })} />
                <Field id={`${x.id}-c`} label="Company" value={x.company} onChange={(e) => put({ company: e.target.value })} />
                <Field id={`${x.id}-s`} label="Started" placeholder="Mar 2022" value={x.start} onChange={(e) => put({ start: e.target.value })} />
                <Field id={`${x.id}-e`} label="Ended" placeholder="Present" value={x.end} onChange={(e) => put({ end: e.target.value })} />
                <Field id={`${x.id}-l`} label="Place" value={x.location} onChange={(e) => put({ location: e.target.value })} />
                <Field id={`${x.id}-u`} type="url" label="Company website" value={x.companyUrl} onChange={(e) => put({ companyUrl: e.target.value })} />
              </Two>
              <TextArea id={`${x.id}-b`} label="What you did" hint="One thing on each line." value={toLines(x.bullets)} onChange={(e) => put({ bullets: fromLines(e.target.value, x.bullets) })} />
            </>
          )}
        </Items>
      </Part>
      <Part title="School" n={r.education.length}>
        <Items items={r.education} one="school" name={(x) => [x.degree, x.school].filter(Boolean).join(", ")} blank={() => ({ id: uid(), school: "", degree: "", field: "", location: "", start: "", end: "" })} onChange={(education) => set({ education })}>
          {(x, put) => (
            <Two>
              <Field id={`${x.id}-n`} label="School" value={x.school} onChange={(e) => put({ school: e.target.value })} />
              <Field id={`${x.id}-d`} label="Degree" value={x.degree} onChange={(e) => put({ degree: e.target.value })} />
              <Field id={`${x.id}-f`} label="What you studied" value={x.field} onChange={(e) => put({ field: e.target.value })} />
              <Field id={`${x.id}-l`} label="Place" value={x.location} onChange={(e) => put({ location: e.target.value })} />
              <Field id={`${x.id}-s`} label="Started" value={x.start} onChange={(e) => put({ start: e.target.value })} />
              <Field id={`${x.id}-e`} label="Ended" value={x.end} onChange={(e) => put({ end: e.target.value })} />
            </Two>
          )}
        </Items>
      </Part>
      <Part title="Projects" n={r.projects.length}>
        <Items items={r.projects} one="project" name={(x) => x.name} blank={() => ({ id: uid(), name: "", linkLabel: "", url: "", bullets: [] })} onChange={(projects) => set({ projects })}>
          {(x, put) => (
            <>
              <Field id={`${x.id}-n`} label="Name" value={x.name} onChange={(e) => put({ name: e.target.value })} />
              <Two>
                <Field id={`${x.id}-u`} type="url" label="Link" value={x.url} onChange={(e) => put({ url: e.target.value })} />
                <Field id={`${x.id}-l`} label="Words for the link" placeholder="Link" value={x.linkLabel} onChange={(e) => put({ linkLabel: e.target.value })} />
              </Two>
              <TextArea id={`${x.id}-b`} label="What you did" hint="One thing on each line." value={toLines(x.bullets)} onChange={(e) => put({ bullets: fromLines(e.target.value, x.bullets) })} />
            </>
          )}
        </Items>
      </Part>
      <Part title="Skills" n={r.skills.length}>
        <Items items={r.skills} one="group" name={(x) => x.group || x.items} blank={() => ({ id: uid(), group: "", items: "" })} onChange={(skills) => set({ skills })}>
          {(x, put) => (
            <>
              <Field id={`${x.id}-g`} label="Group" placeholder="Design" value={x.group} onChange={(e) => put({ group: e.target.value })} />
              <TextArea id={`${x.id}-i`} label="Skills" hint="Put a comma between them." value={x.items} onChange={(e) => put({ items: e.target.value })} />
            </>
          )}
        </Items>
      </Part>
      <Part title="Certificates" n={r.certifications.length}>
        <TextArea id="r-certs" label="Your certificates" hint="One on each line." value={r.certifications.join("\n")} onChange={(e) => set({ certifications: e.target.value ? e.target.value.split("\n") : [] })} />
      </Part>
    </div>
  );
}

const Two = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-1 gap-5 tablet:grid-cols-2">{children}</div>;

function Part({ title, n, open, children }: { title: string; n?: number; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group/part">
      <summary className="flex min-h-15 cursor-pointer items-center gap-3 rounded-input px-5 tablet:px-6">
        <h2 className="font-semibold text-card text-ink">{title}</h2>
        {!!n && <span className="text-sm text-ink-2 tabular-nums">{n}</span>}
        <ChevronDownIcon size={20} className="ml-auto text-ink-2 transition-transform group-open/part:rotate-180" />
      </summary>
      <div className="flex flex-col gap-5 px-5 pt-1 pb-6 tablet:px-6">{children}</div>
    </details>
  );
}

function Items<T extends { id: string }>({ items, one, name, blank, onChange, children }: { items: T[]; one: string; name: (x: T) => string; blank: () => T; onChange: (items: T[]) => void; children: (x: T, put: (patch: Partial<T>) => void) => ReactNode }) {
  const [fresh, setFresh] = useState<string | null>(null);
  const say = useToast();
  return (
    <div className="flex flex-col gap-3">
      {items.map((x) => (
        <details key={x.id} open={x.id === fresh || undefined} className="group/item rounded-row border border-line">
          <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-row px-4 py-2 text-md font-semibold text-ink">
            <span className="min-w-0 truncate">{name(x) || `New ${one}`}</span>
            <ChevronDownIcon size={18} className="flex-none text-ink-2 transition-transform group-open/item:rotate-180" />
          </summary>
          <div className="flex flex-col gap-5 px-4 pt-2 pb-5">
            {children(x, (patch) => onChange(items.map((y) => (y.id === x.id ? { ...y, ...patch } : y))))}
            <button
              type="button"
              className="link self-start text-sm"
              onClick={() => {
                onChange(items.filter((y) => y.id !== x.id));
                say(`Took out ${name(x) || `the ${one}`}.`, { action: { label: "Undo", run: () => onChange(items) } });
              }}
            >
              Take out this {one}
            </button>
          </div>
        </details>
      ))}
      <Button
        className="self-start"
        onClick={() => {
          const x = blank();
          setFresh(x.id);
          onChange([...items, x]);
        }}
      >
        <PlusIcon size={18} />
        Add a {one}
      </Button>
    </div>
  );
}
