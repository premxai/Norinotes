import { withStatedFacts, type StatedPay, type StatedWorkplace } from "@norinote/shared";
import { htmlToText } from "../html.js";
import { getJsonConditional } from "../http.js";
import type { Connector, HttpOptions, ListOptions, ListResult, NormalizedJob } from "../types.js";
import { joinPlaces, parseDate, prettifyToken, safeUrl } from "../util.js";

type AshbyJob = {
  id: string; title: string; location?: string; isRemote?: boolean; isListed?: boolean;
  descriptionPlain?: string; descriptionHtml?: string; jobUrl?: string; applyUrl?: string; publishedAt?: string;
  workplaceType?: string | null; secondaryLocations?: { location?: string }[] | null;
  shouldDisplayCompensationOnJobPostings?: boolean; compensation?: { summaryComponents?: AshbyPay[] | null } | null;
};
type AshbyPay = { compensationType?: string; interval?: string; currencyCode?: string | null; minValue?: number | null; maxValue?: number | null };

const WORKPLACES: Record<string, StatedWorkplace> = { remote: "remote", hybrid: "hybrid", onsite: "onsite" };
const PERIODS: Record<string, StatedPay["period"]> = { "1 YEAR": "year", "1 MONTH": "month", "1 WEEK": "week", "1 DAY": "day", "1 HOUR": "hour" };

const boardUrl = (token: string) => `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(token)}?includeCompensation=true`;

/** The salary of Ashby's own summary (it spans a job's pay tiers). Equity, bonus and commission are other component types. */
function salaryOf(j: AshbyJob): StatedPay[] {
  if (j.shouldDisplayCompensationOnJobPostings === false) return [];
  return (j.compensation?.summaryComponents ?? []).flatMap((c) => {
    const period = PERIODS[c.interval ?? ""];
    if (c.compensationType !== "Salary" || !period || !c.currencyCode || !c.minValue || !c.maxValue || c.maxValue < c.minValue) return [];
    return [{ min: c.minValue, max: c.maxValue, currency: c.currencyCode, period }];
  });
}

function toJob(token: string, j: AshbyJob): NormalizedJob {
  const places = joinPlaces([j.location, ...(j.secondaryLocations ?? []).map((l) => l.location)]);
  // isRemote is also true for hybrid jobs, so it counts only when workplaceType is missing.
  const stated = WORKPLACES[(j.workplaceType ?? "").toLowerCase()] ?? null;
  const remote = places.remote || (stated ? stated === "remote" : Boolean(j.isRemote));
  // An office job that also names a remote place can be either: neither word is the whole truth.
  const workplace = remote && stated !== "remote" ? null : stated;
  const pay = salaryOf(j);
  return {
    atsType: "ashby",
    externalId: j.id,
    companyName: prettifyToken(token),
    companyToken: token,
    title: j.title,
    location: places.location,
    mainLocation: places.mainLocation,
    remote,
    workplace,
    pay,
    descriptionText: withStatedFacts(j.descriptionPlain || htmlToText(j.descriptionHtml ?? ""), { pay, workplace }),
    applyUrl: j.applyUrl || j.jobUrl || "",
    postedAt: parseDate(j.publishedAt),
  };
}

async function listJobs(token: string, http?: HttpOptions, opts?: ListOptions): Promise<ListResult> {
  const res = await getJsonConditional<{ jobs?: AshbyJob[] }>(boardUrl(token), http, opts?.etag);
  if (res.status === "notFound") return { jobs: [], complete: true, notFound: true };
  if (res.status === "notModified") return { jobs: [], complete: true, notModified: true, etag: res.etag };
  if (!Array.isArray(res.data?.jobs)) throw new Error("Ashby response is missing the job list");
  return { jobs: res.data.jobs.filter((j) => j.isListed !== false).map((j) => toJob(token, j)), complete: true, etag: res.etag };
}

/**
 * Ashby public job board API: `GET api.ashbyhq.com/posting-api/job-board/{token}?includeCompensation=true` lists every listed job with
 * its description and pay. There is no single-posting endpoint, so `fetchJob` reads the board and picks the posting out.
 */
export const ashby: Connector = {
  atsType: "ashby",
  capabilities: { conditional: true, maxConcurrencyPerHost: 4 },
  listJobs,
  async fetchJob(token, externalId, http) {
    return (await listJobs(token, http)).jobs.find((j) => j.externalId === externalId) ?? null;
  },
  parseUrl(url) {
    const u = safeUrl(url);
    if (!u || !/^jobs\.ashbyhq\.com$/i.test(u.hostname)) return null;
    const [token, externalId] = u.pathname.split("/").filter(Boolean);
    if (!token) return null;
    let decoded = token;
    try { decoded = decodeURIComponent(token); } catch { /* keep the raw segment */ }
    return { token: decoded, externalId: externalId ?? null };
  },
};
