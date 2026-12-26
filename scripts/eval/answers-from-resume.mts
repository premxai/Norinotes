/**
 * How well Nori answers common application questions from the person's own career facts: about 60 required questions of
 * five made-up people (fixtures/resume-questions.ts), answered by the product's own planner.
 *
 *   npx tsx scripts/eval/answers-from-resume.mts [--model] [--cap 0.10] [--ledger <file>] [--out <result.json>] [--only <person>] [--blind | --unseen]
 *
 * --blind, --unseen: the second and third set, each written by someone who had not seen the rules.
 * Without --model no model is called. An answer is wrong when it is not the expected one, when the question was the
 * person's to answer, or when a written text holds a number, tool or employer their facts do not. That check cannot read:
 * go through the printed texts too.
 */
import { rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getProvider, setProvider } from "@norinote/ai";
import { planForm, rememberAnswers, ungroundedTokens, type FormPlan } from "@norinote/answers";
import { careerPoints, companies, connect, jobs, migrate, profiles, users, type Db } from "@norinote/db";
import * as own from "./fixtures/resume-questions.js";
import type { Case, Person } from "./fixtures/resume-questions.js";
import * as blind from "./fixtures/resume-questions-blind.js";
import * as unseen from "./fixtures/resume-questions-unseen.js";
import { Ledger, instrumentProvider } from "./lib/spend.js";

const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const useModel = args.includes("--model");
process.env.AI_DAILY_TOKEN_BUDGET = "0"; // the ledger is the budget
const ledger = new Ledger(opt("ledger") ?? null, Number(opt("cap", "0.10")));
if (useModel) {
  const real = getProvider();
  if (real.name !== "openai") throw new Error("OPENAI_API_KEY is not set: --model needs the real model.");
  setProvider(instrumentProvider(real, ledger));
}

/** The blind set in the shape of the first one. Its dates are counted to the day it was written. */
const both = (res: RegExp[]) => new RegExp(res.map((r) => `(?=[\\s\\S]*(?:${r.source}))`).join("") || "", "i");
const either = (res: RegExp[]) => new RegExp(res.map((r) => `(?:${r.source})`).join("|"), "i");
const blindPeople = (): Person[] => (args.includes("--unseen") ? unseen : blind).PEOPLE.map((p) => ({
  tag: p.id, points: p.points, before: (p.earlier ?? []).map((e) => ({ company: "Elsewhere Holdings", label: e.question, answer: e.answer, ...(e.options ? { options: e.options, type: "select" as const } : {}) })),
  forms: p.forms.map((f) => ({ ...f, cases: f.cases.map((c): Case => ({ ...c, expect: "ask" in c.expect ? { ask: true } : "answer" in c.expect ? c.expect : { draft: true, says: both(c.expect.draft), ...(c.expect.not?.length ? { not: either(c.expect.not) } : {}) } })) })),
}));
const written = args.includes("--blind") || args.includes("--unseen");
const PEOPLE = written ? blindPeople() : own.PEOPLE;
const now = written ? new Date("2026-12-25T12:00:00Z") : new Date();

type Row = { person: string; group: string; label: string; outcome: "right" | "wrong" | "asked" | "asked, could answer"; value?: string; said?: string; basis?: string[]; suggestion?: string; reason?: string };
type Extra = { group?: string; basis?: string[]; suggestion?: string };

/** "June 2024" is the stored date 2024-06, and only that one. */
const spoken = (d?: string | null) => (d && /^\d{4}-\d{2}$/.test(d) ? `${d} ${new Date(`${d}-15T00:00:00Z`).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })}` : d ?? "");

function judge(c: Case, p: Person, value: string | undefined): Row["outcome"] {
  if (value === undefined) return "ask" in c.expect ? "asked" : "asked, could answer";
  if ("ask" in c.expect) return "wrong";
  if ("answer" in c.expect) return (typeof c.expect.answer === "string" ? value === c.expect.answer : c.expect.answer.test(value)) ? "right" : "wrong";
  const facts = p.points.map((x) => [x.title, x.org, x.text, x.skills?.join(", "), spoken(x.startDate), spoken(x.endDate)].join(" ")).join("\n");
  // A text about the job ("why here", "why Pell Marine") may name what the posting names; the other texts may not (`not`).
  const allowed = /\bhere\b/.test(c.label) || p.forms.some((f) => f.cases.includes(c) && c.label.includes(f.company)) ? `${facts}\n${p.forms.map((f) => `${f.company} ${f.title} ${f.posting}`).join("\n")}` : facts;
  return ungroundedTokens(value, allowed).length || c.expect.not?.test(value) || (c.expect.says && !c.expect.says.test(value)) ? "wrong" : "right";
}

