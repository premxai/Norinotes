/**
 * Automatic sending: the person presses Apply, and the extension in their own Chrome opens the form, fills it and presses
 * Submit (docs/applying.md, "Automatic sending"). This is the server's half and the only truth about it: who is in line, which
 * computer holds which application, and whether Submit may be pressed.
 *
 * `applications.status` keeps its meaning (state.ts): `ready_to_finish` until sent, `needs_user` for questions, a refusal or a
 * press nobody could confirm. `application_sends` holds only the line: one row per application the person asked Nori to send.
 * Everything that decides runs under the person's row lock (`withUserLock`), so two computers take turns.
 */
import { and, applications, applicationSends, applyLocks, asc, companies, eq, gte, inArray, jobs, ne, or, profiles, sql, type Db } from "@norinote/db";
import { BATCH_CANCELLED } from "./batch.js";
import { capDayStart, effectiveDailyCap, readTimeZone } from "./day.js";
import { stampLock } from "./locks.js";
import { readNoriPaused } from "./pause.js";
import { markChromeClick, parkForChrome } from "./person-sends.js";
import { answersRead, reviewAnswers } from "./review.js";
import { personsPress, pressOpenSql, takePress } from "./press.js";
import { outcomeUnknown, submitMayHaveHappened as clicked, waitsForCode } from "./state.js";
import { JOB_CLOSED_PARK_REASON, loadApplication, logEvent, saveAnswers, sentAtSql, transitionApplication, withUserLock, type ApplicationRow } from "./store.js";

/** Every number of automatic sending. */
export const SENDING = {
  /** Applications in line per person. */
  waiting: 25,
  /** Tabs being filled or sent at once. */
  filling: 5,
  /** Tabs open at once for one company. */
  perCompany: 1,
  /** Tabs waiting for the person (a check for humans, an answer, a sign-in). They take no place of `filling`; with this many nothing new opens. */
  tabs: 10,
  /** How long a computer keeps an application without a word from it. */
  leaseMs: 180_000,
  /** A Nori tab with the extension that was silent this long is closed. */
  seenMs: 90_000,
  /** How long Nori looks for an emailed code before it asks the person. */
  codeMs: 180_000,
  /** Pressed, and the open tab has said nothing for this long: only the person can say what became of it. */
  silentMs: 900_000,
} as const;

/** Job systems the extension fills and sends by itself. */
export const SENDING_ATS = ["greenhouse", "lever", "ashby"] as const;

export type SendingMode = "off" | "on" | "paused";
export type SendStep = "waiting" | "filling" | "captcha" | "page" | "stopped" | "code" | "coded" | "pressed" | "done";
export type SendState = "preparing" | "needs_answers" | "needs_check" | "ready" | "waiting" | "filling" | "needs_captcha" | "needs_page" | "awaiting_code"
  | "sending" | "sent" | "refused" | "unsure" | "stopped";
export type SendReason = "next" | "company" | "tabs_waiting" | "daily_limit" | "chrome_closed" | "paused" | "system_paused" | "limit_off" | "no_code";
export type PausedSystem = { ats: string; since: string; message: string };
/** `showWritten`: nothing goes out before the person has seen the answers Nori wrote for it. Off unless they turn it on. */
/** `asked`: they have said once whether Nori sends for them, also when they said no. */
export type SendingSettings = { mode: SendingMode; asked: boolean; showWritten: boolean; pausedSystems: PausedSystem[] };
export type SendRow = typeof applicationSends.$inferSelect;

export const UNSURE_REASON = "Nori pressed Submit, and the employer's page did not say whether your application arrived. Check your email, then tell Nori whether it was sent.";
/** The same after the person's own press. */
export const PRESSED_REASON = "You pressed Submit, and Nori could not see whether your application arrived. Check your email, then tell Nori whether it was sent.";
/** Pressed, a code was asked for, and then the tab was lost or the person cancelled. */
export const CODE_LOST_REASON = "Submit was pressed, and the site still wanted an emailed code when this stopped. Most likely it was not sent. Check your email, then tell Nori.";
const unsureReason = (app: Pick<ApplicationRow, "receipt">) => app.receipt?.awaitingCode === true && app.receipt.codePressed !== true ? CODE_LOST_REASON : app.receipt?.sentByNori === true ? UNSURE_REASON : PRESSED_REASON;

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const text = (v: unknown): string => (typeof v === "string" ? v : "");

export function readSending(preferences: unknown): SendingSettings {
  const s = rec(rec(preferences).sending);
  const systems = Object.entries(rec(s.pausedSystems)).map(([ats, v]) => ({ ats, since: text(rec(v).since), message: text(rec(v).message) }));
  return { mode: s.mode === "on" || s.mode === "paused" ? s.mode : "off", asked: s.mode !== undefined, showWritten: s.showWritten === true, pausedSystems: systems };
}

const loadPerson = async (db: Db, userId: string) => {
  const [row] = await db.select({ preferences: profiles.preferences, cap: profiles.dailyCap }).from(profiles).where(eq(profiles.userId, userId)).limit(1);
  return { ...readSending(row?.preferences), noriPaused: readNoriPaused(row?.preferences), cap: effectiveDailyCap(row?.cap), zone: readTimeZone(row?.preferences) };
};

async function writeSending(db: Db, userId: string, patch: Partial<SendingSettings>): Promise<void> {
  const s = { ...await loadPerson(db, userId), ...patch };
  const sending = { mode: s.mode, showWritten: s.showWritten, pausedSystems: Object.fromEntries(s.pausedSystems.map(({ ats, ...rest }) => [ats, rest])) };
  await db.insert(profiles).values({ userId, preferences: { sending } }).onConflictDoUpdate({
    target: profiles.userId,
    set: { preferences: sql`coalesce(${profiles.preferences}, '{}'::jsonb) || ${JSON.stringify({ sending })}::jsonb` },
  });
}

