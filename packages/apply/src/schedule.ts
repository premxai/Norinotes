/**
 * Nori's schedule (autopilot, the Nori page): on the days the person chose, from the time they chose to the end of that
 * day in their time zone, Nori looks every CHECK_EVERY_MINUTES for jobs the apply decision says to send
 * (`recommendedJobIds`) and starts an "Apply for me" batch with them, within what is left of the daily limit and the
 * weekly pace. The limit is a maximum: with fewer good jobs Nori sends fewer. Off until the person turns it
 * on; `paused` stops it without losing the settings, and the person's own pause (`noriPaused`, see pause.ts) stops it
 * too. The batch summary goes out like any batch's (Telegram). Stored in `profiles.preferences.noriSchedule`.
 */
import { localClock as localClockIn, validTimeZone } from "./day.js";
import { dailyCapUse } from "./store.js";
import { and, applyBatches, eq, profiles, sql, type Db } from "@norinote/db";
import { MAX_BATCH, getNoriSettings, recommendedJobIds, startBatch } from "./batch.js";

/** SQL for "Nori is not paused all over" (`preferences.noriPaused`), for the rows a scheduler pass may start. */
const notPausedSql = sql`coalesce(${profiles.preferences} ->> 'noriPaused', 'false') <> 'true'`;

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export type NoriSchedule = { enabled: boolean; days: Weekday[]; time: string; timezone: string; paused: boolean; lastRunOn: string | null; lastCheckAt: string | null };

export const DEFAULT_SCHEDULE: NoriSchedule = { enabled: false, days: ["mon", "tue", "wed", "thu", "fri"], time: "09:00", timezone: "America/Los_Angeles", paused: false, lastRunOn: null, lastCheckAt: null };

/** How often Nori looks for new jobs to send during a chosen day. */
export const CHECK_EVERY_MINUTES = 30;

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});



export function readSchedule(preferences: unknown): NoriSchedule {
  const o = rec(rec(preferences).noriSchedule);
  const days = Array.isArray(o.days) ? WEEKDAYS.filter((d) => (o.days as unknown[]).includes(d)) : DEFAULT_SCHEDULE.days;
  return {
    enabled: o.enabled === true,
    days: days.length ? days : DEFAULT_SCHEDULE.days,
    time: typeof o.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(o.time) ? o.time : DEFAULT_SCHEDULE.time,
    timezone: validTimeZone(o.timezone) ? o.timezone : DEFAULT_SCHEDULE.timezone,
    paused: o.paused === true,
    lastRunOn: typeof o.lastRunOn === "string" ? o.lastRunOn : null,
    lastCheckAt: typeof o.lastCheckAt === "string" && !Number.isNaN(Date.parse(o.lastCheckAt)) ? o.lastCheckAt : null,
  };
}

