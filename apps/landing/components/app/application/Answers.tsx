"use client";

import { useState, type ReactNode } from "react";
import type { Question, ReviewAnswer } from "@/lib/api";
import { answerNow, chosen, corrections, shownAnswer, toggled, type Edits } from "@/lib/review-answers";
import { count } from "@/lib/words";
import { CopyIcon, SparkleIcon } from "../Icons";
import { Button, IconButton } from "../ui/Button";
import { Card } from "../ui/Page";
import { useToast } from "../ui/Toast";

const box = "w-full rounded-input border border-edge bg-surface px-3.5 text-md text-ink aria-invalid:border-danger";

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
            <label key={o} className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-input border bg-surface px-3.5 text-sm text-ink has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-grass laptop:min-h-9 ${on ? "border-grass bg-accent-tint font-semibold" : bad ? "border-danger" : "border-edge hover:bg-soft"}`}>
              <input id={i === 0 ? id : undefined} autoFocus={focus && i === 0} type={many ? "checkbox" : "radio"} name={id} checked={on} onChange={() => onChange(many ? toggled(value, options, o) : o)} className="size-4 flex-none accent-accent outline-none" />
              {o}
            </label>
          );
        })}
      </div>
    ) : options.length ? (
      <select {...name} aria-labelledby={`${id}-label`} value={value} onChange={(e) => onChange(e.target.value)} className={`${box} h-11 laptop:h-9.5`}>
        <option value="">{q.required ? "Choose one" : "Leave empty"}</option>
        {value && !options.includes(value) && <option value={value}>{value}</option>}
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    ) : q.type === "textarea" || value.length > 80 ? (
      <textarea {...name} aria-labelledby={`${id}-label`} value={value} maxLength={5000} onChange={(e) => onChange(e.target.value)} className={`${box} field-sizing-content max-h-96 min-h-24 py-2.5`} />
    ) : (
      <input {...name} aria-labelledby={`${id}-label`} value={value} maxLength={5000} onChange={(e) => onChange(e.target.value)} className={`${box} h-11 laptop:h-9.5`} />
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

/** All the missing answers together, once. `foot` holds the button that saves them. */
export function Questions({ id, questions, foot, onSave }: { foot: ReactNode; id: string; questions: Question[]; onSave: (answers: Record<string, string>) => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [missing, setMissing] = useState<string[]>([]);
  return (
    <Card title={`${count(questions.length, "question")} for you`} id="questions">
      <p className="-mt-1.5 text-sm text-ink-2">Nori does not know these yet. It remembers your answers for next time.</p>
      <form
        id={id}
        noValidate
        className="mt-4 flex flex-col gap-5"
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
      {foot}
    </Card>
  );
}

// ---- the answers Nori has ------------------------------------------------------------------------------------------------------

/** Short facts to show before "See all". */
const FIRST = 8;
const isLong = (q: ReviewAnswer, shown: string | null) => !!q.noriWrote || (shown?.length ?? 0) > 60 || q.text.length > 60;

/**
 * Every question on the employer's form with the answer it will get: what Nori wrote first, then the short facts side
 * by side. "Change" opens them all for changing; what Nori wrote always has its own.
 */
export function Answers({ questions, edits, onEdit, bad, title, foot, copies }: {
  questions: ReviewAnswer[];
  edits: Edits;
  /** Null: read only. */
  onEdit: ((id: string, value: string | null) => void) | null;
  /** Required ones left empty, once they have pressed send. */
  bad: readonly string[];
  title?: string;
  foot?: ReactNode;
  /** For a form they fill in by hand, each answer has a copy button: from the start, or once they ask. */
  copies?: "all" | "asked";
}) {
  const [all, setAll] = useState(false);
  const [changing, setChanging] = useState(false);
  const [copying, setCopying] = useState(copies === "all");
  // The ones open for typing, with what each said before. What they type counts at once, so nothing is lost by pressing
  // Done or Send; and each stays where it is in the list until it is closed.
  const [typing, setTyping] = useState<ReadonlyMap<string, string | null>>(new Map());
  const start = (q: ReviewAnswer) => typing.has(q.id) || setTyping(new Map(typing).set(q.id, edits[q.id] ?? null));
  const stop = (q: ReviewAnswer, back: boolean) => {
    if (back) onEdit?.(q.id, typing.get(q.id) ?? null);
    setTyping(new Map([...typing].filter(([id]) => id !== q.id)));
  };
  const filled = questions.filter((q) => q.required || q.value || q.locked === "profile" || (q.id in edits && !typing.has(q.id)));
  const blank = questions.filter((q) => !filled.includes(q));
  const rows = copying || (changing && !!onEdit);
  const long = filled.filter((q) => isLong(q, shownAnswer(q, edits)) || typing.has(q.id));
  const facts = filled.filter((q) => !long.includes(q));
  const inRows = rows ? filled : [...long, ...facts.filter((q) => bad.includes(q.id))];
  const inGrid = rows ? [] : facts.filter((q) => !bad.includes(q.id));
  const shown = all ? inGrid : inGrid.slice(0, FIRST);
  const row = (q: ReviewAnswer) => <Row key={q.id} q={q} edits={edits} onEdit={onEdit} bad={bad.includes(q.id)} copies={copying} typing={typing.has(q.id)} onStart={() => start(q)} onStop={(back) => stop(q, back)} />;
  return (
    <Card
      title={title ?? "Nori fills these in"}
      id="answers"
      action={
        copies === "asked" ? (
          <button type="button" aria-pressed={copying} className="link text-sm" onClick={() => setCopying(!copying)}>
            {copying ? "Done" : "Copy them"}
          </button>
        ) : onEdit ? (
          <button
            type="button"
            aria-pressed={changing}
            className="link text-sm"
            onClick={() => {
              setChanging(!changing);
              setTyping(new Map());
            }}
          >
            {changing ? "Done" : "Change"}
          </button>
        ) : (
          inGrid.length > FIRST && (
            <button type="button" className="link text-sm" onClick={() => setAll(!all)}>
              {all ? "Show fewer" : `See all ${filled.length} answers`}
            </button>
          )
        )
      }
    >
      {inRows.length > 0 && <ul className={`divide-y divide-line ${inGrid.length ? "border-b border-line" : ""}`}>{inRows.map(row)}</ul>}
      {shown.length > 0 && (
        <dl className="grid tablet:grid-cols-2 tablet:gap-x-8">
          {shown.map((q, i) => {
            const answer = shownAnswer(q, edits);
            return (
              <div key={q.id} className={`flex min-h-10 items-center justify-between gap-5 py-2 ${i ? "border-t border-line" : ""} ${i === 1 ? "tablet:border-t-0" : ""}`}>
                <dt className="min-w-0 text-sm text-ink-2 [overflow-wrap:anywhere]">{q.text}</dt>
                <dd className={`min-w-0 text-right text-md [overflow-wrap:anywhere] ${answer ? "font-[550] text-ink" : "text-ink-2"}`}>{answer ?? "Left empty"}</dd>
              </div>
            );
          })}
        </dl>
      )}
      {(onEdit || copies) && inGrid.length > FIRST && !all && (
        <button type="button" className="link mt-2 text-sm" onClick={() => setAll(true)}>
          See all {filled.length} answers
        </button>
      )}
      {blank.length > 0 && (rows || all) && (
        <details className="border-t border-line pt-1">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-accent">{count(blank.length, "optional question")} left empty</summary>
          <ul className="divide-y divide-line">{blank.map(row)}</ul>
        </details>
      )}
      {foot}
    </Card>
  );
}

function Row({ q, edits, onEdit, bad, copies, typing, onStart, onStop }: {
  copies: boolean; q: ReviewAnswer; edits: Edits; onEdit: ((id: string, value: string | null) => void) | null; bad: boolean; typing: boolean; onStart: () => void; onStop: (back: boolean) => void;
}) {
  const say = useToast();
  const shown = shownAnswer(q, edits);
  const changed = q.id in corrections([q], edits);
  const id = `answer-${q.id}`;
  const open = !!onEdit && (typing || bad);
  const value = answerNow(q, edits);
  const note = changed ? "You changed this" : q.locked === "email" ? "Replies come to your Nori inbox" : null;
  return (
    <li id={`row-${q.id}`} className="flex items-start gap-4 py-3">
      <div className="min-w-0 flex-1">
        <p id={`${id}-label`} className={`text-sm [overflow-wrap:anywhere] ${open ? "pb-2 font-semibold text-ink" : "text-ink-2"}`}>
          {q.text}
          {!open && note && <span className="font-normal text-ink-2"> · {note}</span>}
        </p>
        {open ? (
          <div
            className="flex flex-col gap-3 pb-1"
            onKeyDown={(e) => {
              if (e.key === "Escape" && typing) onStop(true);
              if (e.key === "Enter" && e.target instanceof HTMLInputElement && e.target.type === "text") onStop(false);
            }}
          >
            <Answer
              q={q}
              id={id}
              value={value}
              onChange={(v) => {
                onStart();
                onEdit?.(q.id, v);
              }}
              bad={bad && !value.trim() ? "Answer this one to send." : null}
              focus
            />
            <div className="flex flex-wrap items-center gap-4">
              <Button onClick={() => onStop(false)}>Save</Button>
              {typing && (
                <button type="button" className="link text-sm" onClick={() => onStop(true)}>
                  Keep the old one
                </button>
              )}
            </div>
          </div>
        ) : (
          <p className={`text-md whitespace-pre-line [overflow-wrap:anywhere] ${shown ? "text-ink" : "text-ink-2"}`}>{shown ?? "Left empty"}</p>
        )}
        {q.noriWrote && !changed && !open && (
          <p className="mt-1 flex items-center gap-1.5 text-sm text-accent">
            <SparkleIcon size={14} className="flex-none" />
            {onEdit ? "Nori wrote this from your resume and their job post. Change anything you like." : "Nori wrote this from your resume and their job post."}
          </p>
        )}
        {changed && !open && (
          <button type="button" className="link text-sm" onClick={() => onEdit?.(q.id, null)} aria-label={`Undo your change: ${q.text}`}>
            Undo
          </button>
        )}
      </div>
      {!open && onEdit && !q.locked && (
        <button type="button" className="link flex-none text-sm" onClick={onStart} aria-label={`Change: ${q.text}`}>
          Change
        </button>
      )}
      {copies && !onEdit && shown && !["file", "profile"].includes(q.locked ?? "") && (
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
          <CopyIcon size={16} />
        </IconButton>
      )}
    </li>
  );
}
