/**
 * How many applications one worker can take from "approved" to "sent" per hour. Runs the product's own `apply.run`
 * handler and browser pool against a copy of a Greenhouse form served from this machine, whose submit answers locally.
 * No real site, no model, its own temporary database. The local page loads at once, so this is a ceiling: real pages,
 * emailed codes (up to 8 minutes) and the wait between two applications of one person come on top.
 *
 *   npx tsx scripts/eval/auto-apply-throughput.mts [--slots 2] [--apps 8]
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { approveAndSubmit, CompanyGate, createApplication, createApplyHandler, createBrowserPool, greenhouseDriver, SERVER_SENDS } from "@norinote/apply";
import { applications, companies, connect, eq, jobs, migrate, resumes, users } from "@norinote/db";
import { startFixtureServer } from "../../packages/apply/src/test-helpers.js";

const args = process.argv.slice(2);
const opt = (n: string, d: number) => { const i = args.indexOf(`--${n}`); return i >= 0 ? Number(args[i + 1]) : d; };
const slots = opt("slots", 2), count = opt("apps", 8);
const tmp = await mkdtemp(path.join(os.tmpdir(), "auto-apply-throughput-"));
const resumePdfPath = path.join(tmp, "resume.pdf");
await writeFile(resumePdfPath, "%PDF-1.4\n% test resume\n%%EOF\n");
const server = await startFixtureServer();
const applyUrl = `${server.origin}/greenhouse-form.html`;
if (new URL(applyUrl).hostname !== "127.0.0.1") throw new Error("This measurement only runs against this machine.");
SERVER_SENDS.add("greenhouse"); // the switch is off for real applications (person-sends.ts)
process.env.ALLOW_REAL_SUBMIT = "true"; // this process only, and the only address it opens is the one above
const pool = createBrowserPool({ size: slots, artifactsDir: path.join(tmp, "artifacts") });
const handle = await connect({ pgliteDir: path.join(tmp, "db") });
try {
  await migrate(handle);
  const db = handle.db;
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const [user] = await db.insert(users).values({ email: `person${i}@example.com`, passwordHash: "x" }).returning();
    const [company] = await db.insert(companies).values({ atsType: "greenhouse", atsToken: `t${i}`, name: `Example ${i}` }).returning();
    const [job] = await db.insert(jobs).values({ companyId: company!.id, atsType: "greenhouse", externalId: `t${i}`, title: "Engineer", applyUrl, dedupeKey: `t${i}` }).returning();
    const made = await createApplication(db, user!.id, job!.id);
    const id = made.application!.id;
    const [resume] = await db.insert(resumes).values({ applicationId: id, content: {}, pdfPath: resumePdfPath }).returning();
    await db.update(applications).set({ status: "prepared", resumeId: resume!.id, preparedAt: new Date(), answers: { "why-do-you-want-to-work-here": "I like building robots.", "how-did-you-hear-about-us": "LinkedIn", "which-office-would-you-like-to-work-from": "remote", "i-acknowledge-that-the-information-i-have-provided-is-accurate": "Yes" } }).where(eq(applications.id, id));
    await approveAndSubmit(db, id);
    ids.push(id);
  }
  const run = createApplyHandler(db, {
    pool, preparer: { prepare: async () => ({ outcome: "prepared" as const }) }, codes: { waitForCode: async () => null }, companyGate: new CompanyGate(0),
    drivers: [{ ...greenhouseDriver, detect: () => true }],
    loadInputs: async (_db: unknown, id: string) => ({
      applyUrl, jobTitle: "Engineer", companyName: `Example ${ids.indexOf(id)}`, resumePdfPath,
      answers: (await db.select().from(applications).where(eq(applications.id, id)))[0]!.answers,
      profile: { fullName: "Test Applicant", firstName: "Test", lastName: "Applicant", email: "a@example.com", phone: "+1 415 555 0134", location: "San Francisco, CA", country: "US", linkedin: "https://www.linkedin.com/in/example", website: "https://example.com", workAuth: { authorizedUS: true, needsSponsorship: false }, eeo: {} },
    }),
  } as never);
  console.log(`${count} applications ready`);
  const each: number[] = [];
  const left = [...ids];
  const t0 = Date.now();
  // The queue gives apply.run three handlers at a time; the pool decides how many have a browser.
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let id = left.shift(); id; id = left.shift()) { const t = Date.now(); await run({ applicationId: id, trigger: "autopilot" }); each.push(Date.now() - t); console.log(`  ${id.slice(0, 8)} took ${((Date.now() - t) / 1000).toFixed(1)} s`); }
  }));
  const seconds = (Date.now() - t0) / 1000;
  const rows = await db.select({ status: applications.status, error: applications.error }).from(applications);
  const sent = rows.filter((r) => r.status === "submitted").length;
  console.log(`${sent} of ${count} sent in ${seconds.toFixed(1)} s with ${slots} browser slot(s): ${Math.round((sent / seconds) * 3600)} an hour at most; ${(each.reduce((a, b) => a + b, 0) / each.length / 1000).toFixed(1)} s each including the wait for a slot`);
  for (const r of rows) if (r.status !== "submitted") console.log(`  ${r.status}: ${r.error}`);
} finally {
  await pool.close();
  await server.close();
  await handle.close();
  await rm(tmp, { recursive: true, force: true }); // this run's own folder
}
