/**
 * The whole Greenhouse workflow on fresh real postings, stopped before sending: is the job open, the Nori address, the
 * questions, the resume, the answers, and the form filled in a browser on the live page. The product's own preparer and
 * runner do the work for a made-up person; this script only watches.
 *
 *   npx tsx scripts/eval/greenhouse-live.mts --out <result.json> [--hosted 20] [--sites 20] [--seed 1] [--postings <file>]
 *     [--model] [--tailor 6] [--ledger <file>] [--cap 0.60]
 *     [--exclude <postings.json>] [--only token,token] [--skip n] [--limit n] [--pace seconds]
 *
 * One posting per company, US, from the last 7 days, half on Greenhouse's own pages and half on the company's site.
 *
 * Nothing reaches an employer. ALLOW_REAL_SUBMIT is refused and a submit throws. The page may only read: every other
 * request it makes is stopped in the browser, and a file upload goes to a stand-in on this computer, so no resume, draft or
 * answer leaves. robots.txt is obeyed (the runner checks it on company sites), pages open at least 6 s apart, the run
 * stops after three refusals in a row, and
 * requests from Node carry the generic client name `job-form-check/1.0`.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { getProvider, setProvider } from "@norinote/ai";
import { BOARD_REGISTRY, getJson, htmlToText, unescapeHtml } from "@norinote/ingest";
import { isUsPlace } from "@norinote/shared";
import { approveAndSubmit, checkStillOpen, CompanyGate, createApplication, createBrowserPool, driveApplication, greenhouseDriver, greenhouseFormIsOffsite, retryApplication, saveAnswers, type BrowserPool, type Driver } from "@norinote/apply";
import { applications, companies, connect, eq, evidenceState, jobs, migrate, resumes, runEvents, type Db } from "@norinote/db";
import { autoAnswerPending } from "../../apps/worker/src/consumers.js";
import { createPreparer } from "../../apps/worker/src/preparer.js";
import { seedApplicant } from "./lib/applicant.js";
import { seedMadeUpPerson } from "./lib/made-up-person.js";
import { instrumentProvider, Ledger } from "./lib/spend.js";
import { startUploadSink } from "./lib/upload-sink.js";

if (process.env.ALLOW_REAL_SUBMIT) { console.error("Refusing to run: ALLOW_REAL_SUBMIT is set, and this script never submits."); process.exit(2); }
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
const out = opt("out");
if (!out) { console.error("Pass --out <result.json>"); process.exit(2); }
const WANT = { hosted: Number(opt("hosted", "20")), site: Number(opt("sites", "20")) };
const TAILOR = Number(opt("tailor", "0"));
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

type Posting = { group: "hosted" | "site"; token: string; company: string; id: string; title: string; location: string; url: string; description: string };
type Listed = { title: string; absolute_url: string; first_published?: string; location?: { name?: string }; id: number };

async function pick(): Promise<{ postings: Posting[]; boards: number; found: Record<string, number> }> {
  const postings: Posting[] = [], found = { hosted: 0, site: 0 };
  let boards = 0;
  // `--exclude <postings.json>`: companies of an earlier run, so a fresh set tests what was not used to fix anything.
  const seen = opt("exclude") ? new Set((JSON.parse(readFileSync(opt("exclude")!, "utf8")) as { postings: Posting[] }).postings.map((p) => p.token)) : new Set<string>();
  const left = shuffle(BOARD_REGISTRY.filter((b) => b.atsType === "greenhouse" && !seen.has(b.token)));
  const reader = async () => {
    for (let b = left.shift(); b && (found.hosted < WANT.hosted || found.site < WANT.site) && boards < 500; b = left.shift()) {
      boards++;
      const api = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(b.token)}/jobs`;
      const r = await getJson<{ jobs?: Listed[] }>(api).catch(() => null);
      await sleep(500);
      const j = shuffle((r?.jobs ?? []).filter((x) => new Date(x.first_published ?? 0).getTime() > Date.now() - 7 * 86_400_000 && !!x.location?.name && isUsPlace(x.location.name, false)))[0];
      if (!j) continue;
      const group = (await greenhouseFormIsOffsite(b.token, String(j.id)).catch(() => null)) === true ? "site" : "hosted";
      if (found[group] >= WANT[group]) continue;
      found[group]++;
      const d = await getJson<{ content?: string }>(`${api}/${j.id}`).catch(() => null);
      postings.push({ group, token: b.token, company: b.name, id: String(j.id), title: j.title, location: j.location!.name!, url: j.absolute_url, description: d?.content ? htmlToText(unescapeHtml(d.content)).slice(0, 8000) : j.title });
      await sleep(500);
    }
  };
  await Promise.all([reader(), reader(), reader()]);
  return { postings, boards, found };
}

/** Lets the page read and nothing else. Returns what was stopped. */
async function readOnly(page: Page): Promise<string[]> {
  const stopped: string[] = [];
  await page.route("**/*", (route) => {
    const req = route.request();
    if (["GET", "HEAD", "OPTIONS"].includes(req.method())) return route.fallback();
    const u = new URL(req.url());
    stopped.push(`${req.method()} ${u.hostname}${u.pathname.slice(0, 60)}`);
    // The resume box uploads as soon as a file is chosen: the storage address is this computer (lib/upload-sink.ts).
    if (sink.isStorage(u.hostname)) return route.continue();
    return route.abort();
  });
  return stopped;
}

