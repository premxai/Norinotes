"use client";

import { useState } from "react";
import type { ReviewAnswer } from "@/lib/api";
import { answerNow, chosen, corrections, emptied, shownAnswer, toggled, type Edits } from "@/lib/review-answers";

const box = "rounded-[14px] p-3.5 text-small leading-[1.55]";
const field = "w-full rounded-input border-[1.5px] border-line-strong bg-bg px-3 text-body text-ink aria-invalid:border-danger";
const link = "min-h-8 flex-none text-[13px] font-medium text-ink underline underline-offset-[3px]";
const tag = "rounded-full bg-tint px-2 py-0.5 text-[0.75rem] font-medium text-ink-2";

/** The box a question is changed in: the form's own choices when it has them, else text. */
function Editor({ q, value, onChange, bad }: { q: ReviewAnswer; value: string; onChange: (v: string) => void; bad: boolean }) {
  const id = `review-${q.id}`;
  const name = { id, "aria-label": q.text, "aria-invalid": bad || undefined };
  const options = q.options.length ? q.options : q.type === "boolean" ? ["Yes", "No"] : [];
  if (q.type === "multiselect" && options.length) {
    return (
      <div role="group" aria-label={q.text} className="flex max-h-56 flex-col gap-1 overflow-y-auto">
        {options.map((o, i) => (
          <label key={o} className="flex min-h-9 cursor-pointer items-center gap-2 text-ink">
            <input id={i === 0 ? id : undefined} type="checkbox" checked={chosen(value).includes(o)} onChange={() => onChange(toggled(value, options, o))} className="size-4 flex-none accent-accent" />
            {o}
          </label>
        ))}
      </div>
    );
  }
  if (options.length) {
    return (
      <select {...name} value={value} onChange={(e) => onChange(e.target.value)} className={`${field} h-11`}>
        <option value="">{q.required ? "Choose one" : "Leave blank"}</option>
        {value && !options.includes(value) && <option value={value}>{value}</option>}
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  }
  return q.type === "textarea" || value.length > 80
    ? <textarea {...name} value={value} maxLength={5000} rows={6} onChange={(e) => onChange(e.target.value)} className={`${field} py-2`} />
    : <input {...name} value={value} maxLength={5000} onChange={(e) => onChange(e.target.value)} className={`${field} h-11`} />;
}

function Row({ q, edits, open, bad, onOpen, onChange, onUndo }: {
  q: ReviewAnswer; edits: Edits; open: boolean; bad: boolean; onOpen: (open: boolean) => void; onChange: (v: string) => void; onUndo: () => void;
}) {
  const shown = shownAnswer(q, edits);
  const changed = q.id in corrections([q], edits);
  return (
    <li className="flex flex-col gap-1 border-t border-line py-2.5 first:border-t-0">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 break-words text-ink-2">{q.text}</p>
        {!q.locked && (
          <button type="button" onClick={() => onOpen(!open)} aria-expanded={open} aria-label={`${open ? "Done changing" : "Change"}: ${q.text}`} className={link}>
            {open ? "Done" : "Change"}
          </button>
        )}
      </div>
      {open ? <Editor q={q} value={answerNow(q, edits)} onChange={onChange} bad={bad} /> : (
        <p className={`break-words whitespace-pre-wrap ${shown ? "text-ink" : "text-ink-2 italic"}`}>{shown ?? "Left blank"}</p>
      )}
      {bad && <p className="text-danger">The employer needs an answer to this one</p>}
      {q.locked === "email" && shown && <p className="text-[0.75rem] text-ink-2">Employers write to this address, and Nori reads the codes they send there.</p>}
      {(changed || q.noriWrote) && (
        <p className="flex items-center gap-2">
          <span className={tag}>{changed ? "You changed this" : "Nori wrote this"}</span>
          {changed && <button type="button" onClick={onUndo} aria-label={`Undo your change: ${q.text}`} className={link}>Undo</button>}
        </p>
      )}
    </li>
  );
}

/**
 * Every question on the employer's form with the answer it will get, to check and correct before "Send it". The person's
 * changes go out with that click. `questions` null: Nori could not read this form ahead of time.
 */
export function ReviewAnswers({ questions, children }: {
  questions: ReviewAnswer[] | null;
  /** The send button. `ready()` is false, and opens the questions, while a required answer is empty. */
  children: (send: { corrections: Edits; ready: () => boolean }) => React.ReactNode;
}) {
  const [edits, setEdits] = useState<Edits>({});
  const [open, setOpen] = useState<readonly string[]>([]);
  const [tried, setTried] = useState(false);
  const all = questions ?? [];
  const gaps = emptied(all, edits);
  const filled = all.filter((q) => q.required || q.value || q.locked === "profile" || q.id in edits);
  const blank = all.filter((q) => !filled.includes(q));

  function ready() {
    setTried(true);
    if (!gaps.length) return true;
    setOpen((o) => [...new Set([...o, ...gaps.map((q) => q.id)])]);
    window.setTimeout(() => document.getElementById(`review-${gaps[0]!.id}`)?.focus(), 0);
    return false;
  }
  const row = (q: ReviewAnswer) => (
    <Row
      key={q.id}
      q={q}
      edits={edits}
      open={open.includes(q.id)}
      bad={tried && gaps.includes(q)}
      onOpen={(o) => setOpen((ids) => (o ? [...ids, q.id] : ids.filter((id) => id !== q.id)))}
      onChange={(v) => setEdits((e) => ({ ...e, [q.id]: v }))}
      onUndo={() => setEdits(({ [q.id]: _dropped, ...rest }) => rest)}
    />
  );
  return (
    <>
      <section aria-label="Your answers" className={`${box} flex flex-col gap-1 border-[1.5px] border-line`}>
        <h3 className="font-semibold text-ink">Your answers{questions && ` · ${filled.length}`}</h3>
        {questions ? (
          <>
            <p className="text-ink-2">Read each one and change anything that isn&rsquo;t right. Changes are for this application only.</p>
            <ul>{filled.map(row)}</ul>
            {blank.length > 0 && (
              <details>
                <summary className="min-h-8 cursor-pointer font-medium text-ink">{blank.length} optional {blank.length === 1 ? "question" : "questions"} left blank</summary>
                <ul>{blank.map(row)}</ul>
              </details>
            )}
          </>
        ) : (
          <p className="text-ink-2">
            Nori couldn&rsquo;t read this employer&rsquo;s form ahead of time, so there are no answers to check here. When you send it from your own Chrome, the extension fills what your profile answers and outlines the rest for you.
          </p>
        )}
      </section>
      {children({ corrections: corrections(all, edits), ready })}
    </>
  );
}
