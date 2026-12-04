/**
 * Read-only apply fill-rate and step-drop-off report (P2): measures conversion across
 * queued -> prepared -> form read -> apply started -> filled -> submit clicked -> submitted -> confirmed,
 * plus top drop-off reasons, failure/park signals, and p50/p90 step timings from `run_events`. Writes nothing.
 *
 *   npx tsx scripts/apply-health.mts [--days 30] [--ats greenhouse] [--recent 20] [--json]
 *
 * Reads DATABASE_URL_POOLER or DATABASE_URL from the environment or .env.production; otherwise local PGlite.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { connect } from "@norinote/db";
import { buildApplyHealthReport } from "./lib/apply-health.js";

const fileEnv: Record<string, string> = existsSync(".env.production")
  ? Object.fromEntries(
      readFileSync(".env.production", "utf8")
        .split(/\r?\n/)
        .filter((l) => /^[A-Z0-9_]+=/.test(l))
        .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
    )
  : {};
const env = (name: string) => process.env[name]?.trim() || fileEnv[name];

const args = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const daysRaw = arg("days");
const days = daysRaw !== undefined ? Math.max(0, Number.parseInt(daysRaw, 10) || 0) : 30;
const ats = (arg("ats") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const recentLimit = Math.max(1, Number.parseInt(arg("recent") ?? "20", 10) || 20);
const asJson = args.includes("--json");

const url = env("DATABASE_URL_POOLER") || env("DATABASE_URL");
const handle = await connect({ url, pgliteDir: process.env.PGLITE_DIR || path.resolve("data/pglite") });

const pct = (v: number | null) => (v == null ? "-" : `${(v * 100).toFixed(1)}%`);

try {
  const report = await buildApplyHealthReport(handle.db, { days, ats, recentLimit });
  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Apply health report (${report.generatedAt.slice(0, 19)}Z, window=${days === 0 ? "all time" : `${days}d`}${ats.length ? `, ats=${ats.join(",")}` : ""})`);

    console.log("\n## Funnel by ATS");
    console.table(report.funnel.map((f) => ({
      ats: f.atsType,
      total: f.total,
      prepared: f.prepared,
      closed: f.closedBeforeRun,
      form_read: f.formRead,
      started: f.applyStarted,
      filled: f.filled,
      val_retry: f.validationRetried,
      clicked: f.submitClicked,
      submitted: f.submitted,
      confirmed: f.confirmed,
      fill_rate: pct(f.fillRate),
      submit_rate: pct(f.submitRate),
      confirm_rate: pct(f.confirmRate),
    })));

    console.log("\n## Status breakdown");
    console.table(report.statuses);

    if (report.dropOffs.length) {
      console.log("\n## Top drop-off / park reasons");
      console.table(report.dropOffs);
    }

    if (report.signals.length) {
      console.log("\n## Run-event friction signals");
      console.table(report.signals);
    }

    if (report.timings.length) {
      console.log("\n## Step timings (ms)");
      console.table(report.timings);
    }

    if (report.recent.length) {
      console.log(`\n## Recent applications (last ${report.recent.length}, non-PII)`);
      console.table(report.recent);
    }
  }
} finally {
  await handle.close();
}