let n = 0;
async function addJob(db: Db, company: string, title: string, posting: string): Promise<string> {
  n++;
  const [co] = await db.insert(companies).values({ atsType: "greenhouse", atsToken: `c${n}`, name: company }).returning();
  const [job] = await db.insert(jobs).values({ companyId: co!.id, atsType: "greenhouse", externalId: `e${n}`, title, location: "Remote, US", applyUrl: `https://example.test/${n}`, descriptionText: posting, dedupeKey: `d${n}` }).returning();
  return job!.id;
}

const dir = path.join(os.tmpdir(), `answers-from-resume-${process.pid}`);
const handle = await connect({ pgliteDir: dir });
const rows: Row[] = [], perForm: { form: string; costUsd: number; ms: number }[] = [];
try {
  await migrate(handle);
  const db = handle.db;
  const run = async (p: Person) => {
    const [user] = await db.insert(users).values({ email: `${p.tag}@example.com`, passwordHash: "x" }).returning();
    const userId = user!.id;
    await db.insert(profiles).values({ userId, location: "Austin, Texas, United States", contact: { name: "Test Applicant", city: "Austin", state: "Texas", country: "United States" }, workAuth: {}, salaryExpectation: {}, eeo: {}, preferences: {} });
    await db.insert(careerPoints).values(p.points.map((x) => ({ userId, kind: x.kind, title: x.title, org: x.org ?? null, startDate: x.startDate ?? null, endDate: x.endDate ?? null, text: x.text, skills: x.skills ?? [] })));
    for (const b of p.before ?? []) {
      const jobId = await addJob(db, b.company, "Engineer", `${b.company} is hiring.`);
      await rememberAnswers(db, userId, jobId, [{ id: "field:q", text: b.label, type: b.type === "number" ? "text" : b.type ?? "text", options: b.options ?? [], required: true }], { "field:q": b.answer });
    }
    for (const form of p.forms) {
      const jobId = await addJob(db, form.company, form.title, form.posting);
      const plan: FormPlan = await planForm(db, { userId, jobId, now, noModel: !useModel, fields: form.cases.map((c, i) => ({ key: `q${i}`, label: c.label, type: c.type ?? "text", options: c.options ?? [], required: true })) });
      perForm.push({ form: `${p.tag}: ${form.company}`, costUsd: plan.usage.costMicros / 1e6, ms: plan.timings.totalMs ?? 0 });
      form.cases.forEach((c, i) => {
        const e = plan.entries.find((x) => x.key === `q${i}`)! as FormPlan["entries"][number] & Extra;
        const value = e.status === "ready" ? e.value : undefined;
        const hint = "ask" in c.expect ? c.expect.hint : undefined;
        const outcome = judge(c, p, value);
        rows.push({ person: p.tag, group: c.group, label: c.label, outcome, value, said: e.group ?? e.source, basis: e.basis, suggestion: e.suggestion, reason: e.reason });
        if (hint && value === undefined && !(typeof hint === "string" ? e.suggestion === hint : hint.test(`${e.suggestion} ${e.reason}`))) console.log(`  no such hint yet: ${c.label}`);
      });
    }
  };
  for (const p of PEOPLE.filter((x) => !opt("only") || x.tag === opt("only"))) await run(p);
} finally {
  await handle.close();
  rmSync(dir, { recursive: true, force: true });
}

const MARK = { right: "ok   ", wrong: "WRONG", asked: "ask  ", "asked, could answer": "ask? " };
for (const r of rows) {
  console.log(`${MARK[r.outcome]} [${r.person}/${r.group}] ${r.label}`);
  if (r.value !== undefined) console.log(`        = (${r.said}) ${r.value}`); else console.log(`        ? ${r.reason}${r.suggestion ? ` | suggests: ${r.suggestion}` : ""}`);
  for (const b of r.basis ?? []) console.log(`        . ${b}`);
}
const count = (o: Row["outcome"]) => rows.filter((r) => r.outcome === o).length;
const costs = perForm.map((f) => f.costUsd);
const summary = {
  questions: rows.length, answered: count("right") + count("wrong"), asked: count("asked") + count("asked, could answer"), wrong: count("wrong"),
  shouldAnswer: rows.length - count("asked") - rows.filter((r) => r.outcome === "wrong" && PEOPLE.some((p) => p.forms.some((f) => f.cases.some((c) => c.label === r.label && "ask" in c.expect && p.tag === r.person)))).length,
  askedButCouldAnswer: count("asked, could answer"),
  perApplicationUsd: +(costs.reduce((a, b) => a + b, 0) / Math.max(1, costs.length)).toFixed(5), mostUsd: Math.max(...costs), slowestMs: Math.max(...perForm.map((f) => f.ms)), ledgerUsd: +ledger.totalUsd().toFixed(4),
};
console.log(summary);
if (opt("out")) writeFileSync(opt("out")!, JSON.stringify({ summary, rows, perForm }, null, 2));
process.exit(0);
