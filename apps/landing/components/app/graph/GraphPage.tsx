"use client";

import { useSearchParams } from "next/navigation";
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { api, type GraphNode } from "@/lib/api";
import { dates, used } from "@/lib/graph-words";
import { useScrollMemory } from "@/lib/scroll-memory";
import { usePolling } from "@/lib/use-polling";
import { useWide } from "@/lib/use-wide";
import { count } from "@/lib/words";
import { CopyIcon, PlusIcon, QuestionIcon } from "../Icons";
import { Mark, Search } from "../ui/Bits";
import { Button, ButtonLink } from "../ui/Button";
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

/** Four colors, as on the picture. Each is also a filter. */
const GROUPS: { id: string; label: string; kinds: GraphKind[] }[] = [
  { id: "work", label: "Work", kinds: ["role"] },
  { id: "did", label: "What you did", kinds: ["project", "metric"] },
  { id: "school", label: "School", kinds: ["education", "certification"] },
  { id: "skills", label: "Skills", kinds: ["skill"] },
];
const STEP = 60;
const wordsOf = (n: GraphNode) => `${titleOfNode(n)} ${n.props.org ?? ""} ${n.props.statement ?? ""}`.toLowerCase();

const SPLIT = "grid min-h-0 flex-1 grid-cols-1 gap-(--gap) laptop:grid-cols-[minmax(0,12fr)_minmax(280px,5fr)] laptop:grid-rows-[minmax(0,1fr)]";

