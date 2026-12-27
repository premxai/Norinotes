/** Automatic sending over the API: who is in line, who holds what, and that Submit is allowed once (docs/applying.md). */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { JOBS } from "@norinote/queue";
import { applications, applicationSends, applyBatches, careerPoints, eq, inboxMessages, jobs, profiles, resumes, runEvents, users } from "@norinote/db";
import { approveAndSubmit, closePress, retryApplication, SENDING, takePress, transitionApplication } from "@norinote/apply";
import { telegramActions } from "./telegram.js";
import { makeApi, seedApplication, seedJob, type Api } from "./testkit.js";

type Item = { applicationId: string; state: string; reason: string | null; message: string | null; tab: boolean; canCancel: boolean; questions: { id: string }[] };
type Open = { id: string; lease: string; applyUrl: string };
type Next = { on: boolean; open: Open[]; held: { id: string; do: string }[] };

const START = Date.parse("2026-12-28T18:00:00Z");
let api: Api, clock = START, n = 0;
let cookie: string, userId: string;

beforeAll(async () => {
  api = await makeApi({ now: () => new Date(clock), config: { allowRealSubmit: true } });
});
afterAll(() => api.close());
beforeEach(async () => {
  clock = START;
  const person = await api.signup(`sending-${++n}@example.com`);
  cookie = person.cookie;
  userId = person.user.id;
});

const later = (ms: number) => { clock += ms; };
const post = (path: string, body: unknown = {}, as = cookie) => api.call("POST", path, { cookie: as, body });
const mode = async (body: unknown) => (await api.call("PUT", "/api/sending", { cookie, body })).json;
const view = async () => (await api.call("GET", "/api/sending", { cookie })).json;
const item = async (id: string): Promise<Item> => (await view()).items.find((i: Item) => i.applicationId === id);
const next = async (held: { id: string; lease: string }[] = []): Promise<Next> => (await post("/api/sending/next", { version: "0.3.0", held: held.map(({ id, lease }) => ({ id, lease })) })).json;
const row = async (id: string) => (await api.db.select().from(applications).where(eq(applications.id, id)))[0]!;

/** An approved, prepared application on a job system, as the preparation leaves it. */
async function ready(atsType: "lever" | "ashby" | "greenhouse" = "lever", over: Partial<typeof applications.$inferInsert> = {}, company?: string) {
  const { job } = await seedJob(api.db);
  const where = company ?? `acme${job.externalId}`;
  await api.db.update(jobs).set({ atsType, applyUrl: `https://${atsType === "ashby" ? "jobs.ashbyhq.com" : "jobs.lever.co"}/${where}/${job.externalId}` }).where(eq(jobs.id, job.id));
  return seedApplication(api.db, userId, job.id, { status: "ready_to_finish", resumeId: crypto.randomUUID(), approvedAt: new Date(clock - 86_400_000 * 2), receipt: { needsUser: { kind: "own_chrome" } }, ...over });
}
const start = (...ids: string[]) => post("/api/sending/start", { applicationIds: ids });
/** One application, in line and open in this Chrome. */
async function opened(atsType?: "lever" | "ashby" | "greenhouse") {
  await mode({ mode: "on" });
  const app = await ready(atsType);
  await start(app.id);
  const { open } = await next();
  expect(open.map((o) => o.id)).toEqual([app.id]);
  return { id: app.id, lease: open[0]!.lease };
}
const press = async (h: { id: string; lease: string }) => (await post(`/api/sending/${h.id}/press`, { lease: h.lease })).json;

describe("the line", () => {
  it("is off until the person turns it on, and nothing approved before is in it", async () => {
    const app = await ready();
    expect(await view()).toMatchObject({ mode: "off", connected: false, limits: { used: 0, waiting: 25, filling: 5, perCompany: 1, tabs: 10 } });
    expect((await start(app.id)).status).toBe(409);
    expect(await mode({ mode: "on" })).toMatchObject({ mode: "on" });
    expect(await item(app.id)).toMatchObject({ state: "ready", canCancel: true });
    expect((await next()).open).toEqual([]);
    expect((await start(app.id)).status).toBe(200);
    expect(await item(app.id)).toMatchObject({ state: "waiting", reason: "next" });
    const { open } = await next();
    expect(open).toMatchObject([{ id: app.id, applyUrl: expect.stringMatching(/^https:\/\/jobs\.lever\.co\/.*\/apply$/) }]);
    expect(await item(app.id)).toMatchObject({ state: "filling", tab: true });
  });

  it("Apply puts it in line at once and it opens when it is prepared; autopilot's approval does not", async () => {
    await mode({ mode: "on" });
    const { job } = await seedJob(api.db);
    const made = await post("/api/applications", { jobId: job.id, send: true });
    expect(made.status).toBe(201);
    expect(await item(made.json.id)).toMatchObject({ state: "preparing", canCancel: true });
    expect((await next()).open).toEqual([]);
    await transitionApplication(api.db, made.json.id, "preparing");
    await api.db.update(applications).set({ resumeId: crypto.randomUUID() }).where(eq(applications.id, made.json.id));
    await transitionApplication(api.db, made.json.id, "prepared");
    await approveAndSubmit(api.db, made.json.id, { now: new Date(clock) });
    expect((await next()).open.map((o) => o.id)).toEqual([made.json.id]);

    const auto = await ready("lever", { status: "prepared", approvedAt: null, resumeId: crypto.randomUUID() });
    await approveAndSubmit(api.db, auto.id, { now: new Date(clock) });
    expect(await item(auto.id)).toMatchObject({ state: "ready" });
  });

  it("fills five at once, one per company; tabs that wait for the person take none of the five, until ten wait", async () => {
    await mode({ mode: "on" });
    const apps = [];
    for (let i = 0; i < 18; i++) apps.push(await ready());
    const twin = await seedJob(api.db);
    const [first] = await api.db.select().from(jobs).where(eq(jobs.id, apps[0]!.jobId));
    await api.db.update(jobs).set({ companyId: first!.companyId, atsType: "lever", applyUrl: "https://jobs.lever.co/acme/twin" }).where(eq(jobs.id, twin.job.id));
    const same = await seedApplication(api.db, userId, twin.job.id, { status: "ready_to_finish", approvedAt: new Date(clock) });
    await start(apps[0]!.id, same.id, ...apps.slice(1).map((a) => a.id));

    let held = (await next()).open;
    expect(held).toHaveLength(5);
    expect(held.map((h) => h.id)).not.toContain(same.id);
    expect(await item(same.id)).toMatchObject({ state: "waiting", reason: "company" });
    expect((await next(held)).open).toEqual([]);
    // Another computer gets none of these either.
    expect((await next()).open).toEqual([]);

    for (let i = 0; i < SENDING.tabs; i++) {
      const h = held[i]!;
      expect((await post(`/api/sending/${h.id}/state`, { lease: h.lease, state: "needs_captcha" })).status).toBe(200);
      const more = (await next(held)).open;
      // The one that waits is replaced at once.
      expect(more).toHaveLength(i < SENDING.tabs - 1 ? 1 : 0);
      held = [...held, ...more];
    }
    // Ten wait for the person; those already being filled go on, and no new one opens.
    const open = held.length;
    expect((await view()).items.filter((i: Item) => i.state === "needs_captcha")).toHaveLength(SENDING.tabs);
    expect((await next(held)).open).toEqual([]);
    expect(open).toBeLessThanOrEqual(SENDING.tabs + SENDING.filling);
    expect((await view()).items.filter((i: Item) => i.reason === "tabs_waiting").length).toBeGreaterThan(0);
    // The person passed one: a place is free again.
    await post(`/api/sending/${held[0]!.id}/state`, { lease: held[0]!.lease, state: "closed" });
    expect((await next(held.slice(1))).held.every((h) => h.do === "go")).toBe(true);
  });

  it("takes 25 and says so at the next Apply", async () => {
    await mode({ mode: "on" });
    const ids = [];
    for (let i = 0; i < SENDING.waiting; i++) ids.push((await ready()).id);
    expect((await start(...ids)).status).toBe(200);
    const { job } = await seedJob(api.db);
    const full = await post("/api/applications", { jobId: job.id, send: true });
    expect(full).toMatchObject({ status: 429, json: { error: expect.stringContaining("25 applications are already waiting") } });
    expect(await api.db.select().from(applications).where(eq(applications.jobId, job.id))).toEqual([]);
    expect((await start((await ready()).id)).status).toBe(429);
    // Off: the line is empty and Apply works as before.
    await mode({ mode: "off" });
    expect(await item(ids[0]!)).toMatchObject({ state: "ready" });
    expect((await post("/api/applications", { jobId: job.id, send: true })).status).toBe(201);
  });

  it("paused, the whole of Nori paused, Chrome closed: it says which, and keeps the place", async () => {
    await mode({ mode: "on" });
    const app = await ready();
    await start(app.id);
    await next().then(async ({ open }) => post(`/api/sending/${app.id}/state`, { lease: open[0]!.lease, state: "closed" }));
    await start(app.id);
    await mode({ mode: "paused" });
    expect(await item(app.id)).toMatchObject({ state: "waiting", reason: "paused" });
    expect(await next()).toMatchObject({ on: false, open: [] });
    await mode({ mode: "on" });
    await api.db.update(profiles).set({ preferences: { sending: { mode: "on" }, noriPaused: true } }).where(eq(profiles.userId, userId));
    expect(await item(app.id)).toMatchObject({ state: "waiting", reason: "paused" });
    await api.db.update(profiles).set({ preferences: { sending: { mode: "on" } } }).where(eq(profiles.userId, userId));
    later(SENDING.seenMs + 1);
    expect(await view()).toMatchObject({ connected: false });
    expect(await item(app.id)).toMatchObject({ state: "waiting", reason: "chrome_closed" });
    expect((await next()).open).toHaveLength(1);
  });

  it("two computers never hold the same one; a silent one loses it, and its late word counts for nothing", async () => {
    await mode({ mode: "on" });
    const app = await ready();
    await start(app.id);
    const [a, b] = await Promise.all([next(), next()]);
    const all = [...a.open, ...b.open];
    expect(all).toHaveLength(1);
    const old = all[0]!;
    later(SENDING.leaseMs - 1000);
    expect((await next()).open).toEqual([]);
    later(2000);
    const now = (await next()).open[0]!;
    expect(now.id).toBe(app.id);
    expect((await next([old])).held).toEqual([{ id: app.id, do: "stop" }]);
    expect(await press(old)).toEqual({ press: false, why: "gone" });
    expect(await press(now)).toEqual({ press: true });
  });

  it("a computer that was only asleep keeps what it holds", async () => {
    const h = await opened();
    later(SENDING.leaseMs * 5);
    expect((await next([h])).held).toEqual([{ id: h.id, do: "go" }]);
    expect(await press(h)).toEqual({ press: true });
  });

  it("is each person's own", async () => {
    const h = await opened();
    const other = await api.signup(`sending-other-${n}@example.com`);
    for (const [path, body] of [["press", { lease: h.lease }], ["code", { lease: h.lease }], ["state", { lease: h.lease, state: "closed" }], ["result", { lease: h.lease, result: "refused", message: "no" }]] as const) {
      const res = await post(`/api/sending/${h.id}/${path}`, body, other.cookie);
      expect(path === "press" ? res.json : res.status, path).toEqual(path === "press" ? { press: false, why: "gone" } : 409);
    }
    expect((await post("/api/sending/start", { applicationIds: [h.id] }, other.cookie)).status).toBe(404);
    expect((await api.call("GET", "/api/sending")).status).toBe(401);
    expect(await item(h.id)).toMatchObject({ state: "filling" });
  });
});

