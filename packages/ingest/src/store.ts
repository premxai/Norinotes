import { isUsPlace, postingReference, STATED_FACTS_PATTERN, STATED_SALARY_PATTERN, statedAnnualUsd, type AtsType } from "@norinote/shared";
import { DISCOVERY_AGE_HOURS, and, companies, eq, inArray, isFreshJob, jobSpecs, jobStorage, jobs, sql } from "@norinote/db";
import type { Db } from "@norinote/db";
import type { SQL } from "drizzle-orm";
import { dedupeKey } from "./dedupe.js";
import { hostKey } from "./hosts.js";
import { forgetSeen, loadSeen, remember, type Remembered } from "./seen.js";
import type { NormalizedJob } from "./types.js";

const CHUNK = 100;
/** A feed that moves a posting's date later by more than this has re-dated it; less is a rounding of "3 days ago". */
const REDATED_MS = 2 * 24 * 3_600_000;

const earliest = (...dates: (Date | null | undefined)[]): Date => new Date(Math.min(...dates.flatMap((d) => (d ? [d.getTime()] : []))));

/** Postgres text cannot hold NUL characters; some feeds contain them. */
const clean = (s: string): string => s.replaceAll("\u0000", "");

/**
 * Resolve (or create) the companies row for a board and return its id. A user-added or seeded row is never renamed.
 * A row created here is `active` (somebody asked for this board) and polled right away; `discoveredVia` says who asked.
 */
export async function ensureCompany(db: Db, atsType: AtsType, token: string, name: string, discoveredVia = "user"): Promise<string> {
  const find = async () => (await db.select({ id: companies.id }).from(companies)
    .where(and(eq(companies.atsType, atsType), eq(companies.atsToken, token))).limit(1))[0]?.id;
  const existing = await find();
  if (existing) return existing;
  await db.insert(companies).values({ name, atsType, atsToken: token, host: hostKey(atsType, token), discoveredVia, status: "active" }).onConflictDoNothing();
  const created = await find();
  if (!created) throw new Error(`could not create a company row for ${atsType}:${token}`);
  return created;
}

export type UpsertResult = {
  /** Every job id written, in input order after de-duplication by external id. */
  ids: string[];
  /** Ids of rows that did not exist before. */
  newIds: string[];
  /** Number of rows that already existed. */
  updated: number;
  /** Jobs whose feed text was not stored because nobody can be shown them (see `UpsertOptions.keepText`). */
  trimmed: number;
  /** Jobs that got no row at all, only a record that they were seen (see `UpsertOptions.onlyFresh`). */
  unstored: number;
};

export type UpsertOptions = {
  /**
   * Store the description whatever the job's age. Default false: a job that is not fresh when written (posted more than
   * 21 days ago (`DISCOVERY_AGE_HOURS`), or undated and listed on the board's first read; see `isFreshJob`) is stored without its description,
   * and a known one keeps the text it has. A pasted link sets this, so an older job gets (or gets back) its text.
   */
  keepText?: boolean;
  /**
   * The storage limits are on: a job that is not fresh and has no row yet gets none, only a job_seen record. A posting
   * whose feed moves its date later keeps the first date known for it (`original_posted_at`), so it does not look new.
   */
  onlyFresh?: boolean;
  /** A discovery hint must not replace the richer details of an existing import. */
  preserveDetails?: boolean;
};

/**
 * Insert new jobs and refresh existing ones, keyed on (atsType, externalId). New rows get `firstSeenAt = now`; every
 * row gets `lastSeenAt = now` and is reopened (`closedAt = null`). `postedAt` keeps its stored value when the feed no
 * longer says one. Duplicates by external id inside one batch collapse (the last wins).
 *
 * Every row records whether it is a US job (`us`, from its location); a job outside the US is never fresh.
 *
 * A salary the job system states in its own field (`NormalizedJob.pay`) fills the pay columns. Otherwise they come from the
 * AI reading and are cleared when the description it read changes; the stated-facts header above it does not count as a change.
 *
 * Only fresh jobs carry their description (unless `opts.keepText`): discovery needs the second and third week of text, and
 * the text is almost all of a job's size. A job that is not fresh is written with an empty description, and since an
 * empty incoming description never overwrites a stored one, later reads neither refill nor wipe it.
 */
