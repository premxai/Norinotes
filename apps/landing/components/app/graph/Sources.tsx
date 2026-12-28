"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Field } from "@/components/auth/fields";
import { SelectField } from "@/components/onboarding/controls";
import { api, type GraphSource } from "@/lib/api";
import { GRAPH_LINKS_ENABLED } from "@/lib/graph-links";
import type { usePolling } from "@/lib/use-polling";
import { count } from "@/lib/words";
import { RefreshIcon, TrashIcon, UploadIcon } from "../Icons";
import { Button, IconButton } from "../ui/Button";
import { Confirm, SidePanel } from "../ui/Over";
import { ErrorState, Note, Skeleton } from "../ui/States";

const NAME: Partial<Record<GraphSource["kind"], string>> = { github: "GitHub", site: "Website", portfolio_firecrawl: "Website", linkedin_export: "LinkedIn file", linkedin: "LinkedIn link" };
const state = (s: GraphSource) =>
  s.status === "failed" ? (s.error ?? "Nori could not read it") : s.status !== "done" ? "Nori is reading it" : s.kind === "linkedin" ? "Kept for forms. Nori does not read it" : `${count(s.factsAdded, "thing")} found${s.incomplete ? ", not all of it was read" : ""}`;

/** Where what is on the graph came from, and more places to read. */
export function Sources({ sources, onClose, onChanged }: { sources: ReturnType<typeof usePolling<{ sources: GraphSource[] }>>; onClose: () => void; onChanged: () => Promise<unknown> }) {
  const file = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [leaving, setLeaving] = useState<GraphSource | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function linkedin(chosen: File) {
    setNote(null);
    setReading(true);
    const r = await api.uploadLinkedIn(chosen);
    if (r.ok) await onChanged();
    setReading(false);
    setNote(r.ok ? { tone: "ok", text: "Read. Anything new waits at the top of the page for your yes." } : { tone: "error", text: r.error });
  }
  const list = sources.data?.sources;
  return (
    <SidePanel label="Where this comes from" onClose={onClose} bar={<h2 className="font-semibold text-card text-ink">Where this comes from</h2>}>
      <div className="flex flex-col gap-8">
        <section className="flex flex-col gap-1.5">
          <h3 className="text-md font-semibold text-ink">Your resume</h3>
          <p className="text-md text-ink-2">Most of it comes from here. A newer resume adds what is new.</p>
          <Link href="/resume" className="link self-start text-sm">
            Go to your resume
          </Link>
        </section>
        <section className="flex flex-col items-start gap-3">
          <h3 className="text-md font-semibold text-ink">Your LinkedIn file</h3>
          <p className="text-md text-ink-2">On LinkedIn, open Settings, then Data privacy, then Get a copy of your data. Give Nori the ZIP you get, or your profile saved as a PDF.</p>
          <input
            ref={file}
            type="file"
            accept=".pdf,.zip"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              const chosen = e.target.files?.[0];
              e.target.value = "";
              if (chosen) void linkedin(chosen);
            }}
          />
          <Button busy={reading} busyText="Reading it…" onClick={() => file.current?.click()}>
            <UploadIcon size={18} />
            Choose the file
          </Button>
          {note && <Note tone={note.tone}>{note.text}</Note>}
        </section>
        {GRAPH_LINKS_ENABLED && <AddLink onChanged={onChanged} />}
        {!list ? (
          sources.error ? <ErrorState what="this list" error={sources.error} retry={sources.refresh} /> : <Skeleton className="h-16 w-full" />
        ) : (
          list.length > 0 && (
            <section>
              <h3 className="pb-1 text-md font-semibold text-ink">Also added</h3>
              <ul className="divide-y divide-line">
                {list.map((s) => (
                  <li key={s.id} className="flex items-center gap-2 py-3">
                    <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      <p className="text-md text-ink">{s.value}</p>
                      <p className="text-sm text-ink-2">
                        {NAME[s.kind] ?? "Link"} · {state(s)}
                      </p>
                    </div>
                    {!["linkedin", "linkedin_export"].includes(s.kind) && (
                      <IconButton
                        label={`Read ${s.value} again`}
                        onClick={() =>
                          void api.refreshGraphSource(s.id).then((r) => {
                            setNote(r.ok ? null : { tone: "error", text: r.error });
                            void onChanged();
                          })
                        }
                      >
                        <RefreshIcon size={18} />
                      </IconButton>
                    )}
                    <IconButton
                      label={`Remove ${s.value}`}
                      onClick={() => {
                        setError(null);
                        setLeaving(s);
                      }}
                    >
                      <TrashIcon size={18} />
                    </IconButton>
                  </li>
                ))}
              </ul>
            </section>
          )
        )}
      </div>
      {leaving && (
        <Confirm
          title="Remove this?"
          yes="Remove it"
          look="danger"
          busyText="Removing…"
          error={error}
          onClose={() => setLeaving(null)}
          onYes={async () => {
            const r = await api.removeGraphSource(leaving.id);
            if (!r.ok) return setError(r.error);
            await onChanged();
            setLeaving(null);
          }}
        >
          <p className="[overflow-wrap:anywhere]">What Nori read only from {leaving.value} leaves your Career Graph too.</p>
        </Confirm>
      )}
    </SidePanel>
  );
}

function AddLink({ onChanged }: { onChanged: () => Promise<unknown> }) {
  const [kind, setKind] = useState<"github" | "site">("github");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      noValidate
      className="flex flex-col items-start gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        if (!value.trim()) return setError("Add a link or a name first.");
        setBusy(true);
        const r = await api.addGraphSource(kind, value.trim());
        setError(r.ok ? null : r.error);
        if (r.ok) {
          setValue("");
          await onChanged();
        }
        setBusy(false);
      }}
    >
      <h3 className="text-md font-semibold text-ink">Your work online</h3>
      <SelectField id="source-kind" label="Kind" value={kind} onChange={(v) => setKind(v as typeof kind)} options={[{ value: "github", label: "GitHub" }, { value: "site", label: "Website" }]} />
      <Field id="source-value" label={kind === "github" ? "Your GitHub name" : "Link"} value={value} error={error} onChange={(e) => setValue(e.target.value)} />
      <Button type="submit" busy={busy} busyText="Adding…">
        Add
      </Button>
    </form>
  );
}
