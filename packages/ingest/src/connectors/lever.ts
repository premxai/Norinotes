import { withStatedFacts, type StatedPay, type StatedWorkplace } from "@norinote/shared";
import { htmlToText } from "../html.js";
import { getJson, getJsonConditional } from "../http.js";
import type { Connector, NormalizedJob } from "../types.js";
import { joinPlaces, parseDate, prettifyToken, safeUrl } from "../util.js";

type LeverPosting = {
  id: string; text: string; hostedUrl?: string; applyUrl?: string;
  description?: string; descriptionPlain?: string; additional?: string; additionalPlain?: string;
  lists?: { text: string; content: string }[];
  categories?: { location?: string; allLocations?: string[]; team?: string; commitment?: string };
  createdAt?: number; workplaceType?: string;
  salaryRange?: { currency?: string; interval?: string; min?: number; max?: number } | null;
};

const WORKPLACES: Record<string, StatedWorkplace> = { remote: "remote", hybrid: "hybrid", onsite: "onsite", "on-site": "onsite" };

/** Lever names the interval "per-year-salary", "per-hour-wage"...; one it cannot be read from (one-time, bi-weekly) is left out. */
function salaryOf(p: LeverPosting): StatedPay[] {
  const { currency, interval, min, max } = p.salaryRange ?? {};
  const period = /^per-(year|month|week|day|hour)-(?:salary|wage)$/.exec(interval ?? "")?.[1] as StatedPay["period"] | undefined;
  return currency && period && min && max && max >= min ? [{ min, max, currency, period }] : [];
}

function toJob(token: string, p: LeverPosting): NormalizedJob {
  const listsText = (p.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`).join("\n\n");
  const text = [p.descriptionPlain ?? htmlToText(p.description ?? ""), listsText, p.additionalPlain ?? htmlToText(p.additional ?? "")]
    .filter((s) => s && s.trim()).join("\n\n");
  const places = joinPlaces([p.categories?.location, ...(p.categories?.allLocations ?? [])]);
  const stated = WORKPLACES[(p.workplaceType ?? "").toLowerCase()] ?? null;
  const remote = places.remote || stated === "remote";
  // An office job that also names a remote place can be either: neither word is the whole truth.
  const workplace = remote && stated !== "remote" ? null : stated;
  const pay = salaryOf(p);
  return {
    atsType: "lever",
    externalId: p.id,
    companyName: prettifyToken(token),
    companyToken: token,
    title: p.text,
    location: places.location,
    mainLocation: places.mainLocation,
    remote,
    workplace,
    pay,
    descriptionText: withStatedFacts(text, { pay, workplace }),
    applyUrl: p.hostedUrl ?? p.applyUrl ?? "",
    postedAt: parseDate(p.createdAt),
  };
}

/**
 * Lever public postings API: `GET api.lever.co/v0/postings/{token}?mode=json` lists every open posting;
 * `.../postings/{token}/{id}` returns one. Lever does not name the company, so the name comes from the token.
 */
export const lever: Connector = {
  atsType: "lever",
  capabilities: { conditional: true, maxConcurrencyPerHost: 2 },
  async listJobs(token, http, opts) {
    const res = await getJsonConditional<LeverPosting[]>(`https://api.lever.co/v0/postings/${encodeURIComponent(token)}?mode=json`, http, opts?.etag);
    if (res.status === "notFound") return { jobs: [], complete: true, notFound: true };
    if (res.status === "notModified") return { jobs: [], complete: true, notModified: true, etag: res.etag };
    if (!Array.isArray(res.data)) throw new Error("Lever response is missing the job list");
    return { jobs: res.data.map((p) => toJob(token, p)), complete: true, etag: res.etag };
  },
  async fetchJob(token, externalId, http) {
    const p = await getJson<LeverPosting>(`https://api.lever.co/v0/postings/${encodeURIComponent(token)}/${encodeURIComponent(externalId)}`, http);
    return p && p.id ? toJob(token, p) : null;
  },
  parseUrl(url) {
    const u = safeUrl(url);
    if (!u || !/^jobs\.(eu\.)?lever\.co$/i.test(u.hostname)) return null;
    const [token, externalId] = u.pathname.split("/").filter(Boolean);
    return token ? { token, externalId: externalId ?? null } : null;
  },
};