export function GraphPage() {
  const params = useSearchParams();
  const list = params.get("view") === "list";
  const group = GROUPS.find((g) => g.id === params.get("show")) ?? null;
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
  const [over, setOver] = useState<"add" | "sources" | "review" | null>(null);
  const [only, setOnly] = useState(false);
  const wide = useWide();
  const canvas = useRef<GraphHandle>(null);
  useScrollMemory(!!graph.data);

  const data = graph.data;
  const q = useDeferredValue(query).trim().toLowerCase();
  const nodes = useMemo(() => (data?.nodes ?? []).filter((n) => !group || group.kinds.includes(kindOfNode(n))), [data, group]);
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
    set({ at: id, ...(group && node && !group.kinds.includes(kindOfNode(node)) ? { show: null } : {}) });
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
      <Search
        label="Search your Career Graph"
        placeholder="Find a skill or job"
        value={query}
        onChange={(e) => set({ q: e.target.value || null })}
        onClear={() => set({ q: null })}
        onKeyDown={(e) => {
          const first = [...found][0];
          if (e.key === "Enter" && first) choose(first, true);
        }}
        className="min-w-0 flex-1 tablet:w-55 tablet:flex-none"
      />
      <Button aria-haspopup="dialog" aria-label="Where it comes from" onClick={() => setOver("sources")}>
        <CopyIcon size={16} className="text-ink-2" />
        <span className="max-tablet:hidden">Where it comes from</span>
      </Button>
      <Button look="main" aria-haspopup="dialog" onClick={() => setOver("add")}>
        <PlusIcon size={16} />
        <span>
          Add<span className="max-tablet:sr-only"> something</span>
        </span>
      </Button>
    </>
  );
  const legend = data && (
    <div className="flex items-start justify-between gap-4">
      <div role="group" aria-label="Show only" className="-ml-2 flex flex-wrap">
        {GROUPS.filter((g) => data.nodes.some((n) => g.kinds.includes(kindOfNode(n)))).map((g) => (
          <button key={g.id} type="button" aria-pressed={group === g} onClick={() => set({ show: group === g ? null : g.id })} className={`flex min-h-9 items-center gap-2 rounded-lg px-2 text-sm laptop:min-h-7 ${group === g ? "bg-chosen font-semibold text-ink" : "text-ink hover:bg-soft"}`}>
            <Dot kind={g.kinds[0]!} />
            {g.label}
          </button>
        ))}
      </div>
      <button type="button" className="link flex-none pt-1 text-sm" onClick={() => set({ view: list ? null : "list" })}>
        {list ? "See the picture" : "See as a list"}
      </button>
    </div>
  );
  const points = review.data?.points ?? [];

  return (
    <Page title="Career Graph" fill actions={data?.nodes.length ? actions : undefined}>
      {!data ? (
        graph.error ? (
          <ErrorState what="your Career Graph" error={graph.error} retry={refresh} />
        ) : (
          <>
            <Loading what="your Career Graph" />
            <div className={SPLIT}>
              <Skeleton className="min-h-[56dvh] rounded-card" />
              <Skeleton className="rounded-card max-laptop:hidden" />
            </div>
          </>
        )
      ) : (
        <>
          {points.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface px-4 py-3">
              <Mark tone="gold"><QuestionIcon /></Mark>
              <p className="min-w-0 flex-1 basis-52 text-md text-ink">
                <strong className="font-semibold">Nori found {count(points.length, "new thing")}.</strong> It uses {points.length === 1 ? "it" : "them"} only after you say yes.
              </p>
              <Button look="act" aria-haspopup="dialog" onClick={() => setOver("review")}>
                Check {points.length === 1 ? "it" : "them"}
              </Button>
            </div>
          )}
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
              {q && !found.size ? (
                <Empty
                  nori="search"
                  className="flex-1"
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
                <div className={SPLIT}>
                  <section aria-label={list ? "As a list" : "As a picture"} className="relative flex min-h-[60dvh] min-w-0 flex-col overflow-hidden rounded-card border border-line bg-surface laptop:min-h-0">
                    <div className={`px-4 pt-3 tablet:px-5 ${list ? "pb-2" : ""}`}>{legend}</div>
                    {list ? (
                      <div className="min-h-0 flex-1 px-4 pb-5 tablet:px-5 laptop:overflow-y-auto laptop:[scrollbar-width:thin]">
                        <List key={group?.id} nodes={q ? nodes.filter((n) => found.has(n.id)) : nodes} at={at} onOpen={choose} />
                      </div>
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
                        className="min-h-0 flex-1 border-0!"
                      />
                    )}
                  </section>
                  {wide && (
                    <aside aria-label="Details" className="min-h-0 overflow-y-auto rounded-card border border-line bg-surface p-5 [scrollbar-width:thin]">
                      {details || (
                        <div className="flex h-full flex-col items-center justify-center gap-1.5 text-center">
                          {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture, already sized */}
                          <img src="/app/nori-point-right.webp" alt="" width={120} height={120} className="mb-1 h-20 w-auto -scale-x-100" />
                          <p className="text-card font-semibold text-ink">{list ? "Press one to open it" : "Press a dot to open it"}</p>
                          <p className="max-w-[30ch] text-sm text-ink-2">You see what Nori knows about it. You can fix it or take it out.</p>
                        </div>
                      )}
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
      {over === "review" && points.length > 0 && (
        <SidePanel label="New things Nori found" onClose={() => setOver(null)}>
          <Review points={points} onChanged={refresh} />
        </SidePanel>
      )}
      {over === "sources" && <Sources sources={sources} onClose={() => setOver(null)} onChanged={refresh} />}
    </Page>
  );
}

function List({ nodes, at, onOpen }: { nodes: GraphNode[]; at: string | null; onOpen: (id: string) => void }) {
  const [most, setMost] = useState(STEP);
  const groups = GRAPH_KINDS.map((k) => ({ ...k, rows: nodes.filter((n) => kindOfNode(n) === k.kind) })).filter((g) => g.rows.length);
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {groups.map((g) => (
        <section key={g.kind} aria-labelledby={`kind-${g.kind}`}>
          <h2 id={`kind-${g.kind}`} className="flex items-center gap-2.5 pb-2 font-semibold text-card text-ink">
            <Dot kind={g.kind} />
            {g.label}
          </h2>
          {g.kind === "skill" ? (
            <ul className="flex flex-wrap gap-1.5">
              {g.rows.slice(0, most).map((n) => (
                <li key={n.id} className="max-w-full">
                  <button type="button" aria-pressed={n.id === at} onClick={() => onOpen(n.id)} className={`flex min-h-9 max-w-full items-center rounded-lg px-3 text-sm text-ink laptop:min-h-7.5 ${n.id === at ? "bg-chosen font-semibold" : "bg-soft hover:bg-soft-2"}`}>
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
                    <button type="button" aria-pressed={n.id === at} onClick={() => onOpen(n.id)} className={`flex w-full flex-col rounded-input px-3 py-3 text-left [overflow-wrap:anywhere] ${n.id === at ? "bg-chosen" : "hover:bg-soft"}`}>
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