describe("the press", () => {
  it("is allowed once, with the marker stored first, whoever asks and however often", async () => {
    const h = await opened();
    const answers = await Promise.all([press(h), press(h), press(h)]);
    expect(answers.filter((a) => a.press)).toHaveLength(1);
    expect(answers.filter((a) => !a.press)).toEqual([{ press: false, why: "pressed" }, { press: false, why: "pressed" }]);
    expect((await row(h.id)).receipt).toMatchObject({ submitClicked: true, chromeClickedAt: new Date(clock).toISOString() });
    expect(await item(h.id)).toMatchObject({ state: "sending", canCancel: false });
    expect((await post(`/api/applications/${h.id}/cancel`)).status).toBe(409);
    expect((await post(`/api/applications/${h.id}/retry`)).status).toBe(409);

    const [job] = await api.db.select().from(jobs).where(eq(jobs.id, (await row(h.id)).jobId));
    // Twice: the extension says it again when the first answer took too long.
    for (let i = 0; i < 2; i++) {
      const done = await post(`/api/applications/${h.id}/extension-complete`, { submitted: true, detected: true, confirmationText: "Application submitted!", confirmationUrl: `${new URL(job!.applyUrl).origin}/x/thanks`, changes: [] });
      expect(done).toMatchObject({ status: 200, json: { status: "submitted" } });
    }
    expect(await item(h.id)).toMatchObject({ state: "sent" });
    expect((await view()).today.sent).toBe(1);
    expect((await next([h])).held).toEqual([{ id: h.id, do: "stop" }]);
  });

  it("the person can read what was answered after it went out", async () => {
    const h = await opened("greenhouse");
    const question = { id: "field:why", text: "Why this team?", type: "textarea", options: [], required: true };
    const [app] = await api.db.select().from(applications).where(eq(applications.id, h.id));
    await api.db.update(applications).set({ answers: { "field:why": "Because of the work." }, receipt: { ...app!.receipt, prepared: { questions: [question] } } }).where(eq(applications.id, h.id));
    expect(await press(h)).toMatchObject({ press: true });
    expect((await post(`/api/sending/${h.id}/result`, { lease: h.lease, result: "unsure", message: "No word" })).status).toBe(200);
    const shown = async () => (await api.call("GET", `/api/applications/${h.id}`, { cookie })).json.application;
    expect(await shown()).toMatchObject({ status: "needs_user", review: [{ text: "Why this team?", value: "Because of the work." }] });
    expect((await post(`/api/applications/${h.id}/marked-sent`)).status).toBe(200);
    expect(await shown()).toMatchObject({ status: "submitted", review: [{ text: "Why this team?", value: "Because of the work." }] });
  });

  it("is refused when cancelled, off, paused or over the day's limit, and by a server that does not send", async () => {
    const h = await opened();
    await mode({ mode: "paused" });
    expect(await press(h)).toEqual({ press: false, why: "paused" });
    await mode({ mode: "on" });
    api.config.allowRealSubmit = false;
    expect(await press(h)).toEqual({ press: false, why: "limit_off" });
    expect(await item(h.id)).toMatchObject({ state: "waiting", reason: "limit_off" });
    api.config.allowRealSubmit = true;
    await api.db.update(profiles).set({ dailyCap: 1 }).where(eq(profiles.userId, userId));
    await ready("lever", { status: "submitted", submittedAt: new Date(clock) });
    expect(await press(h)).toEqual({ press: false, why: "daily_limit" });
    expect(await item(h.id)).toMatchObject({ state: "waiting", reason: "daily_limit" });
    later(86_400_000);
    expect(await press(h)).toMatchObject({ press: true });

    const c = await ready();
    await api.db.update(profiles).set({ dailyCap: 20 }).where(eq(profiles.userId, userId));
    await start(c.id);
    const [held] = (await next([h])).open;
    expect((await post(`/api/applications/${c.id}/cancel`)).status).toBe(200);
    expect(await press(held!)).toEqual({ press: false, why: "gone" });
    expect((await next([held!])).held).toEqual([{ id: c.id, do: "stop" }]);
    expect(await item(c.id)).toMatchObject({ state: "stopped", message: "Cancelled by you" });
  });

  it("cancel and press at the same moment: one of them wins", async () => {
    for (let i = 0; i < 5; i++) {
      const h = await opened();
      const [answer, cancel] = await Promise.all([press(h), post(`/api/applications/${h.id}/cancel`)]);
      expect(answer.press).toBe(cancel.status === 409);
      expect((await row(h.id)).status).toBe(answer.press ? "ready_to_finish" : "failed");
      if (answer.press) await post(`/api/applications/${h.id}/marked-sent`);
    }
  });

  it("no word after it: unsure, never opened again, and the employer's late confirmation still counts", async () => {
    const h = await opened();
    await press(h);
    later(SENDING.leaseMs + 1);
    expect((await next()).open).toEqual([]);
    expect(await item(h.id)).toMatchObject({ state: "unsure", canCancel: false });
    expect((await start(h.id)).status).toBe(200);
    expect(await item(h.id)).toMatchObject({ state: "unsure" });
    const [job] = await api.db.select().from(jobs).where(eq(jobs.id, (await row(h.id)).jobId));
    expect((await post(`/api/applications/${h.id}/extension-complete`, { submitted: true, detected: true, confirmationText: "Thanks", confirmationUrl: `${new URL(job!.applyUrl).origin}/x/thanks` })).status).toBe(200);
    expect(await item(h.id)).toMatchObject({ state: "sent" });
  });

  it("the person says it did not arrive: only then can it go in line again", async () => {
    const h = await opened();
    await press(h);
    expect((await post(`/api/sending/${h.id}/state`, { lease: h.lease, state: "closed" })).status).toBe(200);
    expect(await item(h.id)).toMatchObject({ state: "unsure" });
    expect((await post(`/api/applications/${h.id}/not-sent`)).status).toBe(200);
    expect((await row(h.id)).receipt?.chromeClickedAt).toBeUndefined();
    // Not by itself: it waits for their Send.
    expect(await item(h.id)).toMatchObject({ state: "ready" });
    expect((await next()).open).toEqual([]);
    await start(h.id);
    expect((await next()).open.map((o) => o.id)).toEqual([h.id]);
  });

  it("the person's own Submit in the tab counts as the press", async () => {
    const h = await opened();
    expect((await post(`/api/applications/${h.id}/extension-clicked`, { lease: h.lease })).status).toBe(200);
    expect(await press(h)).toEqual({ press: false, why: "pressed" });
    expect(await item(h.id)).toMatchObject({ state: "sending" });
    later(SENDING.leaseMs + 1);
    expect(await item(h.id)).toMatchObject({ state: "unsure" });
    expect((await next()).open).toEqual([]);
    expect((await post(`/api/applications/${h.id}/not-sent`)).status).toBe(200);
    expect(await item(h.id)).toMatchObject({ state: "ready" });
  });

  it("Stop holds: over a reload, a press on its way, a closed Chrome and another computer, until the person says so", async () => {
    const h = await opened(), say = (state: string) => post(`/api/sending/${h.id}/state`, { lease: h.lease, state });
    expect((await say("stopped")).status).toBe(200);
    // The page loaded again says it is filling, and might ask to press.
    expect((await say("filling")).status).toBe(200);
    expect(await press(h)).toEqual({ press: false, why: "stopped" });
    expect(await item(h.id)).toMatchObject({ state: "needs_page", tab: true });
    await say("resumed");
    expect(await item(h.id)).toMatchObject({ state: "filling" });
    await say("stopped");

    later(SENDING.leaseMs + 1000);
    expect((await next()).open).toEqual([]);
    expect(await item(h.id)).toMatchObject({ state: "ready", tab: false });
    expect((await view()).limits.used).toBe(0);
    expect((await row(h.id)).receipt?.submitClicked).toBeUndefined();
    expect((await start(h.id)).status).toBe(200);
    expect((await next()).open.map((o) => o.id)).toEqual([h.id]);
  });

  it("stopped and left: it can be cleared off the board", async () => {
    const h = await opened();
    await post(`/api/sending/${h.id}/state`, { lease: h.lease, state: "stopped" });
    later(SENDING.leaseMs + 1000);
    expect((await post(`/api/sending/${h.id}/clear`)).status).toBe(200);
    expect(await item(h.id)).toBeUndefined();
  });

  it("a form no tab can open leaves the line with the reason, once", async () => {
    const h = await opened();
    await post(`/api/sending/${h.id}/state`, { lease: h.lease, state: "cannot_open", message: "On another site." });
    expect(await item(h.id)).toMatchObject({ state: "needs_page", message: "On another site.", tab: false });
    later(SENDING.leaseMs + 1000);
    expect((await next()).open).toEqual([]);
  });

  it("the resume does not change while its form is open", async () => {
    const h = await opened();
    expect((await post(`/api/applications/${h.id}/resume`)).status).toBe(409);
    await post(`/api/sending/${h.id}/state`, { lease: h.lease, state: "closed" });
    expect((await post(`/api/applications/${h.id}/resume`)).status).toBe(202);
  });

  it("closing the tab before it takes it out of the line", async () => {
    const h = await opened();
    await post(`/api/sending/${h.id}/state`, { lease: h.lease, state: "closed" });
    expect(await item(h.id)).toMatchObject({ state: "ready", tab: false });
    expect((await next()).open).toEqual([]);
  });
});