/** Turned off: nobody is in line any more. What is open or pressed is left to end by itself. */
export async function setSendingMode(db: Db, userId: string, mode: SendingMode): Promise<void> {
  await withUserLock(db, userId, async (tx) => {
    await writeSending(tx, userId, { mode });
    if (mode === "off") await tx.delete(applicationSends).where(and(eq(applicationSends.userId, userId), inArray(applicationSends.step, ["waiting", "filling", "captcha", "page", "code", "coded"]),
      sql`not exists (select 1 from ${applications} where ${applications.id} = ${applicationSends.applicationId} and ${pressOpenSql})`));
  });
}

export async function resumeSystem(db: Db, userId: string, ats: string): Promise<void> {
  await withUserLock(db, userId, async (tx) => {
    const s = await loadPerson(tx, userId);
    await writeSending(tx, userId, { pausedSystems: s.pausedSystems.filter((p) => p.ats !== ats) });
  });
}

/** Turned off, the ones that wait to be read go on waiting: the person was told that nothing goes out before they saw it. */
export async function setShowWritten(db: Db, userId: string, showWritten: boolean, now: Date): Promise<void> {
  await withUserLock(db, userId, async (tx) => {
    if (!showWritten) {
      const person = await loadPerson(tx, userId);
      const wait = (await loadItems(tx, userId, now)).filter((i) => i.send && i.send.step !== "done" && waitsToBeRead(i.app, person)).map((i) => i.app.id);
      for (const id of wait) await setReceipt(tx, id, { toRead: true });
    }
    await writeSending(tx, userId, { showWritten });
  });
}

type Item = { app: ApplicationRow; send: SendRow | null; job: { id: string; title: string; atsType: string; closedAt: Date | null; companyId: string }; companyName: string };

const DAY_MS = 86_400_000;
const FINISHED = ["submitted", "failed"] as const;
/** Taken off the board by the person (clearItem), and nothing has happened since. */
const cleared = sql`coalesce((${applications.receipt}->>'clearedAt')::timestamptz >= ${applications.updatedAt}, false)`;

/**
 * The person's approved applications that are on their way, in line order, and the ones that ended in the last day. One that was pressed
 * and never settled stays until they say what became of it, approved or not and however old.
 */
async function loadItems(db: Db, userId: string, now: Date): Promise<Item[]> {
  const rows = await db.select({
    app: applications, send: applicationSends, companyName: companies.name,
    job: { id: jobs.id, title: jobs.title, atsType: jobs.atsType, closedAt: jobs.closedAt, companyId: jobs.companyId },
  }).from(applications)
    .innerJoin(jobs, eq(jobs.id, applications.jobId)).innerJoin(companies, eq(companies.id, jobs.companyId))
    .leftJoin(applicationSends, eq(applicationSends.applicationId, applications.id))
    .where(and(eq(applications.userId, userId), or(
      and(sql`${applications.status} <> 'submitted'`, pressOpenSql, sql`not (${applications.status} = 'failed' and ${cleared})`),
      and(sql`${applications.status} not in ('submitted', 'failed')`, sql`${applications.approvedAt} is not null`),
      // Stopped while it was in line (a career fact changed): the approval is gone, and the person still has to hear of it.
      and(inArray(applications.status, [...FINISHED]), sql`(${applications.approvedAt} is not null or ${applicationSends.applicationId} is not null)`,
        gte(applications.updatedAt, new Date(now.getTime() - DAY_MS)),
        // Cleared by the person, and nothing has happened since.
        sql`not ${cleared}`))))
    // The line, then what waits for the person's word: neither may fall behind the limit.
    .orderBy(sql`case when ${applicationSends.step} <> 'done' then 0 when ${applications.status} <> 'submitted' and ${pressOpenSql} then 1 else 2 end`, asc(sql`coalesce(${applicationSends.queuedAt}, ${applications.approvedAt})`), asc(applications.id)).limit(300);
  const over = (i: Item) => (FINISHED as readonly string[]).includes(i.app.status);
  return [...rows.filter((r) => !over(r)), ...rows.filter(over).sort((a, b) => b.app.updatedAt.getTime() - a.app.updatedAt.getTime())];
}

/**
 * Nori wrote something in it that the person has not read. An answer without a source was made before Nori kept that, so any text
 * counts, until they read it (`receipt.readAnswers`: the words they read). A form that could not be read ahead has nothing to show.
 */
export function unreadAnswers(app: Pick<ApplicationRow, "answers" | "receipt">): boolean {
  const read = rec(app.receipt?.readAnswers);
  return !!reviewAnswers(app)?.some((a) => !a.locked && (a.group ? a.group === "drafted" : !!a.value && (a.type === "text" || a.type === "textarea") && read[a.id] !== a.value));
}
/** Asked when it is put in line, when a tab would open and before the press: the answers and the switch can change in between. */
const waitsToBeRead = (app: ApplicationRow, person: Pick<SendingSettings, "showWritten">) =>
  app.status === "ready_to_finish" && !clicked(app) && (person.showWritten || app.receipt?.toRead === true) && unreadAnswers(app);
const live = (send: SendRow | null, now: Date): send is SendRow => !!send && send.step !== "done" && !!send.lease && !!send.leaseUntil && send.leaseUntil > now;
const overdue = (send: SendRow, now: Date) => send.step === "pressed" && now.getTime() - send.stepAt.getTime() > SENDING.silentMs;
const noCode = (send: SendRow, now: Date) => send.step === "code" && !!send.codeSince && now.getTime() - send.codeSince.getTime() >= SENDING.codeMs;
/** Open tabs that wait for the person, and open tabs Nori is busy with. */
const waitsForPerson = (send: SendRow, now: Date) => ["captcha", "page", "stopped"].includes(send.step) || noCode(send, now);
/** The person pressed Stop on the form, and that tab is gone. Only their own Send lets it go out. */
const stoppedAway = (send: SendRow | null, now: Date) => send?.step === "stopped" && !live(send, now);

/** Applications sent, or pressed, in the person's own day. Each once. */
async function sentToday(db: Db, userId: string, zone: string, now: Date, except?: string): Promise<number> {
  const start = capDayStart(now, zone);
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(applications).leftJoin(applicationSends, eq(applicationSends.applicationId, applications.id))
    .where(and(eq(applications.userId, userId), sql`${sentAtSql(now)} >= ${start.toISOString()}::timestamptz`, except ? ne(applications.id, except) : undefined));
  return row?.n ?? 0;
}

