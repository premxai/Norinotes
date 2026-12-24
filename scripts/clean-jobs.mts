/**
 * The first cleanup of a full `jobs` table: deletes the rows of jobs that are closed for a week, older than 21 days, undated
 * of unknown age or outside the US, unless a user refers to them. Dry run unless --apply is given.
 *
 *   npx tsx scripts/clean-jobs.mts                     count by reason, change nothing
 *   npx tsx scripts/clean-jobs.mts --apply             delete, in small batches; stop with Ctrl+C, run again to carry on
 *     --pages 100      table pages per batch           --pause 50     ms between batches
 *     --minutes 30     stop after this long
 *
 * The worker must already run with JOB_LIMITS=store (or on), or its next polls store the deleted jobs again.
 * Uses DATABASE_URL and never migrates. See docs/job-collection.md, "Storage limits".
 */
import { connect, databaseUrl, loadDotEnv, queryRows, sql } from "@norinote/db";
import { countPrunable, pruneJobs } from "@norinote/ingest";

loadDotEnv();
const args = process.argv.slice(2);
const num = (name: string, fallback: number) => {
  const i = args.indexOf(`--${name}`);
  const n = i < 0 ? fallback : Number(args[i + 1]);
  if (!Number.isFinite(n) || n < 0) throw new Error(`--${name} needs a number`);
  return n;
};
const url = databaseUrl(process.env);
if (!url) throw new Error("DATABASE_URL is not set");
const apply = args.includes("--apply");
const handle = await connect({ url });
const stop = new AbortController();
process.on("SIGINT", () => { console.log("stopping after this batch"); stop.abort(); });
const minutes = num("minutes", 0);
if (minutes) setTimeout(() => stop.abort(), minutes * 60_000).unref();

const size = async () => (await queryRows<{ table: string; indexes: string; total: string }>(handle.db, sql`SELECT
  pg_size_pretty(pg_relation_size('public.jobs')) AS table, pg_size_pretty(pg_indexes_size('public.jobs')) AS indexes, pg_size_pretty(pg_total_relation_size('public.jobs')) AS total`))[0]!;

try {
  const now = new Date();
  console.log(`database: ${new URL(url).host}`);
  console.log("jobs table:", await size());
  const plan = await countPrunable(handle.db, now);
  console.log("to delete, by reason:", plan.delete, "total", Object.values(plan.delete).reduce((a, b) => a + b, 0));
  console.log(`staying: ${plan.keep} may still be shown or closed this week, ${plan.keptForUsers} because a user refers to them`);
  console.log(`seen records to write: ${plan.records}`);
  if (!apply) console.log("dry run: nothing was changed (--apply deletes)");
  else {
    const started = Date.now();
    let logged = 0;
    let slowest = 0;
    const r = await pruneJobs(handle.db, {
      now, pages: num("pages", 100), pauseMs: num("pause", 50), signal: stop.signal,
      onBatch: (b) => {
        slowest = Math.max(slowest, b.ms);
        if (Date.now() - logged < 5000 && b.page < b.pages) return;
        logged = Date.now();
        console.log(`${Math.round((b.page / b.pages) * 100)}% ${b.deleted} deleted, slowest batch ${slowest} ms, ${Math.round((Date.now() - started) / 1000)} s`);
      },
    });
    console.log(r.finished ? "finished" : "stopped early: run again to carry on", r.byReason, `total ${r.deleted}, ${r.batches} batches`);
    console.log("jobs table:", await size());
    if (r.finished) console.log("The file has not shrunk. To give the space back: VACUUM (FULL, ANALYZE) jobs; (locks the table while it runs)");
  }
} finally {
  await handle.close();
}
