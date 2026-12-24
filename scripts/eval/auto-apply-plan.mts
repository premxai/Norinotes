/**
 * How many real forms Nori can complete with nothing asked, per job system. Reads the forms saved by
 * scripts/eval/auto-apply-collect.mts and answers them with the product's own planner for a made-up person whose Settings
 * are filled in. Offline apart from the model calls (--model), so the same forms give the before and the after.
 *
 *   npx tsx scripts/eval/auto-apply-plan.mts --forms <forms.json> [--model] [--sparse | --old-settings] [--cap 0.30] [--out <result.json>] [--list]
 *
 * "first" answers every form on its own, as for a person's first application. "in a row" goes through the forms one after
 * another and gives a stand-in answer to whatever Nori asks, saved the way the app saves it, so it shows what is asked
 * again. --sparse is a person who only did the short sign-up (contact details, nothing else); --old-settings is the full person without the settings added on 23 Dec 2026 (street address, ZIP, office work, every employer listed). A form counts as ready only when it could be read, sits behind no wall and has no required question left; whether
 * its fields then take the values on the live page is not part of this number, so it is a ceiling for sending.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getProvider, setProvider } from "@norinote/ai";
import { planForm, rememberAnswers, type FormPlan } from "@norinote/answers";
import { manualUploadReason, type FormSchema } from "@norinote/apply";
import { careerPoints, companies, connect, eq, jobs, jobSpecs, migrate, profiles, users, type Db } from "@norinote/db";
import { Ledger, instrumentProvider } from "./lib/spend.js";

const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const formsFile = opt("forms");
if (!formsFile) { console.error("Pass --forms <forms.json>"); process.exit(2); }
const useModel = args.includes("--model");
const sparse = args.includes("--sparse");
const oldSettings = args.includes("--old-settings");
process.env.AI_DAILY_TOKEN_BUDGET = "0"; // the ledger is the budget
const ledger = new Ledger(opt("ledger") ?? null, Number(opt("cap", "0.30")));
if (useModel) {
  const real = getProvider();
  if (real.name !== "openai") throw new Error("OPENAI_API_KEY is not set: --model needs the real model.");
  setProvider(instrumentProvider(real, ledger));
}

type Read = { system: string; company: string; posting: { title: string; location: string; url: string; description?: string }; readMs: number; wall: string | null; offsite?: boolean; error?: string; schema: FormSchema | null };
const { reads } = JSON.parse(readFileSync(formsFile, "utf8")) as { reads: Read[] };

const POINTS = [
  { kind: "role", title: "Senior Software Engineer", org: "Example Analytics", startDate: "2022-03", endDate: null, skills: ["TypeScript", "Go", "PostgreSQL", "Kubernetes", "AWS"], text: "Led the rebuild of the event ingestion pipeline in Go on AWS, cutting p95 latency from 900 ms to 120 ms for 40 enterprise customers; mentored 3 engineers." },
  { kind: "role", title: "Software Engineer", org: "Sample Labs", startDate: "2019-07", endDate: "2022-02", skills: ["Python", "React", "PostgreSQL", "Docker"], text: "Built the customer-facing reporting dashboard in React and Python used by 12000 weekly users; owned the billing export service." },
  { kind: "achievement", title: "Reduced cloud spend", org: "Example Analytics", startDate: "2023", endDate: null, skills: ["AWS"], text: "Cut the AWS bill by 28% by moving batch jobs to spot instances and right-sizing databases." },
  { kind: "education", title: "B.S. Computer Science", org: "State University", startDate: "2015", endDate: "2019-05", skills: [], text: "B.S. in Computer Science." },
] as const;

/** A made-up person who filled in everything Settings asks for today. */
async function seedPerson(db: Db, tag: string): Promise<string> {
  const [user] = await db.insert(users).values({ email: `${tag}@example.com`, passwordHash: "x" }).returning();
  const userId = user!.id;
  await db.insert(profiles).values({
    userId, location: "Austin, Texas, United States",
    contact: { name: "Test Applicant", email: `${tag}@example.com`, phone: "+1 415 555 0134", linkedin: "https://www.linkedin.com/in/example", github: "https://github.com/example", website: "https://example.com", city: "Austin", state: "Texas", country: "United States", ...(oldSettings ? {} : { address1: "100 Example Street", zip: "78701" }) },
    workAuth: { US: { authorized: true, needsSponsorship: false, status: "citizen", citizen: true } },
    salaryExpectation: { amount: 165000, currency: "USD", period: "year" },
    startDate: "2027-02-01", eeo: {},
    preferences: {
      willingToRelocate: true, ...(oldSettings ? {} : { worksOnSite: true, listsAllEmployers: true }), heardAbout: "LinkedIn", over18: true, noticePeriodWeeks: 2, yearsExperience: 7, pronouns: "they/them",
      attestations: { privacy: true, demographic_data: true, retention: true, accuracy: true, background_check: true, ai_policy: true, recording: true, arbitration: true, contact: true, terms: true },
    },
  });
  if (sparse) await db.update(profiles).set({ workAuth: {}, salaryExpectation: {}, startDate: null, preferences: {} }).where(eq(profiles.userId, userId));
  await db.insert(careerPoints).values(POINTS.map((p) => ({ ...p, userId, skills: [...p.skills] })));
  return userId;
}

