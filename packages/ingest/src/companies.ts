import type { AtsType } from "@norinote/shared";
import { companies, eq, inArray, queryRows, sql } from "@norinote/db";
import type { CompanyStatus, Db } from "@norinote/db";
import { isBlockedCompany } from "./blocklist.js";
import { BOARD_REGISTRY } from "./board-registry.js";
import { getConnector, SUPPORTED_ATS_TYPES } from "./connectors/index.js";
import { hostKey } from "./hosts.js";
import { PRIORITY } from "./schedule.js";

export type SeedResult = {
  /** Registry boards inserted this call. */
  inserted: number;
  /** Existing rows (registry or user-added) that were flagged `blocked` this call because they are reposting aggregators. */
  markedBlocked: number;
};

/**
 * Put the verified registry boards into `companies` so the poller knows them: `discovered_via = 'registry'`, `active`,
 * priority 100 (polled before any seed). Idempotent: existing rows keep their name and poll times; a registry board
 * that was imported earlier as a seed candidate is promoted to active with registry priority. Boards of blocked
 * aggregators are never inserted, and any existing row that matches the blocklist is flagged `blocked = true`. Rows are
 * never deleted and never un-blocked, so boards a user added are safe.
 */
export async function seedCompanies(db: Db): Promise<SeedResult> {
  const entries = BOARD_REGISTRY.filter((b) => !isBlockedCompany({ name: b.name, token: b.token }));
  let inserted = 0;
  for (let i = 0; i < entries.length; i += 100) {
    const rows = await db.insert(companies)
      .values(entries.slice(i, i + 100).map((b) => ({
        name: b.name, atsType: b.atsType, atsToken: b.token, host: hostKey(b.atsType, b.token),
        discoveredVia: "registry", status: "active" as const, priority: PRIORITY.registry,
      })))
      .onConflictDoNothing().returning({ id: companies.id });
    inserted += rows.length;
  }

  const all = await db.select({
    id: companies.id, name: companies.name, atsType: companies.atsType, token: companies.atsToken, blocked: companies.blocked,
    priority: companies.priority, status: companies.status, discoveredVia: companies.discoveredVia,
  }).from(companies);
  const toBlock = all.filter((c) => !c.blocked && isBlockedCompany({ name: c.name, token: c.token })).map((c) => c.id);
  if (toBlock.length) await db.update(companies).set({ blocked: true }).where(inArray(companies.id, toBlock));

  const registryKeys = new Set(entries.map((b) => `${b.atsType}|${b.token}`));
  for (const c of all) {
    if (!registryKeys.has(`${c.atsType}|${c.token}`)) continue;
    const promote = c.discoveredVia.startsWith("seed:");
    if (!promote && c.priority >= PRIORITY.registry) continue;
    await db.update(companies).set({
      priority: Math.max(c.priority, PRIORITY.registry),
      ...(promote ? { discoveredVia: "registry", status: c.status === "candidate" ? "active" as const : c.status } : {}),
    }).where(eq(companies.id, c.id));
  }
  return { inserted, markedBlocked: toBlock.length };
}

export type DueBoard = {
  id: string;
  atsType: AtsType;
  token: string;
  name: string;
  status: CompanyStatus;
  priority: number;
  host: string;
  nextPollAt: Date | null;
  lastPolledAt: Date | null;
};

/** Boards that find out whether a host which kept refusing us answers again. */
export const PROBE_BOARDS = 3;

export type NextBoardsOptions = {
  now: Date;
  /** Most boards returned. Default 50. */
  limit?: number;
  /** Most boards returned for one host group (see `hostKey`), so one slow system cannot fill a whole run. Default 10. */
  perHostLimit?: number;
  /** Hosts serving a cooldown must not consume this run's board budget. */
  excludedHosts?: readonly string[];
  /** Boards already waiting in the queue: picking them again would only waste their places. */
  excludedIds?: readonly string[];
  /** Hosts that have not answered since their last cooldown: at most `PROBE_BOARDS` boards each, until one is read. */
  probeHosts?: readonly string[];
  /** `only` returns just candidates (validation polls), `exclude` returns none of them. Default both. */
  candidates?: "include" | "only" | "exclude";
  /** Only these job systems (the engine scope, ENGINE_ATS). Default every supported one. */
  atsTypes?: readonly string[] | null;
};

type Row = {
  id: string; ats_type: AtsType; ats_token: string; name: string; status: CompanyStatus; priority: number;
  host: string | null; next_poll_at: string | Date | null; last_polled_at: string | Date | null;
};
const toDate = (v: string | Date | null): Date | null => (v == null ? null : new Date(v));