/** The local date (YYYY-MM-DD), weekday and minutes since midnight of `at` in `tz` (day.ts holds the calculation). */
export function localClock(at: Date, tz: string): { date: string; day: Weekday; minutes: number } {
  return localClockIn(at, tz) as { date: string; day: Weekday; minutes: number };
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** The next local date it works on (YYYY-MM-DD), today until midnight included, or null when it is off or paused. */
export function nextRunOn(s: NoriSchedule, now: Date): string | null {
  if (!s.enabled || s.paused) return null;
  for (let d = 0; d < 8; d++) {
    const c = localClock(new Date(now.getTime() + d * 86_400_000), s.timezone);
    if (!s.days.includes(c.day)) continue;
    return c.date;
  }
  return null;
}

/** Is it time to look? On a chosen day, from the time to midnight, and not within CHECK_EVERY_MINUTES of the last look. */
export function isDue(s: NoriSchedule, now: Date): boolean {
  if (!s.enabled || s.paused) return false;
  const c = localClock(now, s.timezone);
  const since = s.lastCheckAt ? now.getTime() - Date.parse(s.lastCheckAt) : Infinity;
  return s.days.includes(c.day) && c.minutes >= minutesOf(s.time) && (since < 0 || since >= CHECK_EVERY_MINUTES * 60_000);
}

export async function getSchedule(db: Db, userId: string): Promise<NoriSchedule> {
  const [row] = await db.select({ preferences: profiles.preferences }).from(profiles).where(eq(profiles.userId, userId)).limit(1);
  return readSchedule(row?.preferences);
}

/**
 * The fields of a write, each validated on its own. Only the keys in `patch` are written, so the scheduler marking today
 * as done and the person changing the schedule at the same moment cannot undo each other.
 */
function scheduleFields(patch: Partial<Omit<NoriSchedule, "lastRunOn" | "lastCheckAt">> & { lastRunOn?: string | null }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (patch.enabled !== undefined) out.enabled = patch.enabled === true;
  if (patch.paused !== undefined) out.paused = patch.paused === true;
  if (patch.time !== undefined) out.time = /^([01]\d|2[0-3]):[0-5]\d$/.test(patch.time) ? patch.time : DEFAULT_SCHEDULE.time;
  if (patch.timezone !== undefined) out.timezone = validTimeZone(patch.timezone) ? patch.timezone : DEFAULT_SCHEDULE.timezone;
  if (patch.days !== undefined) { const want = patch.days; const days = WEEKDAYS.filter((d) => want.includes(d)); out.days = days.length ? days : DEFAULT_SCHEDULE.days; }
  if (patch.lastRunOn !== undefined) out.lastRunOn = patch.lastRunOn;
  return out;
}

export async function saveSchedule(db: Db, userId: string, patch: Partial<Omit<NoriSchedule, "lastRunOn" | "lastCheckAt">> & { lastRunOn?: string | null }): Promise<NoriSchedule> {
  const fields = scheduleFields(patch);
  if (Object.keys(fields).length > 0) {
    const merge = sql`coalesce(${profiles.preferences} -> 'noriSchedule', '{}'::jsonb) || ${JSON.stringify(fields)}::jsonb`;
    await db.insert(profiles).values({ userId, preferences: { noriSchedule: fields } }).onConflictDoUpdate({
      target: profiles.userId,
      set: { preferences: sql`coalesce(${profiles.preferences}, '{}'::jsonb) || jsonb_build_object('noriSchedule', ${merge})` },
    });
  }
  return getSchedule(db, userId);
}

/**
 * Marks this look, but only while the schedule is still on and unpaused and Nori is not paused all over: a pause that
 * lands between the check and this write stops the run too, and the write never brings a pause back. Two workers looking
 * at the same moment: only the one that still sees the last look it read goes on.
 */
async function claimCheck(db: Db, userId: string, s: NoriSchedule, now: Date): Promise<boolean> {
  const date = localClock(now, s.timezone).date;
  const rows = await db.update(profiles)
    .set({ preferences: sql`coalesce(${profiles.preferences}, '{}'::jsonb) || jsonb_build_object('noriSchedule', coalesce(${profiles.preferences} -> 'noriSchedule', '{}'::jsonb) || jsonb_build_object('lastRunOn', ${date}::text, 'lastCheckAt', ${now.toISOString()}::text))` })
    .where(and(
      eq(profiles.userId, userId),
      sql`${profiles.preferences} -> 'noriSchedule' ->> 'enabled' = 'true'`,
      sql`coalesce(${profiles.preferences} -> 'noriSchedule' ->> 'paused', 'false') <> 'true'`,
      sql`${profiles.preferences} -> 'noriSchedule' ->> 'lastCheckAt' is not distinct from ${s.lastCheckAt}::text`,
      notPausedSql,
    ))
    .returning({ id: profiles.userId });
  return rows.length > 0;
}

export type ScheduledRun = { userId: string; batchId: string | null; created: string[]; reason?: string };

/**
 * One pass over everyone whose schedule is on: for each that is due, start a batch of the jobs the apply decision sends
 * (`action: "send"`, at most what today's limit still allows, within the weekly pace). While an earlier batch of theirs
 * that Nori started is still going, nothing is added: its jobs come first. Returns the new applications the caller must queue `prepare.application` for.
 */
export async function runSchedules(db: Db, opts: { now?: Date; atsTypes?: readonly string[] | null } = {}): Promise<ScheduledRun[]> {
  const now = opts.now ?? new Date();
  const rows = await db.select({ userId: profiles.userId, preferences: profiles.preferences }).from(profiles)
    .where(and(sql`${profiles.preferences} -> 'noriSchedule' ->> 'enabled' = 'true'`, sql`coalesce(${profiles.preferences} -> 'noriSchedule' ->> 'paused', 'false') <> 'true'`, notPausedSql));
  const out: ScheduledRun[] = [];
  for (const row of rows) {
    const s = readSchedule(row.preferences);
    if (!isDue(s, now)) continue;
    if (!(await claimCheck(db, row.userId, s, now))) continue;
    const [going] = await db.select({ id: applyBatches.id }).from(applyBatches)
      .where(and(eq(applyBatches.userId, row.userId), eq(applyBatches.status, "running"), eq(applyBatches.explicitlySelected, false))).limit(1);
    if (going) continue;
    const settings = await getNoriSettings(db, row.userId);
    const use = await dailyCapUse(db, row.userId, now);
    const room = Math.min(MAX_BATCH, Math.max(0, settings.dailyLimit - use.used));
    if (room === 0) { out.push({ userId: row.userId, batchId: null, created: [], reason: "daily limit used" }); continue; }
    const ids = await recommendedJobIds(db, row.userId, { now, limit: room, atsTypes: opts.atsTypes ?? null });
    if (!ids.length) continue; // the usual look: nothing new since the last one
    const res = await startBatch(db, row.userId, ids, { now, atsTypes: opts.atsTypes ?? null });
    out.push({ userId: row.userId, batchId: res.batchId, created: res.added.filter((a) => a.created).map((a) => a.applicationId) });
  }
  return out;
}
