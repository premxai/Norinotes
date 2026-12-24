/**
 * Job systems that turn away a form sent from a server's browser, even when the person passed the bot check themselves
 * (seen on real Lever and Ashby applications, 24 Dec 2026). Nori prepares these; the person sends them from their own
 * Chrome, where the extension fills the form and they press Submit (docs/applying.md).
 *
 * This list is the whole rule: take a name out and Nori sends that system's applications again.
 */
import { and, applications, eq, sql } from "@norinote/db";
import type { Db } from "@norinote/db";
import { parseJobUrl } from "./schema.js";
import { loadApplication, transitionApplication, type TransitionResult } from "./store.js";

export const PERSON_SENDS: ReadonlySet<string> = new Set(["lever", "ashby"]);

export const OWN_CHROME_REASON = "One step left: send it from your own Chrome. This job site refuses applications that Nori's browser sends.";

/** By the job's stored system, or by the address (a job added by link, or a posting that led to another system's form). */
export const personSends = (job: { atsType?: string | null; applyUrl?: string | null }, systems = PERSON_SENDS): boolean =>
  systems.has(job.atsType ?? "") || (!!job.applyUrl && systems.has(parseJobUrl(job.applyUrl)?.ats ?? ""));

/** An approved application waits for the person's own Chrome. Nothing was opened or sent. */
export async function parkForChrome(db: Db, applicationId: string, receipt?: Record<string, unknown>): Promise<TransitionResult> {
  const row = await loadApplication(db, applicationId);
  return transitionApplication(db, applicationId, "ready_to_finish", {
    from: "applying", error: OWN_CHROME_REASON, message: OWN_CHROME_REASON, data: { kind: "own_chrome" },
    receipt: { ...(receipt ?? row?.receipt ?? {}), needsUser: { kind: "own_chrome", reason: OWN_CHROME_REASON } },
  });
}

/** The person pressed Submit in their Chrome. Not proof of anything: kept so a second try is never made unknowingly. */
export async function markChromeClick(db: Db, applicationId: string, at: Date): Promise<void> {
  await db.update(applications)
    .set({ receipt: sql`coalesce(${applications.receipt}, '{}'::jsonb) || ${JSON.stringify({ chromeClickedAt: at.toISOString() })}::jsonb`, updatedAt: at })
    .where(and(eq(applications.id, applicationId), sql`${applications.status} in ('ready_to_finish', 'needs_user', 'failed')`));
}