/**
 * The boards to poll now. Every host group fills its own share, at most `perHostLimit` boards: half of it goes to the longest
 * overdue whatever their priority, the rest by priority (boosted companies count as 200 until their `boost_until`), then
 * the longest overdue (never polled first). The run takes the hosts in turn, so a big or slow host cannot crowd out the
 * others; boosted boards, which a person is waiting for, go before all of them. A board is due
 * when it is a candidate, active or on probation and `next_poll_at` is empty or past; disabled and dead boards are due
 * only when their weekly recheck time has come. Blocked boards, placeholder job systems and blocklisted names are
 * skipped.
 */
export async function nextBoards(db: Db, opts: NextBoardsOptions): Promise<DueBoard[]> {
  const limit = opts.limit ?? 50;
  const perHost = opts.perHostLimit ?? 10;
  const mode = opts.candidates ?? "include";
  const now = opts.now.toISOString();
  const excluded = opts.excludedHosts ?? [];
  const supported = SUPPORTED_ATS_TYPES.filter((t) =>
    (!opts.atsTypes?.length || opts.atsTypes.includes(t)) && !excluded.includes(hostKey(t)));
  if (supported.length === 0) return [];
  const systems = sql.join(supported.map((t) => sql`${t}`), sql`, `);
  const hostScope = excluded.length
    ? sql`and coalesce(c.host, c.ats_type) not in (${sql.join(excluded.map((h) => sql`${h}`), sql`, `)})`
    : sql``;
  const notQueued = opts.excludedIds?.length ? sql`and c.id not in (${sql.join(opts.excludedIds.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``;
  const share = opts.probeHosts?.length
    ? sql`case when host_group in (${sql.join(opts.probeHosts.map((h) => sql`${h}`), sql`, `)}) then ${Math.min(PROBE_BOARDS, perHost)}::int else ${perHost}::int end`
    : sql`${perHost}::int`;
  const scope = mode === "only" ? sql`and c.status = 'candidate'` : mode === "exclude" ? sql`and c.status <> 'candidate'` : sql``;
  const rows = await queryRows<Row>(db, sql`
    with due as (
      select c.id, c.ats_type, c.ats_token, c.name, c.status, c.eff, c.host, c.next_poll_at, c.last_polled_at, c.created_at,
        coalesce(c.host, c.ats_type) as host_group
      from (
        select companies.*, case when boost_until is not null and boost_until > ${now}::timestamptz then greatest(priority, ${PRIORITY.boost}) else priority end as eff
        from companies
      ) c
      where c.blocked = false
        and c.ats_type in (${systems})
        ${hostScope}
        ${notQueued}
        and ((c.status in ('candidate', 'active', 'probation') and (c.next_poll_at is null or c.next_poll_at <= ${now}::timestamptz))
          or (c.status in ('dead', 'disabled') and c.next_poll_at is not null and c.next_poll_at <= ${now}::timestamptz))
        ${scope}
    ), ranked as (
      select due.*, eff >= ${PRIORITY.boost} as boosted,
        row_number() over (partition by host_group order by eff desc, next_poll_at asc nulls first, created_at, id) as best,
        row_number() over (partition by host_group order by next_poll_at asc nulls first, created_at, id) as oldest
      from due
    ), turns as (
      -- Best and longest overdue alternate until the overdue half of the share is filled.
      select ranked.*, row_number() over (partition by host_group
        order by boosted desc, case when oldest * 2 <= ${share} then least(best * 2 - 1, oldest * 2) else best * 2 - 1 end, best) as turn
      from ranked
    )
    select id, ats_type, ats_token, name, status, eff as priority, host, next_poll_at, last_polled_at
    from turns
    where turn <= ${share}
    order by boosted desc, turn, eff desc, next_poll_at asc nulls first, created_at, id
    limit ${limit}`);
  return rows
    .filter((r) => !isBlockedCompany({ name: r.name, token: r.ats_token }))
    .map((r) => ({
      id: r.id, atsType: r.ats_type, token: r.ats_token, name: r.name, status: r.status, priority: Number(r.priority),
      host: r.host ?? hostKey(r.ats_type, r.ats_token), nextPollAt: toDate(r.next_poll_at), lastPolledAt: toDate(r.last_polled_at),
    }));
}

/** Concurrent polls allowed against one host group when a system does not say. */
export const DEFAULT_POLLS_PER_HOST = 4;

/** Workable answers 429 above 2 to 4 concurrent requests, so it gets 2 whatever its connector says. */
const POLLS_PER_HOST_CAP: Partial<Record<AtsType, number>> = { workable: 2 };

/** How many boards of one host group may be polled at the same time. */
export function maxPollsPerHost(atsType: AtsType, fallback = DEFAULT_POLLS_PER_HOST): number {
  const declared = getConnector(atsType).capabilities?.maxConcurrencyPerHost ?? fallback;
  const cap = POLLS_PER_HOST_CAP[atsType];
  return Math.max(1, cap ? Math.min(declared, cap) : declared);
}
