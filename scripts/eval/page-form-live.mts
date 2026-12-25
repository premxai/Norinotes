/**
 * The whole Lever or Ashby workflow on fresh real postings, stopped before sending: is the job open, the Nori address,
 * the questions read from the page, the answers, and the form filled in a browser on the live page. The product's own
 * preparer and runner do the work for a made-up person; this script only watches.
 *
 *   npx tsx scripts/eval/page-form-live.mts --ats lever|ashby --out <result.json> --postings <file> [--want 40] [--seed 1]
 *     [--model] [--ledger <file>] [--cap 0.30] [--exclude <postings.json>] [--only token,token] [--skip n] [--limit n] [--pace seconds]
 *
 * One posting per company, US, from the last 21 days. `--postings` is written on the first run and read on the next ones.
 *
 * Nothing reaches an employer. ALLOW_REAL_SUBMIT is refused and a submit throws. The page may only read: every other
 * request it makes is stopped in the browser or answered here, so no resume, draft or answer leaves. Lever's resume reader
 * is answered with wrong details on purpose, to see that none of them stays on the form. Ashby stores every answer as it is
 * given, so those saves and the upload are answered here too, from a copy of the form; its page may still ask Ashby for the
 * posting and for places, which it does by POST. Follow-up questions that Ashby only sends after an answer are not seen. Only addresses robots.txt allows are asked
 * for from Node, 1.1 s apart (Lever asks for 1 s); pages open `--pace` seconds apart (default 3), the run stops after three
 * refusals in a row, and requests from Node carry the generic client name `job-form-check/1.0`.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page, Route } from "playwright";
import { getProvider, setProvider } from "@norinote/ai";
import { BOARD_REGISTRY, htmlToText, parseOpenAtsFeed } from "@norinote/ingest";
import { isUsPlace } from "@norinote/shared";
import { approveAndSubmit, checkStillOpen, CompanyGate, createApplication, createBrowserPool, detectDriver, driveApplication, saveAnswers, SERVER_SENDS, type BrowserPool, type Driver } from "@norinote/apply";
import { applications, companies, connect, eq, evidenceState, jobs, migrate, resumes, runEvents, type Db } from "@norinote/db";
import { autoAnswerPending } from "../../apps/worker/src/consumers.js";
import { createPreparer } from "../../apps/worker/src/preparer.js";
import { seedApplicant } from "./lib/applicant.js";
import { seedMadeUpPerson } from "./lib/made-up-person.js";
import { instrumentProvider, Ledger } from "./lib/spend.js";

if (process.env.ALLOW_REAL_SUBMIT) { console.error("Refusing to run: ALLOW_REAL_SUBMIT is set, and this script never submits."); process.exit(2); }
// The person sends (person-sends.ts); this measures the form itself, which nothing here can send.
SERVER_SENDS.add("lever").add("ashby");
process.env.AI_DAILY_TOKEN_BUDGET = "0"; // the ledger is the budget
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (/openai\.com|googleapis\.com/.test(url)) return realFetch(input, init);
  const headers = new Headers(init?.headers);
  headers.set("user-agent", "job-form-check/1.0");
  return realFetch(input, { ...init, headers });
}) as typeof fetch;

const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const out = opt("out"), file = opt("postings"), ats = opt("ats") as "lever" | "ashby";
if (!out || !file || !["lever", "ashby"].includes(ats)) { console.error("Pass --ats lever|ashby, --out <result.json> and --postings <file>"); process.exit(2); }
let seed = Number(opt("seed", "1"));
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const shuffle = <T,>(xs: T[]) => xs.map((x) => [random(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ledger = new Ledger(opt("ledger") ?? null, Number(opt("cap", "0.30")));
const useModel = args.includes("--model");
if (useModel) {
  const real = getProvider();
  if (real.name !== "openai") throw new Error("OPENAI_API_KEY is not set: --model needs the real model.");
  setProvider(instrumentProvider(real, ledger));
}

type Posting = { token: string; company: string; id: string; title: string; location: string; url: string; description: string };
type LeverJob = { id: string; text: string; hostedUrl?: string; createdAt: number; country?: string; categories?: { location?: string }; descriptionPlain?: string; additionalPlain?: string; lists?: { text: string; content: string }[] };
type AshbyJob = { id: string; title: string; jobUrl: string; publishedAt: string; location?: string; isListed?: boolean; address?: { postalAddress?: { addressCountry?: string } }; descriptionPlain?: string };
const FRESH = Date.now() - 21 * 86_400_000;
const us = (country: string | undefined, place: string | undefined) => (country ? /^(us|usa|united states)$/i.test(country.trim()) : isUsPlace(place ?? null, false));

/** The fresh US postings on one public board. */
async function board(token: string): Promise<Omit<Posting, "token" | "company">[]> {
  const read = async (url: string) => { const r = await fetch(url, { signal: AbortSignal.timeout(20_000) }).catch(() => null); return r?.ok ? r.json() as Promise<unknown> : null; };
  if (ats === "lever") {
    const list = await read(`https://api.lever.co/v0/postings/${encodeURIComponent(token)}?mode=json`);
    return (Array.isArray(list) ? list as LeverJob[] : []).filter((p) => p.hostedUrl && p.createdAt > FRESH && us(p.country, p.categories?.location)).map((p) => ({
      id: p.id, title: p.text, location: p.categories?.location ?? "", url: p.hostedUrl!,
      description: [p.descriptionPlain, ...(p.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`), p.additionalPlain].filter(Boolean).join("\n\n").slice(0, 8000),
    }));
  }
  const list = await read(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(token)}`) as { jobs?: AshbyJob[] } | null;
  return (list?.jobs ?? []).filter((p) => p.isListed !== false && new Date(p.publishedAt).getTime() > FRESH && us(p.address?.postalAddress?.addressCountry, p.location))
    .map((p) => ({ id: p.id, title: p.title, location: p.location ?? "", url: p.jobUrl, description: (p.descriptionPlain ?? "").slice(0, 8000) }));
}

async function pick(want: number): Promise<{ boards: number; known: number; postings: Posting[] }> {
  const seen = new Set<string>(opt("exclude") ? (JSON.parse(readFileSync(opt("exclude")!, "utf8")) as { postings: Posting[] }).postings.map((p) => p.token.toLowerCase()) : []);
  const feed = await fetch("https://raw.githubusercontent.com/veresk06/open-ats-feed/main/actor/data/companies.json").then((r) => r.json()).then((j) => parseOpenAtsFeed(j).rows, () => []);
  const all = shuffle([...BOARD_REGISTRY, ...feed].filter((b) => b.atsType === ats && !seen.has(b.token.toLowerCase()) && seen.add(b.token.toLowerCase())));
  const postings: Posting[] = [];
  let boards = 0;
  for (const b of all) {
    if (postings.length >= want) break;
    boards++;
    const [p] = shuffle((await Promise.all([board(b.token), sleep(1100)]))[0]);
    if (p) postings.push({ token: b.token, company: b.name, ...p });
  }
  return { boards, known: all.length, postings };
}

/** What Lever's resume reader answers here: all of it wrong. */
const WRONG = { name: "Wrong Name", email: "wrong@example.com", phone: "000", position: "Wrong Company", location: { id: "0", name: "Wrong Place" }, links: [{ domain: "linkedin.com", url: "https://example.com/wrong" }, { domain: "example.com", url: "https://example.com/wrong" }], residentialLocation: { city: "Wrong Place" } };

type AshbyEntry = { field: { path: string; title: string; type: string }; fieldValue: Record<string, unknown> | null; isRequired: boolean; isHidden: boolean | null };
type AshbyForm = { id: string; sections: { title: string | null; fieldEntries: AshbyEntry[] }[] };
/** The form as Ashby would hold it, kept here: what a real save would have stored. */
class AshbyStandIn {
  forms = new Map<string, AshbyForm>();
  learn(body: { data?: { jobPosting?: { applicationForm?: AshbyForm; surveyForms?: AshbyForm[] } } }) {
    const p = body.data?.jobPosting;
    for (const f of [p?.applicationForm, ...p?.surveyForms ?? []]) if (f && !this.forms.has(f.id)) this.forms.set(f.id, f);
  }
  /** The answer to one of the page's own requests, or null when it must not go anywhere. */
  answer(op: string, v: { formRenderIdentifier?: string; path?: string; value?: unknown; fileHandle?: string; filename?: string }): unknown {
    if (op === "ApiCreateFileUploadHandle") return { data: { fileUploadHandle: { __typename: "FileUploadHandle", handle: `file:${v.filename}`, url: "https://jobs.ashbyhq.com/upload-stand-in", fields: {} } } };
    if (op !== "ApiSetFormValue" && op !== "ApiSetFormValueToFile") return null;
    const form = this.forms.get(v.formRenderIdentifier ?? "");
    const entry = form?.sections.flatMap((s) => s.fieldEntries).find((e) => e.field.path === v.path);
    if (!form || !entry) return null;
    entry.fieldValue = op === "ApiSetFormValue" ? { __typename: "JSONBox", value: v.value ?? null } : v.fileHandle ? { __typename: "File", id: "1", filename: v.fileHandle.slice(5) } : null;
    return { data: { [op === "ApiSetFormValue" ? "setFormValue" : "setFormValueToFile"]: form } };
  }
  /** Question -> what is stored. */
  stored(): Record<string, string> {
    return Object.fromEntries([...this.forms.values()].flatMap((f) => f.sections.flatMap((s) => s.fieldEntries)).filter((e) => e.fieldValue).map((e) => [e.field.title, e.fieldValue!.filename ? `file ${String(e.fieldValue!.filename)}` : JSON.stringify(e.fieldValue!.value)]));
  }
  /** Every question: its type, and * for required, ? for hidden until an answer calls for it. */
  questions(): string[] {
    return [...this.forms.values()].flatMap((f) => f.sections.flatMap((s) => s.fieldEntries)).map((e) => `${e.field.type}${e.isRequired ? "*" : ""}${e.isHidden ? "?" : ""}: ${e.field.title}`);
  }
}

/** Lets the page read and nothing else. Returns what was stopped. */
async function readOnly(page: Page, ashby: AshbyStandIn): Promise<string[]> {
  const stopped: string[] = [];
  // A page that closes while a request is being answered is not a fault of the run.
  const quietly = (fn: (route: Route) => Promise<void>) => (route: Route) => fn(route).catch(() => {});
  await page.route("**/*", quietly(async (route) => {
    const req = route.request();
    if (["GET", "HEAD", "OPTIONS"].includes(req.method())) return route.fallback();
    const u = new URL(req.url());
    if (ats === "lever" && u.pathname === "/parseResume") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(WRONG) });
    if (ats === "ashby" && u.pathname === "/upload-stand-in") return route.fulfill({ status: 204 });
    if (ats === "ashby" && u.hostname === "jobs.ashbyhq.com" && u.pathname === "/api/non-user-graphql") {
      const { operationName: op, query, variables } = req.postDataJSON() as { operationName: string; query: string; variables: Record<string, string> };
      if (/^\s*query\b/.test(query) && !/\bmutation\b/.test(query)) {
        const res = await route.fetch().catch(() => null);
        if (!res) return route.abort();
        if (op === "ApiJobPosting") ashby.learn(await res.json().catch(() => ({})));
        return route.fulfill({ response: res });
      }
      const answer = ashby.answer(op, variables);
      if (answer) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(answer) });
      stopped.push(`Ashby ${op}`);
      return route.abort();
    }
    stopped.push(`${req.method()} ${u.hostname}${u.pathname.slice(0, 60)}`);
    return route.abort();
  }));
  return stopped;
}

type Result = {
  company: string; url: string; title: string; location: string; ending: string; reason: string | null; asked: string[]; filled: string; filledReason: string | null;
  ms: Record<string, number>; costUsd: number; fields: { label: string; value: string }[]; wouldSend: Record<string, string>; events: string[]; stopped: string[];
  /** Ashby: every question of the form with its type, and the address the form was found at. */
  questions?: string[]; formUrl?: string | null;
};

/** What a person might type or pick, to go on with. It is typed into a page that cannot send it. */
const standIn = (q: { options?: string[]; type: string; text?: string }) => q.options?.length ? q.options.find((o) => /^(yes|no)\b/i.test(o)) ?? q.options.at(-1)! : q.type === "boolean" ? "Yes" : /\(numbers only\)$/.test(q.text ?? "") ? "5" : "Example answer";

/** Everything the form would send, read from the page: what the person's receipt is checked against. */
const FORM_DATA = `(() => { const f = document.querySelector("#application-form"); return f ? Object.fromEntries([...new FormData(f)].filter(([k, v]) => v && !/baseTemplate|accountId|captcha/.test(k)).map(([k, v]) => [k, typeof v === "string" ? v : "file " + v.name])) : {}; })()`;

let nextPage = 0;
/** Page openings start at least this far apart, whichever worker opens them. */
const PACE_MS = Number(opt("pace", "3")) * 1000;
/** Postings refused in a row. At three the run stops: going on would only press a site that said no. */
let refused = 0;
async function pace() { const at = Math.max(Date.now(), nextPage); nextPage = at + PACE_MS; await sleep(at - Date.now()); }

async function check(db: Db, inner: BrowserPool, stub: string, p: Posting, i: number): Promise<Result> {
  const userId = await seedMadeUpPerson(db, `person${i}`);
  const [co] = await db.insert(companies).values({ atsType: ats, atsToken: p.token, name: p.company }).returning();
  const [job] = await db.insert(jobs).values({ companyId: co!.id, atsType: ats, externalId: p.id, title: p.title, location: p.location, applyUrl: p.url, dedupeKey: `live|${p.id}`, descriptionText: p.description || p.title }).returning();
  const id = (await createApplication(db, userId, job!.id)).application!.id;
  const ms: Record<string, number> = {};
  let ashby = new AshbyStandIn(), formUrl: string | null = null;
  let stopped: string[] = [], wouldSend: Record<string, string> = {};
  const real = detectDriver(p.url)!;
  const driver: Driver = {
    ...real, detect: () => true,
    fill: async (page, ctx) => { const r = await real.fill(page, ctx); formUrl = r.formUrl; wouldSend = ats === "ashby" ? ashby.stored() : await page.evaluate(FORM_DATA).catch(() => ({})) as Record<string, string>; return r; },
    submit: async () => { throw new Error("a dry run on a real site never submits"); },
  };
  const pool: BrowserPool = { ...inner, run: async (label, fn, o) => { await pace(); return inner.run(label, async (page, h) => { ashby = new AshbyStandIn(); stopped = await readOnly(page, ashby); return fn(page, h); }, o); } };
  const tailor = async (tx: Db, a: { applicationId: string }) => {
    const { version } = await evidenceState(tx, userId);
    const [r] = await tx.insert(resumes).values({ applicationId: a.applicationId, content: {}, pdfPath: stub, evidenceVersion: version }).returning();
    await tx.update(applications).set({ resumeId: r!.id }).where(eq(applications.id, a.applicationId));
    return {};
  };
  const deps = {
    pool, drivers: [driver], companyGate: new CompanyGate(0), stillOpen: (d: Db, jobId: string) => checkStillOpen(d, jobId),
    preparer: createPreparer(db, { pool, artifactsDir: path.join(dir, "files"), inbox: { domain: "in.example.com" }, tailor: tailor as never }),
  };
  const before = ledger.totalUsd();
  type Row = typeof applications.$inferSelect;
  const read = async () => (await db.select().from(applications).where(eq(applications.id, id)))[0]!;
  const endingOf = (row: Row) => row.status === "prepared" && row.receipt?.dryRun ? "ready"
    : row.pendingQuestions.length ? "needs answers"
    : row.status === "ready_to_finish" ? "bot check or sign-in"
    : row.status === "needs_user" ? "for the person" : row.status === "failed" ? "failed" : `stuck in ${row.status}`;
  /** Prepare, approve and fill, until the application stops for something. */
  const go = async () => {
    let t = Date.now();
    let step = await driveApplication(db, id, deps);
    ms.prepare ??= Date.now() - t;
    if (step.status === "prepared") {
      await approveAndSubmit(db, id);
      t = Date.now();
      step = await driveApplication(db, id, deps);
      ms.browser ??= Date.now() - t;
      // As the worker does: a page that did not load is tried again, and a question first seen at the click is answered
      // from the person's own data.
      for (let n = 0; n < 2 && step.status === "applying"; n++) step = await driveApplication(db, id, deps);
      for (let n = 0; n < 2 && step.status === "needs_user" && (await autoAnswerPending(db, id)).resumed; n++) step = await driveApplication(db, id, deps);
    }
    return read();
  };
  const first = await go();
  const costUsd = ledger.totalUsd() - before;
  // Then with a stand-in for whatever was asked, to see whether the page takes the whole form.
  let row = first;
  const asked: string[] = [];
  for (let round = 0; round < 3 && row.pendingQuestions.length; round++) {
    asked.push(...row.pendingQuestions.map((q) => q.text));
    await saveAnswers(db, id, Object.fromEntries(row.pendingQuestions.map((q) => [q.id, standIn(q)])), { learn: false });
    await db.update(applications).set({ pendingQuestions: [] }).where(eq(applications.id, id));
    await retryApplication(db, id);
    row = await go();
  }
  const events = await db.select().from(runEvents).where(eq(runEvents.applicationId, id)).orderBy(runEvents.id);
  const receipt = (row.receipt ?? {}) as { sections?: { fields: { label: string; value: string }[] }[]; timings?: Record<string, number> };
  Object.assign(ms, receipt.timings ?? {});
  return {
    company: p.company, url: p.url, title: p.title, location: p.location, ending: endingOf(first), reason: first.error, asked, filled: endingOf(row), filledReason: row.error,
    ms, costUsd, fields: (receipt.sections ?? []).flatMap((s) => s.fields.map((f) => ({ label: f.label, value: f.value }))), wouldSend,
    events: events.map((e) => { const status = (e.data as { status?: number } | null)?.status; return `${e.step}: ${e.message}${status ? ` [HTTP ${status}]` : ""}`; }), stopped: [...new Set(stopped)],
    ...(ats === "ashby" ? { questions: ashby.questions(), formUrl } : {}),
  };
}

const picked = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Awaited<ReturnType<typeof pick>> : await pick(Number(opt("want", "40")));
writeFileSync(file, JSON.stringify(picked, null, 1));
console.error(`${picked.postings.length} postings from ${picked.boards} boards`);
const skip = Number(opt("skip", "0"));
const only = opt("only")?.split(",");
const postings = picked.postings.filter((p) => !only || only.includes(p.token)).slice(skip, skip + Number(opt("limit", "1000")));

const dir = path.join(os.tmpdir(), `${ats}-live-${process.pid}`);
const handle = await connect({ pgliteDir: path.join(dir, "db") });
const pool = createBrowserPool({ size: 3, artifactsDir: path.join(dir, "artifacts"), spareContexts: 0 });
const results: Result[] = [];
mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
/** After every posting, so a run that is stopped keeps what it learned. */
const save = () => writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), ats, boards: picked.boards, model: useModel, results }, null, 1));
try {
  await migrate(handle);
  const { resumePath } = await seedApplicant(handle.db);
  const todo = postings.map((p, i) => [p, i] as const);
  const worker = async () => {
    for (let x = todo.shift(); x; x = todo.shift()) {
      const [p, i] = x;
      const r = await check(handle.db, pool, resumePath, p, i).catch((err): Result => ({ company: p.company, url: p.url, title: p.title, location: p.location, ending: "crashed", reason: String(err).slice(0, 300), asked: [], filled: "crashed", filledReason: null, ms: {}, costUsd: 0, fields: [], wouldSend: {}, events: [], stopped: [] }));
      results.push(r);
      save();
      refused = /blocks automated|too busy/.test(r.filledReason ?? "") ? refused + 1 : 0;
      if (refused >= 3 && todo.length) { console.error(`Three postings in a row were refused: stopping with ${todo.length} left.`); todo.length = 0; }
      const kept = Object.entries(r.wouldSend).filter(([, v]) => /wrong/i.test(v)).map(([k]) => k);
      console.error(`${p.token}: ${r.ending}${r.reason ? ` (${r.reason.slice(0, 140)})` : ""}, with answers: ${r.filled}${r.filledReason ? ` (${r.filledReason.slice(0, 200)})` : ""}${kept.length ? ` | KEPT THE SITE'S GUESS: ${kept.join(", ")}` : ""}${r.asked.length ? ` | ${r.asked.map((q) => q.slice(0, 60)).join(" | ")}` : ""}`);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
} finally {
  await pool.close();
  await handle.close();
  rmSync(dir, { recursive: true, force: true }); // this run's own files
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
const count = (key: "ending" | "filled") => { const n: Record<string, number> = {}; for (const r of results) n[r[key]] = (n[r[key]] ?? 0) + 1; return Object.entries(n).map(([k, v]) => `${k} ${v}`).join(", "); };
const m = (k: string) => median(results.map((r) => r.ms[k]).filter((x): x is number => x !== undefined));
console.log(`${ats}: ${results.length} forms, first try: ${count("ending")}`);
console.log(`once every question is answered: ${count("filled")}`);
console.log(`median ms: prepare ${m("prepare")}, browser ${m("browser")}, open ${m("openMs")}, filled ${m("readyMs")}`);
console.log(`spend: $${results.reduce((a, r) => a + r.costUsd, 0).toFixed(4)} here, $${ledger.totalUsd().toFixed(4)} in the ledger`);
save();
