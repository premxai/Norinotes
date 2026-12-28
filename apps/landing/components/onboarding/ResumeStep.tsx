"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { UploadIcon } from "@/components/app/Icons";
import { buttonLook } from "@/components/app/ui/Button";
import { TextArea } from "@/components/app/ui/TextArea";
import { api } from "@/lib/api";
import { STEPS, saveStep, setIngest, useStepGuard } from "@/lib/onboarding";
import { ResumeGraph } from "./ResumeGraph";
import { StepFooter, StepLoading, StepShell } from "./controls";

const MAX_BYTES = 10 * 1024 * 1024;
/** /onboarding/resume: a file or the words, Nori reads it, and shows what it found. */
export function ResumeStep() {
  const s = useStepGuard(0);
  const router = useRouter();
  const [reading, setReading] = useState<string | null>(null); // the file name while it's read
  const [replacing, setReplacing] = useState(false);
  const [paste, setPaste] = useState(false);
  const [text, setText] = useState("");
  const [drag, setDrag] = useState(false);
  const [failure, setFailure] = useState<{ text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  function replaceResume() {
    setReplacing(true);
    setFailure(null);
    setText("");
  }

  async function read(what: { file: File } | { text: string }) {
    setFailure(null);
    if ("file" in what && what.file.size > MAX_BYTES) return setFailure({ text: "That file is too large. Nori can read files up to 10 MB." });
    if ("text" in what && what.text.trim().length < 20) return setFailure({ text: "Paste a little more of your resume." });
    setReading("file" in what ? what.file.name : "Your pasted resume");
    const r = "file" in what ? await api.resumeFile(what.file) : await api.resumeText(what.text);
    setReading(null);
    if (!r.ok) {
      return setFailure({ text: r.error });
    }
    setReplacing(false);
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

  const hasResume = !replacing && (s.ingest || s.profile?.rawResumeText);
  if (s.status === "ready" && hasResume && !reading)
    return <ResumeGraph contact={{ ...s.profile, ...s.ingest?.profilePatch }} note={s.ingest?.note} failure={failure} busy={busy} onContinue={next} onReplace={replaceResume} />;
  return (
    <StepShell index={0} title="Start with your resume" lead="Nori reads it once, so you do not type it again." failure={failure}>
      {s.status !== "ready" ? (
        <StepLoading />
      ) : reading ? (
        <div className="flex flex-col items-center gap-1 rounded-card border border-line bg-surface px-5 py-9 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture, already sized */}
          <img src="/app/nori-read.webp" alt="" width={120} height={120} className="mb-2 h-23 w-auto" />
          <p className="max-w-full truncate text-card font-semibold text-ink">{reading}</p>
          <p role="status" className="text-md text-ink-2">Nori is reading it. This can take half a minute.</p>
        </div>
      ) : paste ? (
        <>
          <TextArea id="resume-text" autoFocus label="The words of your resume" rows={9} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste everything, from your name to the last line." />
          <StepFooter back={() => { setFailure(null); setPaste(false); }} onContinue={() => void read({ text })} label="Give it to Nori" />
        </>
      ) : (
        <>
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
            className={`flex cursor-pointer flex-col items-center rounded-card border-[1.5px] border-dashed px-5 py-9 text-center ${drag ? "border-accent bg-accent-tint" : "border-edge bg-surface"} has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-grass`}
          >
            <span aria-hidden="true" className="mb-3 grid size-11 place-items-center rounded-card bg-accent-tint text-accent">
              <UploadIcon size={20} />
            </span>
            <span className="text-card font-semibold text-ink">
              <span className="max-tablet:hidden">Drop your resume here</span>
              <span className="tablet:hidden">Choose your resume</span>
            </span>
            <span className="text-sm text-ink-2">PDF or Word, up to 10 MB</span>
            <span className={buttonLook("main", "mt-4 px-5")}>Choose a file</span>
            <input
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
          <div className="flex flex-wrap justify-center gap-x-6 gap-y-2">
            <button type="button" className="link min-h-9 text-md" onClick={() => { setFailure(null); setPaste(true); }}>
              Paste the words instead
            </button>
            {replacing && (
              <button type="button" className="link min-h-9 text-md" onClick={() => { setReplacing(false); setFailure(null); }}>
                Keep the one you gave
              </button>
            )}
          </div>
        </>
      )}
    </StepShell>
  );
}
