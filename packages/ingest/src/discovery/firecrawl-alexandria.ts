import { createHash } from "node:crypto";
import { z } from "zod";
import { and, boardCandidates, companies, eq, firecrawlUsage, jobs, MAX_JOB_AGE_HOURS, savedJobs, sql, type Db } from "@norinote/db";
import { UnsupportedJobUrlError, type AddJobOptions, type AddJobResult } from "../add-job.js";
import { BlockedSourceError, isBlockedCompany } from "../blocklist.js";
import { matchJobUrl } from "../connectors/index.js";
import { obeyRobots } from "../http.js";
import { assertPublicUrl, safeFetch, UnsafeUrlError } from "../ssrf.js";
import { upsertJobs } from "../store.js";
import { REMOTE_RE } from "../util.js";

export class CreditLimitError extends Error {
  constructor() { super("Daily Firecrawl allowance reached."); }
}

function dailyCap() {
  const cap = Number(process.env.ALEXANDRIA_DAILY_CREDIT_CAP ?? 50);
  return Number.isSafeInteger(cap) && cap > 0 && cap <= 2147483647 ? cap : 0;
}

// Reserve the maximum before dispatch, including on retries and ambiguous timeouts.
async function scrape(db: Db, userId: string, credits: number, body: object, opts: AddJobOptions) {
  const key = process.env.FIRECRAWL_API_KEY?.trim();
  if (!key) throw new Error("Firecrawl unavailable");
  const cap = dailyCap();
  if (credits > cap || credits <= 0) throw new CreditLimitError();
  const day = (opts.now ?? new Date()).toISOString().slice(0, 10);
  const [reserved] = await db.insert(firecrawlUsage).values({ userId, day, credits }).onConflictDoUpdate({
    target: [firecrawlUsage.userId, firecrawlUsage.day],
    set: { credits: sql`${firecrawlUsage.credits} + ${credits}` },
    setWhere: sql`${firecrawlUsage.credits} <= ${cap - credits}`,
  }).returning();
  if (!reserved) throw new CreditLimitError();

  const response = await (opts.fetch ?? fetch)("https://api.firecrawl.dev/v2/scrape", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
    headers: { authorization: "Bearer " + key, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error("Firecrawl unavailable");
  const result = await response.json() as { success: boolean; data?: {
    json?: unknown; metadata?: { statusCode?: number; url?: string };
    alexandria?: { error?: unknown; data?: unknown }[];
  } };
  if (!result.success || !result.data) throw new Error("Firecrawl returned no data");
  return result.data;
}

const posting = z.object({
  title: z.string().trim().min(1).max(500), company: z.string().trim().min(1).max(300),
  description: z.string().trim().min(1).max(100_000), location: z.string().nullish(),
  pay: z.string().nullish(), applyUrl: z.string().nullish(),
});
type Posting = z.infer<typeof posting>;

async function publicLink(raw: string, opts: AddJobOptions) {
  const url = await assertPublicUrl(raw, { lookup: opts.lookup });
  if (url.username || url.password || !/^https?:$/.test(url.protocol)) throw new UnsafeUrlError("Invalid link");
  return url;
}

async function promoteBoard(db: Db, url: URL, name: string) {
  const board = matchJobUrl(url.href);
  if (isBlockedCompany({ name, token: board?.token })) throw new BlockedSourceError(name);
  if (!board || !["greenhouse", "lever", "ashby", "workable", "rippling", "workday"].includes(board.connector.atsType)) return false;
  const valid = board.connector.atsType === "workday"
    ? /^[a-z0-9-]+\|wd\d+\|[a-z0-9._-]+$/i.test(board.token)
    : /^[a-z0-9][a-z0-9._-]{0,99}$/i.test(board.token);
  if (!valid) throw new UnsupportedJobUrlError("Invalid board link.");
  await db.insert(boardCandidates).values({
    atsType: board.connector.atsType, atsToken: board.token, name, sources: ["alexandria"],
  }).onConflictDoNothing();
  return true;
}

async function store(db: Db, page: URL, apply: URL, p: Posting, postedAt: Date | null, opts: AddJobOptions, importer?: string) {
  // Do not turn a user URL or a provider result into an unverified polling target.
  const token = "firecrawl:" + page.hostname + ":" + p.company.toLowerCase();
  const [company] = await db.insert(companies).values({
    name: p.company, atsType: "careers-site", atsToken: token, status: "disabled", discoveredVia: "firecrawl",
  }).onConflictDoUpdate({ target: [companies.atsType, companies.atsToken], set: { name: p.company } }).returning();
  if (!company || company.blocked) throw new BlockedSourceError(p.company);
  const externalId = "firecrawl:" + createHash("sha256").update(page.href).digest("hex");
  return db.transaction(async (tx) => {
    // Serialize both writers by page, even when no job row exists yet.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${externalId}))`);
    const [prior] = postedAt ? await tx.select({ imported: savedJobs.jobId, applyUrl: jobs.applyUrl, postedAt: jobs.postedAt })
      .from(jobs).leftJoin(savedJobs, eq(savedJobs.jobId, jobs.id))
      .where(and(eq(jobs.atsType, "careers-site"), eq(jobs.externalId, externalId))).limit(1) : [];
    // Only Scrape can supply a distinct apply link or an undated posting, even before the API saves it.
    const preserveDetails = !!prior && (!!prior.imported || prior.applyUrl !== page.href || !prior.postedAt);
    const { ids, newIds } = await upsertJobs(tx as unknown as Db, company.id, "careers-site", [{
      atsType: "careers-site", externalId, companyName: p.company, companyToken: token, title: p.title,
      location: p.location ?? null, remote: REMOTE_RE.test(p.location ?? "") || REMOTE_RE.test(p.title),
      descriptionText: p.description + (p.pay ? "\nPay: " + p.pay : ""), applyUrl: apply.href, postedAt,
    }], opts.now ?? new Date(), { keepText: true, preserveDetails });
    const id = ids[0]!;
    if (importer) await tx.insert(savedJobs).values({ userId: importer, jobId: id }).onConflictDoNothing();
    return { id, created: newIds.length > 0 };
  });
}

// Social URLs can trigger separately priced provider routing instead of a web scrape.
const PROVIDER_HOST = /(^|\.)(linkedin\.com|instagram\.com|tiktok\.com|twitter\.com|x\.com)\.?$/i;
const DIRECT_HOST = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|rippling\.com|myworkdayjobs\.com)\.?$/i;

async function readablePage(raw: string, opts: AddJobOptions) {
  const url = await publicLink(raw, opts);
  if (matchJobUrl(url.href) || DIRECT_HOST.test(url.hostname) || PROVIDER_HOST.test(url.hostname)) {
    throw new UnsupportedJobUrlError("Paste the link of one specific posting.");
  }
  await obeyRobots(url.href, (input, init) => safeFetch(String(input), init, opts), opts.http ?? {});
  return url;
}

export async function addFirecrawlJob(db: Db, userId: string, raw: string, opts: AddJobOptions = {}): Promise<AddJobResult> {
  const url = await readablePage(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : "https://" + raw, opts);
  const data = await scrape(db, userId, 5, {
    url: url.href, proxy: "basic", parsers: [{ type: "pdf", maxPages: 1 }], storeInCache: false,
    formats: [{ type: "json", schema: z.toJSONSchema(posting),
      prompt: "Extract one open job only. Use plain text, verbatim pay, and the employer apply link. Omit missing fields. Return {} for a list or closed job." }],
  }, opts);
  const result = posting.safeParse(data.json);
  if (!result.success || (data.metadata?.statusCode ?? 200) >= 400) throw new UnsupportedJobUrlError("No open posting found.");
  const p = result.data;
  const final = data.metadata?.url;
  const page = final && final !== url.href ? await readablePage(final, opts) : url;
  const apply = p.applyUrl ? await publicLink(new URL(p.applyUrl, page).href, opts) : page;
  await promoteBoard(db, apply, p.company);
  const { id, created } = await store(db, url, apply, p, null, opts, userId);
  const [job] = await db.select().from(jobs).where(eq(jobs.id, id));
  if (!job) throw new Error("Job not stored");
  return { job, created };
}

async function alexandria(db: Db, userId: string, credits: number, call: object, opts: AddJobOptions) {
  const data = await scrape(db, userId, credits, { alexandria: call }, opts);
  const result = data.alexandria?.[0];
  if (!result || result.error || !result.data) throw new Error("Alexandria lookup failed");
  return result.data;
}

export function enrichLinkedIn(db: Db, userId: string, url: string, opts: AddJobOptions) {
  return alexandria(db, userId, 10, {
    provider: "enrichlayer", capability: "people/profile", options: { profile_url: url },
  }, opts);
}

const link = z.object({
  application_link: z.string(), company_name: posting.shape.company, expired: z.boolean().optional(),
});
const listing = z.object({
  job_title: z.string().nullish(), description: z.string().nullish(), date_posted: z.string().nullish(),
  locations: z.array(z.union([z.string(), z.object({ city: z.string().nullish(), region: z.string().nullish(), country: z.string().nullish() })])).nullish(),
  location_type: z.string().nullish(),
});

export async function discoverHirebase(db: Db, userId: string, titles: string[], opts: AddJobOptions) {
  const limit = Math.min(10, Math.floor(dailyCap() / 2));
  if (!limit || !titles.length || process.env.ALEXANDRIA_THIN_LANE_ENABLED !== "true") return;
  const result = await alexandria(db, userId, limit * 2, {
    provider: "hirebase", capability: "jobs/search",
    options: { job_titles: titles, geo_locations: [{ country: "United States" }], days_ago: 7, limit },
  }, opts);
  for (const row of z.object({ jobs: z.array(z.unknown()) }).parse(result).jobs.slice(0, limit)) {
    const parsed = link.safeParse(row);
    if (!parsed.success || parsed.data.expired) continue;
    const { application_link, company_name } = parsed.data;
    const url = await publicLink(application_link, opts).catch(() => null);
    if (!url) continue;
    try {
      if (await promoteBoard(db, url, company_name)) continue;
      const j = listing.safeParse(row).data;
      if (!j) continue;
      const location = j.locations?.map((l) => typeof l === "string" ? l : [l.city, l.region, l.country].filter(Boolean).join(", ")).join("; ");
      const p = posting.safeParse({
        company: company_name, title: j.job_title, description: j.description,
        location: [location, j.location_type].filter(Boolean).join(" "),
      });
      const posted = Date.parse(j.date_posted ?? "");
      const age = (opts.now ?? new Date()).getTime() - posted;
      if (p.success && age >= 0 && age <= MAX_JOB_AGE_HOURS * 3600000) await store(db, url, url, p.data, new Date(posted), opts);
    } catch (err) {
      if (!(err instanceof BlockedSourceError || err instanceof UnsupportedJobUrlError || err instanceof URIError)) throw err;
    }
  }
}
