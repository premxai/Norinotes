"use client";

import { useEffect, useState } from "react";
import { Field, FormError } from "@/components/auth/fields";
import { api, type GraphEdge, type GraphNode } from "@/lib/api";
import { dates, used } from "@/lib/graph-words";
import { count, day } from "@/lib/words";
import { ChevronDownIcon, EditIcon } from "../Icons";
import { Switch } from "../ui/Bits";
import { Button } from "../ui/Button";
import { Confirm, Dialog } from "../ui/Over";
import { TextArea, tooLong } from "../ui/TextArea";
import { useToast } from "../ui/Toast";
import { GRAPH_KIND_MAP, kindOfNode, titleOfNode } from "./GraphCanvas";
import { Dot } from "./Dot";

const FROM: Record<string, string> = { resume: "Your resume", user: "You added it", linkedin_export: "Your LinkedIn file", linkedin: "LinkedIn", linkedin_api: "LinkedIn", github: "GitHub", site: "Your website", portfolio_firecrawl: "Your website", web_exa: "The web", orcid: "ORCID" };
const fold = "flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm font-semibold text-ink";
const MOST = 12;

export function Details({ node, graph, only, onOnly, onOpen, onChanged, onGone }: {
  node: GraphNode;
  graph: { nodes: GraphNode[]; edges: GraphEdge[] };
  /** Whether the picture shows only this one and its neighbours; null where there is no picture. */
  only: boolean | null;
  onOnly: (v: boolean) => void;
  onOpen: (id: string) => void;
  onChanged: () => Promise<unknown>;
  onGone: () => void;
}) {
  const kind = kindOfNode(node);
  const title = titleOfNode(node);
  const [asking, setAsking] = useState<"edit" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const say = useToast();
  const near = new Set(graph.edges.flatMap((e) => (e.src === node.id ? [e.dst] : e.dst === node.id ? [e.src] : [])));
  const with_ = graph.nodes.filter((n) => near.has(n.id));
  const quotes = (node.supports ?? []).filter((s) => s.sourceQuote);
  const quote = !quotes.length && node.sourceQuote ? node.sourceQuote : null;
  const when = kind === "skill" ? used(node.props) : [node.props.org, dates(node)].filter(Boolean).join(", ");
  const from = node.origin ? (FROM[node.origin.kind] ?? node.origin.label) : null;
  return (
    <div className="flex min-h-full flex-col gap-5">
      <div className="flex flex-col gap-1">
        <p className="flex items-center gap-2 text-sm text-ink-2">
          <Dot kind={kind} />
          {GRAPH_KIND_MAP.get(kind)!.one}
        </p>
        <h2 className="mt-1.5 text-[1.125rem] leading-6 font-semibold text-ink [overflow-wrap:anywhere]">{title}</h2>
        {when && <p className="text-sm text-ink-2 [overflow-wrap:anywhere]">{when}</p>}
      </div>
      {node.props.statement && node.props.statement !== title && (
        <section>
          <h3 className="pb-1.5 text-sm font-semibold text-ink">What you did</h3>
          <p className="text-md whitespace-pre-line text-ink [overflow-wrap:anywhere]">{node.props.statement}</p>
        </section>
      )}
      {with_.length > 0 && (
        <section aria-label="Goes with">
          <h3 className="pb-2 text-sm font-semibold text-ink">Goes with</h3>
          <ul className="flex flex-wrap gap-1.5">
            {with_.slice(0, all ? undefined : MOST).map((n) => (
              <li key={n.id} className="max-w-full">
                <button type="button" onClick={() => onOpen(n.id)} className="flex min-h-9 max-w-full items-center gap-2 rounded-[8px] bg-soft px-2.5 text-sm text-ink hover:bg-soft-2 laptop:min-h-6.5">
                  <Dot kind={kindOfNode(n)} />
                  <span className="truncate">{titleOfNode(n)}</span>
                </button>
              </li>
            ))}
          </ul>
          {with_.length > MOST && !all && (
            <button type="button" className="link mt-3 text-sm" onClick={() => setAll(true)}>
              Show all {with_.length}
            </button>
          )}
          {only !== null && (
            <div className="mt-4">
              <Switch on={only} onChange={onOnly} label="Show only these" />
            </div>
          )}
        </section>
      )}
      {(from || quotes.length > 0 || quote) && (
        <details className="group">
          <summary className={fold}>
            Where it comes from
            <ChevronDownIcon size={18} className="text-ink-2 transition-transform group-open:rotate-180" />
          </summary>
          <div className="flex flex-col gap-3 pt-1 pb-2 text-sm text-ink-2 [overflow-wrap:anywhere]">
            {from && <p>{from}</p>}
            {quote && <blockquote className="border-l-2 border-line pl-3">{quote}</blockquote>}
            {quotes.map((s) => (
              <blockquote key={s.id + s.revision} className="border-l-2 border-line pl-3">
                {s.sourceQuote}
              </blockquote>
            ))}
            {kind !== "skill" && <History ids={node.supports?.length ? node.supports.map((s) => s.id) : [node.id]} />}
          </div>
        </details>
      )}
      {kind === "skill" ? (
        <p className="mt-auto text-sm text-ink-2">Skills come from your jobs and projects. To change one, change the work it goes with.</p>
      ) : (
        <div className="mt-auto flex flex-wrap gap-2.5 pt-2">
          <Button onClick={() => setAsking("edit")}>
            <EditIcon size={16} className="text-ink-2" />
            Fix it
          </Button>
          <Button
            onClick={() => {
              setError(null);
              setAsking("remove");
            }}
          >
            Take it out
          </Button>
        </div>
      )}
      {asking === "edit" && (
        <Edit
          node={node}
          onClose={() => setAsking(null)}
          onSaved={async () => {
            await onChanged();
            setAsking(null);
            say("Saved.");
          }}
        />
      )}
      {asking === "remove" && (
        <Confirm
          title="Take this out?"
          yes="Take it out"
          look="danger"
          busyText="Taking it out…"
          error={error}
          onClose={() => setAsking(null)}
          onYes={async () => {
            const r = await api.removeNode(node.id);
            if (!r.ok) return setError(r.error);
            say(`Took out “${title}”.`);
            onGone();
          }}
        >
          <p className="[overflow-wrap:anywhere]">
            Nori will no longer use “{title}” on resumes or answers. You can add it again later.
          </p>
        </Confirm>
      )}
    </div>
  );
}

