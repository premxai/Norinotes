import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answerBank, inboxAddresses, profiles, resumes, and, applyBatches, applications, companies, eq, jobs, queryRows, runEvents, shortlist, sql, users } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { clearSubmitClick, autopilotStrongFit, createPrepareHandler, retryApplication, STRONG_FIT_STEP, type PrepareFormResult } from "@norinote/apply";
import { createPreparer, NO_INBOX_REASON, tailorForApplication } from "./preparer.js";
import { needsUserEvents } from "@norinote/telegram";
import { checkJobLiveness } from "./liveness.js";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(() => t.close());

let n = 0;
async function seedApp(resumeId: string | null = null, applyUrl?: string) {
  n++;
  const [u] = await t.db.insert(users).values({ email: `prep${n}@example.test`, passwordHash: "x" }).returning();
  const [c] = await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: `prep-${n}`, name: "Acme" }).returning();
  const [j] = await t.db.insert(jobs).values({ companyId: c!.id, atsType: "greenhouse", externalId: `prep-${n}`, title: "Engineer", applyUrl: applyUrl ?? `https://job-boards.greenhouse.io/acme/jobs/${n}`, dedupeKey: `prep-${n}` }).returning();
  const [a] = await t.db.insert(applications).values({ userId: u!.id, jobId: j!.id, status: "preparing", resumeId }).returning();
  if (resumeId) await t.db.insert(resumes).values({ id: resumeId, applicationId: a!.id, content: {} });
  return a!.id;
}

const noAnswers = (async () => ({ answers: {}, pending: [], sources: {}, skipped: [] })) as never;
const alwaysLive = async () => ({ live: true as const });

describe("the person's Nori address", () => {
  const userOf = async (id: string) => (await t.db.select().from(applications).where(eq(applications.id, id)))[0]!.userId;
  const addresses = async (userId: string) => (await t.db.select().from(inboxAddresses).where(eq(inboxAddresses.userId, userId))).map((r) => r.address);
  it("is there before the resume is made, and stays the same", async () => {
    const id = await seedApp();
    const userId = await userOf(id);
    await t.db.insert(profiles).values({ userId, contact: { name: "Ada Lovelace" } });
    let atTailoring: string[] = [];
    const preparer = createPreparer(t.db, {
      checkLiveness: alwaysLive, answer: noAnswers, inbox: { domain: "in.norinote.test" }, form: (async () => ({ outcome: "prepared" })) as never,
      tailor: (async () => { atTailoring = await addresses(userId); return {}; }) as never,
    });
    expect(await preparer.prepare(id)).toEqual({ outcome: "prepared" });
    expect(atTailoring).toEqual([expect.stringMatching(/^ada\.lovelace\.[a-z0-9]{6}@in\.norinote\.test$/)]);
    await preparer.prepare(id);
    expect(await addresses(userId)).toEqual(atTailoring);
  });
  it("parks with a plain reason when none can be made, and is not needed by someone who uses their own email", async () => {
    const id = await seedApp();
    const preparer = createPreparer(t.db, { checkLiveness: alwaysLive, answer: noAnswers, inbox: { domain: undefined }, form: (async () => ({ outcome: "prepared" })) as never, tailor: (async () => ({})) as never });
    expect(await preparer.prepare(id)).toEqual({ outcome: "needs_user", reason: NO_INBOX_REASON });
    await t.db.insert(profiles).values({ userId: await userOf(id), preferences: { inbox: { useInboxEmail: false } } });
    expect(await preparer.prepare(id)).toEqual({ outcome: "prepared" });
  });
});

describe("a job outside the systems Nori fills by itself", () => {
  it("gets a resume when the person pressed Apply on it, and none otherwise", async () => {
    const url = "https://jobs.smartrecruiters.com/Acme/1";
    for (const approvedAt of [null, new Date()]) {
      const id = await seedApp(null, url);
      await t.db.update(jobs).set({ atsType: "smartrecruiters" }).where(eq(jobs.applyUrl, url));
      await t.db.update(applications).set({ approvedAt }).where(eq(applications.id, id));
      let tailored = 0;
      const preparer = createPreparer(t.db, { checkLiveness: alwaysLive, answer: noAnswers, tailor: (async () => { tailored++; return {}; }) as never });
      expect(await preparer.prepare(id)).toMatchObject({ outcome: "needs_user", reason: expect.stringContaining("not supported yet") });
      expect(tailored).toBe(approvedAt ? 1 : 0);
    }
  });

  it("whose address somebody handed in is never opened by the server: no second read, no browser", async () => {
    const id = await seedApp(null, "https://handed-in.example/jobs/1");
    const [app] = await t.db.select().from(applications).where(eq(applications.id, id));
    for (const externalId of ["page:abc", "firecrawl:abc"]) {
      await t.db.update(jobs).set({ atsType: "careers-site", externalId }).where(eq(jobs.id, app!.jobId));
      const opened: string[] = [];
      const preparer = createPreparer(t.db, {
        checkLiveness: async () => { opened.push("fetch"); return { live: false as const, reason: "gone" }; }, answer: noAnswers, tailor: (async () => ({})) as never,
        pool: { run: async () => { opened.push("browser"); throw new Error("opened"); } } as never,
      });
      expect(await preparer.prepare(id)).toEqual({ outcome: "prepared" });
      expect(opened).toEqual([]);
    }
  });
});

