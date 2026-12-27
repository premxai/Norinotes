/**
 * Long random orders of everything that can happen to an application that Nori sends: two computers, tabs that close, words that come late or
 * never, codes, Stop, Cancel, Try again, pauses, changed career facts. Whatever the order, Nori presses Submit once until the person says "It was
 * not sent" (press.ts), and an application that was pressed is on the board until somebody settles it. One the person stopped is neither
 * pressed nor opened again before they say so.
 *
 * The orders are the same on every run. More of them: NORI_WALKS=200 npx vitest run apps/api/src/press-walk.test.ts
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { applications, careerPoints, eq, evidenceState, inboxMessages, jobs, resumes, users } from "@norinote/db";
import { autoCloseDeadApplications } from "@norinote/ingest";
import { takePress, transitionApplication } from "@norinote/apply";
import { telegramActions } from "./telegram.js";
import { makeApi, seedJob, type Api } from "./testkit.js";

const WALKS = Number(process.env.NORI_WALKS ?? 16), STEPS = 200;
const SEC = 1000, MIN = 60 * SEC, DAY = 1440 * MIN;

let api: Api, clock = Date.parse("2026-12-28T18:00:00Z");
beforeAll(async () => { api = await makeApi({ now: () => new Date(clock), config: { allowRealSubmit: true } }); other = await api.signup("walk-other@example.com"); });
afterAll(() => api.close());

/** The same numbers for the same seed (mulberry32). */
const dice = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

type Tab = { app: string; lease?: string; page: "form" | "answering" | "code" | "typed" | "done" };
type Word = { app: string; lease?: string; at: number; code: boolean };
/** A computer with Nori open. `kept`: presses of the person it could not tell the server yet. */
type Computer = { online: boolean; tabs: Tab[]; kept: Word[] };
/** What the server knows of: the presses since the person last said that it was not sent. */
type Truth = { presses: { by: "nori" | "person"; tab?: Tab }[]; answered: number; sent: boolean; cleared: boolean; stopped?: boolean };

