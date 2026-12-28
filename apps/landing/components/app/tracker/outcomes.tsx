"use client";

import { useState } from "react";
import { api, type FollowUpItem, type OutcomeKind } from "@/lib/api";
import { setOutcomes } from "@/lib/use-outcomes";
import { CopyButton } from "../send/ChromeSend";
import { buttonLook } from "../ui/Button";
import { Card } from "../ui/Page";
import { useToast } from "../ui/Toast";

export const HAPPENED: { kind: OutcomeKind; label: string; said: string }[] = [
  { kind: "reply", label: "They wrote back", said: "Marked as a reply." },
  { kind: "interview", label: "They want to meet me", said: "An interview. Well done!" },
  { kind: "offer", label: "They made an offer", said: "An offer. Well done!" },
  { kind: "rejection", label: "They said no", said: "Marked. On to the next one." },
];

/** Marks what came of an application by hand, with a way back. Replies to the person's own email never reach Nori. */
export function useMark() {
  const say = useToast();
  return async function mark(id: string, kind: OutcomeKind): Promise<boolean> {
    const r = await api.addOutcome(id, kind);
    if (!r.ok) {
      say(r.error, { tone: "error" });
      return false;
    }
    setOutcomes(id, r.data);
    say(HAPPENED.find((h) => h.kind === kind)!.said, {
      action: {
        label: "Undo",
        run: async () => {
          const back = await api.removeOutcome(id, r.data.outcome?.id ?? r.data.outcomes.at(-1)!.id);
          if (back.ok) setOutcomes(id, back.data);
          else say(back.error, { tone: "error" });
        },
      },
    });
    return true;
  };
}

/** A short note to send to an employer that has gone quiet. The person sends it from their own email. */
export function FollowUp({ item }: { item: FollowUpItem }) {
  const [text, setText] = useState(item.draft);
  return (
    <Card title="A follow-up is ready" id="follow-up">
      <textarea aria-label="Your follow-up" value={text} onChange={(e) => setText(e.target.value)} className="field-sizing-content max-h-96 min-h-40 w-full rounded-input border border-edge bg-surface px-3.5 py-2.5 text-md text-ink" />
      <div className="mt-3.5 flex flex-wrap items-center gap-x-3.5 gap-y-2.5 border-t border-line pt-3.5">
        <a href={`mailto:?subject=${encodeURIComponent(`My application: ${item.title}`)}&body=${encodeURIComponent(text)}`} className={buttonLook("main", "max-tablet:flex-1")}>
          Open in my email
        </a>
        <CopyButton text={text} said="Copied. Paste it into an email." className="max-tablet:flex-1" />
        <p className="min-w-0 text-sm text-ink-2">You read it once more and send it yourself.</p>
      </div>
    </Card>
  );
}