describe("the questions nearly every form asks", () => {
  it("stores no sentence a model wrote as if it were the person's answer, and drops one stored earlier", async () => {
    const id = await seedApp(), hear = "how-did-you-hear-about-us";
    const [app] = await t.db.update(applications).set({ answers: { [hear]: "I read about your work.", other: "kept" } }).where(eq(applications.id, id)).returning();
    await t.db.insert(answerBank).values({ userId: app!.userId, questionText: "When can you start?", answer: "I am eager to begin soon.", source: "model" });
    let drafts: number | undefined;
    const preparer = createPreparer(t.db, {
      checkLiveness: alwaysLive, tailor: (async () => ({})) as never, form: (async () => ({ outcome: "prepared" })) as never,
      answer: (async (_db: unknown, input: { maxDrafts?: number }) => {
        drafts = input.maxDrafts;
        return { answers: { "q-hear": "Your mission speaks to me.", "q-start": "I am eager to begin soon.", "q-salary": "120000" }, sources: { "q-hear": "model", "q-start": "bank", "q-salary": "default" }, pending: [], skipped: [] };
      }) as never,
    });
    expect(await preparer.prepare(id)).toEqual({ outcome: "prepared" });
    expect(drafts).toBe(0);
    const [after] = await t.db.select().from(applications).where(eq(applications.id, id));
    expect(after!.answers).toEqual({ other: "kept", "what-are-your-salary-expectations": "120000" });
  });
});

