"use client";

import { useEffect, useRef, useState } from "react";
import { api, type NoriMessage } from "@/lib/api";
import { usePolling } from "@/lib/use-polling";
import { moment } from "@/lib/words";
import { CheckIcon } from "../Icons";
import { Button } from "../ui/Button";
import { SidePanel } from "../ui/Over";
import { ErrorState, Loading, Skeleton } from "../ui/States";
import { useToast } from "../ui/Toast";

const IDEAS = ["Get 5 of my best picks ready", "Add a role: UX Researcher", "Skip a company", "Pause for now"];

/** Tell Nori what to change in plain words. It lists every change it made, each with an Undo. */
export function NoriChat({ onClose, onChanged }: { onClose: () => void; onChanged?: () => void }) {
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
    onChanged?.();
  }
  async function undo(id: string) {
    const r = await api.undoNori(id);
    if (!r.ok) return say(r.error, { tone: "error" });
    setUndone((u) => new Set(u).add(id));
    say(r.data.summary || (r.data.ok ? "Undone." : "Nori could not undo that."));
    onChanged?.();
  }

  return (
    <SidePanel
      label="Ask Nori"
      onClose={onClose}
      bar={<h2 className="font-serif text-card text-ink">Ask Nori</h2>}
      foot={
        <form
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
          <div className="flex items-end gap-3">
            <textarea
              ref={input}
              rows={1}
              maxLength={1000}
              value={text}
              autoFocus
              aria-label="Your message to Nori"
              placeholder="Tell Nori what to change"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send(text);
                }
              }}
              className="field-sizing-content max-h-40 min-h-12 min-w-0 flex-1 resize-none rounded-row border border-line-strong bg-surface px-4 py-2.5 text-md text-ink"
            />
            <Button type="submit" look="main" disabled={!text.trim() || !!asking} className="min-h-12">
              Send
            </Button>
          </div>
        </form>
      }
    >
      {old.error && !old.data ? (
        <ErrorState what="your messages" error={old.error} retry={old.refresh} />
      ) : !old.data ? (
        <div className="flex flex-col gap-4">
          <Loading what="your messages" />
          <Skeleton className="ml-auto h-12 w-3/5 rounded-row" />
          <Skeleton className="h-16 w-4/5 rounded-row" />
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {!messages.length && !asking && (
            <div className="flex flex-col gap-4">
              <p className="text-md text-ink-2">Nori can change your roles, your places, your daily limit and more. It shows what it changed, and you can undo it.</p>
              <div className="flex flex-col items-start gap-2">
                {IDEAS.map((idea) => (
                  <Button
                    key={idea}
                    onClick={() => {
                      setText(idea);
                      input.current?.focus();
                    }}
                  >
                    {idea}
                  </Button>
                ))}
              </div>
            </div>
          )}
          <ol aria-live="polite" className="flex flex-col gap-4">
            {messages.map((m) => (
              <li key={m.id} className={m.role === "user" ? "flex flex-col items-end" : "flex flex-col items-start"}>
                <p className={`max-w-[88%] rounded-card px-4 py-2.5 text-md whitespace-pre-line [overflow-wrap:anywhere] ${m.role === "user" ? "bg-accent text-on-accent" : "bg-soft text-ink"}`}>
                  <span className="sr-only">{m.role === "user" ? "You: " : "Nori: "}</span>
                  {m.text}
                </p>
                {m.actions.map((a, i) => (
                  <p key={i} className="mt-1.5 flex max-w-full flex-wrap items-center gap-x-2 text-sm text-ink">
                    <CheckIcon size={18} strokeWidth={2.2} className="text-grass" />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{a.summary}</span>
                    {a.undoId &&
                      (undone.has(a.undoId) ? (
                        <span className="text-ink-2">Undone</span>
                      ) : (
                        <button type="button" className="link" onClick={() => void undo(a.undoId!)}>
                          Undo
                        </button>
                      ))}
                  </p>
                ))}
                <p className="mt-1 text-xs text-ink-2">{moment(m.createdAt)}</p>
              </li>
            ))}
            {asking && (
              <>
                <li className="flex flex-col items-end">
                  <p className="max-w-[88%] rounded-card bg-accent px-4 py-2.5 text-md whitespace-pre-line text-on-accent [overflow-wrap:anywhere]">{asking}</p>
                </li>
                <li role="status" className="text-sm text-ink-2">
                  Nori is thinking…
                </li>
              </>
            )}
          </ol>
          <div ref={end} />
        </div>
      )}
    </SidePanel>
  );
}
