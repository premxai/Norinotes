import { queryRows, sql, type Db } from "@norinote/db";
import { postingReference, type AtsType } from "@norinote/shared";
import { isSupportedAts, matchJobUrl } from "./connectors/index.js";
import { seenKeySql } from "./seen.js";
import { openStapplyFile, type RowGroup, type StapplyFile, type StapplyOptions } from "./stapply-file.js";

/*
 * The missed-jobs check: which recent US jobs does Nori not have, and why? It counts the recent US jobs of every job
 * system in Stapply's public file, draws a random sample of the ones on systems Nori reads, and looks each up here. It
 * only reads (its caller stores the small summary), and nothing from the file reaches a user.
 */

/** Why Nori does not have a job, in the order they are looked at. `closed`: Nori had it and saw it leave its board. */
export const MISSED_REASONS = {
  system_unsupported: "Job system not supported",
  system_off: "Job system switched off",
  company_unknown: "Company not known",
  company_waiting: "Company known, board not checked yet",
  own_rules: "Left out by our own rules (age, place, blocked)",
  storage_limit: "Left out by a storage limit",
  host_refuses: "The job system refuses us",
  board_failing: "Board failing, gone or switched off",
  board_overdue: "Board not read for 2 days",
  posted_since: "Board read, but before the job was in the file",
  not_on_board: "Board read since, job not on it",
  closed: "Nori closed it",
} as const;
export type MissedReason = keyof typeof MISSED_REASONS;

export type MissedSystem = {
  system: string;
  /** Recent US jobs in the file (counted, not estimated). */
  jobs: number;
  /** How many of them were looked up; 0 for a system Nori does not read. */
  sampled: number;
  found: number;
  /** Of the sampled jobs that were not found. For a system Nori does not read: all jobs. */
  reasons: Partial<Record<MissedReason, number>>;
};

export type MissedJobsSummary = {
  fileUpdatedAt: string;
  days: number;
  /** Recent US jobs in the file, on all job systems. */
  jobs: number;
  /** Estimates from the sample, scaled up to `jobs`. */
  found: number;
  foundPct: number;
  /** The same for the systems Nori reads only. */
  supportedPct: number | null;
  reasons: Partial<Record<MissedReason, number>>;
  systems: MissedSystem[];
  /** Companies of sampled jobs that were not found, most first. */
  companies: { name: string; system: string; reason: MissedReason; jobs: number }[];
  cost: { mb: number; requests: number; seconds: number };
};

export type MissedJobsOptions = Partial<StapplyOptions> & {
  /** Job systems Nori collects (ENGINE_ATS). Empty = every system with a connector. */
  engineAts?: readonly string[];
  /** Jobs looked up per job system. Default 200. */
  perSystem?: number;
  /** Replaces Math.random (tests). */
  random?: () => number;
};

const DAYS = 7;
const DAY_MS = 24 * 3_600_000;
const OVERDUE_MS = 2 * DAY_MS;
/** A host of whose boards fewer than this part was read lately is refusing us. (Workday, December 2026: 1 to 9% on wd1, wd3, wd5 and wd103, 94 to 100% on every other.) */
const HOST_ALIVE = 0.25;
/** Sites that list other sites' jobs, and ones Nori does not take from. They say nothing about employers' boards. */
const JOB_BOARDS = new Set(["builtin", "ycombinator", "wellfound", "weworkremotely", "eures", "getonbrd", "programathor", "manfred"]);

const COLUMNS = { ats_type: "text", country_iso: "text", posted_at: "text", is_stale: "flag", url: "text", company: "text", ats_id: "text", requisition_id: "text", fetched_at: "text" } as const;
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const date = (v: unknown): Date | null => { const d = new Date(text(v) ?? ""); return Number.isNaN(d.getTime()) ? null : d; };

type Posting = { system: AtsType; id: string; board: string | null; company: string; fetchedAt: Date | null };
type Slot = { group: RowGroup; row: number };

