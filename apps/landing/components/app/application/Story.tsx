"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { API_URL, api, type ApplicationDetail, type FollowUpItem, type Outcome, type OutcomeKind, type Outcomes } from "@/lib/api";
import { useDesk } from "@/lib/desk";
import { useArtifact } from "@/lib/use-artifact";
import { setOutcomes } from "@/lib/use-outcomes";
import { moment } from "@/lib/words";
import { HAPPENED, useMark } from "../tracker/outcomes";
import { buttonLook } from "../ui/Button";
import { Menu, menuItem } from "../ui/Menu";
import { Dialog } from "../ui/Over";
import { Card } from "../ui/Page";
import { Skeleton } from "../ui/States";
import { useToast } from "../ui/Toast";

const HEARD: Record<OutcomeKind, string> = { reply: "They wrote back", interview: "They want to meet you", offer: "They made you an offer", rejection: "They said no" };

type Step = { key: string; /** Null: today, still to do. */ at: string | null; title: string; note: string | null; action: ReactNode };

/** A sent application: what came of it so far, oldest first, and marking what Nori cannot see (replies to the person's own email). */
export function Story({ detail, outcomes, draft }: { detail: ApplicationDetail; outcomes: Outcomes | undefined; draft?: FollowUpItem }) {
  const { application: a } = detail;
  const mark = useMark();
  const mail = useDesk().inbox.data ?? [];
  // The message it came from: the outcome says which, or it is the newest of that kind about this application.
  const messageOf = (o: Outcome) => o.messageId ?? mail.find((m) => m.applicationId === a.id && m.kind === (o.kind === "reply" ? "recruiter_reply" : o.kind))?.id;
  const say = useToast();
  const [shot, setShot] = useState(false);
  const receipt = a.receipt;
  const words = receipt?.extensionConfirmed ? receipt.confirmationText : receipt?.confirmation;
  const path = !receipt?.extensionConfirmed && typeof receipt?.screenshotPath === "string" && receipt.screenshotPath.startsWith("artifacts/") ? `${API_URL}/api/${receipt.screenshotPath}` : null;
  const steps: Step[] = [
    { key: "start", at: a.createdAt, title: "You pressed Apply", note: null, action: null },
    ...(a.submittedAt
      ? [{
          key: "sent",
          at: a.submittedAt,
          title: receipt?.dryRun === true ? "A practice run. Nothing reached them" : receipt?.markedSent === true ? "You marked it as sent" : receipt?.sentByNori === true ? "Sent for you by Nori" : "Sent",
          note: typeof words === "string" && words ? `They said: “${words.slice(0, 160)}”` : null,
          action: path && (
            <button type="button" className="link text-sm" onClick={() => setShot(true)}>
              See their page
            </button>
          ),
        }]
      : []),
    ...[...(outcomes?.outcomes ?? [])].sort((x, y) => x.at.localeCompare(y.at)).map((o) => ({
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
    ...(draft ? [{ key: "draft", at: null, title: "A good day to follow up", note: null, action: null }] : []),
  ];
  return (
    <>
      <Card title="So far" id="story">
        <ol className="flex flex-col pt-1">
          {steps.map((s, i) => (
            <li key={s.key} className="relative flex gap-3.5 pb-4 last:pb-1">
              {i < steps.length - 1 && <span aria-hidden="true" className="absolute top-3 bottom-[-6px] left-[4.5px] w-px bg-line-strong" />}
              <span aria-hidden="true" className={`relative mt-[5px] size-2.5 flex-none rounded-full ${s.at ? (s.key === "start" || s.key === "sent" ? "bg-leaf" : "bg-rose") : "border-2 border-gold bg-surface"}`} />
              <div className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-x-4">
                <div className="min-w-0">
                  <p className="text-md font-[550] text-ink">{s.title}</p>
                  {s.note && <p className="text-sm text-ink-2 [overflow-wrap:anywhere]">{s.note}</p>}
                  <p className="text-sm text-ink-2">{s.at ? moment(s.at) : "Today"}</p>
                </div>
                {s.action}
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
          <p className="min-w-0 flex-1 basis-40 text-sm text-ink-2">Did they call, or write to your own email?</p>
          <Menu named align="right" buttonClass={buttonLook("act")} button="Tell Nori">
            {(close) =>
              HAPPENED.map((x) => (
                <button
                  key={x.kind}
                  type="button"
                  role="menuitem"
                  className={menuItem}
                  onClick={() => {
                    close();
                    void mark(a.id, x.kind);
                  }}
                >
                  {x.label}
                </button>
              ))
            }
          </Menu>
        </div>
      </Card>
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