let n = 0;
async function addJob(db: Db, r: Read): Promise<string> {
  n++;
  const [co] = await db.insert(companies).values({ atsType: r.system as "greenhouse", atsToken: `c${n}`, name: r.company.split("|")[0]! }).returning();
  const [job] = await db.insert(jobs).values({ companyId: co!.id, atsType: r.system as "greenhouse", externalId: `e${n}`, title: r.posting.title, location: r.posting.location, applyUrl: r.posting.url, dedupeKey: `d${n}`, descriptionText: r.posting.description ?? `${r.posting.title} at ${r.company}.` }).returning();
  await db.insert(jobSpecs).values({ jobId: job!.id, version: 1, model: "eval", spec: { mustHaves: [], niceToHaves: [], skills: [], seniority: "mid", roleFamily: "", yearsMin: null, location: { remote: "unknown", countries: ["US"], cities: [] }, citizenshipRequired: false, clearanceRequired: false, sponsorship: "unknown", responsibilities: [] } as never });
  return job!.id;
}

const plan = (db: Db, userId: string, jobId: string, schema: FormSchema) => planForm(db, { userId, jobId, noModel: !useModel, fields: schema.fields });

/** What a person might type or pick. Only its reuse matters here, never its truth. */
const standIn = (q: { options: string[]; type: string }) => q.options.length ? q.options.find((o) => /^(yes|no)\b/i.test(o)) ?? q.options.at(-1)! : q.type === "boolean" ? "Yes" : "Example answer";

type Result = { system: string; company: string; url: string; stop: string | null; asked: string[]; askedInARow: string[]; planMs: number; costUsd: number; answers: { label: string; slot: string; source?: string; value: string }[] };
const dir = path.join(os.tmpdir(), `auto-apply-plan-${process.pid}`);
const handle = await connect({ pgliteDir: dir });
const results: Result[] = [];
try {
  await migrate(handle);
  const db = handle.db;
  const jobIds = new Map<Read, string>();
  for (const r of reads) {
    results.push({ system: r.system, company: r.company, url: r.posting.url, stop: null, asked: [], askedInARow: [], planMs: 0, costUsd: 0, answers: [] });
    if (r.schema) jobIds.set(r, await addJob(db, r));
  }
  /** Each form on its own: a new person every time, so nothing carries over. */
  const alone = async (i: number) => {
    const r = reads[i]!, out = results[i]!;
    if (r.schema) {
      const userId = await seedPerson(db, `first${i}`);
      const t = Date.now();
      const first: FormPlan = await plan(db, userId, jobIds.get(r)!, r.schema);
      out.planMs = Date.now() - t;
      out.costUsd = first.usage.costMicros / 1e6;
      out.asked = first.pending.map((p) => p.text);
      out.answers = first.entries.filter((e) => e.status === "ready").map((e) => ({ label: e.label, slot: e.slot, source: e.source, value: e.value ?? "" }));
    }
    out.stop = r.wall ? (r.wall === "sign-in" ? "sign-in" : "bot check")
      : r.system === "workday" ? "sign-in" // always, after "Apply manually"
      : r.offsite ? "form on the company's own site (read at the click)"
      : !r.schema ? "could not be read"
      : manualUploadReason(r.schema.fields) ? "needs a file" : out.asked.length ? "questions" : null;
  };
  /** One person through every form in order, answering what is asked. */
  const inARow = async () => {
    const steady = await seedPerson(db, "steady");
    for (const [i, r] of reads.entries()) {
      if (!r.schema) continue;
      const again = await plan(db, steady, jobIds.get(r)!, r.schema);
      results[i]!.askedInARow = again.pending.map((p) => p.text);
      await rememberAnswers(db, steady, jobIds.get(r)!, again.pending, Object.fromEntries(again.pending.map((p) => [p.id, standIn(p)])));
    }
  };
  const next = reads.map((_, i) => i);
  const worker = async () => { for (let i = next.shift(); i !== undefined; i = next.shift()) await alone(i); };
  await Promise.all([inARow(), ...Array.from({ length: 5 }, worker)]);
} finally {
  await handle.close();
  rmSync(dir, { recursive: true, force: true }); // this run's own database
}

const systems = [...new Set(results.map((r) => r.system))];
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
console.log("system      forms  ready  ready in a row  stops");
for (const s of systems) {
  const rs = results.filter((r) => r.system === s);
  const stops: Record<string, number> = {};
  for (const r of rs) if (r.stop) stops[r.stop] = (stops[r.stop] ?? 0) + 1;
  const rowReady = rs.filter((r) => (r.stop === null || r.stop === "questions") && !r.askedInARow.length).length;
  console.log(`${s.padEnd(11)} ${String(rs.length).padStart(5)}  ${String(rs.filter((r) => !r.stop).length).padStart(5)}  ${String(rowReady).padStart(14)}  ${Object.entries(stops).map(([k, v]) => `${k} ${v}`).join(", ")}  | plan median ${median(rs.map((r) => r.planMs))} ms, $${(rs.reduce((a, r) => a + r.costUsd, 0) / rs.length).toFixed(4)} a form`);
}
const tally = (key: "asked" | "askedInARow") => {
  const c = new Map<string, number>();
  for (const r of results) for (const q of r[key]) c.set(q.slice(0, 110), (c.get(q.slice(0, 110)) ?? 0) + 1);
  return [...c].sort((a, b) => b[1] - a[1]);
};
console.log(`\nasked: ${results.reduce((a, r) => a + r.asked.length, 0)} questions; in a row: ${results.reduce((a, r) => a + r.askedInARow.length, 0)}; spend $${ledger.totalUsd().toFixed(4)}`);
if (args.includes("--list")) {
  for (const [q, c] of tally("asked")) console.log(`  ask ${c}x ${q}`);
  for (const r of results) for (const a of r.answers) console.log(`  ${r.system}/${r.company.slice(0, 14)} [${a.slot}/${a.source}] ${a.label.slice(0, 130)} => ${a.value.slice(0, 120)}`);
}
const outFile = opt("out");
if (outFile) { mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true }); writeFileSync(outFile, JSON.stringify({ forms: path.basename(formsFile), model: useModel, results }, null, 1)); }