const seenKey = (userId: string) => `chrome:${userId}`;
async function lastSeen(db: Db, userId: string): Promise<Date | null> {
  const [row] = await db.select({ at: applyLocks.heldUntil }).from(applyLocks).where(eq(applyLocks.key, seenKey(userId))).limit(1);
  return row?.at ?? null;
}

const setStep = (db: Db, id: string, step: SendStep, now: Date, more: Partial<typeof applicationSends.$inferInsert> = {}) =>
  db.update(applicationSends).set({ step, stepAt: now, message: null, ...more }).where(eq(applicationSends.applicationId, id));
const setReceipt = (db: Db, id: string, add: Record<string, unknown>, drop: string[] = []) =>
  db.update(applications).set({ receipt: sql`(coalesce(${applications.receipt}, '{}'::jsonb) - ${sql.raw(`array[${["", ...drop].map((k) => `'${k}'`).join(",")}]::text[]`)}) || ${JSON.stringify(add)}::jsonb` })
    .where(eq(applications.id, id));

/** Pressed, and no clear answer: the person's to settle. Never pressed again by Nori. */
async function unsure(db: Db, app: ApplicationRow, now: Date, message = unsureReason(app)): Promise<void> {
  if (app.status === "ready_to_finish") {
    await transitionApplication(db, app.id, "needs_user", {
      from: "ready_to_finish", now, error: message, message, receipt: { ...app.receipt, awaitingCode: undefined, submitClicked: true, needsUser: { kind: "other", reason: message } },
    });
  }
  await setStep(db, app.id, "done", now, { lease: null, leaseUntil: null });
}

/** A press whose tab is gone, or is there and says nothing. Nobody will hear the answer any more. */
async function settleSilent(db: Db, items: Item[], now: Date, held: ReadonlySet<string> = new Set()): Promise<boolean> {
  const lost = items.filter((i) => i.send && i.send.step !== "done" && i.app.status === "ready_to_finish" && clicked(i.app) && (overdue(i.send, now) || (!live(i.send, now) && !held.has(i.app.id))));
  for (const i of lost) await unsure(db, i.app, now);
  return lost.length > 0;
}

/** `inLine`: the given ones that have a place now, `added`: those that did not have one before. */
export type EnrolResult = { ok: true; added: string[]; inLine: string[] } | { ok: false; why: "off" | "full" };

/** Stopped with nothing to answer (a file only the person has): Nori cannot go on with it, so it takes no place. */
const stuck = (app: Pick<ApplicationRow, "status" | "pendingQuestions">) => app.status === "needs_user" && !app.pendingQuestions.length;
/** Nori opens and sends this one, or has it open now. */
export async function isInLine(db: Db, applicationId: string): Promise<boolean> {
  const [row] = await db.select({ app: applications, send: applicationSends }).from(applicationSends).innerJoin(applications, eq(applications.id, applicationSends.applicationId))
    .where(eq(applicationSends.applicationId, applicationId)).limit(1);
  return !!row && row.send.step !== "done" && !(FINISHED as readonly string[]).includes(row.app.status) && !stuck(row.app);
}
/** The tab that holds an application may have its answers. */
export const holdsLease = async (db: Db, userId: string, held: Held): Promise<boolean> => !!await holding(db, userId, held);

/** Places taken: everything on its way whose Submit was not pressed. The one count, for the refusal at Apply and for the board. */
async function placesUsed(db: Db, userId: string, now: Date, except: readonly string[] = []): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(applicationSends).innerJoin(applications, eq(applications.id, applicationSends.applicationId))
    .where(and(eq(applicationSends.userId, userId),
      // A place is taken a moment before the approval. One whose approval never came is not on its way.
      sql`(${applications.approvedAt} is not null or ${applicationSends.queuedAt} > ${new Date(now.getTime() - 60_000).toISOString()}::timestamptz)`,
      sql`${applicationSends.step} not in ('done', 'pressed')`,
      sql`not (${applicationSends.step} = 'stopped' and coalesce(${applicationSends.leaseUntil} <= ${now.toISOString()}::timestamptz, true))`, sql`${applications.status} not in ('submitted', 'failed')`,
      sql`not (${applications.status} = 'needs_user' and ${applications.pendingQuestions} = '[]'::jsonb)`,
      // Pressed, a check for humans came, and then the tab went silent: nobody knows, so it is not on its way any more.
      sql`not (${pressOpenSql} and coalesce(${applicationSends.leaseUntil} <= ${now.toISOString()}::timestamptz, true))`,
      except.length ? sql`${applications.id} not in (${sql.join(except.map((id) => sql`${id}::uuid`), sql`, `)})` : undefined));
  return row?.n ?? 0;
}

/** Room in line. Null while sending is off: then there is no line. */
export async function roomInLine(db: Db, userId: string, now: Date, except: readonly string[] = []): Promise<number | null> {
  if ((await loadPerson(db, userId)).mode === "off") return null;
  return Math.max(0, SENDING.waiting - await placesUsed(db, userId, now, except));
}

/** Apply on this job puts it in line: sending is not off, and Nori sends on its job system. */
export async function goesInLine(db: Db, userId: string, jobId: string): Promise<boolean> {
  if ((await loadPerson(db, userId)).mode === "off") return false;
  const [job] = await db.select({ ats: jobs.atsType }).from(jobs).where(eq(jobs.id, jobId)).limit(1);
  return !!job && (SENDING_ATS as readonly string[]).includes(job.ats);
}

/**
 * Puts applications in line, on the person's own click only. One that is in line keeps its place; one that may have reached the
 * employer, or is on another job system, is left as it is.
 */
