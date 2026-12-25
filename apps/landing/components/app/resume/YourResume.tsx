"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { FormError } from "@/components/auth/fields";
import { API_URL, api, type Ingest, type Result } from "@/lib/api";
import { useOriginal, usePdfViewer } from "@/lib/use-original";
import { usePolling } from "@/lib/use-polling";
import { count, day } from "@/lib/words";
import { FileTextIcon, UploadIcon } from "../Icons";
import { Button } from "../ui/Button";
import { Confirm, Dialog } from "../ui/Over";
import { Card } from "../ui/Page";
import { ErrorState, Loading, Note, Skeleton } from "../ui/States";
import { TextArea } from "../ui/TextArea";
import { useToast } from "../ui/Toast";

const size = (bytes: number) => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const LEAST = 20;

export function YourResume() {
  const files = usePolling("originals", api.originals, 300_000);
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [pasting, setPasting] = useState(false);
  const [gone, setGone] = useState<{ id: string; filename: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const say = useToast();
  async function read(ask: Promise<Result<Ingest>>) {
    setReading(true);
    setNote(null);
    const r = await ask;
    if (r.ok) await files.refresh();
    setReading(false);
    if (r.ok) setNote({ tone: "ok", text: r.data.note ?? "Nori read it. Your Career Graph has what is new." });
    return r;
  }
  const remove = (f: { id: string; filename: string }) => {
    setError(null);
    setGone(f);
  };
  if (!files.data)
    return files.error ? (
      <ErrorState what="your resume" error={files.error} retry={files.refresh} />
    ) : (
      <>
        <Loading what="your resume" />
        <Skeleton className="h-52 w-full max-w-[880px] rounded-card" />
      </>
    );
  const [latest, ...older] = [...files.data].sort((a, b) => b.version - a.version);
  const pdf = latest && /\.pdf$/i.test(latest.filename) ? latest.id : null;
  const file = (f: typeof latest & object) => `${API_URL}/api/profile/originals/${encodeURIComponent(f.id)}`;
  return (
    <div className="grid w-full grid-cols-1 items-start gap-(--gap) laptop:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className={`flex min-w-0 flex-col gap-(--gap) ${pdf ? "" : "laptop:col-span-2 laptop:max-w-[880px]"}`}>
      <input
        ref={input}
        type="file"
        accept=".pdf,.docx,.txt"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const chosen = e.target.files?.[0];
          e.target.value = "";
          if (chosen) void read(api.resumeFile(chosen)).then((r) => !r.ok && setNote({ tone: "error", text: r.error }));
        }}
      />
      <Card title={latest ? "The one Nori uses" : "Give Nori your resume"} id="current">
        {latest ? (
          <div className="flex items-center gap-3.5">
            <span className="grid size-12 flex-none place-items-center rounded-input bg-soft-2 text-ink">
              <FileTextIcon size={22} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-md font-semibold text-ink [overflow-wrap:anywhere]">{latest.filename}</p>
              <p className="text-sm text-ink-2">
                Added {day(latest.createdAt)} · {size(latest.byteSize)}
              </p>
            </div>
            <div className="flex flex-none items-center gap-5 max-[26rem]:flex-col max-[26rem]:items-end max-[26rem]:gap-4">
              <a href={file(latest)} aria-label={`Download ${latest.filename}`} className="link text-sm">
                Download
              </a>
              <button type="button" aria-label={`Delete ${latest.filename}`} className="link text-sm" onClick={() => remove(latest)}>
                Delete
              </button>
            </div>
          </div>
        ) : (
          <p className="text-md text-ink-2">A PDF or Word file works best. Nori reads it once and builds your Career Graph from it. No file at hand? Paste the words.</p>
        )}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 pt-5">
          <Button look="main" busy={reading && !pasting} busyText="Reading it…" onClick={() => input.current?.click()}>
            <UploadIcon size={18} />
            {latest ? "Add a newer one" : "Choose a file"}
          </Button>
          <button type="button" className="link min-h-11 text-sm" onClick={() => setPasting(true)}>
            Paste the text
          </button>
        </div>
        <div className="empty:hidden pt-4">{note && <Note tone={note.tone}>{note.text}</Note>}</div>
        {latest && (
          <p className="mt-5 border-t border-line pt-4 text-sm text-ink-2">
            What Nori took from it is on your{" "}
            <Link href="/graph" className="link">
              Career Graph
            </Link>
            . Fix a mistake there, and every new resume has it right.
          </p>
        )}
      </Card>
      {older.length > 0 && (
        <Card title="Older ones" id="older">
          <ul className="-mb-2 divide-y divide-line">
            {older.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-x-5 gap-y-1 py-3">
                <div className="min-w-0 flex-1 basis-48">
                  <p className="text-md text-ink [overflow-wrap:anywhere]">{f.filename}</p>
                  <p className="text-sm text-ink-2">
                    Added {day(f.createdAt)} · {size(f.byteSize)}
                  </p>
                </div>
                <a href={file(f)} aria-label={`Download ${f.filename}`} className="link text-sm">
                  Download
                </a>
                <button
                  type="button"
                  aria-label={`Delete ${f.filename}`}
                  className="link text-sm"
                  onClick={() => remove(f)}
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      </div>
      {pdf && <Preview key={pdf} id={pdf} />}
      {pasting && <Paste onClose={() => setPasting(false)} send={(text) => read(api.resumeText(text))} />}
      {gone && (
        <Confirm
          title="Delete this file?"
          yes="Delete it"
          look="danger"
          busyText="Deleting…"
          error={error}
          onClose={() => setGone(null)}
          onYes={async () => {
            const r = await api.deleteOriginal(gone.id);
            if (!r.ok) return setError(r.error);
            await files.refresh();
            setGone(null);
            say("Deleted.");
          }}
        >
          <p className="[overflow-wrap:anywhere]">{gone.filename} is deleted for good. Your Career Graph and the resumes Nori made stay as they are.</p>
        </Confirm>
      )}
    </div>
  );
}

/** The file as an employer sees it. Where the browser cannot show a PDF in a page, Download is there for that. */
function Preview({ id }: { id: string }) {
  const shows = usePdfViewer();
  const { url, failed } = useOriginal(shows ? id : null);
  if (!shows || failed) return null;
  return (
    <section aria-label="Your file" className="aspect-[17/22] w-full min-w-0 overflow-hidden rounded-card border border-line bg-[#ffffff]">
      {/* Chrome draws a dark edge round the page; it stays outside the box. */}
      {url ? <iframe title="Your resume file" src={`${url}#toolbar=0&navpanes=0&view=FitH`} className="-mx-3 -mt-1.5 block h-[calc(100%+0.75rem)] w-[calc(100%+1.5rem)] max-w-none border-0" /> : <Skeleton className="size-full" />}
    </section>
  );
}

function Paste({ onClose, send }: { onClose: () => void; send: (text: string) => Promise<Result<Ingest>> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog title="Paste your resume" onClose={onClose}>
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          if (text.trim().length < LEAST) return setError(`Paste a little more, at least ${count(LEAST, "letter")}.`);
          setError(null);
          setBusy(true);
          const r = await send(text.trim());
          setBusy(false);
          if (r.ok) onClose();
          else setError(r.error);
        }}
      >
        <TextArea id="paste" autoFocus label="The words of your resume" rows={8} value={text} onChange={(e) => setText(e.target.value)} />
        {error && <FormError>{error}</FormError>}
        <div className="flex gap-3">
          <Button type="submit" look="main" busy={busy} busyText="Reading it…">
            Give it to Nori
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}