/** What this said before, newest first. */
function History({ ids }: { ids: string[] }) {
  const [asked, setAsked] = useState(false);
  const [rows, setRows] = useState<{ key: string; on: string; text: string }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = [...new Set(ids)].join();
  useEffect(() => {
    if (!asked) return;
    let live = true;
    void Promise.all(key.split(",").map((id) => api.pointHistory(id))).then((all) => {
      if (!live) return;
      const failed = all.find((r) => !r.ok);
      if (failed && !failed.ok) return setError(failed.error);
      const found = all.flatMap((r, i) => (r.ok ? r.data.revisions.map((v) => ({ key: `${i}-${v.revision}`, on: v.recordedAt, text: v.text })) : []));
      setRows(found.sort((a, b) => b.on.localeCompare(a.on)));
    });
    return () => void (live = false);
  }, [asked, key]);
  if (!asked)
    return (
      <button type="button" className="link self-start" onClick={() => setAsked(true)}>
        Show earlier versions
      </button>
    );
  if (error) return <p role="alert">{error}</p>;
  if (!rows) return <p role="status">Loading…</p>;
  if (rows.length < 2) return <p>There are no earlier versions.</p>;
  return (
    <ol className="flex flex-col gap-2">
      {rows.map((r) => (
        <li key={r.key}>
          <span className="block text-xs">{day(r.on)}</span>
          <span className="text-ink">{r.text}</span>
        </li>
      ))}
    </ol>
  );
}

type Period = { skill: string; startDate: string; endDate: string | null };