describe("createPreparer", () => {
  it.each([false, true])("parks a safety veto before answers and submission (lane migration: %s)", async (migrated) => {
    if (migrated) await t.db.execute(sql`alter table shortlist add column if not exists lane text default 'auto', add column if not exists lane_reason text`);
    const id = await seedApp();
    const [app] = await t.db.select().from(applications).where(eq(applications.id, id));
    await t.db.insert(shortlist).values({ userId: app!.userId, jobId: app!.jobId, status: "applied", fit: 0.95 });
    const [batch] = await t.db.insert(applyBatches).values({ userId: app!.userId, total: 1 }).returning();
    if (migrated) await t.db.update(applications).set({ batchId: batch!.id }).where(eq(applications.id, id));
    else await t.db.insert(runEvents).values({ applicationId: id, step: STRONG_FIT_STEP, message: "Strong fit" });
    const reason = "Requires an active license";
    const preparer = createPreparer(t.db, {
      checkLiveness: alwaysLive,
      tailor: async (_, input) => input.onSafetyVeto!(reason),
      answer: async () => { throw new Error("must not answer"); },
    });
    expect(await preparer.prepare(id)).toEqual({ outcome: "needs_user", reason });
    await createPrepareHandler(t.db, { preparer, pool: {} as never })({ applicationId: id });
    const [after] = await t.db.select().from(applications).where(eq(applications.id, id));
    expect(after).toMatchObject({ status: "needs_user", error: reason, approvedAt: null, resumeId: null });
    expect(after!.batchId).toBe(migrated ? batch!.id : null);
    expect(await t.db.select().from(runEvents).where(and(eq(runEvents.step, "safety_veto"), eq(runEvents.applicationId, id)))).toHaveLength(1);
    const [alert] = await needsUserEvents(t.db, app!.userId, new Date(0), "https://app.test");
    expect(alert!.payload.text).toContain(reason);
    expect(alert!.payload.keyboard!.inline_keyboard[0]![0]).toEqual({ text: "Review", url: `https://app.test/applications/${id}` });
    const [pair] = await queryRows(t.db, sql`select * from shortlist where job_id = ${app!.jobId}`);
    expect(pair).toMatchObject({ status: "new", ...(pair?.lane != null ? { lane: "review", lane_reason: reason } : { reasons: [reason] }) });

    if (migrated) await t.db.update(applications).set({ status: "failed", error: "Cancelled" }).where(eq(applications.id, id));
    expect((await retryApplication(t.db, id)).ok).toBe(true);
    const manual = createPreparer(t.db, {
      checkLiveness: alwaysLive, answer: noAnswers,
      tailor: async (_, input) => {
        expect(input.onSafetyVeto).toBeUndefined();
        return {} as never;
      },
      form: async () => ({ outcome: "prepared", pending: [], timings: {} }),
    });
    expect(await manual.prepare(id)).toEqual({ outcome: "prepared" });
    expect((await t.db.select().from(applications).where(eq(applications.id, id)))[0]!.batchId).toBeNull();
    await t.db.update(applications).set({ status: "prepared" }).where(eq(applications.id, id));
    expect(await autopilotStrongFit(t.db, id, { now: new Date() })).toEqual({ started: false, reason: "ask" });
  });

  it("tailors, then reads the form; questions only the person can answer park it with the pending questions", async () => {
    const id = await seedApp();
    const calls: string[] = [];
    const pending = [{ id: "field:question_1", text: "Why us?", type: "textarea" as const, options: [], required: true }];
    const preparer = createPreparer(t.db, {
      checkLiveness: alwaysLive,
      tailor: (async () => { calls.push("tailor"); return {} as never; }) as never,
      answer: noAnswers,
      form: async () => { calls.push("form"); return { outcome: "needs_user", reason: "The form asks 1 question only you can answer.", pending, timings: {} } satisfies PrepareFormResult; },
    });
    expect(await preparer.prepare(id)).toEqual({ outcome: "needs_user", reason: "The form asks 1 question only you can answer.", pending });
    expect(calls).toEqual(["tailor", "form"]);
  });

  it("skips tailoring and marks the job closed when pre-tailor liveness check detects a dead posting", async () => {
    const id = await seedApp();
    const calls: string[] = [];
    const preparer = createPreparer(t.db, {
      checkLiveness: async () => ({ live: false, status: 404, reason: "Employer returned HTTP 404 (posting closed)" }),
      tailor: (async () => { calls.push("tailor"); return {} as never; }) as never,
      answer: noAnswers,
      form: async () => { calls.push("form"); return { outcome: "prepared", pending: [], timings: {} }; },
    });
    const res = await preparer.prepare(id);
    expect(res.outcome).toBe("failed");
    expect(res.outcome === "failed" ? res.error : "").toMatch(/404|closed/i);
    expect(calls).toEqual([]);
    const [app] = await t.db.select().from(applications).where(eq(applications.id, id));
    const [job] = await t.db.select().from(jobs).where(eq(jobs.id, app!.jobId));
    expect(job!.closedAt).not.toBeNull();
    const steps = (await t.db.select().from(runEvents).where(eq(runEvents.applicationId, id))).map((e) => e.step);
    expect(steps).toContain("prepare_closed");
  });

  it("parks a job Nori will not fill before tailoring anything, and says why", async () => {
    const id = await seedApp(null, "https://acme.workable.com/j/ABC123");
    const calls: string[] = [];
    const preparer = createPreparer(t.db, {
      tailor: (async () => { calls.push("tailor"); return {} as never; }) as never,
      answer: (async () => { calls.push("answer"); return { answers: {} }; }) as never,
      form: async () => { calls.push("form"); return { outcome: "prepared", pending: [], timings: {} }; },
    });
    const res = await preparer.prepare(id);
    expect(res.outcome).toBe("needs_user");
    expect(res.outcome === "needs_user" ? res.reason : "").toMatch(/Workable|not supported/i);
    // No model spend, no form read, and the person can still ask for the resume on its own.
    expect(calls).toEqual([]);
    const [row] = await t.db.select().from(applications).where(eq(applications.id, id));
    expect(row!.resumeId).toBeNull();
    const steps = (await t.db.select().from(runEvents).where(eq(runEvents.applicationId, id))).map((e) => e.step);
    expect(steps).toContain("prepare_parked");
  });

  it("parks a job system Nori does not send through, and an unknown form", async () => {
    for (const url of ["https://jobs.smartrecruiters.com/acme/123", "https://careers.example.com/apply/42"]) {
      const id = await seedApp(null, url);
      const preparer = createPreparer(t.db, { tailor: (async () => { throw new Error("no tailor"); }) as never, answer: noAnswers });
      expect((await preparer.prepare(id)).outcome).toBe("needs_user");
    }
  });

  it("preparing again after the person answered reuses the tailored resume", async () => {
    const id = await seedApp("00000000-0000-4000-8000-000000000001");
    const calls: string[] = [];
    const preparer = createPreparer(t.db, {
      tailor: (async () => { calls.push("tailor"); return {} as never; }) as never,
      answer: noAnswers,
      form: async () => { calls.push("form"); return { outcome: "prepared", pending: [], timings: {} }; },
    });
    expect(await preparer.prepare(id)).toEqual({ outcome: "prepared" });
    expect(calls).toEqual(["form"]);
    const [row] = await t.db.select().from(applications).where(eq(applications.id, id));
    expect(row!.resumeId).toBe("00000000-0000-4000-8000-000000000001");
  });
});