/** A prepared form: one sentence Nori wrote, one answer of the person's own. */
const WHY = "field:why", NAME = "field:name";
const written = (value = "I like small teams.", notes = true) => ({
  answers: { [WHY]: value, [NAME]: "Alex Rivera" },
  receipt: {
    needsUser: { kind: "own_chrome" },
    prepared: {
      questions: [{ id: WHY, text: "Why us?", type: "textarea", options: [], required: true }, { id: NAME, text: "Full name", type: "text", options: [], required: true }],
      drafted: [],
      ...(notes ? { notes: { [WHY]: { group: "drafted", value }, [NAME]: { group: "known", value: "Alex Rivera" } } } : {}),
    },
  },
});
const COUNTED = ["preparing", "needs_answers", "needs_check", "waiting", "filling", "needs_captcha", "needs_page", "awaiting_code"];

describe("answers Nori wrote", () => {
  const approve = (id: string, answers?: Record<string, string>) => post(`/api/applications/${id}/approve`, answers ? { answers } : {});

  it("nothing waits to be read unless they ask for it, and every other change keeps the switch", async () => {
    expect(await view()).toMatchObject({ mode: "off", asked: false, showWritten: false });
    // Off by choice is an answer: nobody asks again.
    expect(await mode({ mode: "off" })).toMatchObject({ mode: "off", asked: true });
    expect(await mode({ showWritten: true })).toMatchObject({ mode: "off", showWritten: true });
    expect(await mode({ mode: "on" })).toMatchObject({ mode: "on", showWritten: true });
    await mode({ showWritten: false });
    await api.db.update(profiles).set({ preferences: { sending: { mode: "on", showWritten: false, pausedSystems: { lever: { since: "x", message: "y" } } } } }).where(eq(profiles.userId, userId));
    expect(await mode({ resume: "lever" })).toMatchObject({ showWritten: false, pausedSystems: [] });
    expect(await mode({ showWritten: true })).toMatchObject({ mode: "on", showWritten: true });
  });

  it("by itself nothing waits: what Nori wrote goes straight out", async () => {
    await mode({ mode: "on" });
    const app = await ready("lever", written());
    await start(app.id);
    const [h] = (await next()).open;
    expect(await press(h!)).toEqual({ press: true });
  });

  it("wait in needs_check and open no tab until they are read; the approval with a change goes out as changed", async () => {
    await mode({ mode: "on" });
    await mode({ showWritten: true });
    const app = await ready("lever", written());
    await start(app.id);
    expect(await item(app.id)).toMatchObject({ state: "needs_check", tab: false, canCancel: true });
    expect((await next()).open).toEqual([]);
    expect((await approve(app.id, { [WHY]: "I know your product." })).status).toBe(200);
    expect((await row(app.id)).answers).toMatchObject({ [WHY]: "I know your product." });
    expect(await item(app.id)).toMatchObject({ state: "waiting" });
    const [h] = (await next()).open;
    expect(await press(h!)).toEqual({ press: true });
  });

  it("Apply on a prepared one is not a reading; several are read with one press", async () => {
    await mode({ mode: "on" });
    await mode({ showWritten: true });
    const a = await ready("lever", { ...written(), status: "prepared", approvedAt: null, resumeId: crypto.randomUUID() });
    expect((await post("/api/applications", { jobId: a.jobId, send: true })).status).toBe(200);
    const b = await ready("lever", written());
    await start(b.id);
    expect([(await item(a.id)).state, (await item(b.id)).state]).toEqual(["needs_check", "needs_check"]);
    // Sent twice by a double click, or by a second Nori tab: nobody has read anything.
    await start(a.id, b.id);
    expect((await next()).open).toEqual([]);
    expect((await post("/api/sending/start", { applicationIds: [a.id, b.id], read: [a.id, b.id] })).status).toBe(200);
    expect((await next()).open.map((o) => o.id).sort()).toEqual([a.id, b.id].sort());
  });

  it("a sentence for a question the form no longer has is not handed to the page", async () => {
    await mode({ mode: "on" });
    const old = written(), app = await ready("lever", {
      answers: { [NAME]: "Alex Rivera", "field:gone": "I like small teams." },
      receipt: { ...old.receipt, prepared: { questions: old.receipt.prepared.questions.filter((q) => q.id === NAME), drafted: [{ key: "gone", label: "Why us?", value: "I like small teams." }], notes: { [NAME]: { group: "known", value: "Alex Rivera" } } } },
    });
    await start(app.id);
    const [h] = (await next()).open;
    const { answers } = (await post(`/api/sending/${app.id}/bundle`, { lease: h!.lease })).json;
    expect(answers).toMatchObject({ [NAME]: "Alex Rivera" });
    expect(Object.values(answers)).not.toContain("I like small teams.");
  });

  it("turned off, the ones that wait go on waiting and a new one goes straight on", async () => {
    await mode({ mode: "on" });
    await mode({ showWritten: true });
    const old = await ready("lever", written());
    await start(old.id);
    await mode({ showWritten: false });
    const fresh = await ready("lever", written());
    await start(fresh.id);
    expect((await item(old.id)).state).toBe("needs_check");
    expect((await next()).open.map((o) => o.id)).toEqual([fresh.id]);
    await approve(old.id);
    expect((await next()).open.map((o) => o.id)).toEqual([old.id]);
  });

  it("turned on while a tab is open: no press, the tab stops, and it opens again after the reading", async () => {
    await mode({ mode: "on" });
    await mode({ showWritten: false });
    const app = await ready("lever", written());
    await start(app.id);
    const [h] = (await next()).open;
    await mode({ showWritten: true });
    expect(await press(h!)).toEqual({ press: false, why: "check" });
    expect((await next([h!])).held).toEqual([{ id: app.id, do: "stop" }]);
    expect(await item(app.id)).toMatchObject({ state: "needs_check", tab: false });
    await approve(app.id);
    expect(await press(h!)).toEqual({ press: false, why: "gone" });
    const [again] = (await next()).open;
    expect(await press(again!)).toEqual({ press: true });
  });

  it("a change that comes when the form is open is refused, not lost silently", async () => {
    await mode({ mode: "on" });
    await mode({ showWritten: true });
    const app = await ready("lever", written());
    await start(app.id);
    await approve(app.id);
    await next();
    expect((await approve(app.id, { [WHY]: "Too late." })).status).toBe(409);
    expect((await row(app.id)).answers).toMatchObject({ [WHY]: "I like small teams." });
    // The same press twice is fine.
    expect((await approve(app.id)).status).toBe(200);
  });

  it("prepared before Nori kept where answers come from: a text answer waits until it is read; a form not read ahead does not", async () => {
    await mode({ mode: "on" });
    await mode({ showWritten: true });
    const old = await ready("lever", written("I like small teams.", false));
    const blind = await ready("lever");
    await start(old.id, blind.id);
    expect((await item(old.id)).state).toBe("needs_check");
    expect((await next()).open.map((o) => o.id)).toEqual([blind.id]);
    await approve(old.id);
    expect((await next()).open.map((o) => o.id)).toEqual([old.id]);
  });

  it("an approval that cannot go on leaves nothing in line", async () => {
    await mode({ mode: "on" });
    const early = await ready("lever", { status: "queued", approvedAt: null });
    expect((await approve(early.id)).status).toBe(409);
    expect((await approve(early.id, { [WHY]: "x" })).status).toBe(409);
    expect(await api.db.select().from(applicationSends).where(eq(applicationSends.applicationId, early.id))).toEqual([]);
  });

  it("the questions of an item say where a suggestion comes from", async () => {
    await mode({ mode: "on" });
    const q = { id: WHY, text: "Why us?", type: "textarea", options: [], required: true, group: "ask", suggestion: "Small teams.", reason: "Only you know this.", basis: ["Worked in a team of four"] } as const;
    const app = await ready("lever", { status: "needs_user", pendingQuestions: [{ ...q, options: [], basis: [...q.basis] }] });
    await start(app.id);
    expect(await item(app.id)).toMatchObject({ state: "needs_answers", questions: [q] });
  });
});

