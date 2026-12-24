/**
 * How good are the resumes Nori makes? Made-up people and postings (resume-quality-people.mts) go through the code
 * production runs: the resume is read (rules, then the model), each posting is understood, the pair is scored, and
 * `tailorResume` makes the PDF with the worker's own render loop and model budget. Then, for every resume, this checks the
 * PDF's own text against the resume the person uploaded.
 *
 *   npx tsx scripts/eval/resume-quality.mts --out <dir outside the repo> [--label before] [--only nurse,thin]
 *                                           [--ai on|down] [--cap 0.4] [--json scripts/eval/results/x.json]
 *
 * Model replies are cached by request in <out>/cache, so a second run only pays for what changed. Spend is capped by a
 * ledger in <out>. No application is made or sent. Needs OPENAI_API_KEY (except with --ai down) and Playwright's Chromium.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Page } from "playwright";
import OpenAI from "openai";
import { AiUnavailableError, embed, resetAiAvailability, setProvider, type AiProvider, type ChatRequest } from "@norinote/ai";
import { careerPoints, companies, connect, eq, jobEmbeddings, jobSpecs, jobs, migrate, profiles, shortlist, users, type Db } from "@norinote/db";
import { embedCareerPoints, extractResumeText, parseContact, profileEmbedding, readResume, replaceResumePoints } from "@norinote/graph";
import { buildRequirements, loadMatchProfile, matchTargetOf, placeFactor, requirementTexts, scoreFit, understandJob, type StoredJobSpec } from "@norinote/match";
import { closeSharedBrowser, tailorResume, type TailorResult } from "@norinote/tailor";
import { createOpenAiProvider } from "../../packages/ai/src/openai.js";
import { renderLoopDeps } from "../../apps/worker/src/render-score.js";
import { loadConfig } from "../../apps/worker/src/config.js";
import { mentionsSkill, numbersIn, findTerms, tokensOf, wordCount } from "../../packages/tailor/src/text.js";
import { sectionOf } from "../../packages/graph/src/text.js";
import { BudgetStopError, Ledger, instrumentProvider } from "./lib/spend.js";
import { PEOPLE, type Person, type Posting } from "./resume-quality-people.mjs";

const args = process.argv.slice(2);
const opt = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const out = path.resolve(opt("out") ?? "");
if (!opt("out")) throw new Error("--out is required (a folder outside the repo)");
const label = opt("label") ?? "run", only = opt("only")?.split(","), ai = opt("ai") ?? "on";
const runDir = path.join(out, label), cacheDir = path.join(out, "cache");
mkdirSync(runDir, { recursive: true }); mkdirSync(cacheDir, { recursive: true });
process.env.AI_DAILY_TOKEN_BUDGET = "0";
const NOW = new Date("2026-12-23T12:00:00Z");

// ---- the model: real, cached by request, under a cap; or down -----------------------------------------------------------

const ledger = new Ledger(path.join(out, "spend.json"), Number(opt("cap") ?? 0.4));
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
let waitedMs = 0;
/** Production gives one request 60 seconds. A slower reply is one the product never gets, so it counts as no reply here. */
const PRODUCTION_TIMEOUT_MS = 60_000;
function slow<T>(ms: number, res: T): T {
  if (ms > PRODUCTION_TIMEOUT_MS) { console.log(`  a reply took ${(ms / 1000).toFixed(0)}s; production gives up after 60s`); throw new AiUnavailableError("network"); }
  return res;
}
function cached(real: AiProvider): AiProvider {
  const through = async <T extends object>(kind: string, req: unknown, call: () => Promise<T>): Promise<T> => {
    // Row ids are new on every run: the key and the stored reply name them by their order in the request.
    const asked = JSON.stringify(req), ids = [...new Set(asked.match(UUID) ?? [])];
    const plain = (s: string) => s.replace(UUID, (id) => (ids.includes(id) ? `<id${ids.indexOf(id)}>` : id));
    const file = path.join(cacheDir, `${kind}-${createHash("sha256").update(plain(asked)).digest("hex").slice(0, 32)}.json`);
    if (existsSync(file)) { const hit = JSON.parse(readFileSync(file, "utf8").replace(/<id(\d+)>/g, (_, n: string) => ids[Number(n)]!)) as { ms: number; once?: boolean; res: T }; waitedMs += hit.ms; return slow(hit.once ? hit.ms : 0, hit.res); }
    // A dropped connection on a busy computer is not what this measures, so one more try, timed on its own.
    let t = performance.now();
    const res = await call().catch((e) => { if (e instanceof BudgetStopError) throw e; t = performance.now(); return call(); });
    const ms = performance.now() - t;
    waitedMs += ms;
    writeFileSync(file, plain(JSON.stringify({ ms, once: true, res })));
    return slow(ms, res);
  };
  return { name: real.name, chat: (r: ChatRequest) => through("chat", r, () => real.chat(r)), embed: (r) => through("embed", r, () => real.embed(r)) };
}
const down: AiProvider = { name: "down", chat: () => Promise.reject(new AiUnavailableError("network")), embed: () => Promise.reject(new AiUnavailableError("network")) };
const key = process.env.OPENAI_API_KEY ?? "";
if (ai !== "down" && !key) throw new Error("OPENAI_API_KEY is not set");
const live = ai === "down" ? down : cached(instrumentProvider(createOpenAiProvider(key, new OpenAI({ apiKey: key || "none", maxRetries: 0, timeout: 170_000 })), ledger));
setProvider(live);