export async function putInLine(db: Db, userId: string, ids: readonly string[], now: Date): Promise<EnrolResult> {
  return withUserLock(db, userId, async (tx) => {
    const room = await roomInLine(tx, userId, now);
    if (room === null) return { ok: false, why: "off" };
    const rows = ids.length ? await tx.select({ app: applications, send: applicationSends }).from(applications).innerJoin(jobs, eq(jobs.id, applications.jobId))
      .leftJoin(applicationSends, eq(applicationSends.applicationId, applications.id))
      .where(and(eq(applications.userId, userId), inArray(applications.id, [...ids]), inArray(jobs.atsType, [...SENDING_ATS]))) : [];
    // One that stopped with nothing to answer has nowhere to go from here.
    const can = rows.filter(({ app }) => !(FINISHED as readonly string[]).includes(app.status) && !clicked(app) && !stuck(app));
    const add = can.filter(({ send }) => !send || send.step === "done" || stoppedAway(send, now));
    if (add.length > room) return { ok: false, why: "full" };
    // In the order the person gave them.
    add.sort((a, b) => ids.indexOf(a.app.id) - ids.indexOf(b.app.id));
    for (const [i, { app }] of add.entries()) {
      const fresh = { step: "waiting" as const, stepAt: now, queuedAt: new Date(now.getTime() + i), lease: null, leaseUntil: null, codeSince: null, message: null };
      await tx.insert(applicationSends).values({ applicationId: app.id, userId, ...fresh }).onConflictDoUpdate({ target: applicationSends.applicationId, set: fresh });
      await logEvent(tx, app.id, "send_queued", "In line: Nori sends it from your Chrome");
    }
    return { ok: true, added: add.map(({ app }) => app.id), inLine: can.map(({ app }) => app.id) };
  });
}

/**
 * The person read the answers of one application, changed some or none, and lets it go. `answers`: their changes as they are stored
 * (storedCorrections). False when it is too late for them: the form is open or Submit was pressed. `onlyWaiting`: a press for several
 * at once, which counts as reading only where the board said they wait for that.
 */
export async function readAnswers(db: Db, userId: string, id: string, now: Date, opts: { answers?: Record<string, string>; onlyWaiting?: boolean } = {}): Promise<boolean> {
  return withUserLock(db, userId, async (tx) => {
    const [row] = await tx.select({ app: applications, send: applicationSends }).from(applications).leftJoin(applicationSends, eq(applicationSends.applicationId, applications.id))
      .where(and(eq(applications.id, id), eq(applications.userId, userId))).limit(1);
    if (!row) return false;
    const { app, send } = row, answers = opts.answers ?? {};
    const waits = waitsToBeRead(app, await loadPerson(tx, userId));
    if (opts.onlyWaiting && !waits) return true;
    const open = live(send, now) && !waits;
    if (!(app.status === "prepared" || (app.status === "ready_to_finish" && send && !clicked(app) && !open))) return Object.entries(answers).every(([k, v]) => app.answers[k] === v);
    const saved = Object.keys(answers).length ? await saveAnswers(tx, id, answers) : app;
    if (!saved) return false;
    const read = Object.fromEntries((reviewAnswers(saved) ?? []).filter((a) => !a.group && a.value && !a.locked).map((a) => [a.id, a.value]));
    const prepared = answersRead(saved)?.prepared;
    if (prepared) await setReceipt(tx, id, { prepared, ...(Object.keys(read).length ? { readAnswers: read } : {}) }, ["toRead"]);
    // A tab that has it open has the words from before: it stops, and a new one gets these.
    if (send && !["done", "pressed"].includes(send.step) && app.status === "ready_to_finish") await setStep(tx, id, "waiting", now, { lease: null, leaseUntil: null });
    return true;
  });
}

/** The person cancelled it: out of the line, and an open tab stops at its next word to the server. */
export const leaveLine = (db: Db, applicationId: string) => db.delete(applicationSends).where(eq(applicationSends.applicationId, applicationId));

/** Sent, by the employer's page or the person's word: the row stays for the day's count. */
export const endSend = (db: Db, applicationId: string, now: Date) => setStep(db, applicationId, "done", now, { lease: null, leaseUntil: null });

export type Held = { id: string; lease: string };
export type NextResult = { on: boolean; claimed: Held[]; held: { id: string; do: "go" | "stop" }[] };

/**
 * One word from a computer: it says which applications it holds, keeps them for another while, and gets what may open now.
 */
export async function nextToSend(db: Db, userId: string, args: { held: readonly Held[]; now: Date }): Promise<NextResult> {
  const { now } = args;
  return withUserLock(db, userId, async (tx) => {
    await stampLock(tx, seenKey(userId), now, 0);
    const person = await loadPerson(tx, userId);
    let items = await loadItems(tx, userId, now);
    const own = (id: string) => args.held.find((h) => h.id === id);
    const holds = (i: Item) => !!i.send?.lease && i.send.lease === own(i.app.id)?.lease;
    if (await settleSilent(tx, items, now, new Set(items.filter(holds).map((i) => i.app.id)))) items = await loadItems(tx, userId, now);

    const leaseUntil = new Date(now.getTime() + SENDING.leaseMs);
    const held: NextResult["held"] = [];
    for (const h of args.held) {
      const i = items.find((x) => x.app.id === h.id);
      const mine = i && holds(i) && i.send!.step !== "done" && i.app.status === "ready_to_finish";
      if (!i || !mine) { held.push({ id: h.id, do: "stop" }); continue; }
      if (waitsToBeRead(i.app, person)) {
        const back = { step: "waiting" as const, lease: null, leaseUntil: null };
        await setStep(tx, h.id, "waiting", now, back);
        Object.assign(i.send!, back);
        held.push({ id: h.id, do: "stop" });
        continue;
      }
      await tx.update(applicationSends).set({ leaseUntil }).where(eq(applicationSends.applicationId, h.id));
      i.send!.leaseUntil = leaseUntil;
      held.push({ id: h.id, do: "go" });
    }

    const claimed: Held[] = [];
    const on = person.mode === "on" && !person.noriPaused;
    if (on) {
      const open = items.filter((i) => live(i.send, now) && !(FINISHED as readonly string[]).includes(i.app.status));
      const companiesOpen = new Set(open.map((i) => i.job.companyId));
      let busy = open.filter((i) => !waitsForPerson(i.send!, now)).length;
      const waitingTabs = open.length - busy;
      const unpressed = open.filter((i) => !i.send!.pressedAt).length;
      let left = person.cap - unpressed - await sentToday(tx, userId, person.zone, now);
      for (const i of items) {
        if (busy >= SENDING.filling || waitingTabs >= SENDING.tabs || left <= 0) break;
        const { app, send, job } = i;
        if (!send || send.step === "done" || send.step === "stopped" || live(send, now) || app.status !== "ready_to_finish" || clicked(app) || waitsToBeRead(app, person)) continue;
        if (companiesOpen.has(job.companyId) || person.pausedSystems.some((p) => p.ats === job.atsType)) continue;
        if (job.closedAt) {
          await transitionApplication(tx, app.id, "failed", { from: "ready_to_finish", now, error: JOB_CLOSED_PARK_REASON, message: JOB_CLOSED_PARK_REASON });
          continue;
        }
        const lease = crypto.randomUUID();
        await setStep(tx, app.id, "filling", now, { lease, leaseUntil, codeSince: null });
        await logEvent(tx, app.id, "send_opened", "Opened in a tab of your Chrome");
        claimed.push({ id: app.id, lease });
        companiesOpen.add(job.companyId);
        busy++;
        left--;
      }
    }
    return { on, claimed, held };
  });
}