describe("the count and the daily limit", () => {
  it("counts what is on its way, and nothing that is pressed, over or not in line", async () => {
    await mode({ mode: "on" });
    const same = async (n: number) => {
      const v = await view();
      expect(v.limits.used).toBe(v.items.filter((i: Item & { outside?: true }) => COUNTED.includes(i.state) && !i.outside).length);
      expect(v.limits.used).toBe(n);
    };
    await ready("lever", { status: "prepared", approvedAt: new Date(clock), resumeId: crypto.randomUUID() });
    await same(0);
    const ids = [(await ready("lever", written())).id, (await ready()).id, (await ready()).id, (await ready()).id];
    await start(...ids);
    await same(4);
    const { open } = await next();
    await post(`/api/sending/${open[0]!.id}/state`, { lease: open[0]!.lease, state: "needs_captcha" });
    await post(`/api/sending/${open[1]!.id}/state`, { lease: open[1]!.lease, state: "needs_page" });
    await same(4);
    expect(await press(open[2]!)).toEqual({ press: true });
    await same(3);
    await post(`/api/sending/${open[2]!.id}/result`, { lease: open[2]!.lease, result: "refused", message: "Not in your country" });
    await same(3);
    await post(`/api/applications/${ids[0]}/cancel`);
    await same(2);
  });

  it("Apply joins the line past the daily limit; the limit holds at the press, and a send counts once", async () => {
    await mode({ mode: "on" });
    await api.db.update(profiles).set({ dailyCap: 1 }).where(eq(profiles.userId, userId));
    const a = await ready(), b = await ready();
    await start(a.id, b.id);
    const [h] = (await next()).open;
    expect(await press(h!)).toEqual({ press: true });
    expect((await view()).today).toMatchObject({ sent: 1, limit: 1 });
    const { job } = await seedJob(api.db);
    expect((await post("/api/applications", { jobId: job.id, send: true })).status).toBe(201);
    expect((await next([h!])).open).toEqual([]);
    expect(await item(b.id)).toMatchObject({ state: "waiting", reason: "daily_limit" });
    // Confirmed after midnight: still one send, of the day it was pressed.
    later(20 * 3_600_000);
    await transitionApplication(api.db, a.id, "submitted", { now: new Date(clock), receipt: { confirmationText: "Thank you" } });
    expect((await view()).today.sent).toBe(0);
    expect((await next()).open.map((o) => o.id)).toEqual([b.id]);
    // Off: the limit stops Apply, as always.
    await mode({ mode: "off" });
    await ready("lever", { approvedAt: new Date(clock) });
    const other = await seedJob(api.db);
    expect((await post("/api/applications", { jobId: other.job.id, send: true })).status).toBe(429);
  });
});

describe("what the page needs", () => {
  const question = { id: "field:Why us?", text: "Why us?", type: "textarea", options: [], required: true };

  it("Apply opens the form although answers are missing: the person fills them in there", async () => {
    await mode({ mode: "on" });
    const parked = await ready("lever", { status: "needs_user", approvedAt: null, pendingQuestions: [question], error: "The form asks 1 question only you can answer." });
    expect((await post("/api/applications", { jobId: parked.jobId, send: true })).status).toBe(200);
    expect(await row(parked.id)).toMatchObject({ status: "ready_to_finish", pendingQuestions: [], receipt: { leftForPage: ["Why us?"] } });
    const [h] = (await next()).open;
    expect(h!.id).toBe(parked.id);
    await post(`/api/sending/${h!.id}/state`, { lease: h!.lease, state: "needs_page", message: "One thing needs you: “Why us?”." });
    expect(await item(h!.id)).toMatchObject({ state: "needs_page", tab: true, message: expect.stringContaining("Why us?") });
    await post(`/api/sending/${h!.id}/state`, { lease: h!.lease, state: "filling" });
    expect(await press(h!)).toEqual({ press: true });
  });

  it("not in line, a missing answer waits in Nori as before", async () => {
    const parked = await ready("lever", { status: "needs_user", pendingQuestions: [question] });
    expect((await approveAndSubmit(api.db, parked.id, { by: "user", now: new Date(clock) })).ok).toBe(false);
    expect(await row(parked.id)).toMatchObject({ status: "needs_user", pendingQuestions: [question] });
  });

  it("a check for humans before and after the press; after it nothing but the page's answer moves it on", async () => {
    const h = await opened();
    await post(`/api/sending/${h.id}/state`, { lease: h.lease, state: "needs_captcha", message: "A check" });
    expect(await item(h.id)).toMatchObject({ state: "needs_captcha", message: "A check", canCancel: true, tab: true });
    await post(`/api/sending/${h.id}/state`, { lease: h.lease, state: "filling" });
    expect(await item(h.id)).toMatchObject({ state: "filling" });
    await press(h);
    await post(`/api/sending/${h.id}/state`, { lease: h.lease, state: "needs_captcha" });
    expect(await item(h.id)).toMatchObject({ state: "needs_captcha", canCancel: false });
    await post(`/api/sending/${h.id}/state`, { lease: h.lease, state: "filling" });
    expect(await item(h.id)).toMatchObject({ state: "sending" });
    expect(await press(h)).toEqual({ press: false, why: "pressed" });
  });

  const mail = (applicationId: string | null, code: string, from = "no-reply@greenhouse.io") => api.db.insert(inboxMessages).values({
    userId, applicationId, kind: "verification_code", code, fromAddress: from, messageId: `m-${code}-${n}`, subject: "Your code", meta: { trusted: true }, receivedAt: new Date(clock),
  });
  const code = async (h: { id: string; lease: string }) => (await post(`/api/sending/${h.id}/code`, { lease: h.lease })).json;

  it("an emailed code allows exactly one more press, and a wrong one asks for the next", async () => {
    const h = await opened();
    await press(h);
    later(2000);
    expect(await code(h)).toEqual({ code: null, waiting: true });
    expect(await item(h.id)).toMatchObject({ state: "awaiting_code", reason: null });
    expect(await press(h)).toEqual({ press: false, why: "pressed" });
    await mail(h.id, "4321");
    expect(await code(h)).toEqual({ code: "4321" });
    expect(await press(h)).toEqual({ press: true });
    expect(await press(h)).toEqual({ press: false, why: "pressed" });
    // Asked again: the used code is not handed out twice.
    expect(await code(h)).toEqual({ code: null, waiting: true });
    later(SENDING.codeMs + 1);
    await next([h]);
    expect(await code(h)).toEqual({ code: null, waiting: false });
    expect(await item(h.id)).toMatchObject({ state: "awaiting_code", reason: "no_code" });
    // Typed on the board.
    expect((await post(`/api/applications/${h.id}/code`, { code: "99 88" })).status).toBe(200);
    expect(await code(h)).toEqual({ code: "9988" });
    expect(await press(h)).toEqual({ press: true });
  });

  it("mail that could be another form's code is not used", async () => {
    const a = await opened("greenhouse");
    const b = await ready("greenhouse");
    await start(b.id);
    const other = (await next([a])).open[0]!;
    await press(a);
    await press(other);
    await mail(null, "1111");
    expect(await code(a)).toEqual({ code: null, waiting: true });
    await mail(a.id, "2222");
    expect(await code(a)).toEqual({ code: "2222" });
  });

  it("a refusal keeps the site's words and is never pressed again; one that reads like a bot check pauses that system", async () => {
    const h = await opened("ashby");
    await press(h);
    const words = "Your application submission was flagged as possible spam.";
    expect((await post(`/api/sending/${h.id}/result`, { lease: h.lease, result: "refused", message: words })).status).toBe(200);
    expect(await item(h.id)).toMatchObject({ state: "refused", message: expect.stringContaining(words), tab: false });
    expect(await press(h)).toEqual({ press: false, why: "gone" });
    // The person may still send it themselves, as today.
    expect((await api.call("GET", `/api/applications/${h.id}/autofill-bundle`, { cookie })).status).toBe(200);
    expect((await view()).pausedSystems).toMatchObject([{ ats: "ashby", message: words }]);

    const ashby = await ready("ashby"), lever = await ready("lever");
    await start(ashby.id, lever.id);
    const { open } = await next();
    expect(open.map((o) => o.id)).toEqual([lever.id]);
    expect(await item(ashby.id)).toMatchObject({ state: "waiting", reason: "system_paused" });
    expect(await mode({ resume: "ashby" })).toMatchObject({ pausedSystems: [], mode: "on" });
    expect((await next(open)).open.map((o) => o.id)).toEqual([ashby.id]);
    const events = await api.db.select().from(runEvents).where(eq(runEvents.applicationId, h.id));
    expect(events.map((e) => e.step)).toEqual(expect.arrayContaining(["send_queued", "send_opened", "chrome_submit", "system_paused"]));

    await press(open[0]!);
    await post(`/api/sending/${lever.id}/result`, { lease: open[0]!.lease, result: "refused", message: "Phone: enter a valid number" });
    expect((await view()).pausedSystems).toEqual([]);
  });

  it("a job that closed meanwhile is not opened", async () => {
    await mode({ mode: "on" });
    const app = await ready();
    await start(app.id);
    await api.db.update(jobs).set({ closedAt: new Date(clock) }).where(eq(jobs.id, app.jobId));
    expect((await next()).open).toEqual([]);
    expect(await item(app.id)).toMatchObject({ state: "stopped", message: "This job has closed" });
    expect(await api.db.select().from(applicationSends).where(eq(applicationSends.applicationId, app.id))).toHaveLength(1);
  });
});

