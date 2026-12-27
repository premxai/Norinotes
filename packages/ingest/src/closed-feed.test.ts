import { afterAll, beforeAll, expect, it } from "vitest";
import { applications, companies, eq, jobs, users } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { autoCloseDeadApplications, CLOSED_ROLE_ERROR } from "./closed-feed.js";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(() => t.close());

const at = "2026-12-28T18:00:00.000Z";
it.each([
  ["nothing was pressed", {}, true],
  ["the site holds the form for a code", { submitClicked: true, chromeClickedAt: at, awaitingCode: true }, false],
  ["the code never came", { submitClicked: true, codeMissing: true }, false],
  ["Nori pressed Submit", { submitClicked: true }, false],
  ["the person pressed Submit", { chromeClickedAt: at }, false],
  ["a code was entered and pressed", { submitClicked: true, awaitingCode: true, codePressed: true }, false],
] as const)("a job that closed stops its application only when the employer cannot have it: %s", async (name, receipt, stops) => {
  const [u] = await t.db.insert(users).values({ email: `${name.replace(/\W/g, "")}@example.test`, passwordHash: "x" }).returning();
  const [c] = await t.db.insert(companies).values({ atsType: "lever", atsToken: name, name: "Acme" }).returning();
  const [j] = await t.db.insert(jobs).values({ companyId: c!.id, atsType: "lever", externalId: name, title: "Engineer", applyUrl: "https://jobs.lever.co/acme/1", dedupeKey: name }).returning();
  const [a] = await t.db.insert(applications).values({ userId: u!.id, jobId: j!.id, status: "ready_to_finish", approvedAt: new Date(at), receipt }).returning();
  expect(await autoCloseDeadApplications(t.db, [j!.id])).toBe(stops ? 1 : 0);
  const [now] = await t.db.select().from(applications).where(eq(applications.id, a!.id));
  expect(now).toMatchObject(stops ? { status: "failed", error: CLOSED_ROLE_ERROR } : { status: "ready_to_finish" });
});
