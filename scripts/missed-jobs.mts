/**
 * The missed-jobs check on demand: how many recent US jobs of Stapply's public file Nori has, and why it lacks the rest.
 * Reads the database in DATABASE_URL and changes nothing, unless --save stores the report for /ops. Never migrates.
 *
 *   npx tsx scripts/missed-jobs.mts [--per 200] [--save] [--json]
 *
 * ENGINE_ATS must be the worker's, or systems Nori does not collect count as ones it does. See docs/job-collection.md.
 */
import { connect, databaseUrl, loadDotEnv } from "@norinote/db";
import { checkMissedJobs, MISSED_REASONS, saveMissedJobsCheck, type MissedReason } from "@norinote/ingest";

loadDotEnv();
const args = process.argv.slice(2);
const at = args.indexOf("--per");
const perSystem = at < 0 ? 200 : Number(args[at + 1]);
if (!Number.isInteger(perSystem) || perSystem < 1 || perSystem > 2000) throw new Error("--per needs a number from 1 to 2000");
const url = databaseUrl(process.env);
if (!url) throw new Error("DATABASE_URL is not set");
const engineAts = (process.env.ENGINE_ATS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

const handle = await connect({ url });
let peak = 0;
const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 200);
try {
  const now = new Date();
  const s = await checkMissedJobs(handle.db, { now, engineAts, perSystem });
  if (args.includes("--save")) await saveMissedJobsCheck(handle.db, now, { summary: s });
  if (args.includes("--json")) console.log(JSON.stringify(s, null, 2));
  else {
    const label = (r: string) => MISSED_REASONS[r as MissedReason] ?? r;
    console.log(`${s.jobs} US jobs posted in the ${s.days} days before ${s.fileUpdatedAt}`);
    console.log(`Nori has about ${s.found} (${s.foundPct}%)${s.supportedPct === null ? "" : `; ${s.supportedPct}% of those on job systems it reads`}\n`);
    console.log("why the others are missing (estimate)");
    for (const [r, n] of Object.entries(s.reasons)) console.log(`${String(n).padStart(8)}  ${label(r)}`);
    console.log("\njob system          jobs  sampled  found  why not (sampled jobs)");
    for (const x of s.systems) console.log(`${x.system.padEnd(16)}${String(x.jobs).padStart(8)}${String(x.sampled).padStart(9)}${(x.sampled ? `${Math.round((x.found / x.sampled) * 100)}%` : "-").padStart(7)}  ${
      Object.entries(x.reasons).sort((a, b) => b[1] - a[1]).map(([r, n]) => (x.sampled ? `${label(r)}: ${n}` : label(r))).join(", ")}`);
    console.log("\ncompanies seen missing in the sample");
    for (const c of s.companies) console.log(`${String(c.jobs).padStart(4)}  ${c.name} (${c.system}): ${label(c.reason)}`);
    console.log(`\nread ${s.cost.mb} MB in ${s.cost.requests} requests, ${s.cost.seconds} s, peak memory ${Math.round(peak / 1e6)} MB`);
  }
} finally {
  clearInterval(timer);
  await handle.close();
}