/** Found by a review that looked only for a second send, an unread or unapproved one, and dead ends. */
describe("never twice, never by accident, never stuck", () => {
  const mail = (applicationId: string, code: string) => api.db.insert(inboxMessages).values({ userId, applicationId, kind: "verification_code", code, fromAddress: "no-reply@greenhouse.io", messageId: `m${++n}`, subject: "Code", meta: { trusted: true }, receivedAt: new Date(clock) });
  const code = (h: { id: string; lease: string }) => post(`/api/sending/${h.id}/code`, { lease: h.lease });
  /** Pressed, and the site asked for a code. */
  async function asked() {
    const h = await opened("greenhouse");
    await press(h);
    later(2000);
    expect((await code(h)).json).toMatchObject({ code: null });
    return h;
  }
  const nothingOpens = async (id: string) => {
    later(SENDING.leaseMs + 1);
    expect((await next()).open).toEqual([]);
    expect(await item(id)).toMatchObject({ state: "unsure" });
    expect((await post(`/api/applications/${id}/retry`)).status).toBe(409);
    await start(id);
    expect((await next()).open).toEqual([]);
  };

  it("the tab is gone while its form waited for a code: Nori does not start over, the person says what became of it", async () => {
    const h = await asked();
    await nothingOpens(h.id);
    expect(await item(h.id)).toMatchObject({ canCancel: false, message: expect.stringContaining("still wanted an emailed code") });
    expect((await post(`/api/applications/${h.id}/not-sent`)).status).toBe(200);
    await start(h.id);
    expect(await press((await next()).open[0]!)).toEqual({ press: true });
  });

  it("cancelled while a code is awaited: the same, and the tab is told to stop", async () => {
    const h = await asked();
    expect(await item(h.id)).toMatchObject({ state: "awaiting_code", canCancel: true });
    expect((await post(`/api/applications/${h.id}/cancel`)).status).toBe(200);
    expect(await press(h)).toEqual({ press: false, why: "gone" });
    expect((await next([h])).held).toEqual([{ id: h.id, do: "stop" }]);
    await nothingOpens(h.id);
  });

  it("the person types the code and presses Submit: that is a press, also when Nori asks for the code a moment later", async () => {
    const h = await asked();
    expect((await post(`/api/applications/${h.id}/extension-clicked`, { lease: h.lease })).status).toBe(200);
    expect((await code(h)).status).toBe(409);
    expect(await press(h)).toEqual({ press: false, why: "pressed" });
    expect((await post(`/api/applications/${h.id}/cancel`)).status).toBe(409);
    expect((await post(`/api/applications/${h.id}/not-sent`)).status).toBe(409);
    await nothingOpens(h.id);
  });

  it.each(["off", "cancelled"])("%s while the code is awaited, and the person enters it in the open tab: that is a press too", async (how) => {
    const h = await asked();
    if (how === "off") { await mode({ mode: "off" }); await mode({ mode: "on" }); }
    else expect((await post(`/api/applications/${h.id}/cancel`)).status).toBe(200);
    expect((await post(`/api/applications/${h.id}/extension-clicked`)).status).toBe(200);
    expect(await item(h.id)).toMatchObject({ state: "unsure" });
    expect((await post(`/api/applications/${h.id}/retry`)).status).toBe(409);
    await start(h.id);
    expect((await next()).open).toEqual([]);
  });

  it("a career fact changed after the press, and it was not sent: it is stopped, with the reason, and not gone from the board", async () => {
    const h = await opened(), own = (await row(h.id)).resumeId!;
    await api.db.insert(resumes).values({ id: own, applicationId: h.id, content: {} });
    await press(h);
    await post(`/api/sending/${h.id}/state`, { lease: h.lease, state: "closed" });
    await api.db.insert(careerPoints).values({ userId, kind: "skill", title: "Go", text: "Go", source: "user", reviewStatus: "verified" } as typeof careerPoints.$inferInsert);
    expect((await post(`/api/applications/${h.id}/not-sent`)).status).toBe(200);
    expect(await item(h.id)).toMatchObject({ state: "stopped", message: expect.stringContaining("Career evidence changed") });
    expect((await view()).today.sent).toBe(0);
  });

  it("Nori typed the code and pressed, and the page still shows its box when the tab is lost: unsure, not a new start", async () => {
    const h = await asked();
    await mail(h.id, "4321");
    expect((await code(h)).json).toEqual({ code: "4321" });
    expect(await press(h)).toEqual({ press: true });
    later(9000);
    expect((await code(h)).json).toMatchObject({ code: null });
    await nothingOpens(h.id);
  });

  it("a changed career fact keeps what the person pressed, and says of the others in line that they stopped", async () => {
    const h = await opened();
    const other = await ready();
    await start(other.id);
    expect((await post(`/api/applications/${h.id}/extension-clicked`, { lease: h.lease })).status).toBe(200);
    const own = await ready("lever", { receipt: { needsUser: { kind: "own_chrome" }, chromeClickedAt: new Date(clock).toISOString() } });
    await api.db.insert(careerPoints).values({ userId, kind: "skill", title: "Go", text: "Go", source: "user", reviewStatus: "verified" } as typeof careerPoints.$inferInsert);
    expect((await row(h.id)).status).toBe("ready_to_finish");
    expect((await row(own.id)).status).toBe("ready_to_finish");
    await api.db.update(applications).set({ updatedAt: new Date(clock) }).where(eq(applications.id, other.id)); // the database's own clock is not the test's
    expect(await item(other.id)).toMatchObject({ state: "stopped", message: expect.stringContaining("Career evidence changed") });
    expect((await view()).limits.used).toBe(0);
  });

  it("stopped and tried again: autopilot's approval does not use the place the person once gave it", async () => {
    await mode({ mode: "on" });
    const app = await ready();
    await start(app.id);
    await transitionApplication(api.db, app.id, "failed", { error: "The form changed" });
    expect((await retryApplication(api.db, app.id)).ok).toBe(true);
    expect((await view()).limits.used).toBe(0);
    await transitionApplication(api.db, app.id, "preparing");
    await transitionApplication(api.db, app.id, "prepared");
    expect((await approveAndSubmit(api.db, app.id, { now: new Date(clock) })).ok).toBe(true);
    expect(await item(app.id)).toMatchObject({ state: "ready" });
    expect((await next()).open).toEqual([]);
    await start(app.id);
    expect((await next()).open).toHaveLength(1);
  });

  it("turned off while a code is awaited: it was pressed, so it is not offered anew", async () => {
    const h = await asked();
    await mode({ mode: "off" });
    expect((await api.call("GET", "/api/queue", { cookie })).json.ready.map((r: { id: string }) => r.id)).not.toContain(h.id);
    await mode({ mode: "on" });
    await nothingOpens(h.id);
  });

  it("what waited to be read goes on waiting, also after sending was off and on", async () => {
    await mode({ mode: "on" });
    await mode({ showWritten: true });
    const app = await ready("lever", written());
    await start(app.id);
    await mode({ showWritten: false });
    await mode({ mode: "off" });
    await mode({ mode: "on" });
    await start(app.id);
    expect((await item(app.id)).state).toBe("needs_check");
    expect((await next()).open).toEqual([]);
    expect((await post(`/api/applications/${app.id}/approve`)).status).toBe(200);
    expect((await next()).open).toHaveLength(1);
  });

  it("the employer's own confirmation counts, however late, also after the person's own press", async () => {
    const h = await opened();
    await post(`/api/applications/${h.id}/extension-clicked`, { lease: h.lease });
    expect((await post(`/api/sending/${h.id}/result`, { lease: h.lease, result: "unsure", message: "No answer" })).status).toBe(200);
    expect(await item(h.id)).toMatchObject({ state: "unsure" });
    const url = (await api.db.select().from(jobs).where(eq(jobs.id, (await row(h.id)).jobId)))[0]!.applyUrl!;
    later(3 * 86_400_000);
    const done = await post(`/api/applications/${h.id}/extension-complete`, { submitted: true, detected: true, confirmationText: "Thank you for applying", confirmationUrl: url, changes: [] });
    expect(done.json).toMatchObject({ ok: true });
    expect(await item(h.id)).toMatchObject({ state: "sent" });
    // One send, on the day it was pressed.
    expect((await view()).today.sent).toBe(0);
  });

  it("hundreds of others that wait for Send do not hide the line, and a used-up day is named as the reason", async () => {
    await mode({ mode: "on" });
    const { companyId } = (await seedJob(api.db)).job;
    const many = await api.db.insert(jobs).values(Array.from({ length: 300 }, (_, i) => ({ companyId, atsType: "lever" as const, externalId: `many-${n}-${i}`, title: "Engineer", applyUrl: "https://jobs.lever.co/many/1", dedupeKey: `many-${n}-${i}` }))).returning({ id: jobs.id });
    await api.db.insert(applications).values(many.map(({ id }) => ({ userId, jobId: id, status: "ready_to_finish" as const, approvedAt: new Date(clock - 5 * 86_400_000) })));
    const a = await ready(), b = await ready();
    await start(a.id, b.id);
    await api.db.update(profiles).set({ dailyCap: 1 }).where(eq(profiles.userId, userId));
    const { open } = await next();
    expect(open.map((o) => o.id)).toEqual([a.id]);
    await post(`/api/sending/${a.id}/state`, { lease: open[0]!.lease, state: "needs_captcha" });
    expect(await item(b.id)).toMatchObject({ state: "waiting", reason: "daily_limit" });
  });
});