/** The held row, or null when this computer no longer holds it. */
async function holding(db: Db, userId: string, { id, lease }: Held): Promise<{ app: ApplicationRow; send: SendRow; ats: typeof jobs.$inferSelect.atsType } | null> {
  const [row] = await db.select({ app: applications, send: applicationSends, ats: jobs.atsType }).from(applicationSends)
    .innerJoin(applications, eq(applications.id, applicationSends.applicationId)).innerJoin(jobs, eq(jobs.id, applications.jobId))
    .where(and(eq(applicationSends.applicationId, id), eq(applicationSends.userId, userId), eq(applicationSends.lease, lease), ne(applicationSends.step, "done"))).limit(1);
  return row ?? null;
}

/**
 * What the open tab waits for. False when the application is no longer this computer's. `stopped` is the person's Stop: it holds, whatever
 * the tab says after a reload, until their "Send it now" there (`resumed`) or a Send in Nori.
 */
export async function reportStep(db: Db, userId: string, held: Held, step: "filling" | "captcha" | "page" | "stopped" | "resumed", now: Date, message?: string): Promise<boolean> {
  return withUserLock(db, userId, async (tx) => {
    const row = await holding(tx, userId, held);
    if (!row || row.app.status !== "ready_to_finish") return false;
    // Once pressed, only a check for humans is news; the press itself stays what it is.
    if (clicked(row.app) ? step === "stopped" || step === "resumed" : row.send.step === "stopped" && step !== "resumed") return true;
    const now_ = step === "resumed" ? "filling" : clicked(row.app) && step === "filling" ? "pressed" : step;
    if (row.send.step !== now_ || row.send.message !== (message ?? null)) await setStep(tx, held.id, now_, now, { message: message ?? null });
    if (step === "captcha" && row.send.step !== "captcha") await logEvent(tx, held.id, "captcha", "A check for humans is waiting for you in the tab", { level: "warn" });
    return true;
  });
}

/** No tab can open this form: out of the line, with the reason. Tried again only when the person asks for it. */
export async function cannotOpen(db: Db, userId: string, held: Held, reason: string, now: Date): Promise<boolean> {
  return withUserLock(db, userId, async (tx) => {
    const row = await holding(tx, userId, held);
    if (!row || clicked(row.app) || row.app.status !== "ready_to_finish") return false;
    await transitionApplication(tx, held.id, "needs_user", { from: "ready_to_finish", now, error: reason, message: reason, receipt: { ...row.app.receipt, needsUser: { kind: "other", reason } } });
    await endSend(tx, held.id, now);
    return true;
  });
}

/** A tab has it open now: what it holds is what goes out. */
export async function openInTab(db: Db, applicationId: string, now: Date): Promise<boolean> {
  const [send] = await db.select().from(applicationSends).where(eq(applicationSends.applicationId, applicationId)).limit(1);
  return live(send ?? null, now);
}

/** The tab is gone. Before the press the application waits for the person's Send again; after it nobody knows. */
export async function tabClosed(db: Db, userId: string, held: Held, now: Date): Promise<boolean> {
  return withUserLock(db, userId, async (tx) => {
    const row = await holding(tx, userId, held);
    if (!row) return false;
    if (clicked(row.app)) await unsure(tx, row.app, now);
    else {
      await leaveLine(tx, held.id);
      await logEvent(tx, held.id, "send_tab_closed", "You closed its tab. It waits for your Send.");
    }
    return true;
  });
}

export type PressResult = { press: true } | { press: false; why: "gone" | "off" | "check" | "paused" | "system_paused" | "daily_limit" | "pressed" | "limit_off" | "stopped" };

/**
 * May the extension press Submit now? The gate is takePress (press.ts): yes once, and the record is stored in the same transaction that says so.
 * A second yes comes only for the same tab, after its page asked for an emailed code and one was handed over.
 */
export async function allowPress(db: Db, userId: string, held: Held, args: { now: Date; sends: boolean }): Promise<PressResult> {
  const { now } = args;
  return withUserLock(db, userId, async (tx) => {
    const no = (why: Extract<PressResult, { press: false }>["why"]): PressResult => ({ press: false, why });
    const row = await holding(tx, userId, held);
    if (row?.app.status !== "ready_to_finish") return no("gone");
    const { app, send } = row;
    const again = send.step === "coded" && waitsForCode(app);
    if (clicked(app) && !again) return no("pressed");
    if (send.step === "stopped") return no("stopped");
    if (!args.sends) return no("limit_off");
    const person = await loadPerson(tx, userId);
    if (person.mode === "off") return no("off");
    if (waitsToBeRead(app, person)) return no("check");
    if (person.mode === "paused" || person.noriPaused) return no("paused");
    if (person.pausedSystems.some((p) => p.ats === row.ats)) return no("system_paused");
    if (await sentToday(tx, userId, person.zone, now, app.id) >= person.cap) return no("daily_limit");
    if (!await takePress(tx, app.id, { holder: held.lease, now, again })) return no("pressed");
    await setReceipt(tx, app.id, { submitClicked: true, chromeClickedAt: now.toISOString(), sentByNori: true, ...(send.step === "coded" ? { codePressed: true } : {}) }, ["awaitingCode"]);
    await setStep(tx, app.id, "pressed", now, { pressedAt: now, leaseUntil: new Date(now.getTime() + SENDING.leaseMs) });
    await logEvent(tx, app.id, "chrome_submit", send.step === "coded" ? "Nori typed the emailed code and presses Submit in your Chrome" : "Nori presses Submit in your Chrome");
    return { press: true };
  });
}

