/**
 * The one gate for pressing Submit, and the one record that it happened (`press_open_at` on the application, migration 0039).
 *
 * The record is opened before anything is pressed, by the extension's tab, by a run on the server, or by the person's own press. Cancel, Try
 * again, a pause, a changed career fact, a new tab, a restart: none of them closes it, and the database refuses whoever tries. Only the
 * person's "It was not sent" does (closePress, through clearSubmitClick). While it is open nothing in Nori opens, prepares or sends the
 * application again.
 */
import { and, applications, eq, isNull, or, sql } from "@norinote/db";
import type { Db } from "@norinote/db";

/** Submit was pressed, or may have been, and the person has not said that it was not sent. */
export const pressOpenSql = sql`${applications.pressOpenAt} is not null`;

/**
 * May Nori press Submit now? True once, and then the record is open. `holder`: the tab's lease, or the server's run. `again`: the same form, in
 * the same hands, asked for something before it went out (an emailed code, a check the person passed), so this press belongs to the first.
 */
export async function takePress(db: Db, applicationId: string, args: { holder: string; now: Date; again?: boolean }): Promise<boolean> {
  const free = isNull(applications.pressOpenAt);
  const taken = await db.update(applications)
    .set({ pressOpenAt: sql`coalesce(${applications.pressOpenAt}, ${args.now.toISOString()}::timestamptz)`, pressHolder: args.holder })
    .where(and(eq(applications.id, applicationId), args.again ? or(free, eq(applications.pressHolder, args.holder)) : free))
    .returning({ id: applications.id });
  return taken.length === 1;
}

/** The person pressed Submit themselves. Nobody goes on after that, not even with a code. */
export async function personsPress(db: Db, applicationId: string, at: Date): Promise<void> {
  await db.update(applications).set({ pressOpenAt: sql`coalesce(${applications.pressOpenAt}, ${at.toISOString()}::timestamptz)`, pressHolder: null }).where(eq(applications.id, applicationId));
}

/** What the person's "It was not sent" sets, and nothing else may. */
export const closePress = (now: Date) => ({ pressOpenAt: null, pressHolder: null, pressAnswers: sql`${applications.pressAnswers} + 1`, pressAnsweredAt: now });