/** A press in a form that stayed open after the application left it: no tab of the line is there to follow it. */
describe("a press in a tab the line has let go", () => {
  const fact = () => api.db.insert(careerPoints).values({ userId, kind: "skill", title: "Go", text: "Go", source: "user", reviewStatus: "verified" } as typeof careerPoints.$inferInsert);
  const clicked = (id: string, lease?: string) => post(`/api/applications/${id}/extension-clicked`, lease ? { lease } : {});
  const act = async (id: string, what: string) => (await post(`/api/applications/${id}/${what}`)).status;
  const detail = async (id: string) => (await api.call("GET", `/api/applications/${id}`, { cookie })).json.application;
  const confirm = async (id: string) => {
    const [job] = await api.db.select().from(jobs).where(eq(jobs.id, (await row(id)).jobId));
    return post(`/api/applications/${id}/extension-complete`, { submitted: true, detected: true, confirmationText: "Thank you for applying", confirmationUrl: job!.applyUrl, changes: [] });
  };
  /** The form was open, the person cancelled and pressed Try again: how far the new preparation got. */
  async function triedAgain(status: "queued" | "preparing" | "prepared" | "needs_user") {
    const h = await opened();
    expect(await act(h.id, "cancel")).toBe(200);
    expect(await act(h.id, "retry")).toBe(200);
    if (status !== "queued") await transitionApplication(api.db, h.id, "preparing");
    if (status === "prepared") await transitionApplication(api.db, h.id, "prepared");
    if (status === "needs_user") await transitionApplication(api.db, h.id, "needs_user", { pendingQuestions: [{ id: "q1", text: "Why us?", type: "text", options: [], required: true }] });
    expect((await row(h.id)).status).toBe(status);
    return h;
  }
  /** Nobody knows what became of it: said everywhere, for as long as it takes, and nothing sends it again. */
  async function onlyThePersonKnows(id: string) {
    for (const days of [0, 3]) {
      later(days * 86_400_000);
      expect(await item(id)).toMatchObject({ state: "unsure", canCancel: false, tab: false });
      expect(await detail(id)).toMatchObject({ outcomeUnknown: true });
    }
    for (const what of ["cancel", "retry"]) expect(await act(id, what)).toBe(409);
    await post(`/api/applications/${id}/approve`);
    await start(id);
    expect((await next()).open).toEqual([]);
    expect(await item(id)).toMatchObject({ state: "unsure" });
  }

  it.each(["queued", "preparing", "prepared", "needs_user"] as const)("cancelled, tried again and %s when they press Submit in the old tab: never a second one", async (status) => {
    const h = await triedAgain(status);
    expect((await clicked(h.id, h.lease)).status).toBe(200);
    await onlyThePersonKnows(h.id);
    expect((await confirm(h.id)).status).toBe(200);
    expect(await item(h.id)).toMatchObject({ state: "sent" });
    expect(await detail(h.id)).toMatchObject({ outcomeUnknown: false });
  });

  it("whatever writes to the application, the record of a press stays until the person's answer", async () => {
    const own = eq(applications.id, (await ready()).id), now = new Date(clock);
    const [app] = await api.db.select().from(applications).where(own);
    expect(app!.pressOpenAt).toBeNull();
    // Marked on the receipt by whoever: the database opens the record itself, and it outlives the receipt.
    await api.db.update(applications).set({ receipt: { submitClicked: true } }).where(own);
    await api.db.update(applications).set({ receipt: null, status: "queued" }).where(own);
    expect((await row(app!.id)).pressOpenAt).not.toBeNull();
    await expect(api.db.update(applications).set({ pressOpenAt: null }).where(own)).rejects.toThrow();
    // A changed career fact goes by the record too: it would throw the resume and the approval away.
    await api.db.insert(careerPoints).values({ userId, kind: "skill", title: "Go", text: "Go", source: "user", reviewStatus: "verified" } as typeof careerPoints.$inferInsert);
    expect(await row(app!.id)).toMatchObject({ status: "queued", resumeId: app!.resumeId });
    expect(await takePress(api.db, app!.id, { holder: "a", now })).toBe(false);
    await api.db.update(applications).set(closePress(now)).where(own);
    // Once, and again only in the same hands.
    expect(await takePress(api.db, app!.id, { holder: "a", now })).toBe(true);
    expect(await takePress(api.db, app!.id, { holder: "a", now })).toBe(false);
    expect(await takePress(api.db, app!.id, { holder: "b", now, again: true })).toBe(false);
    expect(await takePress(api.db, app!.id, { holder: "a", now, again: true })).toBe(true);
  });

  it("the preparation that was running then does not bring it back", async () => {
    const h = await triedAgain("preparing");
    await clicked(h.id);
    expect((await transitionApplication(api.db, h.id, "prepared", { from: "preparing" })).ok).toBe(false);
    expect((await transitionApplication(api.db, h.id, "failed", { from: "preparing", error: "x" })).ok).toBe(false);
    await onlyThePersonKnows(h.id);
  });

  it("cancelled, pressed in the old tab, and a career fact changed: Try again asks first", async () => {
    const h = await opened();
    expect(await act(h.id, "cancel")).toBe(200);
    await clicked(h.id, h.lease);
    await fact();
    await onlyThePersonKnows(h.id);
  });

  it("the employer's confirmation comes without word of the press before it: it counts, whatever the new preparation does", async () => {
    const h = await triedAgain("prepared");
    expect((await confirm(h.id)).status).toBe(200);
    expect(await item(h.id)).toMatchObject({ state: "sent" });
  });

  it("a code was awaited, cancelled, and entered in the old tab: the person can settle it either way", async () => {
    for (const word of ["marked-sent", "not-sent"]) {
      const h = await opened("greenhouse");
      await press(h);
      expect((await post(`/api/sending/${h.id}/code`, { lease: h.lease })).json).toMatchObject({ code: null });
      expect(await act(h.id, "cancel")).toBe(200);
      expect(await act(h.id, "retry")).toBe(409);
      await clicked(h.id, h.lease);
      await onlyThePersonKnows(h.id);
      expect(await act(h.id, word)).toBe(200);
      expect((await item(h.id)).state).toBe(word === "marked-sent" ? "sent" : "ready");
    }
  });

  it("said to be not sent, sent again, and then the person enters the code in the old tab: the new one never presses", async () => {
    const old = await opened("greenhouse");
    await press(old);
    await post(`/api/sending/${old.id}/code`, { lease: old.lease });
    later(SENDING.leaseMs + 1);
    expect(await act(old.id, "not-sent")).toBe(200);
    await start(old.id);
    const [tab] = (await next()).open;
    expect(await press(tab!)).toEqual({ press: true });
    await post(`/api/sending/${tab!.id}/code`, { lease: tab!.lease });
    await clicked(old.id, old.lease);
    expect(await item(old.id)).toMatchObject({ state: "unsure", tab: false });
    later(11_000);
    await api.db.insert(inboxMessages).values({ userId, applicationId: old.id, kind: "verification_code", code: "4321", fromAddress: "no-reply@greenhouse.io", messageId: `m${++n}`, subject: "Code", meta: { trusted: true }, receivedAt: new Date(clock) });
    expect((await post(`/api/sending/${tab!.id}/code`, { lease: tab!.lease })).status).toBe(409);
    expect(await press(tab!)).toEqual({ press: false, why: "gone" });
    expect((await next([tab!])).held).toEqual([{ id: tab!.id, do: "stop" }]);
  });

  it("the code entered in the tab Nori holds: Nori never types one after it, however long the page takes", async () => {
    const h = await opened("greenhouse");
    await press(h);
    await post(`/api/sending/${h.id}/code`, { lease: h.lease });
    await clicked(h.id, h.lease);
    expect(await item(h.id)).toMatchObject({ state: "sending" });
    later(30_000);
    expect((await post(`/api/sending/${h.id}/code`, { lease: h.lease })).status).toBe(409);
    expect(await press(h)).toEqual({ press: false, why: "pressed" });
  });

  it.each(["off", "off after the press"])("sending %s, a career fact changed, and it was not sent: stopped with the reason, not gone", async (how) => {
    if (how !== "off") await mode({ mode: "on" });
    const app = await ready(), own = (await row(app.id)).resumeId!;
    await api.db.insert(resumes).values({ id: own, applicationId: app.id, content: {} });
    if (how !== "off") { await start(app.id); await next(); await mode({ mode: "off" }); }
    await clicked(app.id);
    await fact();
    expect(await act(app.id, "not-sent")).toBe(200);
    expect(await item(app.id)).toMatchObject({ state: "stopped", message: expect.stringContaining("Career evidence changed") });
    expect(await act(app.id, "retry")).toBe(200);
  });

  it("pressed in their own Chrome with sending off: Cancel and Try again ask first there too", async () => {
    const app = await ready();
    await clicked(app.id);
    // The form may still be filled once more, as before.
    expect((await api.call("GET", `/api/applications/${app.id}/autofill-bundle`, { cookie })).status).toBe(200);
    expect(await item(app.id)).toMatchObject({ state: "unsure", canCancel: false });
    for (const what of ["cancel", "retry"]) expect(await act(app.id, what)).toBe(409);
    expect(await act(app.id, "not-sent")).toBe(200);
    expect(await item(app.id)).toMatchObject({ state: "ready" });
    expect(await detail(app.id)).toMatchObject({ outcomeUnknown: false });
    expect(await act(app.id, "cancel")).toBe(200);
  });

  it("refused, and then the person pressed Submit themselves: nobody knows again", async () => {
    const h = await opened();
    await press(h);
    await post(`/api/sending/${h.id}/result`, { lease: h.lease, result: "refused", message: "Phone: enter a valid number" });
    expect(await detail(h.id)).toMatchObject({ outcomeUnknown: false });
    await clicked(h.id);
    expect(await item(h.id)).toMatchObject({ state: "unsure" });
    expect(await detail(h.id)).toMatchObject({ outcomeUnknown: true });
  });

  it("the person pressed Apply on one of a paused batch: it goes on when Nori does", async () => {
    await mode({ mode: "on" });
    const app = await ready("lever", { status: "preparing" });
    const [batch] = await api.db.insert(applyBatches).values({ userId }).returning();
    await api.db.update(applications).set({ batchId: batch!.id }).where(eq(applications.id, app.id));
    const asked = () => api.queuedOf(JOBS.prepareApplication).filter((q) => q.payload.applicationId === app.id).length;
    await api.call("PUT", "/api/nori/settings", { cookie, body: { paused: true } });
    expect(asked()).toBe(0);
    expect((await api.call("PUT", "/api/nori/settings", { cookie, body: { paused: false } })).status).toBe(200);
    expect(asked()).toBe(1);
  });

  it("a changed career fact is no news for one that had failed long before", async () => {
    await mode({ mode: "on" });
    const app = await ready("lever"), before = new Date(clock - 5 * 86_400_000);
    await start(app.id);
    await transitionApplication(api.db, app.id, "failed", { error: "The form changed", now: before });
    await fact();
    expect(await row(app.id)).toMatchObject({ status: "failed", approvedAt: null, updatedAt: before });
    expect(await item(app.id)).toBeUndefined();
  });
});

