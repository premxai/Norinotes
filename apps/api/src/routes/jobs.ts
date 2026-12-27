import { Hono } from "hono";
import { z } from "zod";
import { DISCOVERY_AGE_HOURS, MAX_JOB_AGE_HOURS, and, companies, desc, eq, isNull, jobBookmarks, jobSpecs, jobs, savedJobs, shortlist, sql } from "@norinote/db";
import { addFirecrawlJob, addPageJob, PRIVATE_JOB, CreditLimitError, RobotsDisallowedError, BlockedSourceError, JobNotFoundError, UnsafeUrlError, UnsupportedJobUrlError, addJobByUrl, fillJobDescription, listClosedRolesSince, type AddJobResult, type PagePosting } from "@norinote/ingest";
import { loadCurrentSpec, summarizeSalaryBenchmarks } from "@norinote/match";
import { JOBS } from "@norinote/queue";
import { JobSpec } from "@norinote/shared";
import { requireUser } from "../auth/session.js";
import { HttpError, intParam, notFound, parseBody, parseWith, uuidParam } from "../http.js";
import { picksStatus, searchPreferences, UNSCORED_DISMISSAL } from "../best-picks.js";
import { jobPreview } from "../job-preview.js";
import { jobLocations, jobsSummary, listJobs, type JobListParams } from "../jobs-query.js";
import { PAY_SQL_PATTERN, parsePay } from "../listing-facts.js";
import { brandfetchLogo, companyLogoDomain, toJob, toMatch } from "../serialize.js";
import { enqueueSoft, limitUser, type AppEnv, type Ctx } from "../types.js";

const flag = (dflt: boolean) => z.enum(["true", "false", "1", "0"]).optional().transform((v) => (v === undefined ? dflt : v === "true" || v === "1"));
const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

/** The job systems a list can be narrowed to. */
const LISTED_ATS = ["greenhouse", "ashby", "lever", "workable", "rippling", "workday"] as const;

/** `mine` (the person's own roles or places), or a list separated by `|`. */
const chosen = z.string().trim().max(2000).optional().transform((v) => {
  if (!v) return undefined;
  return v === "mine" ? v : v.split("|").map((x) => x.trim().slice(0, 100)).filter(Boolean).slice(0, 30);
});

const queryFor = (maxHours: number, maxLimit = 200) => z.object({
  view: z.enum(["discover", "best", "new", "today", "saved", "applied"]).default("best"),
  sort: z.enum(["best", "new"]).optional(),
  lanes: z.enum(["true", "false", "1", "0"]).optional(),
  group: flag(true),
  maxAgeHours: int(1, maxHours).default(maxHours),
  clearance: z.enum(["hide", "show"]).default("show"),
  limit: int(1, maxLimit).default(50),
  roles: chosen,
  places: chosen,
  q: z.string().trim().max(100).optional(),
  minScore: z.coerce.number().min(0).max(1).optional(),
  status: z.enum(["open", "all"]).default("open"),
  location: z.string().trim().max(100).optional(),
  remote: flag(false),
  onsite: flag(false),
  ats: z.enum(LISTED_ATS).optional(),
});

const Query = queryFor(MAX_JOB_AGE_HOURS);
/** All Jobs goes back 21 days and can be read further down than the lists Nori chooses. */
const AllJobsQuery = queryFor(DISCOVERY_AGE_HOURS, 600);

const SUMMARY_TTL_MS = 5 * 60_000;
/** How long an opened job waits for its text. */
const DESCRIPTION_WAIT_MS = 12_000;

const AddUrl = z.object({ url: z.string().trim().min(4, "Paste the link of a job posting").max(2000) });

