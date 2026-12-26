/**
 * The switch for sending from the server. Nori prepares every application; the person sends it from their own Chrome,
 * where the extension fills the form and they press Submit (docs/applying.md). Employers' bot checks turn away forms sent
 * from a server's browser, even when the person passed the check themselves (Lever and Ashby, 24 Dec 2026).
 *
 * Empty: nothing in Nori presses Submit, whichever way an application was started. Name a job system here (as in
 * ATS_TYPES, for example "greenhouse") and Nori sends that system's applications again. The web app keeps a copy
 * (SERVER_SENDS in apps/landing/lib/app-state.ts; a test holds the two together).
 */
import { and, applications, eq, sql } from "@norinote/db";
import type { Db } from "@norinote/db";
import { parseJobUrl } from "./schema.js";
import { loadApplication, transitionApplication, type TransitionResult } from "./store.js";

export const SERVER_SENDS = new Set<string>();

export const OWN_CHROME_REASON = "One step left: send it from your own Chrome. Nori fills in the form, you check it and press Submit.";

/**
 * By the job's stored system and by the address (a job added by link, a posting that led on to another system's form):
 * one that is not on the list makes it the person's.
 */
export const personSends = ({ atsType, applyUrl }: { atsType?: string | null; applyUrl?: string | null }): boolean =>
  !SERVER_SENDS.size || [atsType, applyUrl ? parseJobUrl(applyUrl)?.ats : null].some((system) => !!system && !SERVER_SENDS.has(system));

/** An approved application waits for the person's own Chrome. Nothing was opened or sent. */
export async function parkForChrome(db: Db, applicationId: string, receipt?: Record<string, unknown>): Promise<TransitionResult> {
  const row = await loadApplication(db, applicationId);
  return transitionApplication(db, applicationId, "ready_to_finish", {
    from: "applying", error: OWN_CHROME_REASON, message: OWN_CHROME_REASON, data: { kind: "own_chrome" },
    receipt: { ...(receipt ?? row?.receipt ?? {}), needsUser: { kind: "own_chrome", reason: OWN_CHROME_REASON } },
  });
}

/** Only the mark, for personPressed (sending.ts), which knows every status. Not proof of anything: kept so a second try is never made unknowingly. */
export async function markChromeClick(db: Db, applicationId: string, at: Date): Promise<void> {
  await db.update(applications)
    .set({ receipt: sql`coalesce(${applications.receipt}, '{}'::jsonb) || ${JSON.stringify({ chromeClickedAt: at.toISOString() })}::jsonb`, updatedAt: at })
    .where(and(eq(applications.id, applicationId), sql`${applications.status} in ('ready_to_finish', 'needs_user', 'failed')`));
}