describe("words that come late, twice or never", () => {
  const act = async (id: string, what: string) => (await post(`/api/applications/${id}/${what}`)).status;
  const clicked = (id: string, body: object = {}) => post(`/api/applications/${id}/extension-clicked`, body);
  const nextWith = async (pressed: object[]): Promise<Next> => (await post("/api/sending/next", { version: "0.3.0", held: [], pressed })).json;
  const code = (h: { id: string; lease: string }) => post(`/api/sending/${h.id}/code`, { lease: h.lease });

  it("a press the server did not hear of comes with the next round, before anything opens", async () => {
    const h = await opened();
    await post(`/api/sending/${h.id}/state`, { lease: h.lease, state: "closed" });
    await start(h.id);
    expect((await nextWith([{ id: h.id, lease: h.lease, ago: 60_000 }])).open).toEqual([]);
    expect(await item(h.id)).toMatchObject({ state: "unsure", canCancel: false });
  });

  it("the same press told again after they said that it was not sent is old news; a new one is not", async () => {
    const h = await opened();
    await clicked(h.id, { lease: h.lease });
    await post(`/api/sending/${h.id}/state`, { lease: h.lease, state: "closed" });
    later(60_000);
    expect(await act(h.id, "not-sent")).toBe(200);
    await start(h.id);
    later(1000);
    await clicked(h.id, { lease: h.lease, ago: 61_000 });
    expect(await item(h.id)).toMatchObject({ state: "waiting" });
    await clicked(h.id, { lease: h.lease });
    expect(await item(h.id)).toMatchObject({ state: "unsure" });
  });

  it("in line, only its own tab gets the form; Start does not offer it", async () => {
    await mode({ mode: "on" });
    const app = await ready(), offered = async () => (await api.call("GET", "/api/queue", { cookie })).json.ready.map((r: { id: string }) => r.id);
    const byHand = async () => (await api.call("GET", `/api/applications/${app.id}/autofill-bundle`, { cookie })).status;
    expect(await offered()).toContain(app.id);
    await start(app.id);
    expect(await offered()).not.toContain(app.id);
    expect(await byHand()).toBe(409);
    const [h] = (await next()).open;
    expect(await byHand()).toBe(409);
    expect((await post(`/api/sending/${app.id}/bundle`, { lease: crypto.randomUUID() })).status).toBe(409);
    expect((await post(`/api/sending/${app.id}/bundle`, { lease: h!.lease })).status).toBe(200);
    await post(`/api/sending/${app.id}/state`, { lease: h!.lease, state: "closed" });
    expect(await offered()).toContain(app.id);
    expect(await byHand()).toBe(200);
  });

  it("they press, type the code and press again before the server hears of a code: Nori does not start over", async () => {
    const h = await opened("greenhouse");
    await clicked(h.id, { lease: h.lease });
    later(20_000);
    await clicked(h.id, { lease: h.lease });
    expect((await code(h)).status).toBe(409);
    later(SENDING.leaseMs + 1);
    expect((await next()).open).toEqual([]);
    expect(await item(h.id)).toMatchObject({ state: "unsure", canCancel: false });
  });

  it("a career fact changed while a code was awaited and the tab was lost: stopped, not opened with the old approval", async () => {
    const h = await opened("greenhouse"), { resumeId } = await row(h.id);
    await api.db.insert(resumes).values({ id: resumeId!, applicationId: h.id, content: {} });
    await press(h);
    await code(h);
    await api.db.insert(careerPoints).values({ userId, kind: "skill", title: "Go", text: "Go", source: "user", reviewStatus: "verified" } as typeof careerPoints.$inferInsert);
    later(SENDING.leaseMs + 1);
    expect((await next()).open).toEqual([]);
    expect(await item(h.id)).toMatchObject({ state: "unsure" });
    expect(await act(h.id, "not-sent")).toBe(200);
    expect(await item(h.id)).toMatchObject({ state: "stopped", message: expect.stringContaining("Career evidence changed") });
    expect(await act(h.id, "retry")).toBe(200);
  });

  it("the tab is there and says nothing after the press: after a quarter of an hour the person is asked", async () => {
    const h = await opened();
    await press(h);
    for (let min = 0; min < 14; min += 2) { later(120_000); await next([h]); }
    expect(await item(h.id)).toMatchObject({ state: "sending" });
    later(120_000);
    expect((await next([h])).held).toEqual([{ id: h.id, do: "stop" }]);
    expect(await item(h.id)).toMatchObject({ state: "unsure" });
    expect(await act(h.id, "not-sent")).toBe(200);
  });

  it("300 others that are ready do not push a pressed one off the board", async () => {
    const h = await opened(), { job } = await seedJob(api.db);
    await press(h);
    await post(`/api/sending/${h.id}/state`, { lease: h.lease, state: "closed" });
    const many = await api.db.insert(jobs).values(Array.from({ length: 300 }, (_, i) => ({ ...job, id: crypto.randomUUID(), externalId: `many-${n}-${i}` }))).returning({ id: jobs.id });
    await api.db.insert(applications).values(many.map((j) => ({ userId, jobId: j.id, status: "ready_to_finish" as const, approvedAt: new Date(clock - 5 * 86_400_000) })));
    expect(await item(h.id)).toMatchObject({ state: "unsure" });
  });

  it("one that is over does not keep another from its code", async () => {
    const a = await opened("greenhouse");
    await press(a);
    await code(a);
    await transitionApplication(api.db, a.id, "failed", { error: "The job closed", now: new Date(clock) });
    const b = await opened("greenhouse");
    await press(b);
    await api.db.insert(inboxMessages).values({ userId, kind: "verification_code", code: "4321", fromAddress: "no-reply@greenhouse.io", messageId: `m${++n}`, subject: "Code", meta: { trusted: true }, receivedAt: new Date(clock) });
    expect((await code(b)).json).toEqual({ code: "4321" });
  });

  it("Telegram's Apply on a pressed one asks what became of it", async () => {
    const h = await opened();
    await api.db.update(users).set({ emailVerifiedAt: new Date(clock) }).where(eq(users.id, userId));
    await press(h);
    const { jobId } = await row(h.id), tap = () => telegramActions({ db: api.db, now: () => new Date(clock), limiter: api.limiter, config: api.config, enqueue: async () => null, log: () => undefined } as unknown as Parameters<typeof telegramActions>[0]).apply(userId, jobId);
    expect(await tap()).toMatchObject({ ok: false, message: expect.stringContaining("say whether it was sent") });
    await post(`/api/sending/${h.id}/state`, { lease: h.lease, state: "closed" });
    expect(await tap()).toMatchObject({ ok: false, message: expect.stringContaining("say whether it was sent") });
  });

  it("refused by Nori's press, then pressed by the person: the words say who", async () => {
    const h = await opened();
    await press(h);
    await post(`/api/sending/${h.id}/result`, { lease: h.lease, result: "refused", message: "Phone: enter a valid number" });
    await clicked(h.id);
    expect((await item(h.id)).message).toMatch(/^You pressed Submit/);
  });

  it("cleared after a refusal, tried again and stopped for another reason: it does not say refused", async () => {
    const h = await opened();
    await press(h);
    await post(`/api/sending/${h.id}/result`, { lease: h.lease, result: "refused", message: "Phone: enter a valid number" });
    await post(`/api/sending/${h.id}/clear`);
    expect(await act(h.id, "retry")).toBe(409);
    expect(await act(h.id, "not-sent")).toBe(200);
    expect(await act(h.id, "retry")).toBe(200);
    await transitionApplication(api.db, h.id, "preparing");
    await transitionApplication(api.db, h.id, "needs_user", { error: "Nori has no address for you yet" });
    await api.db.update(applications).set({ approvedAt: new Date(clock) }).where(eq(applications.id, h.id));
    expect(await item(h.id)).toMatchObject({ state: "needs_page", canClear: false, canCancel: true });
  });

  it("an older unsure one that was never in line: after 'not sent' it is ready again", async () => {
    await mode({ mode: "on" });
    const app = await ready("lever", { status: "needs_user", receipt: { submitClicked: true, needsUser: { kind: "other", reason: "Nori pressed Submit" } }, error: "Nori pressed Submit" });
    expect(await item(app.id)).toMatchObject({ state: "unsure" });
    expect(await act(app.id, "not-sent")).toBe(200);
    expect(await item(app.id)).toMatchObject({ state: "ready" });
  });

  it("cleared after a refusal, and then the word of the person's own press arrives: it is back, and nothing sends it", async () => {
    const h = await opened();
    await press(h);
    await post(`/api/sending/${h.id}/result`, { lease: h.lease, result: "refused", message: "Phone: enter a valid number" });
    later(60_000);
    expect((await post(`/api/sending/${h.id}/clear`)).status).toBe(200);
    expect(await item(h.id)).toBeUndefined();
    expect((await post("/api/sending/next", { version: "0.3.0", held: [], pressed: [{ id: h.id, lease: h.lease, ago: 30_000 }] })).json).toMatchObject({ pressed: [h.id], open: [] });
    expect(await item(h.id)).toMatchObject({ state: "unsure" });
    expect(await act(h.id, "retry")).toBe(409);
  });

  it("a press told while another person is signed in is not theirs, and is not said to be heard", async () => {
    const h = await opened(), other = await api.signup(`sending-${++n}@example.com`), pressed = [{ id: h.id, lease: h.lease, ago: 5000 }];
    expect((await api.call("POST", "/api/sending/next", { cookie: other.cookie, body: { version: "0.3.0", held: [], pressed } })).json).toMatchObject({ pressed: [] });
    expect((await row(h.id)).pressOpenAt).toBeNull();
    later(SENDING.leaseMs + 1);
    expect((await post("/api/sending/next", { version: "0.3.0", held: [], pressed })).json).toMatchObject({ pressed: [h.id], open: [] });
    expect(await item(h.id)).toMatchObject({ state: "unsure" });
  });

  it("they click Submit once more after Nori did: the code is theirs too, and typing it counts", async () => {
    const h = await opened("greenhouse");
    await press(h);
    later(3000);
    await clicked(h.id, { lease: h.lease, code: false });
    expect((await code(h)).status).toBe(409);
    expect((await post(`/api/sending/${h.id}/state`, { lease: h.lease, state: "needs_page", message: "Type the code" })).status).toBe(200);
    expect(await item(h.id)).toMatchObject({ state: "needs_page", message: "Type the code" });
    await clicked(h.id, { lease: h.lease, code: true });
    expect(await item(h.id)).toMatchObject({ state: "sending" });
    expect(await press(h)).toEqual({ press: false, why: "pressed" });
  });

  it("stopped with something only the person can do: its answers are there for them, and it takes no place", async () => {
    await mode({ mode: "on" });
    const app = await ready();
    await start(app.id);
    const byHand = async () => (await api.call("GET", `/api/applications/${app.id}/autofill-bundle`, { cookie })).status;
    expect(await byHand()).toBe(409);
    await transitionApplication(api.db, app.id, "needs_user", { error: "The employer requires a file for “Portfolio”." });
    expect(await byHand()).toBe(200);
    expect((await view()).limits.used).toBe(0);
  });

  it("Telegram's Apply on a refused one says that, and does not promise questions", async () => {
    const h = await opened();
    await api.db.update(users).set({ emailVerifiedAt: new Date(clock) }).where(eq(users.id, userId));
    await press(h);
    await post(`/api/sending/${h.id}/result`, { lease: h.lease, result: "refused", message: "Phone: enter a valid number" });
    const { jobId } = await row(h.id);
    const said = await telegramActions({ db: api.db, now: () => new Date(clock), limiter: api.limiter, config: api.config, enqueue: async () => null, log: () => undefined } as unknown as Parameters<typeof telegramActions>[0]).apply(userId, jobId);
    expect(said).toMatchObject({ ok: false, message: expect.stringContaining("enter a valid number") });
    expect(said.message).not.toMatch(/separate message/);
  });
});

