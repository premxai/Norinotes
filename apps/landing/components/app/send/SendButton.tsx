"use client";

import { useState } from "react";
import { api, type ApplicationRow } from "@/lib/api";
import { extensionFills } from "@/lib/app-state";
import { useDesk } from "@/lib/desk";
import { lineOf, sendsItself } from "@/lib/sending";
import type { Look } from "../ui/Button";
import { Button, ButtonLink } from "../ui/Button";
import { useToast } from "../ui/Toast";
import { ChromeButton, TabButton, usePlace } from "./ChromeSend";

/**
 * "Send from my Chrome" on a card: the same words and the same thing as on the application's page. On a phone, in another
 * browser, or for a site that asks them to sign in first, it opens that page instead, which says how. With Nori sending for
 * them it is "Send", which puts it in line, and "Open the form" once its tab needs them.
 */
export function SendButton({ row: { application, job }, look = "outline", className, short = false }: { row: Pick<ApplicationRow, "application" | "job">; look?: Look; className?: string; /** One word, where rows are narrow; it is read out in full. */ short?: boolean }) {
  const place = usePlace();
  const say = useToast();
  const { applications: { refresh }, sending } = useDesk();
  const [busy, setBusy] = useState(false);
  const about = `${job.title} at ${job.companyName}`;
  const line = lineOf(sending.data, application.id);
  if (line?.resume)
    return (
      <Button
        look={look}
        busyText="Starting…"
        aria-label={`Send there again: ${about}`}
        className={className}
        onClick={async () => {
          const r = await api.saveSending({ resume: job.atsType ?? "" });
          if (!r.ok) say(r.error, { tone: "error" });
          await Promise.all([refresh(), sending.refresh()]);
        }}
      >
        {short ? "Send" : "Send there again"}
      </Button>
    );
  if (line?.needs)
    return place === "chrome" ? (
      <TabButton id={application.id} look={look} label={`Open the form: ${about}`} onSay={say} className={className} />
    ) : (
      <ButtonLink look={look} href={`/applications/${application.id}`} aria-label={`See it: ${about}`} className={className}>
        See it
      </ButtonLink>
    );
  if (sendsItself(sending.data, job))
    return (
      <Button
        look={look}
        busy={busy}
        busyText="Sending…"
        aria-label={`Send: ${about}`}
        className={className}
        onClick={async () => {
          setBusy(true);
          const r = await api.startSending([application.id]);
          if (!r.ok) say([r.error, r.detail].filter(Boolean).join(". ").replace("..", "."), { tone: "error" });
          await Promise.all([refresh(), sending.refresh()]);
          setBusy(false);
        }}
      >
        Send
      </Button>
    );
  if (place !== "chrome" || !extensionFills(job))
    return (
      <ButtonLink look={look} href={`/applications/${application.id}`} aria-label={`How to send it: ${about}`} className={className}>
        {short ? "How" : "How to send it"}
      </ButtonLink>
    );
  return (
    <ChromeButton id={application.id} look={look} label={`Send from my Chrome: ${about}`} onNews={() => void refresh()} onSay={say} className={className}>
      {short ? "Send" : "Send from my Chrome"}
    </ChromeButton>
  );
}