/** Counts recent US jobs per system and keeps a random sample of rows for the systems in `sampleOf`. */
async function countAndSample(file: StapplyFile, sampleOf: (system: string) => boolean, size: number, random: () => number) {
  const since = file.updatedAt.getTime() - DAYS * DAY_MS;
  const until = file.updatedAt.getTime() + DAY_MS;
  const counts = new Map<string, number>();
  const samples = new Map<string, Slot[]>();
  for (const group of file.groups) {
    const system = file.constant(group, "ats_type");
    if (system && JOB_BOARDS.has(system)) continue;
    const countries = await file.read(group, ["country_iso"]);
    if (!countries.some((r) => r.country_iso === "US")) continue;
    const stale = !file.neverTrue(group, "is_stale");
    const rows = await file.read(group, ["posted_at", ...(stale ? ["is_stale"] : []), ...(system ? [] : ["ats_type"])]);
    rows.forEach((r, row) => {
      if (countries[row]!.country_iso !== "US" || r.is_stale === true) return;
      const of = system ?? text(r.ats_type);
      const posted = date(r.posted_at)?.getTime() ?? 0;
      if (!of || JOB_BOARDS.has(of) || posted < since || posted > until) return;
      const n = (counts.get(of) ?? 0) + 1;
      counts.set(of, n);
      if (!sampleOf(of)) return;
      const kept = samples.get(of) ?? [];
      if (kept.length < size) kept.push({ group, row });
      else { const at = Math.floor(random() * n); if (at < size) kept[at] = { group, row }; }
      samples.set(of, kept);
    });
  }
  return { counts, samples };
}

async function readSample(file: StapplyFile, samples: Map<string, Slot[]>): Promise<Map<string, Posting[]>> {
  const byGroup = new Map<number, { group: RowGroup; wanted: { system: string; row: number }[] }>();
  for (const [system, slots] of samples) for (const s of slots) {
    const g = byGroup.get(s.group.index) ?? { group: s.group, wanted: [] };
    g.wanted.push({ system, row: s.row });
    byGroup.set(s.group.index, g);
  }
  const out = new Map<string, Posting[]>();
  for (const { group, wanted } of byGroup.values()) {
    const rows = await file.read(group, ["url", "company", "ats_id", "requisition_id", "fetched_at"]);
    for (const w of wanted) {
      const r = rows[w.row]!;
      const system = w.system as AtsType;
      const hit = matchJobUrl(text(r.url) ?? "");
      const own = hit?.connector.atsType === system ? hit : null;
      // Workday's list gives the requisition number, which is what Nori stores; elsewhere the id is in the address, or
      // (a posting on the employer's own domain) only in the file.
      const id = system === "workday" ? text(r.requisition_id) : own?.externalId ?? text(r.ats_id);
      if (!id) continue;
      out.set(w.system, [...(out.get(w.system) ?? []), { system, id, board: own?.token ?? null, company: text(r.company) ?? own?.token ?? "", fetchedAt: date(r.fetched_at) }]);
    }
  }
  return out;
}

type Board = { id: string; board: string; host: string; name: string; token: string; status: string; blocked: boolean; reason: string | null; streak: number; read_at: string | Date | null };

