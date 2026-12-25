"use client";

import Link from "next/link";
import { useState } from "react";
import { API_URL, api, type ApplicationDetail, type FollowUpItem, type Outcome, type OutcomeKind, type Outcomes } from "@/lib/api";
import { useDesk } from "@/lib/desk";
import { useArtifact } from "@/lib/use-artifact";
import { setOutcomes } from "@/lib/use-outcomes";
import type { Stage } from "@/lib/stage";
import { moment } from "@/lib/words";
import { FollowUp, HAPPENED, useMark } from "../tracker/outcomes";
import { Chip } from "../ui/Bits";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Over";
import { Card } from "../ui/Page";
import { Skeleton } from "../ui/States";
import { useToast } from "../ui/Toast";

const HEARD: Record<OutcomeKind, string> = { reply: "They wrote back", interview: "They want to meet you", offer: "They made you an offer", rejection: "They said no" };

/** A sent application: what came of it so far, and marking what Nori cannot see (replies to the person's own email). */
export function Story({ detail, stage, outcomes, draft }: { detail: ApplicationDetail; stage: Stage; outcomes: Outcomes | undefined; draft?: FollowUpItem }) {
  const { application: a, resume } = detail;
  const mark = useMark();
  const mail = useDesk().inbox.data ?? [];
  // The message it came from: the outcome says which, or it is the newest of that kind about this application.
  const messageOf = (o: Outcome) => o.messageId ?? mail.find((m) => m.applicationId === a.id && m.kind === (o.kind === "reply" ? "recruiter_reply" : o.kind))?.id;
  const say = useToast();
  const [writing, setWriting] = useState(false);
  const [shot, setShot] = useState(false);
  const receipt = a.receipt;
  const words = receipt?.extensionConfirmed ? receipt.confirmationText : receipt?.confirmation;
  const path = !receipt?.extensionConfirmed && typeof receipt?.screenshotPath === "string" && receipt.screenshotPath.startsWith("artifacts/") ? `${API_URL}/api/${receipt.screenshotPath}` : null;
  const steps = [
    ...[...(outcomes?.outcomes ?? [])].sort((x, y) => y.at.localeCompare(x.at)).map((o) => ({
      key: o.id,
      at: o.at,
      title: HEARD[o.kind],
      note: o.source === "manual" ? "You marked this" : null,
      action:
        o.source === "manual" ? (
          <button
            type="button"
            className="link text-sm"
            onClick={async () => {
              const r = await api.removeOutcome(a.id, o.id);
              if (r.ok) setOutcomes(a.id, r.data);
              else say(r.error, { tone: "error" });
            }}
          >
            Remove
          </button>
        ) : (
          messageOf(o) && (
            <Link href={`/inbox/${messageOf(o)}`} className="link text-sm">
              Read it
            </Link>
          )
        ),
    })),
    ...(a.submittedAt
      ? [{
          key: "sent",
          at: a.submittedAt,
          title: receipt?.dryRun === true ? "A practice run. Nothing reached them" : receipt?.markedSent === true ? "You marked it as sent" : "Sent",
          note: typeof words === "string" && words ? `They said: “${words.slice(0, 160)}”` : null,
          action: path && (
            <button type="button" className="link text-sm" onClick={() => setShot(true)}>
              See their page
            </button>
          ),
        }]
      : []),
    ...(resume?.createdAt ? [{ key: "ready", at: resume.createdAt, title: "Nori got it ready", note: null, action: null }] : []),
    { key: "start", at: a.createdAt, title: "You pressed Apply", note: null, action: null },
  ];
  return (
    <>
      <Card soft title="What happened so far" id="story" action={["interview", "offer", "reply"].includes(stage.step) && <Chip tone="good">{stage.step === "offer" ? "Offer" : stage.step === "interview" ? "Interview" : "Reply"}</Chip>}>
        <ol className="flex flex-col">
          {steps.map((s, i) => (
            <li key={s.key} className="relative flex gap-4 pb-5 last:pb-1">
              {i < steps.length - 1 && <span aria-hidden="true" className="absolute top-3 bottom-[-6px] left-[5px] w-0.5 bg-line-strong/50" />}
              <span aria-hidden="true" className={`relative mt-[7px] size-3 flex-none rounded-full ${i === 0 ? "bg-grass" : "border-2 border-line-strong bg-soft"}`} />
              <div className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-x-4">
                <div className="min-w-0">
                  <p className={`text-md text-ink ${i === 0 ? "font-semibold" : ""}`}>{s.title}</p>
                  {s.note && <p className="text-sm text-ink-2 [overflow-wrap:anywhere]">{s.note}</p>}
                  <p className="text-sm text-ink-2">{moment(s.at)}</p>
                </div>
                {s.action}
              </div>
            </li>
          ))}
        </ol>
        {stage.step === "interview" && (
          <p className="mt-3 border-t border-line pt-4 text-md text-ink">
            Getting ready to talk?{" "}
            <Link href="/tracker/results#stories" className="link">
              See stories you can tell
            </Link>
          </p>
        )}
        {stage.step === "quiet" && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <p className="text-md text-ink">{stage.line}.</p>
            {draft && (
              <Button look="main" onClick={() => setWriting(true)}>
                Write a follow-up
              </Button>
            )}
          </div>
        )}
        <div className="mt-3 border-t border-line pt-4">
          <h3 className="text-md font-semibold text-ink">Did you hear from them?</h3>
          <p className="text-sm text-ink-2">Nori sees what comes to your Nori inbox. If they called, or wrote to your own email, tell it here.</p>
          <div className="mt-3 flex flex-wrap gap-2.5">
            {HAPPENED.map((h) => (
              <Button key={h.kind} onClick={() => mark(a.id, h.kind)} className="px-4 max-tablet:flex-[1_1_45%]">
                {h.label}
              </Button>
            ))}
          </div>
        </div>
      </Card>
      {writing && draft && <FollowUp item={draft} onClose={() => setWriting(false)} />}
      {shot && path && <Shot url={path} onClose={() => setShot(false)} />}
    </>
  );
}

function Shot({ url, onClose }: { url: string; onClose: () => void }) {
  const img = useArtifact(url, "image");
  return (
    <Dialog title="Their page after Submit" onClose={onClose}>
      {img.url ? (
        // eslint-disable-next-line @next/next/no-img-element -- a picture made from a fetched file
        <img src={img.url} alt="The employer’s page after the application was sent" className="h-auto w-full rounded-row border border-line" />
      ) : img.failed ? (
        <p className="text-md text-ink-2">Nori could not load the picture.</p>
      ) : (
        <Skeleton className="h-72 w-full rounded-row" />
      )}
    </Dialog>
  );
}
