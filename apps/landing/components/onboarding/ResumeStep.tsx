"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { buttonClass } from "@/components/Button";
import { api } from "@/lib/api";
import { noriReact } from "@/lib/auth-flow";
import { STEPS, saveStep, setIngest, useStepGuard } from "@/lib/onboarding";
import { ResumeGraph } from "./ResumeGraph";
import { StepFooter, StepLoading, StepShell } from "./controls";

const MAX_BYTES = 10 * 1024 * 1024;
const TICKS = ["Finding roles", "Reading dates", "Collecting skills", "Matching projects"];

const never = () => () => {};
const useReducedMotion = () => useSyncExternalStore(never, () => matchMedia("(prefers-reduced-motion: reduce)").matches, () => false);

/** /onboarding/resume (spec section 7): upload or paste, Nori reads it, the graph is revealed, then Continue. */
export function ResumeStep() {
  const s = useStepGuard(0);
  const router = useRouter();
  const reduced = useReducedMotion();
  const [reading, setReading] = useState<string | null>(null); // the file name while it's read
  const [replacing, setReplacing] = useState(false);
  const [paste, setPaste] = useState(false);
  const [text, setText] = useState("");
  const [drag, setDrag] = useState(false);
  const [tick, setTick] = useState(0);
  const [failure, setFailure] = useState<{ text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  function replaceResume() {
    setReplacing(true);
    setFailure(null);
    setIngest(null);
  }

  // While reading: the detail cycles, and Nori alternates reading and sorting papers.
  useEffect(() => {
    if (!reading) return;
    void noriReact({ row: "read" });
    const ticker = reduced ? 0 : window.setInterval(() => setTick((n) => n + 1), 700);
    let papers = false;
    const nori = window.setInterval(() => void noriReact({ row: (papers = !papers) ? "papers" : "read" }), 2500);
    return () => {
      clearInterval(ticker);
      clearInterval(nori);
    };
  }, [reading, reduced]);

  async function read(what: { file: File } | { text: string }) {
    setFailure(null);
    if ("file" in what && what.file.size > MAX_BYTES) return setFailure({ text: "That file is too large. Resumes up to 10 MB are accepted." });
    setReading("file" in what ? what.file.name : "Your pasted resume");
    const r = "file" in what ? await api.resumeFile(what.file) : await api.resumeText(what.text);
    setReading(null);
    if (!r.ok) {
      setFailure({ text: r.error });
      void noriReact({ event: "auth-failed", say: "I couldn't read that one." });
      return;
    }
    setReplacing(false);
    void noriReact({ row: "present", say: "Here’s what I found." });
    setPaste(false);
    setIngest(r.data);
  }

  async function next() {
    if (busy) return;
    setBusy(true);
    const r = await saveStep("resume", {});
    setBusy(false);
    if (!r.ok) return setFailure({ text: r.error });
    router.push(STEPS[1].path);
  }

  const hasResume = s.ingest || (!replacing && s.profile?.rawResumeText);
  const phase = reading ? "reading" : hasResume ? "graph" : "empty";
  return (
    <StepShell
      index={0}
      title={phase === "graph" ? "Your career graph" : "Start with your resume"}
      lead={phase === "graph" ? "This is the same graph you’ll see on your dashboard. Select a point to explore it." : "Nori reads it once and turns it into your career graph. That's how it knows which jobs you'll likely get."}
      failure={failure}
      footer={
        phase === "graph" ? (
          <StepFooter
            onContinue={next}
            busy={busy}
            extra={
              <button
                type="button"
                onClick={replaceResume}
                className="py-1.5 text-[0.9375rem] font-semibold text-ink underline underline-offset-[3px] max-tablet:hidden"
              >
                Use a different file
              </button>
            }
          />
        ) : (
          <p data-step-footer className="text-center text-small text-ink-2 tablet:hidden max-tablet:fixed max-tablet:inset-x-0 max-tablet:bottom-0 max-tablet:grid max-tablet:h-[76px] max-tablet:place-items-center max-tablet:border-t-[1.5px] max-tablet:border-line max-tablet:bg-bg">
            Continue appears once your resume is read.
          </p>
        )
      }
    >
      {s.status !== "ready" ? (
        <StepLoading />
      ) : phase === "reading" ? (
        <div className="flex flex-col gap-3.5 rounded-card border-[1.5px] border-line bg-surface p-5">
          <p className="font-semibold text-ink">{reading}</p>
          <p aria-live="polite" className="text-ui leading-[1.5] text-ink">
            Nori is reading your resume… {!reduced && <span className="text-ink-2">{TICKS[tick % TICKS.length]}</span>}
          </p>
          <p className="text-small text-ink-2">This can take up to half a minute. You can stay on this page.</p>
        </div>
      ) : phase === "graph" ? (
        <>
          <ResumeGraph contact={s.ingest?.profilePatch ?? s.profile ?? {}} reduced={reduced} />
          {s.ingest?.note && <p className="text-small text-ink-2">Read with basic parsing for now; the detailed read follows when the AI service is back. Nothing you need to do.</p>}
          <button type="button" onClick={replaceResume} className="self-start py-1.5 text-[0.9375rem] font-semibold text-ink underline underline-offset-[3px] tablet:hidden">
            Use a different file
          </button>
        </>
      ) : paste ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <label htmlFor="resume-text" className="text-ui leading-[1.3] font-semibold text-ink">
              Resume text
            </label>
            <textarea
              id="resume-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Paste everything, from your name to the last line."
              className="h-[220px] w-full resize-y rounded-input border-[1.5px] border-line-strong bg-surface px-3.5 py-3 text-body text-ink"
            />
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <button type="button" onClick={() => void read({ text })} className={buttonClass("primary", "min-h-12")}>
              Read this
            </button>
            <button type="button" onClick={() => setPaste(false)} className="py-1.5 text-[0.9375rem] font-semibold text-ink underline underline-offset-[3px]">
              Upload a file instead
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              const f = e.dataTransfer.files[0];
              if (f) void read({ file: f });
            }}
            className={`flex cursor-pointer flex-col items-center gap-3 rounded-card border-2 border-dashed px-4 py-7 text-center tablet:px-6 tablet:py-9 ${drag ? "border-accent bg-accent-tint" : "border-line-strong bg-surface"} has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-3 has-[:focus-visible]:outline-ink`}
          >
            <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true">
              <path d="M12 6h12l8 8v20H12z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
              <path d="M24 6v8h8M22 30V19M17.5 23.5L22 19l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="text-[1.0625rem] font-semibold text-ink">
              <span className="max-tablet:hidden">Drop your resume here, or choose a file</span>
              <span className="tablet:hidden">Choose your resume</span>
            </span>
            <span className="text-small text-ink-2">PDF or DOCX, up to 10 MB</span>
            <span className={buttonClass("primary", "min-h-12 max-tablet:w-full")}>Choose a file</span>
            <input
              ref={input}
              type="file"
              accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void read({ file: f });
              }}
            />
          </label>
          <button type="button" onClick={() => setPaste(true)} className="self-start py-1.5 text-[0.9375rem] font-semibold text-ink underline underline-offset-[3px]">
            Paste the text instead
          </button>
        </div>
      )}
    </StepShell>
  );
}