export async function upsertJobs(db: Db, companyId: string, atsType: AtsType, input: NormalizedJob[], now: Date, opts: UpsertOptions = {}): Promise<UpsertResult> {
  const byId = new Map<string, NormalizedJob>();
  for (const j of input) byId.set(j.externalId, j);
  const list = [...byId.values()];
  const ids: string[] = [];
  const newIds: string[] = [];
  let updated = 0;
  let trimmed = 0;
  let unstored = 0;
  // Null while the board's first read is being written (pollBoard sets it afterwards).
  const [company] = opts.keepText ? [] : await db.select({ firstReadAt: companies.firstReadAt }).from(companies).where(eq(companies.id, companyId)).limit(1);
  const firstReadAt = company?.firstReadAt ?? null;
  const onlyFresh = Boolean(opts.onlyFresh && !opts.keepText);
  const [storage] = onlyFresh ? await db.select({ textFloor: jobStorage.textFloor }).from(jobStorage).limit(1) : [];
  const textFloor = storage?.textFloor?.getTime() ?? -Infinity;

  for (let i = 0; i < list.length; i += CHUNK) {
    const batch = list.slice(i, i + CHUNK);
    const scoped = (id: string) => `wd:${companyId}:${id}`;
    const keys = batch.flatMap((j) => atsType === "workday" ? [j.externalId, scoped(j.externalId)] : [j.externalId]);
    const existing = await db.select({ externalId: jobs.externalId, postedAt: jobs.postedAt, firstSeenAt: jobs.firstSeenAt, originalPostedAt: jobs.originalPostedAt, remote: jobs.remote }).from(jobs)
      .where(and(eq(jobs.atsType, atsType), inArray(jobs.externalId, keys),
        atsType === "workday" ? eq(jobs.companyId, companyId) : undefined));
    const have = new Map(existing.map((e) => [e.externalId, e]));
    // Keep this board's legacy rows (and their applications); never claim another employer's requisition.
    const stored = new Set(existing.map((e) => postingReference(atsType, e.externalId)));
    const unknown = batch.filter((j) => !stored.has(j.externalId));
    const seen = await loadSeen(db, companyId, unknown.map((j) => j.externalId), now);

    const values: (typeof jobs.$inferInsert)[] = [];
    const leftOut: Remembered[] = [];
    for (const j of batch) {
      const externalId = atsType === "workday" && !have.has(j.externalId) ? scoped(j.externalId) : j.externalId;
      const row = have.get(externalId);
      const before = row ? undefined : seen.get(j.externalId);
      const title = clean(j.title).trim();
      const location = j.location ? clean(j.location).trim() || null : null;
      const us = isUsPlace(location, j.remote);
      const known = row ? earliest(row.originalPostedAt, row.postedAt, row.firstSeenAt) : before?.knownAt ?? null;
      const redated = onlyFresh && known && j.postedAt && j.postedAt.getTime() - known.getTime() > REDATED_MS ? known : null;
      const postedAt = j.postedAt ?? row?.postedAt ?? null;
      const firstSeenAt = row?.firstSeenAt ?? before?.knownAt ?? now;
      const fresh = isFreshJob({ postedAt: redated ?? postedAt, firstSeenAt, firstReadAt, us }, now, DISCOVERY_AGE_HOURS);
      if (onlyFresh && !row && (!fresh || before?.reason === "limit" || before?.reason === "repeat")) {
        const reason = fresh ? before!.reason : !us ? "foreign" : postedAt ? "old" : "undated";
        leftOut.push({ reference: j.externalId, title, reason, knownAt: before?.knownAt ?? earliest(j.postedAt, now) });
        continue;
      }
      const text = opts.keepText || (fresh && (redated ?? postedAt ?? firstSeenAt).getTime() > textFloor);
      const pay = statedAnnualUsd(j.pay);
      if (!text && j.descriptionText.trim()) trimmed++;
      values.push({
        companyId,
        atsType,
        externalId,
        title,
        location,
        remote: j.remote,
        descriptionText: text ? clean(j.descriptionText) : "",
        payMinUsd: pay?.min ?? null,
        payMaxUsd: pay?.max ?? null,
        payDisclosed: pay !== null,
        applyUrl: clean(j.applyUrl),
        postedAt: j.postedAt,
        originalPostedAt: redated,
        firstSeenAt,
        lastSeenAt: now,
        closedAt: null,
        missingReads: 0,
        dedupeKey: dedupeKey({ companyName: clean(j.companyName), title, location: j.mainLocation === undefined ? location : j.mainLocation }),
        us,
      });
    }
    unstored += leftOut.length;
    await remember(db, companyId, leftOut, now);
    // Whatever was on file for a posting that gets a row now, expired or not.
    const out = new Set(leftOut.map((r) => r.reference));
    await forgetSeen(db, companyId, unknown.map((j) => j.externalId).filter((id) => !out.has(id)));
    if (!values.length) continue;

    // The description itself changed, or the salary line that was above it did.
    const body = (text: SQL | typeof jobs.descriptionText) => sql`regexp_replace(${text}, ${STATED_FACTS_PATTERN}, '')`;
    const salary = (text: SQL | typeof jobs.descriptionText) => sql`substring(${text} from ${STATED_SALARY_PATTERN})`;
    const incoming = sql`excluded.description_text`;
    const changed = sql`${incoming} <> '' and ${incoming} is distinct from ${jobs.descriptionText} and (
      ${body(incoming)} is distinct from ${body(jobs.descriptionText)}
      or (${salary(jobs.descriptionText)} is not null and ${salary(jobs.descriptionText)} is distinct from ${salary(incoming)}))`;
    const rows = await db.insert(jobs).values(values).onConflictDoUpdate({
      target: [jobs.atsType, jobs.externalId],
      set: opts.preserveDetails ? {
        lastSeenAt: sql`excluded.last_seen_at`,
        postedAt: sql`coalesce(${jobs.postedAt}, excluded.posted_at)`,
      } : {
        companyId: sql`excluded.company_id`,
        title: sql`excluded.title`,
        location: sql`excluded.location`,
        remote: sql`excluded.remote`,
        // A list feed without text (Workday) must not wipe a description that fetchJob filled in, and a job that is not
        // fresh (sent as '') keeps what it has: nothing if it was trimmed, its text if a user still needs it.
        descriptionText: sql`case when excluded.description_text = '' then ${jobs.descriptionText} else excluded.description_text end`,
        payMinUsd: sql`case when excluded.pay_disclosed then excluded.pay_min_usd when ${changed} then null else ${jobs.payMinUsd} end`,
        payMaxUsd: sql`case when excluded.pay_disclosed then excluded.pay_max_usd when ${changed} then null else ${jobs.payMaxUsd} end`,
        payDisclosed: sql`case when excluded.pay_disclosed then true when ${changed} then false else ${jobs.payDisclosed} end`,
        applyUrl: sql`excluded.apply_url`,
        postedAt: sql`coalesce(excluded.posted_at, ${jobs.postedAt})`,
        originalPostedAt: sql`least(${jobs.originalPostedAt}, excluded.original_posted_at)`,
        lastSeenAt: sql`excluded.last_seen_at`,
        closedAt: sql`null`,
        missingReads: sql`0`,
        dedupeKey: sql`excluded.dedupe_key`,
        us: sql`excluded.us`,
      },
    }).returning({ id: jobs.id, externalId: jobs.externalId });

    for (const r of rows) {
      ids.push(r.id);
      if (have.has(r.externalId)) updated++; else newIds.push(r.id);
    }
    // A spec is read once, so one made while a hybrid or office job was marked remote would call it remote for good.
    if (!opts.preserveDetails) for (const mode of ["hybrid", "onsite"] as const) {
      const refs = new Set(batch.filter((j) => j.workplace === mode && !j.remote).map((j) => j.externalId));
      const wrong = rows.filter((r) => refs.has(postingReference(atsType, r.externalId)) && have.get(r.externalId)?.remote).map((r) => r.id);
      if (wrong.length) await db.update(jobSpecs).set({ spec: sql`jsonb_set(${jobSpecs.spec}, '{location,remote}', ${JSON.stringify(mode)}::jsonb)` })
        .where(and(inArray(jobSpecs.jobId, wrong), sql`${jobSpecs.spec} #>> '{location,remote}' = 'remote'`));
    }
  }
  return { ids, newIds, updated, trimmed, unstored };
}
