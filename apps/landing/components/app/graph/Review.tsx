"use client";

import { useState } from "react";
import { api, type ReviewPoint } from "@/lib/api";
import { month } from "@/lib/graph-words";
import { count } from "@/lib/words";
import { Button } from "../ui/Button";
import { Card } from "../ui/Page";
import { Note } from "../ui/States";
import { TextArea, tooLong } from "../ui/TextArea";

const MOST = 1;

/** Things Nori read somewhere new. It uses none of them until the person says yes. */
export function Review({ points, onChanged }: { points: ReviewPoint[]; onChanged: () => Promise<unknown> }) {
  const [all, setAll] = useState(false);
  return (
    <Card soft title={`Check ${count(points.length, "new thing")} Nori found`} id="review">
      <p className="pb-2 text-md text-ink-2">Nori uses these only after you say yes. You can fix the words first.</p>
      <ul className="divide-y divide-line">
        {points.slice(0, all ? undefined : MOST).map((p, i) => (
          <Point key={p.id} point={p} first={i === 0} onChanged={onChanged} />
        ))}
      </ul>
      {points.length > MOST && !all && (
        <button type="button" className="link mt-2 text-sm" onClick={() => setAll(true)}>
          Show all {points.length}
        </button>
      )}
    </Card>
  );
}

function Point({ point: p, first, onChanged }: { point: ReviewPoint; first: boolean; onChanged: () => Promise<unknown> }) {
  const [text, setText] = useState(p.text);
  const [error, setError] = useState<string | null>(null);
  async function decide(yes: boolean) {
    const words = text.trim();
    if (yes && p.text && !words) return setError("Write what you did, or leave this one out.");
    if (yes && tooLong(words)) return setError(null); // the box says it
    setError(null);
    const r = await (!yes ? api.decidePoint(p.id, "reject") : words === p.text ? api.decidePoint(p.id, "approve") : api.decidePoint(p.id, "edit", { statement: words }));
    if (!r.ok) return setError(r.error);
    await onChanged();
  }
  return (
    <li className="flex flex-col gap-3 py-5">
      <div className="[overflow-wrap:anywhere]">
        <h3 className="text-md font-semibold text-ink">{[p.title, p.org].filter(Boolean).join(", ")}</h3>
        <p className="text-sm text-ink-2">
          {[p.replaces ? "Changed since last time" : null, [p.startDate, p.endDate].filter((d): d is string => !!d).map(month).join(" to "), p.skills.join(", ")].filter(Boolean).join(" · ")}
        </p>
      </div>
      {p.sourceQuote && p.sourceQuote !== p.text && <blockquote className="border-l-2 border-line-strong pl-3 text-sm text-ink-2 [overflow-wrap:anywhere]">{p.sourceQuote}</blockquote>}
      {p.text && <TextArea id={`review-${p.id}`} label={<span className="sr-only">What Nori will use for {p.title}</span>} most={2000} value={text} onChange={(e) => setText(e.target.value)} />}
      {error && <Note tone="error">{error}</Note>}
      <div className="flex gap-3">
        <Button look={first ? "main" : "outline"} busyText="Adding…" onClick={() => decide(true)} aria-label={`Yes, use it: ${p.title}`}>
          Yes, use it
        </Button>
        <Button look="plain" busyText="Leaving it out…" onClick={() => decide(false)} aria-label={`Leave it out: ${p.title}`}>
          Leave it out
        </Button>
      </div>
    </li>
  );
}
