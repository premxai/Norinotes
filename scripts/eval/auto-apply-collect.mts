/**
 * Reads a fresh sample of real application forms, one posting per company, without typing, uploading or clicking anything
 * that sends: the input of scripts/eval/auto-apply-plan.mts, which answers them offline as often as needed.
 *
 *   npx tsx scripts/eval/auto-apply-collect.mts --out <forms.json> [--per 10] [--only greenhouse,lever,...] [--seed 1]
 *
 * US postings from the last 7 days, picked from the board registry in a seeded random order. Requests carry a generic
 * client name (`job-form-check/1.0`), robots.txt is obeyed, and each system is read one request at a time. Nothing is ever
 * typed into a form and no file is chosen, so no draft, upload or account is left on an employer's site. Workable, Rippling
 * and Workday have few boards in the registry; theirs come from the public seed list the ingest imports.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BOARD_REGISTRY, getJson, htmlToText, parseSeedCsv, unescapeHtml } from "@norinote/ingest";
import { isUsPlace } from "@norinote/shared";
import { createBrowserPool, detectCaptcha, loadFormSchema, greenhouseFormIsOffsite, workdayApplyUrl, type BrowserPool } from "@norinote/apply";

const CLIENT = "job-form-check/1.0";
delete process.env.ALLOW_REAL_SUBMIT;
const realFetch = globalThis.fetch;
/** Every request this script makes from Node carries the generic client name, whatever the library asked for. */
globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const headers = new Headers(init?.headers);
  headers.set("user-agent", CLIENT);
  return realFetch(input, { ...init, headers });
}) as typeof fetch;