type Result = {
  group: string; company: string; url: string; title: string; location: string; ending: string; reason: string | null; asked: string[]; filled: string; filledReason: string | null;
  ms: Record<string, number>; costUsd: number; tailored: boolean; fields: { label: string; value: string }[]; events: string[]; stopped: string[];
};

/** What a person might type or pick, to go on with. It is typed into a page that cannot send it. */
const MENU_STAND_INS: [RegExp, string][] = [[/\bmonth\b/i, "January"], [/\byear\b/i, "2020"], [/^degree\b/i, "Bachelor's Degree"], [/^discipline\b/i, "Computer Science"], [/^school\b/i, "Other"]];
const standIn = (q: { text: string; options?: string[]; type: string }) => MENU_STAND_INS.find(([re]) => !q.options?.length && re.test(q.text))?.[1] ?? (q.options?.length ? q.options.find((o) => /^(yes|no)\b/i.test(o)) ?? q.options.at(-1)! : q.type === "boolean" ? "Yes" : q.type === "number" ? "5" : "Example answer");

const driver: Driver = { ...greenhouseDriver, submit: async () => { throw new Error("a dry run on a real site never submits"); } };
let nextPage = 0;
/** Page openings start at least this far apart, whichever worker opens them. */
const PACE_MS = Number(opt("pace", "6")) * 1000;
/** Postings refused in a row. At three the run stops: going on would only press a site that said no. */
let refused = 0;
async function pace() { const at = Math.max(Date.now(), nextPage); nextPage = at + PACE_MS; await sleep(at - Date.now()); }

