"use client";

import { useState } from "react";
import type { Question, ReviewAnswer } from "@/lib/api";
import { answerNow, chosen, corrections, shownAnswer, toggled, type Edits } from "@/lib/review-answers";
import { count } from "@/lib/words";
import { CopyIcon } from "../Icons";
import { Button, IconButton } from "../ui/Button";
import { Card } from "../ui/Page";
import { useToast } from "../ui/Toast";

const box = "w-full rounded-row border border-line-strong bg-surface px-4 text-md text-ink aria-invalid:border-danger";

/** The box a question is answered in: the form's own choices when it has them, else text. */
function Answer({ q, id, value, onChange, bad, focus }: { q: Question; id: string; value: string; onChange: (v: string) => void; bad?: string | null; focus?: boolean }) {
  const options = q.options.length ? q.options : q.type === "boolean" || q.type === "yesno" ? ["Yes", "No"] : [];
  const name = { id, autoFocus: focus, "aria-invalid": bad ? true : undefined, "aria-describedby": bad ? `${id}-error` : undefined };
  const many = q.type === "multiselect";
  const field =
    options.length && (many || options.length <= 5) ? (
      <div role={many ? "group" : "radiogroup"} aria-labelledby={`${id}-label`} aria-describedby={name["aria-describedby"]} className="flex max-h-72 flex-wrap gap-2 overflow-y-auto p-1 -m-1">
        {options.map((o, i) => {
          const on = many ? chosen(value).includes(o) : value === o;
          return (
            <label key={o} className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-input border bg-surface px-3.5 text-sm text-ink has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ink ${on ? "border-ink font-semibold" : bad ? "border-danger" : "border-line-strong"}`}>
              <input id={i === 0 ? id : undefined} autoFocus={focus && i === 0} type={many ? "checkbox" : "radio"} name={id} checked={on} onChange={() => onChange(many ? toggled(value, options, o) : o)} className="size-4 flex-none accent-accent outline-none" />
              {o}
            </label>
          );
        })}
      </div>
    ) : options.length ? (
      <select {...name} aria-labelledby={`${id}-label`} value={value} onChange={(e) => onChange(e.target.value)} className={`${box} h-12`}>
        <option value="">{q.required ? "Choose one" : "Leave empty"}</option>
        {value && !options.includes(value) && <option value={value}>{value}</option>}
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    ) : q.type === "textarea" || value.length > 80 ? (
      <textarea {...name} aria-labelledby={`${id}-label`} value={value} maxLength={5000} onChange={(e) => onChange(e.target.value)} className={`${box} field-sizing-content max-h-96 min-h-32 py-3`} />
    ) : (
      <input {...name} aria-labelledby={`${id}-label`} value={value} maxLength={5000} onChange={(e) => onChange(e.target.value)} className={`${box} h-12`} />
    );
  return (
    <div className="flex flex-col gap-2">
      {field}
      {bad && (
        <p id={`${id}-error`} className="text-sm font-medium text-danger">
          {bad}
        </p>
      )}
    </div>
  );
}

// ---- the questions Nori could not answer ---------------------------------------------------------------------------------

/** All the missing answers together, once. The button that saves them is in the bar at the foot of the page. */
export function Questions({ id, questions, onSave }: { id: string; questions: Question[]; onSave: (answers: Record<string, string>) => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [missing, setMissing] = useState<string[]>([]);
  return (
    <Card title={`${count(questions.length, "question")} for you`} id="questions">
      <p className="text-md text-ink-2">Their form asks these, and Nori does not know the answers. It remembers them for next time.</p>
      <form
        id={id}
        noValidate
        className="mt-5 flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          const gaps = questions.filter((q) => q.required && !values[q.id]?.trim()).map((q) => q.id);
          setMissing(gaps);
          if (gaps.length) return document.getElementById(`ask-${gaps[0]}`)?.focus();
          onSave(Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim())));
        }}
      >
        {questions.map((q) => (
          <div key={q.id} className="flex flex-col gap-2.5">
            <label id={`ask-${q.id}-label`} htmlFor={`ask-${q.id}`} className="text-md font-semibold text-ink [overflow-wrap:anywhere]">
              {q.text}
              {!q.required && <span className="font-normal text-ink-2"> (optional)</span>}
            </label>
            <Answer q={q} id={`ask-${q.id}`} value={values[q.id] ?? ""} onChange={(v) => setValues((all) => ({ ...all, [q.id]: v }))} bad={missing.includes(q.id) && !values[q.id]?.trim() ? "Answer this one to go on." : null} />
          </div>
        ))}
      </form>
    </Card>
  );
}

// ---- the answers Nori has ------------------------------------------------------------------------------------------------------

/** How many to show before "See all": enough to fill the card beside the resume. */
const FIRST = 7;

/**
 * Every question on the employer's form with the answer it will get. While it can still change, each has "Change";
 * after that each can be copied, for a form filled in by hand.
 */
export function Answers({ questions, edits, onEdit, bad, title }: {
  questions: ReviewAnswer[];
  edits: Edits;
  /** Null: read only. */
  onEdit: ((id: string, value: string | null) => void) | null;
  /** Required ones left empty, once they have pressed send. */
  bad: readonly string[];
  title?: string;
}) {
  const [all, setAll] = useState(false);
  const filled = questions.filter((q) => q.required || q.value || q.locked === "profile" || q.id in edits);
  const blank = questions.filter((q) => !filled.includes(q));
  const shown = all ? filled : filled.filter((q, i) => i < FIRST || bad.includes(q.id));
  const row = (q: ReviewAnswer) => <Row key={q.id} q={q} edits={edits} onEdit={onEdit} bad={bad.includes(q.id)} />;
  return (
    <Card title={title ?? `${count(filled.length, "answer")} from Nori`} id="answers">
      {onEdit && <p className="pb-3 text-sm text-ink-2">Read them and change any that are not right. A change is only for this application.</p>}
      <ul className="divide-y divide-line border-t border-line">{shown.map(row)}</ul>
      {filled.length > shown.length && (
        <div className="border-t border-line pt-3">
          <Button onClick={() => setAll(true)} className="w-full">
            See all {filled.length}
          </Button>
        </div>
      )}
      {blank.length > 0 && (all || filled.length <= FIRST) && (
        <details className="border-t border-line pt-1">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-ink underline underline-offset-[3px]">
            {count(blank.length, "optional question")} left empty
          </summary>
          <ul className="divide-y divide-line">{blank.map(row)}</ul>
        </details>
      )}
    </Card>
  );
}

function Row({ q, edits, onEdit, bad }: { q: ReviewAnswer; edits: Edits; onEdit: ((id: string, value: string | null) => void) | null; bad: boolean }) {
  // What is in the box while they change it; null when they are not.
  const [draft, setDraft] = useState<string | null>(null);
  const say = useToast();
  const shown = shownAnswer(q, edits);
  const changed = q.id in corrections([q], edits);
  const id = `answer-${q.id}`;
  const open = draft !== null || bad;
  const value = draft ?? answerNow(q, edits);
  const note = changed ? "You changed this" : q.noriWrote ? "Nori wrote this" : q.locked === "email" ? "Replies come to your Nori inbox" : null;
  function save() {
    onEdit?.(q.id, value);
    setDraft(null);
  }
  return (
    <li id={`row-${q.id}`} className="flex items-start gap-4 py-3">
      <div className="min-w-0 flex-1">
        <p id={`${id}-label`} className={`text-sm [overflow-wrap:anywhere] ${open ? "pb-2 font-semibold text-ink" : "text-ink-2"}`}>
          {q.text}
          {!open && note && <span className="font-normal text-ink-2"> · {note}</span>}
        </p>
        {open && onEdit ? (
          <div
            className="flex flex-col gap-3 pb-1"
            onKeyDown={(e) => {
              if (e.key === "Escape") setDraft(null);
              if (e.key === "Enter" && e.target instanceof HTMLInputElement && e.target.type === "text") save();
            }}
          >
            <Answer q={q} id={id} value={value} onChange={setDraft} bad={bad && !value.trim() ? "Answer this one to send." : null} focus />
            <div className="flex flex-wrap items-center gap-4">
              <Button onClick={save}>Save</Button>
              {draft !== null && (
                <button type="button" className="link text-sm" onClick={() => setDraft(null)}>
                  Keep the old one
                </button>
              )}
            </div>
          </div>
        ) : (
          <p className={`text-md whitespace-pre-line [overflow-wrap:anywhere] ${shown ? "text-ink" : "text-ink-2"}`}>{shown ?? "Left empty"}</p>
        )}
        {changed && !open && (
          <button type="button" className="link text-sm" onClick={() => onEdit?.(q.id, null)} aria-label={`Undo your change: ${q.text}`}>
            Undo
          </button>
        )}
      </div>
      {!open && onEdit && !q.locked && (
        <button type="button" className="link min-h-11 flex-none text-sm" onClick={() => setDraft(answerNow(q, edits))} aria-label={`Change: ${q.text}`}>
          Change
        </button>
      )}
      {!onEdit && shown && !["file", "profile"].includes(q.locked ?? "") && (
        <IconButton
          label={`Copy: ${q.text}`}
          className="-my-1 text-ink-2"
          onClick={() =>
            void navigator.clipboard
              .writeText(shown)
              .then(() => say("Copied."))
              .catch(() => say("Your browser did not let Nori copy. Select the text and copy it yourself.", { tone: "error" }))
          }
        >
          <CopyIcon size={18} />
        </IconButton>
      )}
    </li>
  );
}