const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const out = opt("out");
if (!out) { console.error("Pass --out <forms.json>"); process.exit(2); }
const per = Number(opt("per", "10"));
const SYSTEMS = ["greenhouse", "lever", "ashby", "workable", "rippling", "workday"] as const;
type System = (typeof SYSTEMS)[number];
const only = new Set((opt("only", SYSTEMS.join(",")) ?? "").split(","));
let seed = Number(opt("seed", "1"));
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const shuffle = <T,>(xs: T[]) => xs.map((x) => [random(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const WEEK = Date.now() - 7 * 86_400_000;

type Posting = { title: string; location: string; url: string; description?: string };
type Board = { token: string; name: string };
const us = (l: string | undefined | null) => !!l && isUsPlace(l, false);
const newest = (iso: string | number | undefined) => (iso ? new Date(iso).getTime() : 0) >= WEEK;
const enc = encodeURIComponent;

/** One fresh US posting of a board, or null. */
const LIST: Record<Exclude<System, "workday">, (b: Board) => Promise<Posting | null>> = {
  async greenhouse(b) {
    const r = await getJson<{ jobs?: { title: string; absolute_url: string; first_published?: string; location?: { name?: string }; id: number }[] }>(`https://boards-api.greenhouse.io/v1/boards/${enc(b.token)}/jobs`);
    const j = shuffle((r?.jobs ?? []).filter((x) => newest(x.first_published) && us(x.location?.name)))[0];
    return j ? { title: j.title, location: j.location?.name ?? "", url: `https://job-boards.greenhouse.io/${b.token}/jobs/${j.id}` } : null;
  },
  async lever(b) {
    const r = await getJson<{ text: string; hostedUrl: string; createdAt: number; country?: string; categories?: { location?: string } }[]>(`https://api.lever.co/v0/postings/${enc(b.token)}?mode=json`);
    const j = shuffle((r ?? []).filter((x) => newest(x.createdAt) && (x.country ? x.country === "US" : us(x.categories?.location))))[0];
    return j ? { title: j.text, location: j.categories?.location ?? "", url: j.hostedUrl } : null;
  },
  async ashby(b) {
    const r = await getJson<{ jobs?: { title: string; location?: string; publishedAt?: string; jobUrl: string; isListed?: boolean }[] }>(`https://api.ashbyhq.com/posting-api/job-board/${enc(b.token)}`);
    const j = shuffle((r?.jobs ?? []).filter((x) => x.isListed !== false && newest(x.publishedAt) && us(x.location)))[0];
    return j ? { title: j.title, location: j.location ?? "", url: j.jobUrl } : null;
  },
  async workable(b) {
    const r = await getJson<{ jobs?: { title: string; shortcode: string; published_on?: string; locations?: { city?: string; region?: string; country?: string }[] }[] }>(`https://apply.workable.com/api/v1/widget/accounts/${enc(b.token)}`);
    const place = (x: { locations?: { city?: string; region?: string; country?: string }[] }) => (x.locations ?? []).map((l) => [l.city, l.region, l.country].filter(Boolean).join(", ")).join(" | ");
    const j = shuffle((r?.jobs ?? []).filter((x) => newest(x.published_on) && /United States/.test(place(x))))[0];
    return j ? { title: j.title, location: place(j), url: `https://apply.workable.com/${b.token}/j/${j.shortcode}` } : null;
  },
  async rippling(b) {
    const api = `https://api.rippling.com/platform/api/ats/v1/board/${enc(b.token)}/jobs`;
    const r = await getJson<{ uuid: string; name: string; url?: string; workLocation?: { label?: string } }[]>(api);
    for (const j of shuffle((Array.isArray(r) ? r : []).filter((x) => us(x.workLocation?.label))).slice(0, 3)) {
      const d = await getJson<{ createdOn?: string }>(`${api}/${enc(j.uuid)}`);
      await sleep(500);
      if (newest(d?.createdOn)) return { title: j.name, location: j.workLocation?.label ?? "", url: `https://ats.rippling.com/${b.token}/jobs/${j.uuid}` };
    }
    return null;
  },
};

/** Workday's list needs a browser: the tenant's own search page, then the public list it reads. */
async function workdayPosting(pool: BrowserPool, b: Board): Promise<Posting | null> {
  const [tenant, wd, site] = b.token.split("|");
  if (!tenant || !wd || !site) return null;
  const origin = `https://${tenant}.${wd}.myworkdayjobs.com`;
  const run = await pool.run("list-workday", async (page) => {
    await page.goto(`${origin}/${site}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    return page.evaluate(async ({ tenant, site }) => {
      const r = await fetch(`/wday/cxs/${tenant}/${site}/jobs`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ appliedFacets: {}, limit: 20, offset: 0, searchText: "" }) });
      return r.ok ? await r.json() as { jobPostings?: { title?: string; externalPath?: string; locationsText?: string; postedOn?: string }[] } : null;
    }, { tenant, site });
  }, { timeoutMs: 45_000 });
  const j = shuffle((run.value?.jobPostings ?? []).filter((x) => x.externalPath && /posted (today|yesterday)|posted [1-6] days? ago/i.test(x.postedOn ?? "") && us(x.locationsText)))[0];
  return j ? { title: j.title ?? "Untitled", location: j.locationsText ?? "", url: `${origin}/${site}${j.externalPath}` } : null;
}

/** The posting's text, which grounds a drafted answer: from the same public feeds the ingest reads. */
async function describe(system: System, token: string, p: Posting): Promise<string | undefined> {
  const id = p.url.split("/").filter(Boolean).at(-1)!;
  if (system === "greenhouse") return text((await getJson<{ content?: string }>(`https://boards-api.greenhouse.io/v1/boards/${enc(token)}/jobs/${id}`))?.content);
  if (system === "lever") {
    const j = await getJson<{ descriptionPlain?: string; lists?: { text: string; content: string }[] }>(`https://api.lever.co/v0/postings/${enc(token)}/${id}?mode=json`);
    return j ? [j.descriptionPlain ?? "", ...(j.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`)].join("\n") : undefined;
  }
  if (system === "ashby") return (await getJson<{ jobs?: { jobUrl: string; descriptionPlain?: string }[] }>(`https://api.ashbyhq.com/posting-api/job-board/${enc(token)}`))?.jobs?.find((j) => j.jobUrl === p.url)?.descriptionPlain;
  if (system === "workable") return text((await getJson<{ description?: string }>(`https://apply.workable.com/api/v2/accounts/${enc(token)}/jobs/${id}`))?.description);
  return undefined;
}
const text = (html: string | undefined) => (html ? htmlToText(unescapeHtml(html)) : undefined);

type Read = { system: System; company: string; token: string; posting: Posting; readMs: number; source: string | null; wall: string | null; offsite?: boolean; error?: string; schema: Awaited<ReturnType<typeof loadFormSchema>> };

/** What stands between Nori and the form right now: a visible captcha, a sign-in, or nothing. Looks, never touches. */
async function wallOn(pool: BrowserPool, system: System, url: string): Promise<string | null> {
  const target = system === "workday" ? workdayApplyUrl(url) ?? url : system === "lever" ? `${url}/apply` : url;
  const run = await pool.run(`wall-${system}`, async (page) => {
    const res = await page.goto(target, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.locator('input:not([type=hidden]), textarea, [data-automation-id="SignInWithEmailButton"]').first().waitFor({ state: "attached", timeout: 12_000 }).catch(() => {});
    if (await detectCaptcha(page)) return "captcha";
    if ([401, 403, 429].includes(res?.status() ?? 0)) return `refused (${res?.status()})`;
    if (await page.locator('input[type=password]:visible, [data-automation-id="SignInWithEmailButton"]:visible').count()) return "sign-in";
    return null;
  }, { timeoutMs: 60_000 });
  return run.value;
}

const SEEDED = new Set<System>(["workable", "rippling", "workday"]);
async function boardsOf(system: System): Promise<Board[]> {
  const known = BOARD_REGISTRY.filter((b) => b.atsType === system).map((b) => ({ token: b.token, name: b.name }));
  if (!SEEDED.has(system)) return known;
  const res = await fetch(`https://raw.githubusercontent.com/kalil0321/ats-scrapers/main/ats-companies/${system}.csv`);
  if (!res.ok) { console.error(`${system}: seed list answered ${res.status}`); return known; }
  return [...known, ...parseSeedCsv(system, await res.text()).rows.map((r) => ({ token: r.token, name: r.name }))];
}

async function collect(system: System, pool: BrowserPool): Promise<Read[]> {
  const boards = shuffle(await boardsOf(system));
  const reads: Read[] = [];
  let tried = 0;
  for (const b of boards) {
    if (reads.length >= per || tried >= per * 8) break;
    tried++;
    let posting: Posting | null = null;
    try { posting = system === "workday" ? await workdayPosting(pool, b) : await LIST[system](b); } catch (err) { console.error(`${system}/${b.token}: list ${String(err).slice(0, 90)}`); }
    await sleep(1000);
    if (!posting) continue;
    const t = Date.now();
    const read: Read = { system, company: b.name, token: b.token, posting, readMs: 0, source: null, wall: null, schema: null };
    try {
      if (system === "greenhouse") read.offsite = (await greenhouseFormIsOffsite(b.token, posting.url.split("/").at(-1)!)) === true;
      if (!read.offsite) read.schema = await loadFormSchema(posting.url, { pool }, system);
      read.source = read.schema?.source ?? null;
      read.readMs = Date.now() - t;
      posting.description = (await describe(system, b.token, posting).catch(() => undefined))?.slice(0, 6000);
      if (!read.offsite) read.wall = await wallOn(pool, system, posting.url);
    } catch (err) { read.error = String(err).split("\n")[0]!.slice(0, 200); }
    reads.push(read);
    console.error(`${system}/${b.token}: ${read.schema?.fields.length ?? 0} fields (${read.source ?? "-"}), wall ${read.wall ?? "none"}${read.offsite ? ", form on the company's own site" : ""}${read.error ? `, ${read.error}` : ""}`);
    await sleep(1500);
  }
  console.error(`${system}: ${reads.length} forms from ${tried} boards`);
  return reads;
}

const pool = createBrowserPool({ size: 2, artifactsDir: path.join(os.tmpdir(), "form-check-artifacts"), spareContexts: 0 });
try {
  const picked = SYSTEMS.filter((s) => only.has(s));
  const all = (await Promise.all(picked.map((s) => collect(s, pool)))).flat();
  mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), reads: all }, null, 1));
  console.error(`wrote ${all.length} forms to ${out}`);
} finally {
  await pool.close();
}