// ---- the PDF as a person and a parser see it ---------------------------------------------------------------------------

const browser = await chromium.launch({ headless: true });
/** Saves a picture of the PDF and returns how far down the first page the text reaches, 0 to 1. */
async function screenshot(pdf: Buffer, file: string): Promise<number> {
  const page: Page = await browser.newPage({ viewport: { width: 1100, height: 1440 } });
  try {
    const lib = readFileSync(path.resolve("node_modules/unpdf/dist/pdfjs.mjs"), "utf8");
    await page.route("https://pdf.invalid/**", (r) => r.fulfill(r.request().url().endsWith(".mjs") ? { contentType: "text/javascript", body: lib } : { contentType: "text/html", body: "<body style='margin:0'></body>" }));
    await page.goto("https://pdf.invalid/index.html");
    await page.evaluate(async (b64) => {
      const url = "https://pdf.invalid/pdf.mjs";
      const m = await import(url);
      const doc = await m.getDocument({ data: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), useSystemFonts: false }).promise;
      for (let i = 1; i <= doc.numPages; i++) {
        const p = await doc.getPage(i), vp = p.getViewport({ scale: 1.7 });
        const c = document.createElement("canvas");
        c.width = vp.width; c.height = vp.height; c.style.display = "block";
        document.body.append(c);
        await p.render({ canvasContext: c.getContext("2d"), canvas: c, viewport: vp }).promise;
      }
    }, pdf.toString("base64"));
    await page.screenshot({ path: file, fullPage: true });
    return await page.evaluate(() => {
      const c = document.querySelector("canvas")!, d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      for (let y = c.height - 1; y >= 0; y--) for (let x = 0; x < c.width; x += 2) if (d[(y * c.width + x) * 4]! < 128) return Math.round((y / c.height) * 100) / 100;
      return 0;
    });
  } finally { await page.close(); }
}

// ---- checks, all against the uploaded resume, not against Nori's own records ----------------------------------------------

const flat = (s: string) => s.normalize("NFKC").replace(/[‐-―]/g, "-").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();

/**
 * Ordinary words the resume says that the uploaded one does not, by their first five letters. Not proof of an invention
 * ("Created" for "Built" is fine), so every one is listed to be read by eye.
 */
const PLAIN = new Set(("about across after also among and are been before being between both during each every from have into more most other over per same than that " +
  "their them then these they this those through under used using when where which while with within without years experience targeting roles skilled include including skills").split(" "));