function Edit({ node, onClose, onSaved }: { node: GraphNode; onClose: () => void; onSaved: () => Promise<unknown> }) {
  // The server names a result from the resume after its text, so it has no title of its own.
  const untitled = node.type === "metric" && node.origin?.kind === "resume";
  const [title, setTitle] = useState(titleOfNode(node));
  const [org, setOrg] = useState(node.props.org ?? "");
  const [text, setText] = useState(node.props.statement ?? "");
  const [from, setFrom] = useState(node.startDate?.slice(0, 7) ?? "");
  const [to, setTo] = useState(node.endDate?.slice(0, 7) ?? "");
  const [periods, setPeriods] = useState<Period[]>(node.periods ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A year alone ("2019") cannot go in a month box; those dates stay as they are.
  const monthly = [node.startDate, node.endDate].every((d) => !d || /^\d{4}-\d{2}/.test(d));
  const skills = node.props.skills ?? [];
  async function save() {
    if (untitled ? !text.trim() : !title.trim()) return setError(untitled ? "Write what you did." : "Give it a name.");
    if (tooLong(text)) return setError(null); // the box says it
    if (to && !from) return setError("Add when it started too.");
    if (from && to && to < from) return setError("The end is before the start.");
    if (periods.some((p) => p.endDate && !p.startDate)) return setError("Add when you started using each skill that has an end.");
    setError(null);
    setBusy(true);
    const r = await api.editNode(node.id, {
      ...(untitled ? {} : { title: title.trim() }),
      org: org.trim() || null,
      statement: text.trim(),
      ...(monthly && (from !== (node.startDate?.slice(0, 7) ?? "") || to !== (node.endDate?.slice(0, 7) ?? "")) ? { startDate: from || null, endDate: to || null } : {}),
      periods: periods.filter((p) => p.startDate),
    });
    if (r.ok) await onSaved();
    else setError(r.error);
    setBusy(false);
  }
  const setPeriod = (skill: string, patch: Partial<Period>) =>
    setPeriods((all) => [...all.filter((p) => p.skill !== skill), { skill, startDate: "", endDate: null, ...all.find((p) => p.skill === skill), ...patch }]);
  return (
    <Dialog title={`Fix this ${GRAPH_KIND_MAP.get(kindOfNode(node))!.one.toLowerCase()}`} onClose={onClose}>
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void save();
        }}
      >
        {!untitled && <Field id="edit-title" label="Name" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />}
        <Field id="edit-org" label="Company, school or place" maxLength={200} value={org} onChange={(e) => setOrg(e.target.value)} />
        {monthly && (
          <div className="grid grid-cols-1 gap-4 tablet:grid-cols-2">
            <Field id="edit-from" type="month" label="Started" value={from} onChange={(e) => setFrom(e.target.value)} />
            <Field id="edit-to" type="month" label="Ended" hint="Leave empty if you still do it" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        )}
        <TextArea id="edit-text" label="What you did" most={2000} value={text} onChange={(e) => setText(e.target.value)} />
        {skills.length > 0 && (
          <details className="group">
            <summary className={fold}>
              When you used {count(skills.length, "skill")}
              <ChevronDownIcon size={18} className="text-ink-2 transition-transform group-open:rotate-180" />
            </summary>
            <div className="flex flex-col gap-4 pt-2">
              {skills.map((skill, i) => {
                const p = periods.find((x) => x.skill === skill);
                return (
                  <fieldset key={skill} className="grid grid-cols-2 gap-3">
                    <legend className="pb-1 text-sm font-semibold text-ink [overflow-wrap:anywhere]">{skill}</legend>
                    <Field id={`from-${i}`} type="month" label={<span className="text-sm font-normal">From</span>} value={p?.startDate ?? ""} onChange={(e) => setPeriod(skill, { startDate: e.target.value })} />
                    <Field id={`to-${i}`} type="month" label={<span className="text-sm font-normal">To</span>} value={p?.endDate ?? ""} onChange={(e) => setPeriod(skill, { endDate: e.target.value || null })} />
                  </fieldset>
                );
              })}
            </div>
          </details>
        )}
        {error && <FormError>{error}</FormError>}
        <div className="flex gap-3">
          <Button type="submit" look="main" busy={busy} busyText="Saving…">
            Save
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}
