"use client";

import type { ApplicationRow } from "@/lib/api";
import { extensionFills } from "@/lib/app-state";
import { useDesk } from "@/lib/desk";
import type { Look } from "../ui/Button";
import { ButtonLink } from "../ui/Button";
import { useToast } from "../ui/Toast";
import { ChromeButton, usePlace } from "./ChromeSend";

/**
 * "Send from my Chrome" on a card: the same words and the same thing as on the application's page. On a phone, in another
 * browser, or for a site that asks them to sign in first, it opens that page instead, which says how.
 */
export function SendButton({ row: { application, job }, look = "outline", className }: { row: Pick<ApplicationRow, "application" | "job">; look?: Look; className?: string }) {
  const place = usePlace();
  const say = useToast();
  const { refresh } = useDesk().applications;
  const about = `${job.title} at ${job.companyName}`;
  if (place !== "chrome" || !extensionFills(job))
    return (
      <ButtonLink look={look} href={`/applications/${application.id}`} aria-label={`How to send it: ${about}`} className={className}>
        How to send it
      </ButtonLink>
    );
  return (
    <ChromeButton id={application.id} look={look} label={`Send from my Chrome: ${about}`} onNews={() => void refresh()} onSay={say} className={className}>
      Send from my Chrome
    </ChromeButton>
  );
}