let other: { cookie: string };
/** What the walks went through, so that they cannot pass by never getting anywhere. */
const seen = { nori: 0, withCode: 0, person: 0, late: 0, answers: 0, refusals: 0, confirmed: 0, clearedRefusals: 0, opened: 0, stops: 0, resumed: 0, heldAtPress: 0 };
async function walk(seed: number): Promise<void> {
  const random = dice(seed), log: string[] = [];
  const chance = (p: number) => random() < p;
  const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)]!;
  const { cookie, user } = await api.signup(`walk-${seed}-${clock}@example.com`);
  await api.db.update(users).set({ emailVerifiedAt: new Date(clock) }).where(eq(users.id, user.id));
  const post = (path: string, body: unknown = {}) => api.call("POST", path, { cookie, body });
  const telegram = telegramActions({ db: api.db, now: () => new Date(clock), limiter: api.limiter, config: api.config, enqueue: async () => null, log: () => undefined } as unknown as Parameters<typeof telegramActions>[0]);
  const computers: Computer[] = [{ online: true, tabs: [], kept: [] }, { online: true, tabs: [], kept: [] }];
  const truth = new Map<string, Truth>();
  const row = async (id: string) => (await api.db.select().from(applications).where(eq(applications.id, id)))[0]!;

  /** Nori presses in this tab. The rule itself. */
  function norisPress(id: string, tab?: Tab) {
    const t = truth.get(id)!, goesOn = !!tab && tab.page === "typed" && t.presses.every((p) => p.by === "nori" && p.tab === tab);
    if (t.sent || (t.presses.length && !goesOn)) throw new Error("pressed a second time");
    if (tab && t.stopped) throw new Error("pressed after Stop");
    t.presses.push({ by: "nori", ...(tab ? { tab } : {}) });
    seen.nori++;
    if (goesOn && t.presses.length > 1) seen.withCode++;
  }
  /** The person says themselves that it goes on. */
  const goOn = (id: string) => { truth.get(id)!.stopped = false; return id; };
  /** The server hears of a press of the person. One they have answered for already is old. */
  function heard(word: Word) {
    const t = truth.get(word.app)!;
    if (t.sent || word.at < t.answered) return;
    t.presses.push({ by: "person" });
    seen.person++;
    if (word.at < clock) seen.late++;
    t.cleared = false;
  }

  await api.call("PUT", "/api/sending", { cookie, body: { mode: "on", } });
  for (let i = 0; i < 3; i++) {
    const { job } = await seedJob(api.db);
    await api.db.update(jobs).set({ atsType: "greenhouse", applyUrl: `https://job-boards.greenhouse.io/walk${job.externalId}/jobs/${1000 + i}` }).where(eq(jobs.id, job.id));
    const made = await post("/api/applications", { jobId: job.id, send: true });
    expect(made.status).toBe(201);
    clock += SEC; // their order must not hang on their ids: the walks are the same every time
    truth.set(made.json.id, { presses: [], answered: 0, sent: false, cleared: false });
  }
  const ids = [...truth.keys()];
  const anyTab = (want: (t: Tab) => boolean = () => true) => {
    const all = computers.flatMap((computer) => computer.tabs.filter(want).map((tab) => ({ computer, tab })));
    return all.length ? pick(all) : null;
  };

  const words = (kept: Word[]) => kept.map((w) => ({ id: w.app, lease: w.lease, code: w.code, ago: clock - w.at }));

  const events: Record<string, () => Promise<unknown>> = {
    /** The worker makes the resume and the answers; what is approved goes on by itself. */
    async prepare() {
      const id = pick(ids);
      if ((await row(id)).status === "queued") {
        await transitionApplication(api.db, id, "preparing", { now: new Date(clock) });
        if (chance(0.2)) return; // the rest comes later
      }
      const app = await row(id);
      if (app.status === "preparing") {
        const { version } = await evidenceState(api.db, user.id);
        const [resume] = await api.db.insert(resumes).values({ applicationId: id, content: {}, evidenceVersion: version }).returning();
        await api.db.update(applications).set({ resumeId: resume!.id }).where(eq(applications.id, id));
        expect((await transitionApplication(api.db, id, "prepared", { now: new Date(clock) })).ok).toBe(true);
        if (!app.approvedAt) return;
      }
      if ((await row(id)).status === "prepared") return post(`/api/applications/${id}/approve`);
    },
    /** One round of a computer: late presses, what it holds, what opens. */
    async round() {
      const computer = pick(computers.filter((c) => c.online));
      if (!computer) return;
      const held = computer.tabs.filter((t) => t.lease), pressed = computer.kept;
      const res = await post("/api/sending/next", { version: "0.3.0", held: held.map((t) => ({ id: t.app, lease: t.lease })), pressed: words(pressed) });
      expect(res.status).toBe(200);
      expect(res.json.pressed).toEqual(pressed.map((w) => w.app));
      pressed.forEach(heard);
      // The answer to it can get lost: then the same words come again.
      if (chance(0.8)) computer.kept = [];
      for (const h of res.json.held) if (h.do === "stop") for (const t of held) if (t.app === h.id) delete t.lease;
      for (const o of res.json.open) {
        const t = truth.get(o.id)!;
        if (t.presses.length || t.sent) throw new Error("opened again after a press");
        if (t.stopped) throw new Error("opened again after Stop");
        seen.opened++;
        if (chance(0.9)) computer.tabs.push({ app: o.id, lease: o.lease, page: "form" });
      }
    },
    async norisSubmit() {
      if (chance(0.5)) await events.round!();
      const at = anyTab((t) => !!t.lease && (t.page === "form" || t.page === "typed"));
      if (!at?.computer.online) return;
      const { json } = await post(`/api/sending/${at.tab.app}/press`, { lease: at.tab.lease });
      if (json?.why === "stopped") seen.heldAtPress++;
      if (json?.press !== true) return;
      norisPress(at.tab.app, at.tab);
      // The yes can get lost on the way. Then the tab asks again, and must hear no.
      if (chance(0.9)) at.tab.page = "answering";
    },
    async siteAsksForCode() {
      const at = anyTab((t) => t.page === "answering");
      if (at) at.tab.page = "code";
    },
    async noriLooksForCode() {
      const at = anyTab((t) => !!t.lease && t.page === "code");
      if (!at?.computer.online) return;
      if (chance(0.6)) await api.db.insert(inboxMessages).values({ userId: user.id, applicationId: at.tab.app, kind: "verification_code", code: "4321", fromAddress: "no-reply@greenhouse.io", messageId: crypto.randomUUID(), subject: "Code", meta: { trusted: true }, receivedAt: new Date(clock) });
      const { json } = await post(`/api/sending/${at.tab.app}/code`, { lease: at.tab.lease });
      if (json?.code) at.tab.page = "typed";
    },
    async siteAnswers() {
      const at = anyTab((t) => t.page === "answering");
      if (!at?.computer.online) return;
      const { app, lease } = at.tab;
      at.tab.page = "done";
      if (chance(0.5)) {
        const result = pick(["refused", "refused", "unsure"]);
        if (lease && (await post(`/api/sending/${app}/result`, { lease, result, message: "Something is wrong" })).status === 200 && result === "refused") seen.refusals++;
        return;
      }
      if (chance(0.6)) return; // the word never comes
      const [job] = await api.db.select().from(jobs).where(eq(jobs.id, (await row(app)).jobId));
      const res = await post(`/api/applications/${app}/extension-complete`, { submitted: true, detected: true, confirmationText: "Thank you", confirmationUrl: job!.applyUrl, changes: [] });
      if (res.status === 200) { truth.get(app)!.sent = true; seen.confirmed++; }
    },
    /** In any tab that is still there, whatever became of the application. */
    async personSubmits() {
      const at = anyTab();
      if (!at) return;
      const word = { app: at.tab.app, lease: at.tab.lease, at: clock, code: at.tab.page === "code" };
      at.tab.page = pick(["answering", "code", "done"]);
      if (at.computer.online && chance(0.7)) {
        expect((await post(`/api/applications/${word.app}/extension-clicked`, { lease: word.lease, code: word.code })).status).toBe(200);
        heard(word);
        if (chance(0.8)) return;
      }
      at.computer.kept.push(word);
    },
    /** With sending off, or for one outside the line: a form the person opens themselves. */
    async openByHand() {
      const id = pick(ids), computer = pick(computers);
      if (!computer.online || computer.tabs.some((t) => t.app === id)) return;
      if ((await api.call("GET", `/api/applications/${id}/autofill-bundle`, { cookie })).status === 200) computer.tabs.push({ app: id, page: "form" });
    },
    async tabState() {
      const at = anyTab((t) => !!t.lease);
      if (at?.computer.online) return post(`/api/sending/${at.tab.app}/state`, { lease: at.tab.lease, state: pick(["filling", "needs_captcha", "needs_page"]) });
    },
    async stop() {
      const at = anyTab((t) => !!t.lease && t.page === "form"), t = at && truth.get(at.tab.app)!;
      if (!t || !at.computer.online || t.presses.length || t.sent) return;
      if ((await post(`/api/sending/${at.tab.app}/state`, { lease: at.tab.lease, state: "stopped" })).status !== 200) return;
      t.stopped = true;
      seen.stops++;
    },
    /** "Send it now" in the tab that was stopped. */
    async sendItNow() {
      const at = anyTab((t) => !!t.lease && !!truth.get(t.app)!.stopped);
      if (!at?.computer.online || (await post(`/api/sending/${at.tab.app}/state`, { lease: at.tab.lease, state: "resumed" })).status !== 200) return;
      goOn(at.tab.app);
      seen.resumed++;
    },
    async tabClosed() {
      const at = anyTab();
      if (!at) return;
      at.computer.tabs.splice(at.computer.tabs.indexOf(at.tab), 1);
      const untold = at.computer.kept.some((w) => w.app === at.tab.app);
      if (at.tab.lease && at.computer.online && !untold) return post(`/api/sending/${at.tab.app}/state`, { lease: at.tab.lease, state: "closed" });
    },
    /** Chrome crashes or the computer restarts: the tabs are gone, the presses it kept are not. */
    async restart() {
      const waits = computers.filter((c) => c.tabs.some((t) => t.page === "code"));
      (waits.length ? pick(waits) : pick(computers)).tabs = [];
      if (chance(0.5)) clock += 4 * MIN; // longer than a tab may be silent
    },
    /** Somebody else signs in in this Chrome for a moment: what it kept is not theirs, and stays. */
    async otherAccount() {
      const computer = pick(computers);
      if (!computer.online || !computer.kept.length) return;
      const res = await api.call("POST", "/api/sending/next", { cookie: other.cookie, body: { version: "0.3.0", held: [], pressed: words(computer.kept) } });
      expect(res.json).toMatchObject({ pressed: [], open: [] });
    },
    async wifi() { const computer = pick(computers); computer.online = chance(0.7); },
    async cancel() { return chance(0.5) && post(`/api/applications/${pick(ids)}/cancel`); },
    async tryAgain() { return post(`/api/applications/${goOn(pick(ids))}/retry`); },
    async approve() { return post(`/api/applications/${goOn(pick(ids))}/approve`); },
    async send() { return post("/api/sending/start", { applicationIds: [goOn(pick(ids))] }); },
    async applyInTelegram() { return telegram.apply(user.id, (await row(goOn(pick(ids)))).jobId); },
    async clear() {
      const refused = [];
      for (const id of ids) if (truth.get(id)!.presses.length && (await row(id)).status === "needs_user") refused.push(id);
      const id = refused.length && chance(0.7) ? pick(refused) : pick(ids), t = truth.get(id)!;
      if ((await post(`/api/sending/${id}/clear`)).status !== 200) return;
      if (t.presses.length && !t.cleared) seen.clearedRefusals++;
      t.cleared = true;
    },
    async itWasNotSent() {
      const pressed = ids.filter((id) => truth.get(id)!.presses.length), id = pressed.length && chance(0.8) ? pick(pressed) : pick(ids);
      if ((await post(`/api/applications/${id}/not-sent`)).status !== 200) return;
      Object.assign(truth.get(id)!, { presses: [], answered: clock, cleared: false, stopped: false });
      seen.answers++;
    },
    async itWasSent() {
      if (!chance(0.08)) return;
      const id = pick(ids);
      if ((await post(`/api/applications/${id}/marked-sent`)).status === 200) truth.get(id)!.sent = true;
    },
    async mode() { return api.call("PUT", "/api/sending", { cookie, body: { mode: pick(["on", "on", "on", "on", "on", "paused", "off"]) } }); },
    async careerFact() {
      return chance(0.25) && api.db.insert(careerPoints).values({ userId: user.id, kind: "skill", title: "Go", text: "Go", source: "user", reviewStatus: "verified" } as typeof careerPoints.$inferInsert);
    },
    async jobCloses() { return chance(0.1) && autoCloseDeadApplications(api.db, [(await row(pick(ids))).jobId], new Date(clock)); },
    /** A run on the server, if sending from there is ever switched on again, asks the same gate. */
    async serverRun() {
      const id = pick(ids);
      if ((await row(id)).status === "ready_to_finish" && chance(0.1) && await takePress(api.db, id, { holder: "run:x", now: new Date(clock) })) norisPress(id);
    },
    async timePasses() { clock += pick([5 * SEC, 30 * SEC, 30 * SEC, 4 * MIN, 20 * MIN]); if (chance(0.03)) clock += DAY; },
  };
  const often: Record<string, number> = { prepare: 8, round: 4, norisSubmit: 20, stop: 6, sendItNow: 5, siteAsksForCode: 6, noriLooksForCode: 5, personSubmits: 2, siteAnswers: 5, restart: 2, clear: 5, itWasNotSent: 5, tryAgain: 5, approve: 3, send: 7, mode: 1, timePasses: 1 };
  const names = Object.keys(events).flatMap((name) => Array<string>(1 + (often[name] ?? 0)).fill(name));

  /** What the person sees: a press is never hidden, and never called something else. */
  async function check() {
    const { items } = (await api.call("GET", "/api/sending", { cookie })).json;
    for (const [id, t] of truth) {
      const app = await row(id), item = items.find((i: { applicationId: string }) => i.applicationId === id);
      expect(app.pressOpenAt !== null || t.sent, "the record is open exactly while a press is not settled").toBe(t.presses.length > 0 || t.sent);
      if (!t.presses.length || t.sent || t.cleared) continue;
      expect(item, "a pressed one is on the board").toBeDefined();
      expect(["sending", "unsure", "refused", "awaiting_code", "needs_captcha", "needs_page"]).toContain(item.state);
      if (item.state !== "awaiting_code") expect(item.canCancel && !app.receipt?.awaitingCode).toBe(false);
    }
  }

  try {
    for (let i = 0; i < STEPS; i++) {
      const name = pick(names);
      log.push(name);
      await events[name]!();
      clock += SEC;
      await check();
    }
    // Every computer comes back and tells what it kept; then the person can settle all of it.
    for (const computer of computers) {
      Object.assign(computer, { online: true, tabs: [] });
      log.push("last round");
      expect((await post("/api/sending/next", { version: "0.3.0", held: [], pressed: words(computer.kept) })).status).toBe(200);
      computer.kept.forEach(heard);
    }
    clock += 4 * MIN;
    await check();
    for (const [id, t] of truth) {
      if (!t.presses.length || t.sent) continue;
      expect((await post(`/api/applications/${id}/retry`)).status, "Try again before the answer").toBe(409);
      expect((await post(`/api/applications/${id}/not-sent`)).status, "the person's answer").toBe(200);
      const app = await row(id);
      if (app.status === "failed") expect((await post(`/api/applications/${id}/retry`)).status).toBe(200);
      else expect(app.status).toBe("ready_to_finish");
    }
  } catch (err) {
    throw new Error(`walk ${seed}, after ${log.length} steps: ${(err as Error).message}\n${log.slice(-25).join(" > ")}`, { cause: err });
  }
}

it("never presses twice without the person's answer, whatever the order", async () => {
  for (let seed = 1; seed <= WALKS; seed++) await walk(seed);
  if (process.env.NORI_WALKS) console.log("walks:", WALKS, JSON.stringify(seen));
  expect(seen.nori).toBeGreaterThan(WALKS * 2);
  for (const [what, times] of Object.entries(seen)) expect(times, what).toBeGreaterThan(0);
}, WALKS * 20_000);