/** Adds the job of a link for this person: read from the employer's job system or page. `seen`: what their own Chrome shows, for a page Nori cannot read. */
export async function addByLink(ctx: Ctx, userId: string, url: string, seen?: PagePosting): Promise<AddJobResult> {
  const { db } = ctx, addJob = ctx.addJob ?? addJobByUrl, addPage = ctx.addPage ?? addPageJob;
  let added: AddJobResult;
  try {
    const unread = (err: unknown) => { if (!(err instanceof UnsupportedJobUrlError)) throw err; };
    added = await addJob(db, url, { now: ctx.now(), importer: userId }).catch((err: unknown) => {
      unread(err);
      return addPage(db, userId, url, seen, { now: ctx.now() });
    }).catch((err: unknown) => {
      unread(err);
      if (!process.env.FIRECRAWL_API_KEY?.trim()) throw err;
      return addFirecrawlJob(db, userId, url, { now: ctx.now() });
    });
  } catch (err) {
    if (err instanceof CreditLimitError) throw new HttpError(429, err.message);
    if (err instanceof RobotsDisallowedError) throw new HttpError(422, "That site disallows reading this posting.");
    if (err instanceof JobNotFoundError) throw new HttpError(404, err.message);
    if (err instanceof UnsupportedJobUrlError || err instanceof BlockedSourceError) throw new HttpError(422, err.message);
    if (err instanceof UnsafeUrlError) throw new HttpError(422, "That link cannot be used. Paste the public link of a job posting.");
    ctx.log(`[api] adding a job by url failed: ${err instanceof Error ? err.message : String(err)}`);
    throw new HttpError(503, "We could not read that posting right now. Try again in a moment.");
  }
  // The user picked this job: it shows for them whatever its age (see savedJobs).
  await db.insert(savedJobs).values({ userId, jobId: added.job.id }).onConflictDoNothing();
  // A job collected earlier may never have been read (it fit nobody's lane) or lost its spec to the storage sweep.
  if (added.created || !(await loadCurrentSpec(db, added.job.id))) {
    await enqueueSoft(ctx, JOBS.understandJob, { jobId: added.job.id }, { dedupeKey: added.job.id, dedupeSeconds: 3600 });
  }
  return added;
}