function newWords(printed: string, resume: string, jobTitle: string): string[] {
  const src = `${resume} ${jobTitle}`.toLowerCase();
  return [...new Set((printed.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((w) => !PLAIN.has(w) && !src.includes(w.slice(0, Math.max(4, Math.min(5, w.length))))))];
}

/** The skills the person lists under their own Skills heading. */
function listed(resume: string): string[] {
  let on = false;
  const lines: string[] = [];
  for (const l of resume.split("\n")) { const s = sectionOf(l); if (s) on = s === "skills"; else if (on && l.trim()) lines.push(l); }
  return lines.flatMap((l) => l.replace(/^[^:]{1,35}:\s*/, "").split(/\s*[,;|()]\s*/)).map((x) => x.trim()).filter(Boolean);
}

/** Numbers, known terms and capitalised names in the PDF's text that the uploaded resume does not have. */
function inventions(text: string, resume: string, allowed: string): string[] {
  const src = `${resume}\n${allowed}`;
  const nums = new Set(numbersIn(src)), toks = new Set(tokensOf(src));
  const bad = [...new Set(numbersIn(text))].filter((n) => !nums.has(n)).map((n) => `number ${n}`);
  for (const t of findTerms(text)) if (!mentionsSkill(src, t.as) && !mentionsSkill(src, t.key)) bad.push(`term ${t.as}`);
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}+#.&'-]*/gu)) {
    const w = m[0].replace(/[.'&-]+$/, "").toLowerCase();
    const before = text.slice(0, m.index).trimEnd();
    if (before === "" || /[.!?:|•]$/.test(before) || toks.has(w) || toks.has(w.replace(/s$/, "")) || src.toLowerCase().includes(w)) continue;
    bad.push(`name ${m[0]}`);
  }
  return [...new Set(bad)];
}

type Row = {
  person: string; posting: string; ms: number; aiMs: number; costUsd: number; pages: number; density: number;
  inventions: string[]; newWords: string[]; lostSkills: string[]; falseGaps: string[]; repeatedJobs: number; bulletsShown: number; bulletsHad: number; bottom: number;
  lackedShown: string[]; toldMissing: string[]; notTold: string[];
  order: boolean; missingText: string[]; jobsShown: number; jobsHad: number; droppedLines: number;
  coverage: Record<string, number | null>; summary: string; summarySource: string; summaryFailures: string[];
  offered: number; rewritten: number; reverted: number; blocked: string[]; provenance: string[]; ats: string[]; error: string | null;
  changes: TailorResult["changes"]; text: string; gaps: TailorResult["report"]["gaps"]; fit: number;
};

const db0 = await connect();
await migrate(db0);
const db: Db = db0.db;
const config = loadConfig({});
const rows: Row[] = [];

async function addPerson(p: Person): Promise<string> {
  const [u] = await db.insert(users).values({ email: `${p.id}@example.com`, passwordHash: "x" }).returning();
  const c = parseContact(p.resume);
  const contact = Object.fromEntries(Object.entries({ name: c.fullName, email: c.email, phone: c.phone, linkedin: c.linkedin, github: c.github, website: c.website }).filter((e): e is [string, string] => !!e[1]));
  await db.insert(profiles).values({ userId: u!.id, contact, location: c.location ?? null, resumeText: p.resume });
  const first = await readResume(db, u!.id, p.resume, { localFirst: true });
  await replaceResumePoints(db, u!.id, first.drafts, {});
  if (ai !== "down") {
    const full = await readResume(db, u!.id, p.resume, { refine: true });
    if (!full.aiUnavailable && full.source !== "heuristic") await replaceResumePoints(db, u!.id, full.drafts, { refine: true });
    resetAiAvailability();
    await embedCareerPoints(db, u!.id);
  }
  return u!.id;
}

async function addPosting(userId: string, p: Person, j: Posting): Promise<{ jobId: string; fit: number }> {
  const key = `${p.id}-${j.id}`;
  const [co] = await db.insert(companies).values({ atsType: "greenhouse", atsToken: key, name: j.company }).returning();
  const [job] = await db.insert(jobs).values({ companyId: co!.id, atsType: "greenhouse", externalId: key, title: j.title, location: j.location, descriptionText: j.text, applyUrl: `https://example.com/${key}`, dedupeKey: key }).returning();
  await understandJob(db, job!.id);
  const [s] = await db.select().from(jobSpecs).where(eq(jobSpecs.jobId, job!.id));
  const spec = s!.spec as StoredJobSpec;
  const profile = await loadMatchProfile(db, userId, NOW);
  const texts = ai === "down" ? [] : requirementTexts(buildRequirements(spec));
  const vecs = texts.length ? await embed(texts) : [];
  const [jv] = await db.select().from(jobEmbeddings).where(eq(jobEmbeddings.jobId, job!.id));
  const pv = await profileEmbedding(db, userId, NOW);
  const cos = (a: number[], b: number[]) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i]! * b[i]!; x += a[i]! ** 2; y += b[i]! ** 2; } return d / Math.sqrt(x * y); };
  const fit = scoreFit({
    spec, points: profile.points, vectors: new Map(texts.map((t, i) => [t, vecs[i]!])), similarity: pv && jv ? cos(pv, jv.embedding) : null,
    experienceYears: profile.experienceYears, jobTitle: j.title, target: matchTargetOf({ lanes: [], points: profile.points }, NOW),
    quality: { heuristic: s!.model === "heuristic", descriptionChars: j.text.length }, placeFactor: placeFactor(j.location, null), resumeText: p.resume, now: NOW,
  });
  await db.insert(shortlist).values({ userId, jobId: job!.id, fit: fit.fit, fitMap: fit.fitMap, reasons: [] });
  return { jobId: job!.id, fit: fit.calibrated };
}

