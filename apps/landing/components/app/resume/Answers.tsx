"use client";

import Link from "next/link";
import { useState } from "react";
import { FormError } from "@/components/auth/fields";
import { api, type BankAnswer } from "@/lib/api";
import type { usePolling } from "@/lib/use-polling";
import { ago } from "@/lib/words";
import { Search } from "../ui/Bits";
import { Button } from "../ui/Button";
import { Confirm, Dialog } from "../ui/Over";
import { Empty, ErrorState, Loading, Skeleton } from "../ui/States";
import { TextArea, tooLong } from "../ui/TextArea";
import { useToast } from "../ui/Toast";

const FROM: Record<BankAnswer["source"], string> = { user: "You wrote it", default: "Your usual answer", model: "Nori wrote it" };
const STEP = 50;

/** What the person answered on past forms; Nori uses it again when a form asks the same thing. */
export function Answers({ answers }: { answers: ReturnType<typeof usePolling<BankAnswer[]>> }) {
  const [query, setQuery] = useState("");
  const [most, setMost] = useState(STEP);
  const [open, setOpen] = useState<{ row: BankAnswer; to: "edit" | "delete" } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const say = useToast();
  const list = answers.data;
  const elsewhere = (
    <p className="text-sm text-ink-2">
      Your pay, work permit and start date are in{" "}
      <Link href="/settings/profile" className="link">
        Settings, About you
      </Link>
      .
    </p>
  );
  if (!list)
    return answers.error ? (
      <ErrorState what="your answers" error={answers.error} retry={answers.refresh} />
    ) : (
      <div className="flex max-w-[880px] flex-col gap-3">
        <Loading what="your answers" />
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-20 w-full rounded-row" />
        ))}
      </div>
    );
  if (!list.length)
    return (
      <Empty nori="read" title="No saved answers yet">
        When a form asks something Nori does not know, it asks you once and keeps your answer here. {elsewhere}
      </Empty>
    );
  const q = query.trim().toLowerCase();
  const found = q ? list.filter((a) => `${a.questionText} ${a.answer}`.toLowerCase().includes(q)) : list;
  return (
    <div className="flex flex-col gap-3.5">
      <p className="text-md text-ink-2">When a form asks one of these again, Nori fills in your answer.</p>
      {list.length > 6 && <Search label="Search your answers" placeholder="Search your answers" value={query} onChange={(e) => setQuery(e.target.value)} onClear={() => setQuery("")} />}
      {found.length ? (
        <ul className="divide-y divide-line rounded-card border border-line bg-surface px-4 tablet:px-5">
          {found.slice(0, most).map((a) => (
            <li key={a.id} className="flex flex-col gap-1 py-3 tablet:flex-row tablet:items-start tablet:gap-6">
              <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <h2 className="text-md font-semibold text-ink">{a.questionText}</h2>
                <p className="text-md whitespace-pre-line text-ink">{a.answer}</p>
                <p className="pt-1 text-sm text-ink-2">{[FROM[a.source], a.lastUsedAt ? `used ${ago(a.lastUsedAt)?.replace(/^[TY]/, (c) => c.toLowerCase())}` : "not used yet"].join(" · ")}</p>
              </div>
              <div className="flex flex-none gap-5 max-tablet:pt-2">
                {(["edit", "delete"] as const).map((to) => (
                  <button
                    key={to}
                    type="button"
                    className="link text-sm first-letter:uppercase"
                    aria-label={`${to === "edit" ? "Edit" : "Delete"} the answer to: ${a.questionText}`}
                    onClick={() => {
                      setError(null);
                      setOpen({ row: a, to });
                    }}
                  >
                    {to === "edit" ? "Edit" : "Delete"}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-8 text-center text-md text-ink-2">Nothing matches “{query.trim()}”.</p>
      )}
      {found.length > most && (
        <button type="button" className="link self-start text-sm" onClick={() => setMost(most + STEP)}>
          Show more
        </button>
      )}
      {elsewhere}
      {open?.to === "edit" && (
        <Edit
          row={open.row}
          onClose={() => setOpen(null)}
          onSaved={async () => {
            await answers.refresh();
            setOpen(null);
            say("Saved.");
          }}
        />
      )}
      {open?.to === "delete" && (
        <Confirm
          title="Delete this answer?"
          yes="Delete it"
          look="danger"
          busyText="Deleting…"
          error={error}
          onClose={() => setOpen(null)}
          onYes={async () => {
            const r = await api.removeAnswer(open.row.id);
            if (!r.ok) return setError(r.error);
            await answers.refresh();
            setOpen(null);
            say("Deleted. Nori will ask you next time.");
          }}
        >
          <p className="[overflow-wrap:anywhere]">“{open.row.questionText}” Nori will ask you again when a form needs it.</p>
        </Confirm>
      )}
    </div>
  );
}

function Edit({ row, onClose, onSaved }: { row: BankAnswer; onClose: () => void; onSaved: () => Promise<unknown> }) {
  const [text, setText] = useState(row.answer);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog title="Edit your answer" onClose={onClose}>
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          if (!text.trim()) return setError("Write an answer, or delete this one.");
          if (tooLong(text)) return setError(null); // the box says it
          setBusy(true);
          const r = await api.editAnswer(row.id, text.trim());
          if (r.ok) await onSaved();
          else setError(r.error);
          setBusy(false);
        }}
      >
        <TextArea id="answer" autoFocus label={<span className="[overflow-wrap:anywhere]">{row.questionText}</span>} most={2000} value={text} onChange={(e) => setText(e.target.value)} />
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
