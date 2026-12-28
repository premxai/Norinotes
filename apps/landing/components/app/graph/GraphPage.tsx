"use client";

import { useSearchParams } from "next/navigation";
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { api, type GraphNode } from "@/lib/api";
import { dates, used } from "@/lib/graph-words";
import { useScrollMemory } from "@/lib/scroll-memory";
import { usePolling } from "@/lib/use-polling";
import { useWide } from "@/lib/use-wide";
import { MoreIcon, PlusIcon } from "../Icons";
import { Search, Segmented } from "../ui/Bits";
import { Button, ButtonLink } from "../ui/Button";
import { Menu, menuItem } from "../ui/Menu";
import { SidePanel } from "../ui/Over";
import { Page } from "../ui/Page";
import { Empty, ErrorState, Loading, Skeleton } from "../ui/States";
import { AddFact } from "./AddFact";
import { Details } from "./Details";
import { Dot } from "./Dot";
import { GRAPH_KINDS, GraphCanvas, kindOfNode, titleOfNode, type GraphHandle, type GraphKind } from "./GraphCanvas";
import { Review } from "./Review";
import { Sources } from "./Sources";

/*
 * /graph: everything Nori knows about the person's work, as dots and lines or as a list. Pressing one shows what it says,
 * where it came from and what it goes with. The address keeps the view, the kind, the search and the open one.
 */

const STEP = 60;
const wordsOf = (n: GraphNode) => `${titleOfNode(n)} ${n.props.org ?? ""} ${n.props.statement ?? ""}`.toLowerCase();