describe("tailorForApplication", () => {
  it("tailors one application's resume on demand and logs it", async () => {
    const id = await seedApp();
    expect(await tailorForApplication(t.db, id, { tailor: (async () => ({ resumeId: "00000000-0000-4000-8000-000000000009", pages: 1 })) as never }))
      .toEqual({ ok: true, resumeId: "00000000-0000-4000-8000-000000000009" });
    const steps = (await t.db.select().from(runEvents).where(eq(runEvents.applicationId, id))).map((e) => e.step);
    expect(steps).toContain("resume");
  });

  it("says what stops it when there is nothing to build a resume from", async () => {
    const id = await seedApp();
    const out = await tailorForApplication(t.db, id, { tailor: (async () => { throw new Error("No career points yet"); }) as never });
    expect(out.ok).toBe(false);
    expect(out.reason).toMatch(/Upload your resume/);
  });
});

describe("checkJobLiveness", () => {
  it("flags HTTP 404/410 and closed-posting copy as dead, and fails open on 403/network errors", async () => {
    expect(await checkJobLiveness("https://example.test/job/1", (async () => new Response("Not Found", { status: 404 })) as never))
      .toMatchObject({ live: false, status: 404 });
    expect(await checkJobLiveness("https://example.test/job/2", (async () => new Response("<html><body>This job is no longer available.</body></html>", { status: 200, headers: { "content-type": "text/html" } })) as never))
      .toMatchObject({ live: false, status: 200 });
    expect(await checkJobLiveness("https://example.test/job/3", (async () => new Response("<html><body>Apply for Senior Engineer</body></html>", { status: 200, headers: { "content-type": "text/html" } })) as never))
      .toEqual({ live: true });
    expect(await checkJobLiveness("https://example.test/job/4", (async () => new Response("Cloudflare challenge", { status: 403 })) as never))
      .toEqual({ live: true });
    expect(await checkJobLiveness("https://example.test/job/5", (async () => { throw new Error("ETIMEDOUT"); }) as never))
      .toMatchObject({ live: true });
  });
});

it("requires fresh preparation after a stale unconfirmed click is cleared", async () => {
  const id = await seedApp("00000000-0000-4000-8000-000000000004");
  const [app] = await t.db.update(applications).set({ status: "needs_user", approvedAt: new Date(),
    receipt: { submitClicked: true, needsUser: { kind: "blocked" } }, answers: { why: "Previous draft" } }).where(eq(applications.id, id)).returning();
  await t.db.update(users).set({ evidenceVersion: 1 }).where(eq(users.id, app!.userId));
  expect((await clearSubmitClick(t.db, id)).application).toMatchObject({
    receipt: { needsUser: { kind: "blocked" } }, resumeId: null, approvedAt: null, answers: {}, answersBeforeGraphReview: { why: "Previous draft" },
  });
  expect((await retryApplication(t.db, id)).application?.status).toBe("preparing");
});

it("does not pair answers from a code timeout with a new resume", async () => {
  const id = await seedApp("00000000-0000-4000-8000-000000000005");
  const [app] = await t.db.update(applications).set({ receipt: { codeMissing: true },
    answers: { why: "Old draft" } }).where(eq(applications.id, id)).returning();
  await t.db.update(users).set({ evidenceVersion: 1 }).where(eq(users.id, app!.userId));
  const preparer = createPreparer(t.db, {
    tailor: (async () => ({})) as never, answer: noAnswers, checkLiveness: alwaysLive,
    form: async () => {
      const [row] = await t.db.select().from(applications).where(eq(applications.id, id));
      expect(row).toMatchObject({ answers: {}, answersBeforeGraphReview: { why: "Old draft" } });
      return { outcome: "prepared", pending: [], timings: {} };
    },
  });
  expect(await preparer.prepare(id)).toEqual({ outcome: "prepared" });
});

it("a press of Submit in the old form, while an outdated preparation is made anew, is not wiped away", async () => {
  const id = await seedApp("00000000-0000-4000-8000-000000000006");
  const chromeClickedAt = new Date().toISOString();
  const [app] = await t.db.update(applications).set({ receipt: { submitClicked: true, chromeClickedAt } }).where(eq(applications.id, id)).returning();
  await t.db.update(users).set({ evidenceVersion: 1 }).where(eq(users.id, app!.userId));
  let tailored = false;
  const preparer = createPreparer(t.db, { tailor: (async () => { tailored = true; return {}; }) as never, answer: noAnswers, checkLiveness: alwaysLive, form: (async () => ({ outcome: "prepared" })) as never });
  expect(await preparer.prepare(id)).toMatchObject({ outcome: "failed" });
  expect(tailored).toBe(false);
  expect((await t.db.select().from(applications).where(eq(applications.id, id)))[0]).toMatchObject({ receipt: { chromeClickedAt }, resumeId: "00000000-0000-4000-8000-000000000006" });
});
