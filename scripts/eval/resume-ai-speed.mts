/**
 * One large AI call per resume (what the app does) against one small call per job or project, all at once (the prototype
 * in packages/graph/src/entry-read.ts), on the same resume. Real spend: needs OPENAI_API_KEY; stops at --max-usd.
 *
 *   npx tsx scripts/eval/resume-ai-speed.mts --fixture 30-hanging-bullets --runs 3
 *   npx tsx scripts/eval/resume-ai-speed.mts --file C:/path/resume.pdf --runs 5 --details C:/somewhere/outside/the/repo.json
 *
 * It prints counts and times only. --details also writes what the model said, which for a real resume is personal data:
 * the script refuses to write it inside the repository.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { complete, type Usage } from "@norinote/ai";
import { draftsFromModel, extractResumeText, heuristicPoints, RESUME_SYSTEM, ResumeGraphSchema } from "@norinote/graph";
import { ENTRY_SYSTEM, EntrySchema, entryText, groundEntry, readEntries } from "../../packages/graph/src/entry-read.ts";
import { loadFixture } from "../../packages/graph/src/benchmark/harness.ts";
import { z } from "zod";

const args = process.argv.slice(2);
const opt = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const runs = Number(opt("runs") ?? 3), maxUsd = Number(opt("max-usd") ?? 0.3), details = opt("details"), filePath = opt("file");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
if (details && !path.relative(root, path.resolve(details)).startsWith("..") && !path.isAbsolute(path.relative(root, path.resolve(details)))) throw new Error("--details must be outside the repository");
if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is not set");

const file = filePath ? { name: path.basename(filePath), mime: "application/pdf", bytes: new Uint8Array(readFileSync(filePath)) } : loadFixture(opt("fixture") ?? "30-hanging-bullets").file;
const { text } = await extractResumeText(file);
const entries = heuristicPoints(text).filter((p) => (p.kind === "role" || p.kind === "project") && p.scope.type !== "publication");

const flat = (s: string) => s.replace(/[•·●▪■]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
type Run = { way: string; first: number; total: number; tokensIn: number; cached: number; tokensOut: number; micros: number; claims: number; exact: number; failed: number; said: unknown };
const spent = { micros: 0 };
const sum = (us: Usage[]) => us.reduce((a, u) => ({ tokensIn: a.tokensIn + u.promptTokens, cached: a.cached + u.cachedTokens, tokensOut: a.tokensOut + u.completionTokens, micros: a.micros + u.costMicros }), { tokensIn: 0, cached: 0, tokensOut: 0, micros: 0 });

/** What the app does today: the whole graph in one reply. */
async function whole(): Promise<Run> {
  const t = performance.now();
  const res = await complete({ tier: "small", system: RESUME_SYSTEM, input: `Resume:\n\n${text.slice(0, 30_000)}`, schema: ResumeGraphSchema, schemaName: "career_graph", strict: true });
  const total = performance.now() - t;
  const points = Object.values(res.output).flat();
  const kept = draftsFromModel(res.output, text);
  return { way: "one call, whole graph (today)", first: total, total, ...sum([res.usage]), claims: points.length, exact: points.filter((p) => flat(p.source_quote) && flat(text).includes(flat(p.source_quote))).length, failed: 0, said: { points, kept } };
}

/** The new questions in one reply, to tell the gain from asking less apart from the gain from asking at once. */
async function single(): Promise<Run> {
  const t = performance.now();
  const schema = z.object({ entries: z.array(EntrySchema.extend({ entry: z.number() })) });
  const res = await complete({ tier: "small", system: `${ENTRY_SYSTEM}\n\nThe resume has several numbered entries. Answer for each one, with its number in entry.`, input: entries.map((e, i) => `Entry ${i}\n${entryText(e)}`).join("\n\n"), schema, schemaName: "career_entries", strict: true });
  const total = performance.now() - t;
  const reads = res.output.entries.flatMap((r) => entries[r.entry] ? [groundEntry(r, entryText(entries[r.entry]!))] : []);
  return { way: "one call, new questions", first: total, total, ...sum([res.usage]), claims: reads.reduce((n, r) => n + r.kept + r.dropped.length, 0), exact: reads.reduce((n, r) => n + r.kept, 0), failed: entries.length - reads.length, said: reads };
}

async function parallel(): Promise<Run> {
  const t = performance.now();
  let first = 0;
  const { reads, failed } = await readEntries(entries, { onEntry: () => { first ||= performance.now() - t; } });
  const total = performance.now() - t;
  return { way: "one call per job, at once", first, total, ...sum(reads.map((r) => r.usage)), claims: reads.reduce((n, r) => n + r.kept + r.dropped.length, 0), exact: reads.reduce((n, r) => n + r.kept, 0), failed: failed.length, said: reads };
}

const all: Run[] = [];
const ways = [whole, single, parallel];
outer: for (let i = 0; i < runs; i++) {
  // Rotate the order so no way always runs first.
  for (let k = 0; k < ways.length; k++) {
    if (spent.micros >= maxUsd * 1e6) { console.log(`Stopped: spend reached $${maxUsd}`); break outer; }
    const run = await ways[(i + k) % ways.length]!();
    spent.micros += run.micros;
    all.push(run);
  }
}
if (details) writeFileSync(details, JSON.stringify({ entries: entries.map((e) => ({ title: e.title, text: entryText(e) })), all }, null, 1));

const s = (ms: number) => (ms / 1000).toFixed(1);
const mid = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
console.log(`${entries.length} jobs and projects, ${text.length} characters, ${runs} runs each\n`);
console.log("| way | first detail s: median (all) | total s: median (all) | tokens in (cached) / out | cost $ | supported / claimed | failed |\n|---|---|---|---|---|---|---|");
for (const way of new Set(all.map((r) => r.way))) {
  const rs = all.filter((r) => r.way === way), avg = (k: "tokensIn" | "cached" | "tokensOut" | "micros" | "claims" | "exact") => rs.reduce((n, r) => n + r[k], 0) / rs.length;
  console.log(`| ${way} | ${s(mid(rs.map((r) => r.first)))} (${rs.map((r) => s(r.first)).join(", ")}) | ${s(mid(rs.map((r) => r.total)))} (${rs.map((r) => s(r.total)).join(", ")}) | ${avg("tokensIn").toFixed(0)} (${avg("cached").toFixed(0)}) / ${avg("tokensOut").toFixed(0)} | ${(avg("micros") / 1e6).toFixed(4)} | ${avg("exact").toFixed(1)} / ${avg("claims").toFixed(1)} | ${rs.reduce((n, r) => n + r.failed, 0)} |`);
}
console.log(`\nSpent $${(spent.micros / 1e6).toFixed(4)}`);