describe("cleared from the queue", () => {
  const clear = async (id: string) => (await post(`/api/sending/${id}/clear`)).status;

  it("one the site refused, one that was not sent and one that stopped go, and nothing says they were sent", async () => {
    const refused = await opened();
    await press(refused);
    expect(await clear(refused.id)).toBe(409);
    await post(`/api/sending/${refused.id}/result`, { lease: refused.lease, result: "refused", message: "Phone: enter a valid number" });
    expect(await item(refused.id)).toMatchObject({ state: "refused", canClear: true });

    const lost = await opened();
    await press(lost);
    await post(`/api/sending/${lost.id}/state`, { lease: lost.lease, state: "closed" });
    // Nobody knows yet: that comes first.
    expect(await item(lost.id)).toMatchObject({ state: "unsure", canClear: false });
    expect(await clear(lost.id)).toBe(409);
    await post(`/api/applications/${lost.id}/not-sent`);
    expect(await item(lost.id)).toMatchObject({ state: "ready", canClear: true });

    const stopped = await ready();
    await transitionApplication(api.db, stopped.id, "failed", { error: "The form changed", now: new Date(clock) });
    expect(await item(stopped.id)).toMatchObject({ state: "stopped", canClear: true });

    for (const { id } of [refused, lost, stopped]) {
      expect(await clear(id)).toBe(200);
      expect(await item(id)).toBeUndefined();
      expect(await row(id)).toMatchObject({ status: "failed", submittedAt: null });
    }
    expect((await view()).today.sent).toBe(0);
    // Not for ever: tried again and stopped again, it is news again.
    later(60_000);
    expect((await post(`/api/applications/${refused.id}/not-sent`)).status).toBe(200);
    expect((await post(`/api/applications/${refused.id}/retry`)).status).toBe(200);
    await transitionApplication(api.db, refused.id, "failed", { error: "The form changed", now: new Date(clock) });
    expect(await item(refused.id)).toMatchObject({ state: "stopped" });
    await start(lost.id);
    expect((await next()).open).toEqual([]);
  });

  it("not one in line, open, or already sent, and not another person's; a press in its old tab brings it back", async () => {
    const h = await opened();
    expect(await item(h.id)).toMatchObject({ canClear: false });
    expect(await clear(h.id)).toBe(409);
    await post(`/api/sending/${h.id}/state`, { lease: h.lease, state: "closed" });
    const other = await api.signup(`sending-${++n}@example.com`);
    expect((await post(`/api/sending/${h.id}/clear`, {}, other.cookie)).status).toBe(404);
    expect(await clear(h.id)).toBe(200);
    await post(`/api/applications/${h.id}/extension-clicked`);
    expect(await item(h.id)).toMatchObject({ state: "unsure" });
    expect((await post(`/api/applications/${h.id}/marked-sent`)).status).toBe(200);
    expect(await clear(h.id)).toBe(409);
  });
});
