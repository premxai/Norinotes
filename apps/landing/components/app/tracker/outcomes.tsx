"use client";

import { useState } from "react";
import { api, type FollowUpItem, type OutcomeKind } from "@/lib/api";
import { setOutcomes } from "@/lib/use-outcomes";
import { CopyButton } from "../send/ChromeSend";
import { Dialog } from "../ui/Over";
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
export function FollowUp({ item, onClose }: { item: FollowUpItem; onClose: () => void }) {
  const [text, setText] = useState(item.draft);
  return (
    <Dialog title="Write a follow-up" onClose={onClose}>
      <p className="-mt-3 text-md text-ink-2">
        {item.companyName} has not replied in {item.daysSinceSubmit} days. Change this as you like, then send it from your own email.
      </p>
      <textarea aria-label="Your follow-up" value={text} onChange={(e) => setText(e.target.value)} rows={9} className="w-full rounded-row border border-line-strong bg-surface px-4 py-3 text-md text-ink" />
      <div className="flex flex-wrap gap-3">
        <CopyButton look="main" text={text} label="Copy it" said="Copied. Paste it into an email." className="max-tablet:flex-1" />
        <a href={`mailto:?subject=${encodeURIComponent(`My application: ${item.title}`)}&body=${encodeURIComponent(text)}`} className="link self-center text-sm">
          Open in my email
        </a>
      </div>
    </Dialog>
  );
}
