"use client";

import { useEffect, useRef, useState } from "react";
import { api, type NoriMessage } from "@/lib/api";
import { useDesk } from "@/lib/desk";
import { usePolling } from "@/lib/use-polling";
import { moment } from "@/lib/words";
import { ArrowUpIcon, CheckIcon } from "../Icons";
import { ErrorState, Loading, Skeleton } from "../ui/States";
import { useToast } from "../ui/Toast";

const IDEAS = ["Get 5 of my Best Picks ready", "Add a role: UX Researcher", "Skip a company", "Pause for now", "Change my daily limit"];

/** Tell Nori what to change in plain words. It lists every change it made, each with an Undo. */
export function Talk() {
  const { sending } = useDesk();
  const old = usePolling("nori-chat", () => api.noriChat(), 600_000);
  const [mine, setMine] = useState<NoriMessage[]>([]);
  const [text, setText] = useState("");
  const [asking, setAsking] = useState<string | null>(null);
  const [undone, setUndone] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const say = useToast();
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const seen = new Set((old.data?.messages ?? []).map((m) => m.id));
  const messages = [...(old.data?.messages ?? []), ...mine.filter((m) => !seen.has(m.id))];
  useEffect(() => void end.current?.scrollIntoView({ block: "end" }), [messages.length, asking]);

  async function send(raw: string) {
    const words = raw.trim();
    if (!words || asking) return;
    setAsking(words);
    setText("");
    setError(null);
    const r = await api.sendNori(words);
    setAsking(null);
    if (!r.ok) {
      setText((t) => t || words);
      return setError(r.error);
    }
    setMine((m) => [...m, r.data.message, r.data.reply]);
    void old.refresh();
    void sending.refresh();
  }
  async function undo(id: string) {
    const r = await api.undoNori(id);
    if (!r.ok) return say(r.error, { tone: "error" });
    setUndone((u) => new Set(u).add(id));
    say(r.data.summary || (r.data.ok ? "Undone." : "Nori could not undo that."));
    void sending.refresh();
  }

  const field = (
    <form
      className="mx-3 mb-3 tablet:mx-5.5 tablet:mb-5"
      onSubmit={(e) => {
        e.preventDefault();
        void send(text);
      }}
    >
      {error && (
        <p role="alert" className="pb-2 text-sm font-medium text-danger">
          {error}
        </p>
      )}
      <div className="flex items-end gap-2.5 rounded-card border border-line-strong bg-surface p-1.5 pl-4 focus-within:border-grass focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-grass)_22%,transparent)]">
        <textarea
          ref={input}
          rows={1}
          maxLength={1000}
          value={text}
          aria-label="Your message to Nori"
          placeholder="Write to Nori"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(text);
            }
          }}
          className="field-sizing-content max-h-40 min-w-0 flex-1 resize-none bg-transparent py-2 text-md text-ink shadow-none! outline-none"
        />
        <button type="submit" aria-label="Send" disabled={!text.trim() || !!asking} className="grid size-10 flex-none place-items-center rounded-input bg-accent text-on-accent hover:bg-accent-hover disabled:opacity-50 laptop:size-9">
          <ArrowUpIcon size={18} />
        </button>
      </div>
    </form>
  );
  const ideas = (
    <div className="flex flex-col gap-2">
      {IDEAS.map((idea) => (
        <button
          key={idea}
          type="button"
          className="rounded-input border border-line px-3 py-2.5 text-left text-md font-medium text-ink hover:border-leaf hover:bg-soft"
          onClick={() => {
            setText(idea);
            input.current?.focus();
          }}
        >
          {idea}
        </button>
      ))}
    </div>
  );
  const said = "max-w-[88%] rounded-card px-3.5 py-2.5 text-md whitespace-pre-line [overflow-wrap:anywhere] tablet:max-w-[66%]";

  return (
    <main id="main" tabIndex={-1} className="flex h-[calc(100dvh-3.5rem-var(--tabs))] min-w-0 flex-col outline-none tablet:h-dvh">
      <div className="mx-auto grid min-h-0 w-full max-w-[calc(1440px+2*var(--gutter))] flex-1 grid-cols-1 gap-(--gap) px-(--gutter) py-4 tablet:py-5.5 laptop:grid-cols-[minmax(0,1fr)_300px]">
        <section aria-labelledby="talk" className="flex min-h-0 flex-col overflow-hidden rounded-card border border-line bg-surface">
          <header className="flex items-center gap-3 border-b border-line px-4 py-3 tablet:px-5.5 tablet:py-4">
            {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture, already sized */}
            <img src="/app/nori-idle.webp" alt="" width={40} height={40} className="h-10 w-auto" />
            <div>
              <h1 id="talk" className="text-card font-semibold text-ink">
                Nori
              </h1>
              <p className="text-sm text-ink-2">Tell Nori what to change or what to do</p>
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto p-4 [scrollbar-width:none] tablet:px-5.5 tablet:py-5">
            {old.error && !old.data ? (
              <ErrorState what="your messages" error={old.error} retry={old.refresh} />
            ) : !old.data ? (
              <div className="flex flex-col gap-3">
                <Loading what="your messages" />
                <Skeleton className="ml-auto h-11 w-2/5 rounded-card" />
                <Skeleton className="h-14 w-3/5 rounded-card" />
              </div>
            ) : (
              <>
                {!messages.length && !asking && <p className={`${said} bg-soft text-ink`}>Hello. I can change your roles, your places, your daily limit and more. I show you what I changed, and you can undo it.</p>}
                <ol aria-live="polite" className="flex flex-col gap-3">
                  {messages.map((m) => (
                    <li key={m.id} title={moment(m.createdAt)} className={`flex flex-col gap-2 ${m.role === "user" ? "items-end" : "items-start"}`}>
                      <p className={`${said} ${m.role === "user" ? "bg-accent text-on-accent" : "bg-soft text-ink"}`}>
                        <span className="sr-only">{m.role === "user" ? "You: " : "Nori: "}</span>
                        {m.text}
                      </p>
                      {m.actions.length > 0 && (
                        <ul className="w-[88%] divide-y divide-line rounded-row border border-line px-3.5 py-0.5 tablet:w-[66%]">
                          {m.actions.map((a, i) => (
                            <li key={i} className="flex items-center gap-2.5 py-2.5">
                              <CheckIcon size={16} strokeWidth={2.4} className="text-grass" />
                              <span className="min-w-0 flex-1 font-[550] text-ink [overflow-wrap:anywhere]">{a.summary}</span>
                              {a.undoId &&
                                (undone.has(a.undoId) ? (
                                  <span className="text-sm text-ink-2">Undone</span>
                                ) : (
                                  <button type="button" className="link text-sm" aria-label={`Undo: ${a.summary}`} onClick={() => void undo(a.undoId!)}>
                                    Undo
                                  </button>
                                ))}
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                  {asking && (
                    <>
                      <li className="flex flex-col items-end">
                        <p className={`${said} bg-accent text-on-accent`}>{asking}</p>
                      </li>
                      <li role="status" className="text-sm text-ink-2">
                        Nori is thinking…
                      </li>
                    </>
                  )}
                </ol>
                {!messages.length && !asking && <div className="pt-4 laptop:hidden">{ideas}</div>}
                <div ref={end} />
              </>
            )}
          </div>
          {field}
        </section>
        <aside className="self-stretch rounded-card border border-line bg-surface px-5 py-4.5 max-laptop:hidden">
          <h2 className="pb-3 text-card font-semibold text-ink">You can ask</h2>
          {ideas}
        </aside>
      </div>
    </main>
  );
}