/**
 * The page asks for an emailed code, so the form is not sent yet. Returns since when to look for it, or null when this computer no
 * longer holds the application. `others`: another form of the same job system waits too, so mail nobody linked could be its.
 */
export async function wantsCode(db: Db, userId: string, held: Held, now: Date): Promise<{ since: Date; others: boolean; waiting: boolean } | null> {
  return withUserLock(db, userId, async (tx) => {
    const row = await holding(tx, userId, held);
    if (!row || row.app.status !== "ready_to_finish") return null;
    // The press was the person's, in this tab or any other: Nori does not press after it, so it looks for no code either.
    if (!row.app.pressOpenAt || row.app.pressHolder !== held.lease) return null;
    const at = Date.parse(text(row.app.receipt?.chromeClickedAt)) || now.getTime();
    let since = row.send.codeSince;
    if (row.send.step !== "code") {
      since = now;
      // Asked again after a wrong one: Nori's press with that one did not go through either.
      await setReceipt(tx, held.id, { awaitingCode: true }, ["codePressed"]);
      await setStep(tx, held.id, "code", now, { codeSince: now });
      await logEvent(tx, held.id, "verification", "The site asked for an emailed code");
    }
    const [other] = await tx.select({ id: applicationSends.applicationId }).from(applicationSends)
      .innerJoin(applications, eq(applications.id, applicationSends.applicationId)).innerJoin(jobs, eq(jobs.id, applications.jobId))
      .where(and(eq(applicationSends.userId, userId), ne(applicationSends.applicationId, held.id), eq(jobs.atsType, row.ats), eq(applications.status, "ready_to_finish"), inArray(applicationSends.step, ["pressed", "code", "coded"]))).limit(1);
    return { since: new Date(at - 60_000), others: !!other, waiting: now.getTime() - since!.getTime() < SENDING.codeMs };
  });
}

/** A code was handed to the tab: one more press is allowed. */
export const codeGiven = (db: Db, applicationId: string, now: Date) => setStep(db, applicationId, "coded", now);