async function check(db: Db, inner: BrowserPool, stub: string, p: Posting, i: number): Promise<Result> {
  const userId = await seedMadeUpPerson(db, `person${i}`);
  const [co] = await db.insert(companies).values({ atsType: "greenhouse", atsToken: p.token, name: p.company }).returning();
  const [job] = await db.insert(jobs).values({ companyId: co!.id, atsType: "greenhouse", externalId: p.id, title: p.title, location: p.location, applyUrl: p.url, dedupeKey: `live|${p.id}`, descriptionText: p.description }).returning();
  const made = await createApplication(db, userId, job!.id);
  const id = made.application!.id;
  const tailored = i < TAILOR;
  const ms: Record<string, number> = {};
  let stopped: string[] = [];
  const pool: BrowserPool = { ...inner, run: async (label, fn, o) => { await pace(); return inner.run(label, async (page, h) => { stopped = await readOnly(page); return fn(page, h); }, o); } };
  const stubTailor = async (tx: Db, a: { applicationId: string }) => {
    const { version } = await evidenceState(tx, userId);
    const [r] = await tx.insert(resumes).values({ applicationId: a.applicationId, content: {}, pdfPath: stub, evidenceVersion: version }).returning();
    await tx.update(applications).set({ resumeId: r!.id }).where(eq(applications.id, a.applicationId));
    return {};
  };
  const deps = {
    pool, drivers: [driver], companyGate: new CompanyGate(0), stillOpen: (d: Db, jobId: string) => checkStillOpen(d, jobId),
    preparer: createPreparer(db, { pool, artifactsDir: path.join(dir, "files"), inbox: { domain: "in.example.com" }, ...(tailored ? {} : { tailor: stubTailor as never }) }),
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
      // As the worker does: a question first seen at the click is answered from the person's own data, and the run goes on.
      // A page that did not load is tried again, as the worker does (3 tries).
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
  const receipt = (row.receipt ?? {}) as { dryRun?: boolean; sections?: { fields: { label: string; value: string }[] }[]; timings?: Record<string, number> };
  Object.assign(ms, receipt.timings ?? {});
  return {
    group: p.group, company: p.company, url: p.url, title: p.title, location: p.location, ending: endingOf(first), reason: first.error, asked, filled: endingOf(row), filledReason: row.error,
    ms, costUsd, tailored, fields: (receipt.sections ?? []).flatMap((s) => s.fields.map((f) => ({ label: f.label, value: f.value }))),
    events: events.map((e) => { const status = (e.data as { status?: number } | null)?.status; return `${e.step}: ${e.message}${status ? ` [HTTP ${status}]` : ""}`; }), stopped: [...new Set(stopped)],
  };
}

const file = opt("postings");
const picked = file && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Awaited<ReturnType<typeof pick>> : await pick();
if (file) writeFileSync(file, JSON.stringify(picked, null, 1));
console.error(`${picked.postings.length} postings from ${picked.boards} boards`);
const skip = Number(opt("skip", "0"));
const only = opt("only")?.split(",");
const postings = picked.postings.filter((p) => !only || only.includes(p.token)).slice(skip, skip + Number(opt("limit", "1000")));

const dir = path.join(os.tmpdir(), `greenhouse-live-${process.pid}`);
const handle = await connect({ pgliteDir: path.join(dir, "db") });
const sink = await startUploadSink();
const pool = createBrowserPool({ size: 3, artifactsDir: path.join(dir, "artifacts"), spareContexts: 0, launch: () => chromium.launch({ args: sink.args }) });
const results: Result[] = [];
mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
/** After every posting, so a run that is stopped keeps what it learned. */
const save = () => writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), picked: { boards: picked.boards, found: picked.found }, model: useModel, results }, null, 1));
try {
  await migrate(handle);
  await pool.run("check-sink", (page) => sink.check(page));
  const { resumePath } = await seedApplicant(handle.db);
  const todo = postings.map((p, i) => [p, i] as const);
  const worker = async () => {
    for (let x = todo.shift(); x; x = todo.shift()) {
      const [p, i] = x;
      const r = await check(handle.db, pool, resumePath, p, i).catch((err): Result => ({ group: p.group, company: p.company, url: p.url, title: p.title, location: p.location, ending: "crashed", reason: String(err).slice(0, 300), asked: [], filled: "crashed", filledReason: null, ms: {}, costUsd: 0, tailored: false, fields: [], events: [], stopped: [] }));
      results.push(r);
      save();
      refused = /refused to open|too busy/.test(r.filledReason ?? "") ? refused + 1 : 0;
      if (refused) nextPage = Math.max(nextPage, Date.now()) + 60_000; // the site said no: leave it alone for a minute
      if (refused >= 3 && todo.length) { console.error(`Three postings in a row were refused: stopping with ${todo.length} left.`); todo.length = 0; }
      console.error(`${p.group} ${p.token}: ${r.ending}${r.reason ? ` (${r.reason.slice(0, 140)})` : ""}, with answers: ${r.filled}${r.filledReason ? ` (${r.filledReason.slice(0, 140)})` : ""}${r.asked.length ? ` | ${r.asked.map((q) => q.slice(0, 60)).join(" | ")}` : ""}`);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
} finally {
  await pool.close();
  await sink.close();
  await handle.close();
  rmSync(dir, { recursive: true, force: true }); // this run's own files
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
for (const g of ["hosted", "site"]) {
  const rs = results.filter((r) => r.group === g);
  if (!rs.length) continue;
  const n: Record<string, number> = {};
  for (const r of rs) n[r.ending] = (n[r.ending] ?? 0) + 1;
  const m = (k: string) => median(rs.map((r) => r.ms[k]).filter((x): x is number => x !== undefined));
  const f: Record<string, number> = {};
  for (const r of rs) f[r.filled] = (f[r.filled] ?? 0) + 1;
  console.log(`${g}: once every question is answered: ${Object.entries(f).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  console.log(`${g}: ${rs.length} forms, ${Object.entries(n).map(([k, v]) => `${k} ${v}`).join(", ")} | median ms: prepare ${m("prepare")}, browser ${m("browser")}, open ${m("openMs")}, filled ${m("readyMs")}`);
}
console.log(`spend: $${results.reduce((a, r) => a + r.costUsd, 0).toFixed(4)} here, $${ledger.totalUsd().toFixed(4)} in the ledger`);
save();
