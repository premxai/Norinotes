"use client";

import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { FormError } from "@/components/auth/fields";
import { API_URL, api, type Ingest, type Result } from "@/lib/api";
import { usePolling } from "@/lib/use-polling";
import { count, day } from "@/lib/words";
import { ResumePdf } from "../application/ResumePdf";
import { ChevronDownIcon, DownloadIcon, EditIcon, FileTextIcon, TrashIcon, UploadIcon } from "../Icons";
import { Mark } from "../ui/Bits";
import { Button, ButtonLink } from "../ui/Button";
import { Confirm, Dialog } from "../ui/Over";
import { Card, Page } from "../ui/Page";
import { Empty, ErrorState, Loading, Note, Skeleton } from "../ui/States";
import { TextArea } from "../ui/TextArea";
import { useToast } from "../ui/Toast";

const size = (bytes: number) => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const LEAST = 20;
const SPLIT = "grid grid-cols-1 items-start gap-(--gap) laptop:grid-cols-[minmax(0,18fr)_minmax(300px,10fr)]";

/** The page: the resume as an employer sees it on the left, its file and `children` on the right. */
export function YourResume({ children }: { children: ReactNode }) {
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
    return (
      <Page title="Resume">
        {files.error ? (
          <ErrorState what="your resume" error={files.error} retry={files.refresh} />
        ) : (
          <div className={SPLIT}>
            <Loading what="your resume" />
            <Skeleton className="h-[70dvh] rounded-card" />
            <Skeleton className="h-40 rounded-card" />
          </div>
        )}
      </Page>
    );
  const [latest, ...older] = [...files.data].sort((a, b) => b.version - a.version);
    const file = (f: typeof latest & object) => `${API_URL}/api/profile/originals/${encodeURIComponent(f.id)}`;
  const choose = (label: string, look: "main" | "outline" = "main") => (
    <Button look={look} busy={reading && !pasting} busyText="Reading it…" onClick={() => input.current?.click()}>
      <UploadIcon size={16} />
      {label}
    </Button>
  );
  const paste = (
    <button type="button" className="link text-sm" onClick={() => setPasting(true)}>
      Paste the text
    </button>
  );
  const said = note && <Note tone={note.tone}>{note.text}</Note>;
  return (
    <Page
      title="Resume"
      actions={
        latest && (
          <>
            <ButtonLink href="/resume?tab=write">
              <EditIcon size={16} className="text-ink-2" />
              Write one here
            </ButtonLink>
            {choose("Add a newer one")}
          </>
        )
      }
    >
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
      {!latest ? (
        <>
          <Empty nori="read" title="Give Nori your resume" action={<>{choose("Choose a file")}{paste}</>}>
            A PDF or Word file works best. Nori reads it once and builds your Career Graph from it.
          </Empty>
          {said}
          <div className="grid items-start gap-(--gap) empty:hidden laptop:grid-cols-2">{children}</div>
        </>
      ) : (
        <div className={SPLIT}>
          <section aria-label="Your resume" className="min-w-0 rounded-card border border-line bg-soft-2 p-3 tablet:px-12 tablet:py-6">
            <div className="mx-auto max-w-[760px]">
              {/\.pdf$/i.test(latest.filename) ? (
                <ResumePdf key={latest.id} url={file(latest)} failed="The file did not load here.">
                  <p className="text-md text-ink-2">Download it to read it.</p>
                </ResumePdf>
              ) : (
                <p className="py-24 text-center text-md text-ink-2">Nori can show only PDF files here. It has read this one, and you can download it.</p>
              )}
            </div>
          </section>
          <div className="flex min-w-0 flex-col gap-(--gap)">
            <Card title="Your file" id="current" action={paste}>
              <div className="flex items-center gap-3">
                <Mark><FileTextIcon size={16} /></Mark>
                <div className="min-w-0 flex-1">
                  <p className="text-md font-[550] text-ink [overflow-wrap:anywhere]">{latest.filename}</p>
                  <p className="text-sm text-ink-2">
                    Added {day(latest.createdAt)} · {size(latest.byteSize)}
                  </p>
                </div>
                <a href={file(latest)} aria-label={`Download ${latest.filename}`} title="Download" className="grid size-9 flex-none place-items-center rounded-input text-ink-2 hover:bg-soft hover:text-ink">
                  <DownloadIcon size={16} />
                </a>
                <button type="button" aria-label={`Delete ${latest.filename}`} title="Delete" className="-ml-2 grid size-9 flex-none place-items-center rounded-input text-ink-2 hover:bg-soft hover:text-ink" onClick={() => remove(latest)}>
                  <TrashIcon size={16} />
                </button>
              </div>
              {said && <div className="pt-3">{said}</div>}
              <p className="mt-3 border-t border-line pt-3 text-sm text-ink-2">
                Something wrong? Fix it on your{" "}
                <Link href="/graph" className="link">
                  Career Graph
                </Link>
                , and every new resume has it right.
              </p>
              {older.length > 0 && (
                <details className="group mt-3 border-t border-line pt-1">
                  <summary className="flex min-h-9 cursor-pointer items-center justify-between gap-3 text-sm font-semibold text-ink">
                    {count(older.length, "older file")}
                    <ChevronDownIcon size={16} className="text-ink-2 transition-transform group-open:rotate-180" />
                  </summary>
                  <ul className="divide-y divide-line">
                    {older.map((f) => (
                      <li key={f.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                        <div className="min-w-0 flex-1 basis-40">
                          <p className="text-md text-ink [overflow-wrap:anywhere]">{f.filename}</p>
                          <p className="text-sm text-ink-2">Added {day(f.createdAt)}</p>
                        </div>
                        <a href={file(f)} aria-label={`Download ${f.filename}`} className="link text-sm">
                          Download
                        </a>
                        <button type="button" aria-label={`Delete ${f.filename}`} className="link text-sm" onClick={() => remove(f)}>
                          Delete
                        </button>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </Card>
            {children}
          </div>
        </div>
      )}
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
    </Page>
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