export function jobRoutes(ctx: Ctx): Hono<AppEnv> {
  const r = new Hono<AppEnv>();
  const auth = requireUser(ctx);
  const { db } = ctx;
  const logo = brandfetchLogo(ctx.config.brandfetchClientId);
  const fillDescription = ctx.fillDescription ?? fillJobDescription;

  r.get("/", auth, async (c) => {
    const raw = c.req.query();
    const q = parseWith(raw.view === "new" ? AllJobsQuery : Query, raw);
    const params: JobListParams = {
      view: q.view,
      sort: q.sort ?? (q.view === "best" ? "best" : "new"),
      lanes: q.lanes === undefined ? q.view === "best" : q.lanes === "true" || q.lanes === "1",
      maxAgeHours: q.maxAgeHours, clearance: q.clearance, limit: q.limit, q: q.q || undefined, minScore: q.minScore, status: q.status,
      group: q.view === "saved" || q.view === "applied" ? false : q.group, location: q.location || undefined, remote: q.remote,
      engineAts: ctx.config.engineAts, ats: q.ats, onsite: q.onsite, roles: q.roles, places: q.places,
    };
    return c.json(await listJobs(db, c.get("user").id, params, ctx.now(), logo));
  });

  // The counts read ~100k rows; they change slowly, so each person's are kept for a few minutes.
  const summaries = new Map<string, { at: number; value: Awaited<ReturnType<typeof jobsSummary>> }>();
  r.get("/summary", auth, async (c) => {
    const userId = c.get("user").id;
    const at = ctx.now().getTime();
    const hit = summaries.get(userId);
    if (hit && at - hit.at < SUMMARY_TTL_MS) return c.json(hit.value);
    const value = await jobsSummary(db, userId, ctx.now(), ctx.config.engineAts);
    if (summaries.size > 5000) summaries.clear();
    summaries.set(userId, { at, value });
    return c.json(value);
  });

  /** The roles and places All Jobs opens on, and where they come from (`chosen`, `resume`, or `none` yet). */
  r.get("/preferences", auth, async (c) => c.json(await searchPreferences(db, c.get("user").id, ctx.now())));

  /** How many Best Picks there are, out of how many jobs checked, and when. */
  r.get("/picks-status", auth, async (c) => c.json(await picksStatus(db, c.get("user").id, ctx.now(), ctx.config.engineAts)));

  r.get("/locations", auth, async (c) => c.json({ locations: await jobLocations(db, ctx.now()) }));

  /** Closed-roles-since-date feed: roles closed on or after `since` (default last 7d), with 60-day repost & ghost flags. */
  r.get("/closed", auth, async (c) => {
    const rawSince = c.req.query("since");
    const since = rawSince ? new Date(rawSince) : new Date(ctx.now().getTime() - 7 * 86_400_000);
    if (Number.isNaN(since.getTime())) throw new HttpError(400, "Invalid request", "since: must be a valid ISO date");
    const limit = intParam(c.req.query("limit"), 100, 1, 500);
    const roles = await listClosedRolesSince(db, since, limit);
    return c.json({ since: since.toISOString(), count: roles.length, roles });
  });

  /** Salary benchmarks (p25 / median / p75 / p90, sample size, % disclosing) for open US roles matching an optional query. */
  r.get("/salary-benchmarks", auth, async (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 100);
    const cutoff = new Date(ctx.now().getTime() - MAX_JOB_AGE_HOURS * 3_600_000).toISOString();
    const where = and(
      isNull(jobs.closedAt),
      eq(jobs.us, true),
      sql`coalesce(${jobs.postedAt}, ${jobs.firstSeenAt}) >= ${cutoff}::timestamptz`,
      q ? sql`${jobs.title} ILIKE ${`%${q}%`}` : undefined,
    );
    const rows = await db
      .select({ payText: sql<string | null>`substring(${jobs.descriptionText} from ${PAY_SQL_PATTERN})` })
      .from(jobs)
      .where(where)
      .limit(500);
    return c.json(summarizeSalaryBenchmarks(rows.map((row) => parsePay(row.payText))));
  });

  /** A job taken from what one person's Chrome showed is theirs alone (docs/one-click.md). */
  async function mayRead(userId: string, job: { id: string; externalId: string } | undefined) {
    if (!job) throw notFound("Job not found");
    if (!job.externalId.startsWith(PRIVATE_JOB)) return;
    const [own] = await db.select({ id: savedJobs.jobId }).from(savedJobs).where(and(eq(savedJobs.userId, userId), eq(savedJobs.jobId, job.id))).limit(1);
    if (!own) throw notFound("Job not found");
  }
  const jobOf = async (id: string) => (await db.select({ id: jobs.id, externalId: jobs.externalId }).from(jobs).where(eq(jobs.id, id)).limit(1))[0];

  /** The Review tab: the form's questions, which Nori can answer and which it would ask. Read only, no AI. */
  r.get("/:id/preview", auth, async (c) => {
    const userId = c.get("user").id;
    limitUser(ctx, "job-preview", userId, 120, 3_600_000, "Too many previews. Try again in a few minutes.");
    await mayRead(userId, await jobOf(uuidParam(c)));
    const preview = await jobPreview(db, userId, uuidParam(c), { fetch: ctx.previewFetch });
    if (!preview) throw notFound("Job not found");
    return c.json(preview);
  });

  /**
   * The text of a job stored without it: read from the employer's posting now that somebody opened it, and kept. The page
   * asks for it apart from the job, so the rest shows at once. `gone`: the posting is no longer there. `unavailable`: it
   * could not be read (the employer's site refuses us or is slow); the original posting still has it.
   */
  const reading = new Map<string, ReturnType<typeof fillJobDescription>>();
  r.post("/:id/description", auth, async (c) => {
    const id = uuidParam(c);
    const load = async () => (await db.select({ text: jobs.descriptionText }).from(jobs).where(eq(jobs.id, id)).limit(1))[0];
    await mayRead(c.get("user").id, await jobOf(id));
    const before = await load();
    if (!before) throw notFound("Job not found");
    if (before.text.trim()) return c.json({ state: "ready", descriptionText: before.text });
    limitUser(ctx, "job-description", c.get("user").id, 120, 3_600_000, "Too many job descriptions. Try again in a few minutes.");
    let read = reading.get(id);
    if (!read) {
      read = fillDescription(db, id, { timeoutMs: DESCRIPTION_WAIT_MS });
      reading.set(id, read);
      void read.catch(() => {}).finally(() => reading.delete(id));
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([
      read.catch((err: unknown) => {
        ctx.log(`[api] reading a job description failed: ${err instanceof Error ? err.message : String(err)}`);
        return "failed" as const;
      }),
      new Promise<"failed">((resolve) => { timer = setTimeout(() => resolve("failed"), DESCRIPTION_WAIT_MS); }),
    ]).finally(() => clearTimeout(timer));
    if (result === "gone") return c.json({ state: "gone" });
    const text = result === "filled" || result === "has_text" ? (await load())?.text.trim() : "";
    return c.json(text ? { state: "ready", descriptionText: text } : { state: "unavailable" });
  });

  /** The Save button: bookmarks a job for the Saved tab (it does not add it to the other lists). */
  r.post("/:id/save", auth, async (c) => {
    const id = uuidParam(c);
    await mayRead(c.get("user").id, await jobOf(id));
    try {
      await db.insert(jobBookmarks).values({ userId: c.get("user").id, jobId: id, createdAt: ctx.now() }).onConflictDoNothing();
    } catch (err) {
      // The job was deleted between the two statements (it closed or aged out).
      if (((err as { cause?: { code?: string } }).cause?.code ?? (err as { code?: string }).code) === "23503") throw notFound("Job not found");
      throw err;
    }
    return c.json({ saved: true });
  });

  r.delete("/:id/save", auth, async (c) => {
    await db.delete(jobBookmarks).where(and(eq(jobBookmarks.userId, c.get("user").id), eq(jobBookmarks.jobId, uuidParam(c))));
    return c.json({ saved: false });
  });

  r.post("/url", auth, async (c) => {
    const user = c.get("user");
    limitUser(ctx, "job-url", user.id, 30, 3_600_000, "Too many links added. Try again in an hour.");
    const { url } = await parseBody(c, AddUrl);
    const added = await addByLink(ctx, user.id, url);
    const [company] = await db.select({ name: companies.name, logoDomain: companyLogoDomain }).from(companies).where(eq(companies.id, added.job.companyId)).limit(1);
    return c.json({ job: toJob(added.job, { name: company?.name ?? null, logoUrl: logo(company?.logoDomain) }) }, added.created ? 201 : 200);
  });

  r.get("/:id", auth, async (c) => {
    const id = uuidParam(c);
    const userId = c.get("user").id;
    const [row] = await db.select({ job: jobs, companyName: companies.name, logoDomain: companyLogoDomain }).from(jobs)
      .innerJoin(companies, eq(companies.id, jobs.companyId)).where(eq(jobs.id, id)).limit(1);
    if (!row) throw notFound("Job not found");
    await mayRead(userId, row.job);
    const [spec] = await db.select({ spec: jobSpecs.spec }).from(jobSpecs).where(eq(jobSpecs.jobId, id)).orderBy(desc(jobSpecs.version)).limit(1);
    const [fit] = await db.select().from(shortlist).where(and(eq(shortlist.jobId, id), eq(shortlist.userId, userId))).limit(1);
    const parsedSpec = spec ? JobSpec.safeParse(spec.spec) : null;
    const [bookmark] = await db.select({ at: jobBookmarks.createdAt }).from(jobBookmarks).where(and(eq(jobBookmarks.userId, userId), eq(jobBookmarks.jobId, id))).limit(1);
    return c.json({
      job: {
        ...toJob(row.job, { name: row.companyName, logoUrl: logo(row.logoDomain) }, parsedSpec?.success ? parsedSpec.data : null), saved: !!bookmark,
        // What is known of the employer. Size and about are not collected yet: they stay null.
        company: { name: row.companyName, website: row.logoDomain ? `https://${row.logoDomain}` : null, logoUrl: logo(row.logoDomain), size: null, about: null },
      },
      match: fit && fit.laneReason !== UNSCORED_DISMISSAL ? toMatch(id, { fit: fit.fit, fitMap: fit.fitMap, reasons: fit.reasons, createdAt: fit.createdAt }) : null,
    });
  });

  return r;
}