/** Words of a site that took the sender for a program. */
export const BOT_REFUSAL_RE = /spam|captcha|robot|\bbots?\b|automated|suspicious|unusual (activity|traffic)|verify(ing)? (that )?you('| a)re (a )?human|(error|problem) verifying|access denied/i;

/** What the site said after the press. */
export async function reportResult(db: Db, userId: string, held: Held, result: "refused" | "unsure", message: string, now: Date): Promise<boolean> {
  return withUserLock(db, userId, async (tx) => {
    const row = await holding(tx, userId, held);
    if (!row || row.app.status !== "ready_to_finish") return false;
    if (result === "unsure") {
      await unsure(tx, row.app, now, message || undefined);
      return true;
    }
    const reason = `The site did not take your application: “${message}”.`;
    await transitionApplication(tx, held.id, "needs_user", {
      from: "ready_to_finish", now, error: reason, message: reason, receipt: { ...row.app.receipt, awaitingCode: undefined, submitClicked: true, needsUser: { kind: "blocked", reason } },
    });
    await endSend(tx, held.id, now);
    if (BOT_REFUSAL_RE.test(message)) {
      const s = await loadPerson(tx, userId);
      const paused = { ats: row.ats, since: now.toISOString(), message };
      await writeSending(tx, userId, { pausedSystems: [...s.pausedSystems.filter((p) => p.ats !== row.ats), paused] });
      await logEvent(tx, held.id, "system_paused", "The refusal reads like a check against programs. Nori stopped sending to this job system until you resume it.", { level: "warn" });
    }
    return true;
  });
}

/** A row that takes no place: the board still lists its application, and the press keeps its day. */
async function outOfLine(db: Db, app: Pick<ApplicationRow, "id" | "userId">, now: Date, pressedAt: Date | null): Promise<void> {
  const over = { step: "done" as const, stepAt: now, lease: null, leaseUntil: null, message: null, pressedAt };
  await db.insert(applicationSends).values({ applicationId: app.id, userId: app.userId, queuedAt: now, ...over }).onConflictDoUpdate({ target: applicationSends.applicationId, set: over });
}

/**
 * The person pressed Submit in a form themselves: it counts like Nori's own press, whatever has become of the application since that
 * form was opened. `lease`: what the pressed tab holds. The tab that has the application goes on and says what the page answers; a press
 * in any other one (cancelled, turned off, tried again, opened anew) has nobody to follow it, so only the person can say. `ago`: how long
 * ago it was, for a word that comes late. `code`: the page was asking for an emailed code then, so this is the press with it. False when the
 * application is not theirs: another person is signed in, and the word has to wait.
 */
export async function personPressed(db: Db, userId: string, applicationId: string, now: Date, { lease, ago = 0, code: entered }: { lease?: string; ago?: number; code?: boolean } = {}): Promise<boolean> {
  return withUserLock(db, userId, async (tx) => {
    // The worker prepares without the person's lock: it waits for this row, and then finds the press.
    const [app] = await tx.select().from(applications).where(and(eq(applications.id, applicationId), eq(applications.userId, userId))).limit(1).for("update");
    if (!app) return false;
    if (app.status === "submitted") return true;
    const at = new Date(now.getTime() - Math.max(0, ago));
    // They have said already what became of that one: the same word, delivered twice.
    if (app.pressAnsweredAt && at < app.pressAnsweredAt) return true;
    await personsPress(tx, applicationId, at);
    const [send] = await tx.select().from(applicationSends).where(eq(applicationSends.applicationId, applicationId)).limit(1);
    const inLine = !!send && send.step !== "done", { status } = app;
    const holds = inLine && status === "ready_to_finish" && !!lease && send.lease === lease;
    const code = app.receipt?.codePressed === true || (entered ?? app.receipt?.awaitingCode === true) ? { submitClicked: true, codePressed: true, personPressed: true } : {};
    // Outside the line, on a form they were asked to finish: noted, and the application stays where it is.
    if (holds || (!inLine && (status === "ready_to_finish" || (status === "needs_user" && !app.pendingQuestions.length)))) {
      await markChromeClick(tx, applicationId, at);
      const refused = status === "needs_user" && rec(app.receipt?.needsUser).kind === "blocked" ? { pressedAfterRefusal: true } : {};
      await setReceipt(tx, applicationId, { ...code, ...refused, ...(holds ? { submitClicked: true } : {}) }, ["sentByNori", ...(code.codePressed ? ["awaitingCode"] : [])]);
      if (holds) await setStep(tx, applicationId, "pressed", now, { pressedAt: at });
      else if (send) await tx.update(applicationSends).set({ pressedAt: at }).where(eq(applicationSends.applicationId, applicationId));
      return true;
    }
    const { awaitingCode: _code, codeMissing: _missing, captchaHeld: _held, sentByNori: _nori, ...kept } = app.receipt ?? {};
    const receipt = { ...kept, ...code, submitClicked: true, chromeClickedAt: at.toISOString(), needsUser: { kind: "other", reason: PRESSED_REASON } };
    if (status === "needs_user") {
      await tx.update(applications).set({ receipt, pendingQuestions: [], error: PRESSED_REASON, updatedAt: now }).where(eq(applications.id, applicationId));
      await logEvent(tx, applicationId, "press_unknown", PRESSED_REASON, { level: "warn" });
    } else {
      const moved = await transitionApplication(tx, applicationId, "needs_user", { from: status, by: "user", now, error: PRESSED_REASON, message: PRESSED_REASON, pendingQuestions: [], receipt });
      // Never lost: the extension keeps its word and says it again.
      if (!moved.ok) throw new Error(`the press could not be stored: ${moved.reason}`);
    }
    await outOfLine(tx, app, now, at);
    return true;
  });
}

/** Submit was pressed and its tab is still there: the page may answer any moment, so nobody can say yet that it was not sent. */
export async function answerPending(db: Db, applicationId: string, now: Date): Promise<boolean> {
  const [row] = await db.select({ app: applications, send: applicationSends }).from(applicationSends).innerJoin(applications, eq(applications.id, applicationSends.applicationId))
    .where(eq(applicationSends.applicationId, applicationId)).limit(1);
  return !!row && clicked(row.app) && live(row.send, now);
}

export const NOT_SENT_REASON = "It was not sent. Try again to prepare it anew.";

/**
 * The person said it was not sent, and clearSubmitClick took the mark away. Out of the line, and `ready` for their Send again. With no
 * approval or resume left to send it is stopped, so the board shows it with Try again. `stale`: a career fact changed since.
 */
export async function notSent(db: Db, applicationId: string, now: Date, stale = false): Promise<void> {
  const app = await loadApplication(db, applicationId);
  if (!app) return;
  const [send] = await db.select().from(applicationSends).where(eq(applicationSends.applicationId, applicationId)).limit(1);
  const reason = stale ? "Career evidence changed. Retry to prepare a fresh application." : NOT_SENT_REASON;
  if (app.status === "failed") {
    if (stale) await db.update(applications).set({ error: reason }).where(eq(applications.id, applicationId));
    return outOfLine(db, app, now, null);
  }
  if (!app.approvedAt || !app.resumeId) {
    // One Nori never made ready (a form to fill in on their site) stays as it is.
    if (!stale && !send && app.status !== "ready_to_finish") return;
    await transitionApplication(db, applicationId, "failed", { from: app.status, by: "user", now, error: reason, message: reason });
    return outOfLine(db, app, now, null);
  }
  await leaveLine(db, applicationId);
  if (app.status !== "needs_user") return;
  const moved = await transitionApplication(db, applicationId, "applying", { from: "needs_user", by: "user", now, message: "It was not sent: ready for another try" });
  if (moved.ok) await parkForChrome(db, applicationId);
}

/**
 * The person takes one off the board that is not going out: the site refused it, it stopped, or it waits for a Send they do not want.
 * It is cancelled, not sent; Try again on its own page brings it back, for a refused one once they have said that it was not sent. False while it is in line, or while nobody knows what became of a press.
 */
export async function clearItem(db: Db, userId: string, applicationId: string, now: Date): Promise<boolean> {
  return withUserLock(db, userId, async (tx) => {
    const app = await loadApplication(tx, applicationId);
    if (!app || app.userId !== userId || outcomeUnknown(app)) return false;
    const [send] = await tx.select().from(applicationSends).where(eq(applicationSends.applicationId, applicationId)).limit(1);
    if (send && send.step !== "done" && !stoppedAway(send, now) && app.status !== "failed") return false;
    if (app.status !== "failed" && !clicked(app) && app.status !== "ready_to_finish") return false;
    if (app.status !== "failed" && !(await transitionApplication(tx, applicationId, "failed", { from: app.status, by: "user", now, error: BATCH_CANCELLED, message: "Cleared from the queue" })).ok) return false;
    await leaveLine(tx, applicationId);
    const left = await loadApplication(tx, applicationId);
    await setReceipt(tx, applicationId, { clearedAt: left!.updatedAt.toISOString() });
    return true;
  });
}

export type SendingItem = {
  applicationId: string; jobId: string; title: string; companyName: string; atsType: string;
  state: SendState; reason: SendReason | null; message: string | null; since: string;
  questions: unknown[]; tab: boolean; canCancel: boolean;
  /** It can be taken off the board without saying that it was sent (clearItem). */
  canClear: boolean;
  /** Not in line, so it takes no place: autopilot or a batch started it, or it was approved before sending was turned on. */
  outside?: true;
};
export type SendingView = {
  mode: SendingMode; asked: boolean; showWritten: boolean; noriPaused: boolean; connected: boolean; lastSeenAt: string | null;
  limits: { used: number; waiting: number; filling: number; perCompany: number; tabs: number };
  today: { sent: number; limit: number; resetsAt: string };
  pausedSystems: PausedSystem[];
  items: SendingItem[];
};

/** Everything the job board shows. Settles presses whose tab went silent first. */
export async function sendingView(db: Db, userId: string, args: { now: Date; sends: boolean }): Promise<SendingView> {
  const { now } = args;
  let items = await loadItems(db, userId, now);
  if (items.some((i) => i.send && i.send.step !== "done" && clicked(i.app) && (overdue(i.send, now) || !live(i.send, now)))) {
    await withUserLock(db, userId, async (tx) => settleSilent(tx, await loadItems(tx, userId, now), now));
    items = await loadItems(db, userId, now);
  }
  const person = await loadPerson(db, userId);
  const seen = await lastSeen(db, userId);
  const connected = !!seen && now.getTime() - seen.getTime() < SENDING.seenMs;
  const sent = await sentToday(db, userId, person.zone, now);
  const open = items.filter((i) => live(i.send, now) && !(FINISHED as readonly string[]).includes(i.app.status));
  const tabsWaiting = open.filter((i) => waitsForPerson(i.send!, now)).length;
  const paused = person.mode === "paused" || person.noriPaused;

  // What is open has its place in today's limit already.
  const reserved = sent + open.filter((i) => !i.send!.pressedAt).length;
  const waitsFor = ({ app, send, job }: Item): SendReason => {
    if (!args.sends) return "limit_off";
    if (paused) return "paused";
    if (person.pausedSystems.some((p) => p.ats === job.atsType)) return "system_paused";
    if (!connected) return "chrome_closed";
    if (sent >= person.cap || (!live(send, now) && reserved >= person.cap)) return "daily_limit";
    if (open.some((o) => o.app.id !== app.id && o.job.companyId === job.companyId)) return "company";
    return tabsWaiting >= SENDING.tabs ? "tabs_waiting" : "next";
  };
  const describe = (i: Item): { state: SendState; reason?: SendReason; message?: string | null } => {
    const { app, send } = i;
    const kind = rec(app.receipt?.needsUser).kind;
    if (app.status === "submitted") return { state: "sent" };
    if (app.status === "failed") return outcomeUnknown(app) ? { state: "unsure", message: unsureReason(app) } : { state: "stopped", message: app.error };
    if (app.status === "needs_user") {
      if (app.pendingQuestions.length) return { state: "needs_answers", message: app.error };
      if (outcomeUnknown(app)) return { state: "unsure", message: kind === "blocked" ? unsureReason(app) : app.error };
      return { state: kind === "blocked" && clicked(app) ? "refused" : "needs_page", message: app.error };
    }
    if (app.status !== "ready_to_finish") return { state: "preparing" };
    if (person.mode !== "off" && waitsToBeRead(app, person)) return { state: "needs_check" };
    if (!send || send.step === "done" || person.mode === "off" && !live(send, now)) return clicked(app) ? { state: "unsure", message: unsureReason(app) } : { state: "ready" };
    if (stoppedAway(send, now) && !clicked(app)) return { state: "ready" };
    if (!live(send, now)) return clicked(app) ? { state: "unsure", message: unsureReason(app) } : { state: "waiting", reason: waitsFor(i) };
    switch (send.step) {
      case "captcha": return { state: "needs_captcha", message: send.message };
      case "stopped": case "page": return { state: "needs_page", message: send.message };
      case "coded": return { state: "awaiting_code" };
      case "code": return { state: "awaiting_code", ...(noCode(send, now) ? { reason: "no_code" as const } : {}) };
      case "pressed": return { state: "sending" };
      default: {
        // Pressed by somebody other than the tab: still a press.
        if (clicked(app)) return { state: "sending" };
        // Filled, and Submit has to wait.
        const reason = waitsFor(i);
        return person.mode !== "off" && ["limit_off", "paused", "system_paused", "daily_limit"].includes(reason) ? { state: "waiting", reason } : { state: "filling" };
      }
    }
  };

  return {
    mode: person.mode, asked: person.asked, showWritten: person.showWritten, noriPaused: person.noriPaused, connected, lastSeenAt: seen?.toISOString() ?? null,
    limits: { used: await placesUsed(db, userId, now), waiting: SENDING.waiting, filling: SENDING.filling, perCompany: SENDING.perCompany, tabs: SENDING.tabs },
    today: { sent, limit: person.cap, resetsAt: capDayStart(new Date(capDayStart(now, person.zone).getTime() + 1.5 * DAY_MS), person.zone).toISOString() },
    pausedSystems: person.pausedSystems,
    items: items.map((i) => {
      const { state, reason, message } = describe(i);
      return {
        applicationId: i.app.id, jobId: i.job.id, title: i.job.title, companyName: i.companyName, atsType: i.job.atsType,
        state, reason: reason ?? null, message: message ?? null,
        since: (i.send && live(i.send, now) ? i.send.stepAt : i.app.updatedAt).toISOString(),
        questions: i.app.status === "needs_user" ? i.app.pendingQuestions : [],
        tab: live(i.send, now),
        ...((!i.send || i.send.step === "done" || stoppedAway(i.send, now) || stuck(i.app)) && ["preparing", "needs_answers", "needs_check", "needs_page", "ready"].includes(state) ? { outside: true as const } : {}),
        canCancel: !["submitted", "failed", "applying", "awaiting_code"].includes(i.app.status) && (!clicked(i.app) || (waitsForCode(i.app) && live(i.send, now))),
        canClear: ["refused", "stopped", "ready"].includes(state),
      };
    }),
  };
}