export function GraphPage() {
  const params = useSearchParams();
  const list = params.get("view") === "list";
  const kind = GRAPH_KINDS.find((k) => k.kind === params.get("show"))?.kind ?? null;
  const query = params.get("q") ?? "";
  const at = params.get("at");
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(location.search);
    for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v);
    else next.delete(k);
    history.replaceState(null, "", `/graph${next.size ? `?${next}` : ""}`);
  };
  const graph = usePolling("graph", api.graph, 300_000);
  const sources = usePolling("graph-sources", api.graphSources, (d) => (d?.sources.some((s) => s.status === "pending" || s.status === "reading") ? 4000 : 300_000));
  const review = usePolling("graph-review", api.reviewPoints, 300_000);
  const [over, setOver] = useState<"add" | "sources" | null>(null);
  const [only, setOnly] = useState(false);
  const wide = useWide();
  const canvas = useRef<GraphHandle>(null);
  useScrollMemory(!!graph.data);

  const data = graph.data;
  const q = useDeferredValue(query).trim().toLowerCase();
  const nodes = useMemo(() => (data?.nodes ?? []).filter((n) => !kind || kindOfNode(n) === kind), [data, kind]);
  const edges = useMemo(() => {
    const ids = new Set(nodes.map((n) => n.id));
    return (data?.edges ?? []).filter((e) => ids.has(e.src) && ids.has(e.dst));
  }, [data, nodes]);
  const found = useMemo(() => new Set(q ? nodes.filter((n) => wordsOf(n).includes(q)).map((n) => n.id) : []), [nodes, q]);
  const open = data?.nodes.find((n) => n.id === at) ?? null;
  const refresh = async () => void (await Promise.all([graph.refresh(), review.refresh(), sources.refresh()]));
  const choose = (id: string, fly = false) => {
    const node = data?.nodes.find((n) => n.id === id);
    // One it goes with can be of a kind that is filtered out: show them all, so it is there to see.
    set({ at: id, ...(kind && node && kindOfNode(node) !== kind ? { show: null } : {}) });
    if (fly) requestAnimationFrame(() => canvas.current?.flyTo(id));
  };

  const details = open && data && (
    <Details
      key={open.id}
      node={open}
      graph={data}
      only={list ? null : only}
      onOnly={setOnly}
      onOpen={(id) => choose(id, true)}
      onChanged={refresh}
      onGone={() => {
        set({ at: null });
        void refresh();
      }}
    />
  );
  const actions = (
    <>
      <Segmented
        label="Show as"
        options={[
          { id: "graph", label: "Graph" },
          { id: "list", label: "List" },
        ]}
        value={list ? "list" : "graph"}
        onChange={(v) => set({ view: v === "list" ? "list" : null })}
        className="max-tablet:flex-1"
      />
      <Button look="main" onClick={() => setOver("add")}>
        <PlusIcon size={18} />
        <span>
          Add<span className="max-tablet:sr-only"> something</span>
        </span>
      </Button>
      <Menu align="right" button={<MoreIcon size={20} />} label="More" buttonClass="grid size-11 place-items-center rounded-input text-ink hover:bg-soft">
        {(close) => (
          <button
            type="button"
            role="menuitem"
            className={menuItem}
            onClick={() => {
              close();
              setOver("sources");
            }}
          >
            Where this comes from
          </button>
        )}
      </Menu>
    </>
  );

  return (
    <Page title="Career Graph" titleNote="What Nori knows about your work. It only ever writes about these." actions={data?.nodes.length ? actions : undefined}>
      {!data ? (
        graph.error ? (
          <ErrorState what="your Career Graph" error={graph.error} retry={refresh} />
        ) : (
          <>
            <Loading what="your Career Graph" />
            <Skeleton className="h-12 w-full max-w-md" />
            <Skeleton className="h-[60dvh] w-full rounded-card" />
          </>
        )
      ) : (
        <>
          {!!review.data?.points.length && <Review points={review.data.points} onChanged={refresh} />}
          {!data.nodes.length ? (
            <Empty
              nori="read"
              title="Nothing here yet"
              action={
                <div className="flex flex-wrap justify-center gap-3">
                  <ButtonLink look="main" href="/resume">
                    Add your resume
                  </ButtonLink>
                  <Button onClick={() => setOver("add")}>Write it yourself</Button>
                </div>
              }
            >
              Nori reads your resume and turns it into a map of your jobs, projects and skills.
            </Empty>
          ) : (
            <>
              <div className="flex flex-col gap-3 laptop:flex-row laptop:items-center laptop:justify-between">
                <Kinds nodes={data.nodes} kind={kind} onChange={(k) => set({ show: k })} />
                <Search
                  label="Search your Career Graph"
                  placeholder="Find a skill, job or project"
                  value={query}
                  onChange={(e) => set({ q: e.target.value || null })}
                  onClear={() => set({ q: null })}
                  onKeyDown={(e) => {
                    const first = [...found][0];
                    if (e.key === "Enter" && first) choose(first, true);
                  }}
                  className="laptop:w-60 laptop:flex-none"
                />
              </div>
              {q && !found.size ? (
                <Empty
                  nori="search"
                  title={`Nothing about “${query.trim()}”`}
                  action={
                    <Button look="main" onClick={() => setOver("add")}>
                      Add it
                    </Button>
                  }
                >
                  If you know it or did it, tell Nori, and it can use it.
                </Empty>
              ) : (
                <div className={`grid grid-cols-1 items-start gap-(--gap) ${open || !list ? "laptop:grid-cols-[minmax(0,1fr)_minmax(300px,360px)]" : ""}`}>
                  {list ? (
                    <List key={kind} nodes={q ? nodes.filter((n) => found.has(n.id)) : nodes} at={at} onOpen={choose} />
                  ) : (
                    <GraphCanvas
                      ref={canvas}
                      embedded={!wide}
                      nodes={nodes}
                      edges={edges}
                      selectedId={open?.id ?? null}
                      searchQuery={q}
                      searchMatches={found}
                      onSelect={choose}
                      onClear={() => set({ at: null })}
                      only={only && !!open}
                      className="h-[56dvh] min-h-80 laptop:h-[calc(100dvh-13.5rem)] laptop:min-h-[420px]"
                    />
                  )}
                  {wide && (open || !list) && (
                    <aside aria-label="Details" className="sticky top-6 max-h-[calc(100dvh-3rem)] overflow-y-auto rounded-card border border-line bg-surface p-6 [scrollbar-width:thin]">
                      {details || <p className="text-md text-ink-2">Press a dot to see what Nori knows about it, fix it or take it out.</p>}
                    </aside>
                  )}
                </div>
              )}
              {!wide && details && (
                <SidePanel label={titleOfNode(open!)} onClose={() => set({ at: null })} scrollKey={open!.id}>
                  {details}
                </SidePanel>
              )}
            </>
          )}
        </>
      )}
      {over === "add" && (
        <AddFact
          onClose={() => setOver(null)}
          onAdded={async () => {
            await refresh();
            setOver(null);
          }}
        />
      )}
      {over === "sources" && <Sources sources={sources} onClose={() => setOver(null)} onChanged={refresh} />}
    </Page>
  );
}