/** What boards of a system are matched by: a Workday employer's sites share their jobs, so the site is left out. */
const boardKey = (system: string, token: string) => (system === "workday" ? token.split("|").slice(0, 2).join("|") : token).toLowerCase();
const boardKeySql = (system: string, column: string) => sql.raw(system === "workday" ? `lower(split_part(${column}, '|', 1) || '|' || split_part(${column}, '|', 2))` : `lower(${column})`);
/** Company names are compared by their letters and digits: many are stored as their board's address ("Onemedical"). */
const nameKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
const nameKeySql = (column: string) => sql.raw(`regexp_replace(lower(${column}), '[^a-z0-9]', '', 'g')`);
const strings = (values: readonly string[]) => sql`(SELECT jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;

/** Looks the sampled postings of one system up. Null = Nori has it. */
async function explain(db: Db, system: AtsType, postings: readonly Posting[], now: Date): Promise<(MissedReason | null)[]> {
  const keys = [...new Set(postings.flatMap((p) => (p.board ? [boardKey(system, p.board)] : [])))];
  const names = [...new Set(postings.flatMap((p) => (p.board || !nameKey(p.company) ? [] : [nameKey(p.company)])))];
  const boards = await queryRows<Board>(db, sql`
    SELECT id, ${boardKeySql(system, "ats_token")} AS board, ${sql.raw(system === "workday" ? "split_part(ats_token, '|', 2)" : "''")} AS host, ${nameKeySql("name")} AS name, ${nameKeySql("ats_token")} AS token, status, blocked,
      status_reason AS reason, error_streak AS streak, last_success_at AS read_at
    FROM companies WHERE ats_type = ${system} AND (${boardKeySql(system, "ats_token")} IN ${strings(keys)} OR ${nameKeySql("name")} IN ${strings(names)} OR ${nameKeySql("ats_token")} IN ${strings(names)})`);
  const waiting = new Set((await queryRows<{ board: string }>(db, sql`
    SELECT ${boardKeySql(system, "ats_token")} AS board FROM board_candidates WHERE ats_type = ${system} AND ${boardKeySql(system, "ats_token")} IN ${strings(keys)}`)).map((r) => r.board));
  const refusing = new Set((await queryRows<{ host: string }>(db, sql`
    SELECT ${sql.raw(system === "workday" ? "split_part(ats_token, '|', 2)" : "''")} AS host FROM companies
    WHERE ats_type = ${system} AND NOT blocked AND status IN ('active', 'probation') GROUP BY 1
    HAVING count(*) FILTER (WHERE last_success_at >= ${new Date(now.getTime() - OVERDUE_MS).toISOString()}::timestamptz) < ${HOST_ALIVE}::numeric * count(*)`)).map((r) => r.host));

  const boardsOf = (p: Posting) => boards.filter((b) => (p.board ? b.board === boardKey(system, p.board) : [b.name, b.token].includes(nameKey(p.company))));
  const stored = new Map<string, { company: string; open: boolean }[]>();
  const wanted = postings.flatMap((p) => (system === "workday" ? [p.id, ...boardsOf(p).map((b) => `wd:${b.id}:${p.id}`)] : [p.id]));
  for (const j of await queryRows<{ company_id: string; external_id: string; open: boolean }>(db, sql`
    SELECT company_id, external_id, closed_at IS NULL AS open FROM jobs WHERE ats_type = ${system} AND external_id IN ${strings(wanted)}`)) {
    const id = postingReference(system, j.external_id);
    stored.set(id, [...(stored.get(id) ?? []), { company: j.company_id, open: j.open }]);
  }
  const remembered = new Map<string, string>();
  for (const s of await queryRows<{ company_id: string; ref: string; reason: string }>(db, sql`
    SELECT s.company_id, r.ref, s.reason FROM ${strings(postings.map((p) => p.id))} AS r(ref)
    JOIN job_seen s ON s.key = ${seenKeySql(sql`r.ref`)} AND s.company_id::text IN ${strings(boards.map((b) => b.id))}`)) remembered.set(`${s.company_id} ${s.ref}`, s.reason);

  return postings.map((p) => {
    const mine = boardsOf(p);
    // Requisition numbers repeat between Workday employers, so there the company must match too.
    const rows = (stored.get(p.id) ?? []).filter((j) => system !== "workday" || mine.some((b) => b.id === j.company));
    if (rows.length) return rows.some((j) => j.open) ? null : "closed";
    if (!mine.length) return p.board && waiting.has(boardKey(system, p.board)) ? "company_waiting" : "company_unknown";
    if (mine.every((b) => b.blocked)) return "own_rules";
    const why = mine.map((b) => remembered.get(`${b.id} ${p.id}`)).find(Boolean);
    if (why) return why === "limit" || why === "repeat" ? "storage_limit" : why === "closed" ? "closed" : "own_rules";
    // The best of an employer's boards speaks for it.
    const b = [...mine].sort((x, y) => (date2(y.read_at) ?? 0) - (date2(x.read_at) ?? 0))[0]!;
    const readAt = date2(b.read_at);
    if (readAt && p.fetchedAt && readAt >= p.fetchedAt.getTime()) return "not_on_board";
    if (readAt && now.getTime() - readAt < OVERDUE_MS) return "posted_since";
    if (/^blocked by host|robots/i.test(b.reason ?? "") || refusing.has(b.host)) return "host_refuses";
    if (b.status === "candidate") return "company_waiting";
    if (b.status === "disabled" || b.status === "dead" || b.status === "probation" || Number(b.streak) > 0) return "board_failing";
    return "board_overdue";
  });
}
const date2 = (v: string | Date | null): number | null => (v ? new Date(v).getTime() : null);

/** Runs the check. Throws `StapplyFileError` when the file cannot be trusted. Reads the database, never writes. */
export async function checkMissedJobs(db: Db, opts: MissedJobsOptions = {}): Promise<MissedJobsSummary> {
  const now = opts.now ?? new Date();
  const engine = opts.engineAts ?? [];
  const reads = (system: string) => isSupportedAts(system) && (!engine.length || engine.includes(system));
  const file = await openStapplyFile("all", COLUMNS, { ...opts, now, maxBytes: opts.maxBytes ?? 300e6, maxMs: opts.maxMs ?? 30 * 60_000 });
  const { counts, samples } = await countAndSample(file, reads, opts.perSystem ?? 200, opts.random ?? Math.random);
  const postings = await readSample(file, samples);

  const systems: MissedSystem[] = [];
  const companies = new Map<string, MissedJobsSummary["companies"][number]>();
  for (const [system, jobs] of [...counts].sort((a, b) => b[1] - a[1])) {
    const sample = postings.get(system) ?? [];
    if (!reads(system)) {
      systems.push({ system, jobs, sampled: 0, found: 0, reasons: { [isSupportedAts(system) ? "system_off" : "system_unsupported"]: jobs } });
      continue;
    }
    const row: MissedSystem = { system, jobs, sampled: sample.length, found: 0, reasons: {} };
    const why = sample.length ? await explain(db, system as AtsType, sample, now) : [];
    why.forEach((reason, i) => {
      if (!reason) { row.found++; return; }
      row.reasons[reason] = (row.reasons[reason] ?? 0) + 1;
      const name = sample[i]!.company;
      const c = companies.get(`${system} ${name}`) ?? { name, system, reason, jobs: 0 };
      c.jobs++;
      companies.set(`${system} ${name}`, c);
    });
    systems.push(row);
  }

  const reasons: MissedJobsSummary["reasons"] = {};
  let found = 0;
  let known = 0;
  for (const s of systems) {
    const scale = s.sampled ? s.jobs / s.sampled : 1;
    found += s.found * scale;
    if (s.sampled) known += s.jobs;
    for (const [reason, n] of Object.entries(s.reasons)) reasons[reason as MissedReason] = (reasons[reason as MissedReason] ?? 0) + n * scale;
  }
  const jobs = systems.reduce((n, s) => n + s.jobs, 0);
  if (!jobs) throw new Error("the file has no recent US jobs: not a usable answer");
  const pct = (a: number, b: number) => Math.round((a / b) * 1000) / 10;
  const cost = file.cost();
  return {
    fileUpdatedAt: file.updatedAt.toISOString(), days: DAYS, jobs, found: Math.round(found), foundPct: pct(found, jobs), supportedPct: known ? pct(found, known) : null,
    reasons: Object.fromEntries(Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, Math.round(n)])),
    systems, companies: [...companies.values()].sort((a, b) => b.jobs - a.jobs).slice(0, 25),
    cost: { mb: Math.round(cost.bytes / 1e5) / 10, requests: cost.requests, seconds: Math.round(cost.ms / 1000) },
  };
}

/** Checks that are kept: a year of weekly ones. */
const KEEP = 60;
/** After a failure the next try waits a day. */
const RETRY_MS = DAY_MS;

export async function saveMissedJobsCheck(db: Db, at: Date, result: { summary: MissedJobsSummary } | { error: string }): Promise<void> {
  await db.execute(sql`INSERT INTO missed_job_checks (ran_at, summary, error) VALUES (${at.toISOString()}::timestamptz,
    ${"summary" in result ? JSON.stringify(result.summary) : null}::jsonb, ${"error" in result ? result.error.slice(0, 500) : null})`);
  await db.execute(sql`DELETE FROM missed_job_checks WHERE id NOT IN (SELECT id FROM missed_job_checks ORDER BY ran_at DESC, id DESC LIMIT ${KEEP})`);
}

/** Whether it is time for another check: `everyMs` after the last one, or a day after one that failed. */
export async function missedJobsCheckDue(db: Db, now: Date, everyMs: number): Promise<boolean> {
  const [last] = await queryRows<{ ran_at: string | Date; failed: boolean }>(db, sql`SELECT ran_at, summary IS NULL AS failed FROM missed_job_checks ORDER BY ran_at DESC, id DESC LIMIT 1`);
  return !last || now.getTime() - new Date(last.ran_at).getTime() >= (last.failed ? Math.min(RETRY_MS, everyMs) : everyMs);
}
