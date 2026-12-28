"use client";

import { useState } from "react";
import { api, type ApplicationRow } from "@/lib/api";
import { useDesk } from "@/lib/desk";
import { FROM_PEOPLE } from "@/lib/mail-read";
import { sendsItself } from "@/lib/sending";
import { isForChrome, stageNow, type Stage } from "@/lib/stage";
import { count } from "@/lib/words";
import { MoreIcon } from "../Icons";
import { ChromeButton, usePlace } from "../send/ChromeSend";
import { SendButton } from "../send/SendButton";
import { Chip, type Tone } from "../ui/Bits";
import { Button, ButtonLink, type Look } from "../ui/Button";
import { Menu, menuItem } from "../ui/Menu";
import { HAPPENED, useMark } from "./outcomes";

/* What Applications and the Tracker share: the rows, the words on them, and the one thing to do about each. */

export type Row = ApplicationRow & { stage: Stage; /** When it last moved, to sort by. */ at: string };

/** Every application with where it is now; only those with all the words of `search`. Null while they load. */
export function useRows(search: string): Row[] | null {
  const { applications, outcomes, sending } = useDesk();
  if (!applications.data) return null;
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return applications.data
    .filter((r) => words.every((w) => `${r.job.title} ${r.job.companyName}`.toLowerCase().includes(w)))
    .map((r) => {
      const o = outcomes.get(r.application.id);
      return { ...r, stage: stageNow(r.application, r.job, sending.data, o), at: o?.outcomes.at(-1)?.at ?? r.application.submittedAt ?? r.application.updatedAt };
    });
}

/** News from people is rose, a question gold; the rest is plain words. */
export const toneOf = (s: Stage, followUp = false): Tone => (s.column === "talks" ? "rose" : s.needs || followUp ? "gold" : "plain");
export const lineFor = (s: Stage, followUp = false) => (followUp ? "Follow-up is ready" : s.line);
export const StageChip = ({ stage, followUp }: { stage: Stage; followUp?: boolean }) => <Chip tone={toneOf(stage, followUp)}>{lineFor(stage, followUp)}</Chip>;

/** The one thing to do about it, or null. */
export function RowAction({ row, followUp = false }: { row: Row; followUp?: boolean }) {
  const { inbox } = useDesk();
  const { application, job, stage } = row;
  const about = `${job.title} at ${job.companyName}`;
  const look = "relative z-10 flex-none";
  const link = (href: string, words: string) => (
    <ButtonLink look="act" href={href} aria-label={`${words}: ${about}`} className={look}>
      {words}
    </ButtonLink>
  );
  if (stage.column === "talks") {
    // Their newest message, read or not; without one (they marked it by hand) the application itself.
    const mail = (Array.isArray(inbox.data) ? inbox.data : []).filter((m) => m.applicationId === application.id && FROM_PEOPLE.includes(m.kind)).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))[0];
    return mail ? link(`/inbox/${mail.id}`, "Read") : link(`/applications/${application.id}`, "Open");
  }
  if (followUp) return link(`/applications/${application.id}`, "Open");
  if (isForChrome(stage)) return <SendButton row={row} look="act" className={look} short />;
  if (stage.needs) return link(`/applications/${application.id}`, stage.action ?? "See it");
  return null;
}

/** Opens the ready ones in this Chrome, five at a time, each filled in its own tab. They press Submit on each, or Nori does. */
export function StartAll({ rows, look, onNews }: { rows: Row[]; look: Look; onNews: () => void }) {
  const place = usePlace();
  const [said, setSaid] = useState("");
  const { sending } = useDesk();
  const itself = rows.filter((r) => sendsItself(sending.data, r.job)).map((r) => r.application.id);
  const { used = 0, waiting = 25 } = sending.data?.limits ?? {};
  // No more than fit in line: the server takes all of them or none.
  const now = itself.slice(0, Math.max(0, waiting - used));
  if (itself.length > 1 && !now.length)
    return <p className="px-2 pb-1 text-sm text-ink-2">{count(itself.length, "application")} ready. Nori sends the {waiting} in line first.</p>;
  if (itself.length > 1)
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-row bg-accent-tint p-3.5">
        <p className="min-w-0 flex-1 basis-44 text-sm text-ink">
          <strong className="font-semibold">{itself.length} are ready to send.</strong> Nori fills in each form in your Chrome and sends it.
        </p>
        <Button
          look={look}
          busyText="Starting…"
                    onClick={async () => {
            const r = await api.startSending(now);
            setSaid(r.ok ? "" : [r.error, r.detail].filter(Boolean).join(". ").replace("..", "."));
            await sending.refresh();
            onNews();
          }}
        >
          {now.length === itself.length ? `Send all ${now.length}` : now.length === 1 ? "Send the first one" : `Send the first ${now.length}`}
        </Button>
        {said && <p role="alert" className="text-sm font-medium text-danger">{said}</p>}
      </div>
    );
  if (place !== "chrome")
    return <p className="px-2 pb-1 text-sm text-ink-2">{count(rows.length, "application")} ready. You send them in Chrome on a computer.</p>;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-row bg-accent-tint p-3.5">
      <p className="min-w-0 flex-1 basis-44 text-sm text-ink">
        <strong className="font-semibold">{rows.length} are ready to send.</strong> Nori opens {rows.length > 5 ? "five at a time" : "them"} in new tabs and fills them in. You press Submit on each.
      </p>
      <ChromeButton id={rows.map((r) => r.application.id).join(",")} look={look} onNews={onNews} onSay={setSaid}>
        Start
      </ChromeButton>
      {said && (
        <p role="status" className="text-sm text-ink">
          {said}
        </p>
      )}
    </div>
  );
}

export function Happened({ row }: { row: Row }) {
  const mark = useMark();
  return (
    <div className="relative z-10 -my-1 -mr-2">
      <Menu align="right" label={`What happened with ${row.job.title} at ${row.job.companyName}`} title="What happened?" buttonClass="grid size-9 place-items-center rounded-input text-ink-2 hover:bg-soft-2 hover:text-ink" button={<MoreIcon size={16} />}>
        {(close) => (
          <>
            <p className="px-3 pt-1.5 pb-1 text-sm text-ink-2">What happened?</p>
            {HAPPENED.map((h) => (
              <button
                key={h.kind}
                type="button"
                role="menuitem"
                className={menuItem}
                onClick={() => {
                  close();
                  void mark(row.application.id, h.kind);
                }}
              >
                {h.label}
              </button>
            ))}
          </>
        )}
      </Menu>
    </div>
  );
}