try {
  for (const p of PEOPLE.filter((x) => !only || only.includes(x.id))) {
    ledger.phase = "read";
    const userId = await addPerson(p);
    const points = await db.select().from(careerPoints).where(eq(careerPoints.userId, userId));
    writeFileSync(path.join(runDir, `${p.id}.facts.json`), JSON.stringify(points.map(({ kind, title, org, startDate, endDate, text, skills }) => ({ kind, title, org, startDate, endDate, text, skills })), null, 1));
    for (const j of p.postings) {
      ledger.phase = "match";
      const { jobId, fit } = await addPosting(userId, p, j);
      ledger.phase = "tailor";
      const loop = renderLoopDeps(db, config, () => NOW);
      const scorer = await loop.scorerFor!(userId, jobId);
      waitedMs = 0;
      const t = performance.now();
      let r: TailorResult;
      try {
        r = await tailorResume(db, {
          userId, jobId, now: NOW, artifactsDir: path.join(runDir, "artifacts"), fileStore: null,
          ...(scorer ? { scorer, renderLoop: { target: loop.target, maxRounds: loop.maxRounds } } : {}), maxModelCalls: loop.maxModelCalls,
        });
      } catch (e) { console.error(`${p.id}/${j.id} FAILED`, e); continue; }
      const own = performance.now() - t;
      const pdf = readFileSync(r.pdfPath);
      const name = `${p.id}.${j.id}`;
      copyFileSync(r.pdfPath, path.join(runDir, `${name}.pdf`));
      const bottom = await screenshot(pdf, path.join(runDir, `${name}.png`));
      const { text } = await extractResumeText({ name: "r.pdf", mime: "application/pdf", bytes: new Uint8Array(pdf) });
      writeFileSync(path.join(runDir, `${name}.txt`), text);
      const seen = flat(text);
      // Every line the resume should print, in order; a line the PDF's text does not have, or has out of order, is a fault.
      const c = r.content;
      const lines = [c.name, c.summary ?? "", ...c.skills.flatMap((g) => g.items.slice(0, 1)), ...c.experience.flatMap((e) => [e.company, e.title, ...e.bullets.map((b) => b.text)]), ...c.education.flatMap((e) => [e.school]), ...c.projects.flatMap((x) => [x.name, ...x.bullets.map((b) => b.text)]), ...(c.certifications ?? [])].filter(Boolean).map(flat);
      const squash = (s: string) => s.replace(/[\s-]/g, "");
      const hay = squash(seen);
      let at = 0, order = true;
      const missingText: string[] = [];
      for (const l of lines) { const k = squash(l); if (!hay.includes(k)) { missingText.push(l); continue; } const i = hay.indexOf(k, at); if (i < 0) order = false; else at = i; }
      const told = r.report.gaps.map((g) => [g.requirement, ...g.lacking].join(" ")).join("\n").toLowerCase();
      const has = (s: string, w: string) => (w.length <= 2 ? new RegExp(`\\b${w}\\b`).test(s) : s.toLowerCase().includes(w.toLowerCase()));
      const bullets = [...c.experience, ...c.projects].flatMap((e) => e.bullets.map((b) => b.text));
      const years = (r.content.summary?.match(/\d+(?= years)/g) ?? []).join(" ");
      const calls = r.report.calls;
      rows.push({
        person: p.id, posting: j.id, fit, ms: own, aiMs: waitedMs, costUsd: calls.reduce((n, x) => n + x.costMicros, 0) / 1e6, pages: r.pages, density: wordCount(text),
        inventions: inventions(text, p.resume, `${j.title} ${years} Summary Skills Core Additional Experience Education Projects Certifications Present Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec LinkedIn GitHub Portfolio`),
        lackedShown: j.lacks.filter((w) => has(seen, w)), toldMissing: j.lacks.filter((w) => has(told, w) || (w.length <= 2 && new RegExp(`\\b${w.toLowerCase()}\\b`).test(told))),
        notTold: j.lacks.filter((w) => !has(told, w) && !(w.length <= 2 && new RegExp(`\\b${w.toLowerCase()}\\b`).test(told))),
        order, missingText, jobsShown: c.experience.length, jobsHad: p.jobs,
        newWords: newWords([c.summary ?? "", ...bullets].join("\n"), p.resume, j.title), lostSkills: listed(p.resume).filter((s) => !mentionsSkill(seen, s)),
        falseGaps: r.report.gaps.flatMap((g) => g.lacking.length ? g.lacking.filter((x) => mentionsSkill(p.resume, x)) : []),
        repeatedJobs: Math.max(0, c.experience.length - new Set(c.experience.map((e) => `${e.start}|${e.end}`)).size), bulletsShown: bullets.length, bulletsHad: p.resume.split("\n").filter((l) => /^\s*[-•]/.test(l)).length, bottom,
        droppedLines: r.changes.filter((x) => x.kind === "trim").length,
        coverage: { before: r.report.coverage.before.pct, after: r.report.coverage.after.pct, phraseBefore: r.report.coverage.phraseBefore.pct, phraseAfter: r.report.coverage.phraseAfter.pct },
        summary: c.summary ?? "", summarySource: r.report.summary.source, summaryFailures: r.report.summary.failures.map((f) => f.detail),
        offered: r.report.bullets.length, rewritten: r.report.bullets.filter((b) => b.rewritten).length, reverted: r.report.bullets.filter((b) => b.reverted).length,
        blocked: r.changes.filter((x) => x.reason.startsWith("Blocked")).map((x) => `${x.before} => ${x.after} (${x.reason})`),
        provenance: r.report.provenance.issues.map((i) => i.detail), ats: r.atsChecks.checks.filter((x) => !x.pass).map((x) => `${x.id}: ${x.detail ?? ""}`), error: r.modelError,
        changes: r.changes, text, gaps: r.report.gaps,
      });
      const row = rows.at(-1)!;
      console.log(`${name.padEnd(28)} pages ${row.pages} jobs ${row.jobsShown}/${row.jobsHad} lines ${row.bulletsShown}/${row.bulletsHad} full ${Math.round(row.bottom * 100)}% cover ${row.coverage.before}->${row.coverage.after} rewritten ${row.rewritten}/${row.offered} (${row.reverted} back) summary ${row.summarySource} invent [${row.inventions}] new words [${row.newWords}] lost skills [${row.lostSkills}] false gaps [${row.falseGaps}] lacked shown [${row.lackedShown}] not told [${row.notTold}] blocked ${row.blocked.length} $${row.costUsd.toFixed(4)} ai ${(row.aiMs / 1000).toFixed(1)}s ${row.error ?? ""}`);
    }
  }
} finally {
  writeFileSync(path.resolve(opt("json") ?? path.join(runDir, "rows.json")), JSON.stringify(rows, null, 1));
  console.log(`Spent so far $${ledger.totalUsd().toFixed(4)} of $${ledger.capUsd}`);
  await closeSharedBrowser();
  await browser.close();
  await db0.close();
}