/** The kinds, with their colour and how many. Also the key to the colours. */
function Kinds({ nodes, kind, onChange }: { nodes: GraphNode[]; kind: GraphKind | null; onChange: (k: GraphKind | null) => void }) {
  const chip = (on: boolean) => `flex min-h-11 flex-none items-center gap-2 rounded-full border px-3.5 text-sm laptop:max-[90rem]:px-2.5 ${on ? "border-ink bg-soft-2 font-semibold text-ink" : "border-line text-ink hover:border-line-strong"}`;
  return (
    <div role="group" aria-label="Kinds" className="-mx-(--gutter) flex min-w-0 gap-2 overflow-x-auto px-(--gutter) py-1 [scrollbar-width:none] laptop:mx-0 laptop:max-[90rem]:gap-1.5 laptop:flex-wrap laptop:px-0">
      <button type="button" aria-pressed={!kind} onClick={() => onChange(null)} className={chip(!kind)}>
        All
        <span className="font-normal text-ink-2 tabular-nums">{nodes.length}</span>
      </button>
      {GRAPH_KINDS.map((k) => {
        const n = nodes.filter((x) => kindOfNode(x) === k.kind).length;
        return (
          n > 0 && (
            <button key={k.kind} type="button" aria-pressed={kind === k.kind} onClick={() => onChange(kind === k.kind ? null : k.kind)} className={chip(kind === k.kind)}>
              <Dot kind={k.kind} />
              {k.label}
              <span className="font-normal text-ink-2 tabular-nums laptop:max-[90rem]:sr-only">{n}</span>
            </button>
          )
        );
      })}
    </div>
  );
}

function List({ nodes, at, onOpen }: { nodes: GraphNode[]; at: string | null; onOpen: (id: string) => void }) {
  const [most, setMost] = useState(STEP);
  const groups = GRAPH_KINDS.map((k) => ({ ...k, rows: nodes.filter((n) => kindOfNode(n) === k.kind) })).filter((g) => g.rows.length);
  return (
    <div className="flex min-w-0 flex-col gap-8">
      {groups.map((g) => (
        <section key={g.kind} aria-labelledby={`kind-${g.kind}`}>
          <h2 id={`kind-${g.kind}`} className="flex items-center gap-2.5 pb-2 font-semibold text-card text-ink">
            <Dot kind={g.kind} />
            {g.label}
          </h2>
          {g.kind === "skill" ? (
            <ul className="flex flex-wrap gap-2">
              {g.rows.slice(0, most).map((n) => (
                <li key={n.id} className="max-w-full">
                  <button type="button" aria-pressed={n.id === at} onClick={() => onOpen(n.id)} className={`flex min-h-11 max-w-full items-center rounded-full border px-4 text-sm text-ink ${n.id === at ? "border-ink bg-soft-2 font-semibold" : "border-line hover:border-line-strong"}`}>
                    <span className="truncate">{titleOfNode(n)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="divide-y divide-line border-y border-line">
              {g.rows.slice(0, most).map((n) => {
                const title = titleOfNode(n);
                return (
                  <li key={n.id}>
                    <button type="button" aria-pressed={n.id === at} onClick={() => onOpen(n.id)} className={`flex w-full flex-col rounded-input px-3 py-3 text-left [overflow-wrap:anywhere] ${n.id === at ? "bg-soft-2" : "hover:bg-soft"}`}>
                      <span className="text-md font-semibold text-ink">{title}</span>
                      <span className="text-sm text-ink-2">{[n.props.org, dates(n) || used(n.props)].filter(Boolean).join(" · ")}</span>
                      {n.props.statement && n.props.statement !== title && <span className="mt-1 line-clamp-2 text-sm text-ink">{n.props.statement}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {g.rows.length > most && (
            <button type="button" className="link mt-4 text-sm" onClick={() => setMost(most + 200)}>
              Show {Math.min(200, g.rows.length - most)} more
            </button>
          )}
        </section>
      ))}
    </div>
  );
}
