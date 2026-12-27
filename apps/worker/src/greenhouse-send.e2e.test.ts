/**
 * One Greenhouse application from "applying" to its ending, with everything real except the employer: the database, the
 * browser, the driver, the runner, the inbox an emailed code comes back through and the live view. The employer is a small
 * server on 127.0.0.1 that keeps count of the applications it took, so "never sent twice" is checked on its side. Each
 * ending runs on a page like Greenhouse's own and on a company page that embeds the form. Nothing leaves the machine.
 * Skipped when Chromium is not installed.
 */
import { randomBytes } from "node:crypto";
import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applications, companies, eq, inboxAddresses, inboxMessages, jobs, outcomes, profiles, resumes, runEvents, sql, users } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import {
  CompanyGate, createApplication, createBrowserPool, createMemoryInputBus, driveApplication, finishApplications, greenhouseDriver, markSent, clearSubmitClick, retryApplication, runApplication, SERVER_SENDS,
  type ApplyDeps, type BrowserPool, type Driver, type FinishDeps,
} from "@norinote/apply";
import { createStubForwarder, createVerificationWaiter, handleInboxReceive, receiveInbound } from "@norinote/inbox";
import type { Page } from "playwright";
import { chromiumInstalled } from "../../../packages/apply/src/test-helpers.js";

// The sending itself is tested, while the switch is off for real applications.
SERVER_SENDS.add("greenhouse");

const TIMEOUT = 90_000;
const SITES = ["hosted", "embedded"] as const;
type Site = (typeof SITES)[number];
type Reply = "ok" | "code" | "captcha" | "refused" | "dropped";
type Post = { email: string; code: string; captcha: boolean; resume: string };
type Employer = {
  name: string;
  /** What the server does with a form that is complete. */
  reply: Reply;
  /** Codes it mailed and still takes. */
  codes: Set<string>;
  posts: Post[];
  /** Applications it took. */
  taken: number;
  /** Mails the code; the answer to the form waits for it, so the code is often there before the page asks. */
  mail: (to: string, code: string) => Promise<void>;
  /** The captcha box is renewed this often until it is ticked. */
  captchaExpiresMs?: number;
};

const FORM = (id: string, expires = 0) => `<html><head><title>Engineer</title></head><body>
<form id="application-form"><h1>Engineer</h1>
  <label for="first_name">First Name*</label><input id="first_name" type="text" required aria-required="true"><br>
  <label for="last_name">Last Name*</label><input id="last_name" type="text" required aria-required="true"><br>
  <label for="email">Email*</label><input id="email" type="email" required aria-required="true"><span id="email-error"></span><br>
  <div class="field"><label for="resume">Resume/CV*</label><input id="resume" type="file" required onchange="document.getElementById('shown').textContent = this.files[0].name"><span id="shown" class="upload-success"></span></div>
  <label for="question_1">Why do you want to work here?*</label><textarea id="question_1" required aria-required="true"></textarea>
  <div id="extra"></div>
  <button type="submit">Submit application</button></form>
<script>
  var captcha = false, timer, $ = function (i) { return document.getElementById(i); };
  function box() { $("extra").innerHTML = '<iframe id="challenge" src="/recaptcha/api2/bframe?n=' + Math.random() + '" width="400" height="300"></iframe>'; if (${expires}) { clearTimeout(timer); timer = setTimeout(box, ${expires}); } }
  function solved() { clearTimeout(timer); captcha = true; $("extra").innerHTML = ""; send(); }
  function send() {
    var code = [].map.call(document.querySelectorAll("[id^=security-input]"), function (e) { return e.value; }).join("");
    var file = $("resume").files[0];
    fetch("/send/${id}", { method: "POST", body: JSON.stringify({ email: $("email").value, code: code, captcha: captcha, resume: file ? file.name : "" }) }).then(function (r) { return r.json(); }).then(function (a) {
      if (a.state === "ok") location.href = "/acme/jobs/1/confirmation";
      if (a.state === "code") { $("extra").innerHTML = "<p>A verification code was sent to your email. Enter the 8-character code to confirm you are a human.</p>" + [0,1,2,3,4,5,6,7].map(function (i) { return '<input id="security-input-' + i + '" type="text" maxlength="1">'; }).join(""); }
      if (a.state === "wrong") $("extra").insertAdjacentHTML("beforeend", '<p class="error">Incorrect security code.</p>');
      if (a.state === "captcha") box();
      if (a.state === "refused") { $("email").setAttribute("aria-invalid", "true"); $("email").setAttribute("aria-describedby", "email-error"); $("email-error").textContent = "This email cannot be used"; }
    }).catch(function () {});
  }
  $("application-form").addEventListener("submit", function (e) { e.preventDefault(); send(); });
</script></body></html>`;

describe.skipIf(!chromiumInstalled()).concurrent("a Greenhouse application, start to end (local copies only)", () => {
  const employers = new Map<string, Employer>();
  let tmp: string, resumePath: string, origin: string;
  let server: Server;
  let pool: BrowserPool;
  let t: TestDb;
  let n = 0;
  const saved = process.env.ALLOW_REAL_SUBMIT;

  async function take(res: ServerResponse, e: Employer, post: Post) {
    e.posts.push(post);
    const answer = (status: number, state: string) => { res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ state })); };
    if (e.reply === "refused") return answer(422, "refused");
    if (e.reply === "captcha" && !post.captcha) return answer(428, "captcha");
    if (e.reply === "code") {
      if (post.code && !e.codes.has(post.code)) return answer(422, "wrong");
      if (!post.code) {
        const code = `${randomBytes(4).toString("hex")}`.replace(/^(..)/, "Q7");
        await e.mail(post.email, code);
        await new Promise((r) => setTimeout(r, 300));
        return answer(428, "code");
      }
    }
    e.taken++;
    // The answer starts and breaks off. (With no answer at all Chromium itself sends a POST again on a fresh connection.)
    if (e.reply === "dropped") { res.writeHead(200, { "content-length": "99" }).write("{"); setTimeout(() => res.destroy(), 50); return; }
    answer(200, "ok");
  }

  beforeAll(async () => {
    process.env.ALLOW_REAL_SUBMIT = "true"; // every address in this file is 127.0.0.1
    tmp = await mkdtemp(path.join(os.tmpdir(), "norinote-gh-send-"));
    resumePath = path.join(tmp, "resume.pdf");
    await writeFile(resumePath, "%PDF-1.4\n% test resume\n%%EOF\n");
    server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const [, kind, id = ""] = url.pathname.split("/");
      const e = employers.get(id);
      const html = (body: string) => { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body); };
      if (kind === "hosted" && e) return html(FORM(id, e.captchaExpiresMs));
      if (kind === "embedded" && e) return html(`<html><head><title>Careers</title></head><body><h1>Engineer</h1><p>Thank you for your interest in ${e.name}.</p><iframe id="grnhse_iframe" src="/hosted/${id}" width="900" height="1000"></iframe></body></html>`);
      if (kind === "recaptcha") return html(`<html><body style="margin:0"><button style="width:400px;height:300px" onclick="parent.solved()">Verify</button></body></html>`);
      if (url.pathname === "/acme/jobs/1/confirmation") return html("<html><body><h1>Thank you for applying.</h1></body></html>");
      if (kind === "send" && e && req.method === "POST") {
        let body = "";
        req.on("data", (c) => { body += c; }).on("end", () => { void take(res, e, JSON.parse(body) as Post); });
        return;
      }
      res.writeHead(404).end("not found");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    pool = createBrowserPool({ size: 3, artifactsDir: path.join(tmp, "artifacts"), timeoutMs: 80_000, spareContexts: 0 });
    t = await createTestDb();
  });
  afterAll(async () => {
    if (saved === undefined) delete process.env.ALLOW_REAL_SUBMIT; else process.env.ALLOW_REAL_SUBMIT = saved;
    await pool.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await t.close();
    await rm(tmp, { recursive: true, force: true });
  });

  const row = async (id: string) => (await t.db.select().from(applications).where(eq(applications.id, id)))[0]!;
  const said = async (id: string) => (await t.db.select().from(runEvents).where(eq(runEvents.applicationId, id))).map((e) => `${e.step}: ${e.message}`).join("\n");

  /** Mail as it reaches Nori: raw, through the same call the webhook makes. */
  async function mail(to: string, from: string, subject: string, text: string, messageId = randomBytes(6).toString("hex")) {
    const raw = [`From: ${from}`, `To: ${to}`, `Subject: ${subject}`, `Message-ID: <${messageId}@mail.test>`, "Date: Fri, 30 Oct 2026 10:00:00 +0000", "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", text].join("\r\n");
    return receiveInbound(t.db, { raw, envelopeTo: [to] });
  }
  const GREENHOUSE = "Greenhouse <no-reply@us.greenhouse-mail.io>";
  const codeMail = (to: string, company: string, code: string, from = GREENHOUSE, messageId?: string) =>
    mail(to, from, `Security code for your application to ${company}`, `Hi Ada,\r\n\r\nCopy and paste this code into the security code field on your application:\r\n\r\n${code}\r\n\r\nAfter you enter the code, resubmit your application.`, messageId);

  async function person() {
    const i = ++n; // the tests run side by side
    const [u] = await t.db.insert(users).values({ email: `own-${i}@example.test`, passwordHash: "x" }).returning();
    await t.db.insert(profiles).values({ userId: u!.id, contact: { name: "Ada Lovelace" } });
    const address = `ada.${i}@in.norinote.test`;
    await t.db.insert(inboxAddresses).values({ userId: u!.id, address });
    return { userId: u!.id, address };
  }

  async function approved(site: Site, reply: Reply, over: Partial<Employer> = {}, who?: { userId: string; address: string }) {
    const { userId, address } = who ?? await person();
    const id = String(1000 + ++n);
    const name = `Company${id}`;
    const e: Employer = { name, reply, codes: new Set(), posts: [], taken: 0, mail: async (to, code) => { e.codes.add(code); await codeMail(to, name, code); }, ...over };
    employers.set(id, e);
    const [c] = await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: name, name, domain: `${name.toLowerCase()}.test` }).returning();
    const [j] = await t.db.insert(jobs).values({ companyId: c!.id, atsType: "greenhouse", externalId: id, title: "Engineer", applyUrl: `${origin}/${site}/${id}${site === "embedded" ? `?gh_jid=${id}` : ""}`, dedupeKey: id }).returning();
    const made = await createApplication(t.db, userId, j!.id);
    if (!made.created) throw new Error("seed failed");
    const [r] = await t.db.insert(resumes).values({ applicationId: made.application.id, content: {}, pdfPath: resumePath }).returning();
    // As prepared by hand: the person's own address in the answers, which the form must not get.
    await t.db.update(applications).set({ status: "applying", resumeId: r!.id, approvedAt: new Date(), attempts: 1, answers: { "why-do-you-want-to-work-here": "I like the work." } }).where(eq(applications.id, made.application.id));
    return { id: made.application.id, e, userId, address, name };
  }

  /** The real driver, with a shorter wait for a site that never answers. */
  const driver: Driver = { ...greenhouseDriver, detect: () => true, submit: (page, ctx) => greenhouseDriver.submit(page, Object.assign(ctx, { answerWaitMs: 5000 })) };
  const deps = (over: Partial<ApplyDeps> = {}): ApplyDeps => ({
    pool, drivers: [driver], companyGate: new CompanyGate(0), verification: createVerificationWaiter(t.db), codeTimeoutMs: 15_000,
    preparer: { prepare: async () => ({ outcome: "prepared" }) }, ...over,
  });

  describe.each(SITES)("%s form", (site) => {
    it("accepted: sent once, from the Nori address, with the site's words kept as proof", async () => {
      const app = await approved(site, "ok");
      expect(await driveApplication(t.db, app.id, deps()), await said(app.id)).toMatchObject({ status: "submitted" });
      expect(app.e.taken).toBe(1);
      expect(app.e.posts).toEqual([{ email: app.address, code: "", captcha: false, resume: "Ada_Lovelace_Resume.pdf" }]);
      const done = await row(app.id);
      expect(done.receipt).toMatchObject({ submitClicked: true, confirmationText: expect.stringMatching(/Thank you for applying|confirmation page/) });
      expect(done.receipt!.screenshotPath).toBeTruthy();
      // A second queue message, or a second tap, finds it done.
      await driveApplication(t.db, app.id, deps());
      expect((await retryApplication(t.db, app.id)).ok).toBe(false);
      expect(app.e.taken).toBe(1);
    }, TIMEOUT);

    it("emailed code: read from the inbox, typed and sent; the employer's reply then reaches the person", async () => {
      const app = await approved(site, "code");
      expect(await driveApplication(t.db, app.id, deps()), await said(app.id)).toMatchObject({ status: "submitted" });
      const [code] = [...app.e.codes];
      expect(app.e.posts.map((p) => p.code)).toEqual(["", code]);
      expect(app.e.taken).toBe(1);
      const [stored] = await t.db.select().from(inboxMessages).where(eq(inboxMessages.userId, app.userId));
      expect(stored).toMatchObject({ applicationId: app.id, kind: "verification_code", usedAt: expect.any(Date) });
      expect(await said(app.id)).not.toContain(code);

      const reply = await mail(app.address, `Sam <sam@${app.name.toLowerCase()}.test>`, "Interview for Engineer", "Hi Ada, we would like to invite you to an interview. What is your availability?");
      if (!reply.stored) throw new Error("not stored");
      const forwarder = createStubForwarder();
      await handleInboxReceive(t.db, reply.messageId, { forwarder });
      expect(forwarder.sent).toMatchObject([{ to: expect.stringMatching(/^own-/), replyTo: `sam@${app.name.toLowerCase()}.test` }]);
      expect(await t.db.select().from(outcomes).where(eq(outcomes.applicationId, app.id))).toMatchObject([{ kind: "interview" }]);
    }, TIMEOUT);

    it("wrong code: nothing is sent, and a retry waits for a new code instead of typing the old one", async () => {
      const app = await approved(site, "code", { mail: async (to) => { await codeMail(to, app.name, "Wr0ngAAA"); } });
      expect(await driveApplication(t.db, app.id, deps())).toMatchObject({ status: "needs_user" });
      expect((await row(app.id)).error).toMatch(/did not accept the emailed code/);
      expect(app.e.taken).toBe(0);
      app.e.mail = async (to, code) => { app.e.codes.add(code); await codeMail(to, app.name, code); };
      expect((await retryApplication(t.db, app.id)).ok).toBe(false);
      expect((await clearSubmitClick(t.db, app.id)).ok).toBe(true); // the person: "It was not sent"
      expect((await retryApplication(t.db, app.id)).ok).toBe(true);
      expect(await driveApplication(t.db, app.id, deps()), await said(app.id)).toMatchObject({ status: "submitted" });
      expect(app.e.posts.map((p) => p.code)).toEqual(["", "Wr0ngAAA", "", [...app.e.codes][0]]);
      expect(app.e.taken).toBe(1);
    }, TIMEOUT);

    it("bot check after the click: the person ticks it in the live view, even one that expired, and Nori sends it once", async () => {
      const app = await approved(site, "captcha", { captchaExpiresMs: 700 });
      expect(await driveApplication(t.db, app.id, deps())).toMatchObject({ status: "ready_to_finish" });
      expect(app.e.taken).toBe(0);
      expect((await clearSubmitClick(t.db, app.id)).ok).toBe(true);
      const inputs = createMemoryInputBus();
      const started = Date.now();
      const running = finishApplications(t.db, app.userId, [app.id], { ...deps(), inputs, handoffPollMs: 200, handoffTimeoutMs: 30_000 } as FinishDeps);
      let shown = 0;
      while (!shown && Date.now() - started < 40_000) {
        if ((await row(app.id)).receipt?.handoff) shown = Date.now();
        else await new Promise((r) => setTimeout(r, 50));
      }
      expect(shown, await said(app.id)).toBeGreaterThan(0);
      await new Promise((r) => setTimeout(r, 1600)); // the first box expires twice: a fresh one stands in its place
      expect((await row(app.id)).receipt?.handoff).toBeTruthy();
      const at = await spot(app.id);
      const ticked = Date.now();
      await inputs.publish(app.id, { kind: "click", ...at });
      const [res] = await running;
      expect(res, await said(app.id)).toMatchObject({ status: "submitted" });
      expect(app.e.taken).toBe(1);
      expect(Date.now() - ticked).toBeLessThan(15_000);
      if (process.env.TIMINGS) await appendFile(process.env.TIMINGS, `${site}: Finish to the check on screen ${shown - started} ms, tick to sent ${Date.now() - ticked} ms\n`);
    }, TIMEOUT);

    it("refused: the person sees what the site said, and it is not sent again", async () => {
      const app = await approved(site, "refused");
      expect(await driveApplication(t.db, app.id, deps())).toMatchObject({ status: "needs_user" });
      expect((await row(app.id)).error).toMatch(/did not accept the form \(.*This email cannot be used/);
      await driveApplication(t.db, app.id, deps());
      expect(app.e.posts).toHaveLength(1);
    }, TIMEOUT);

    it("the connection drops after the employer took it: unclear, so never sent again", async () => {
      const app = await approved(site, "dropped");
      expect(await driveApplication(t.db, app.id, deps())).toMatchObject({ status: "needs_user" });
      expect((await row(app.id)).error).toMatch(/never confirmed/);
      await driveApplication(t.db, app.id, deps());
      expect((await retryApplication(t.db, app.id)).ok).toBe(false);
      expect(app.e.taken, `${(await said(app.id)).match(/^submit:/gm)?.length} clicks`).toBe(1);
      expect((await markSent(t.db, app.id)).ok).toBe(true);
    }, TIMEOUT);
  });

  /** Where the check's button is on the 1280 x 900 page, found the way a person does: by looking. */
  async function spot(id: string): Promise<{ x: number; y: number }> {
    const page = pages.get(id)!;
    // An expired check is replaced while we look at it: look again, at the new one.
    let b: { x: number; y: number; width: number; height: number } | null = null;
    for (let i = 0; i < 40 && !b; i++) {
      b = await page.frames().find((f) => /bframe/.test(f.url()) && !f.isDetached())?.locator("button").boundingBox({ timeout: 1000 }).catch(() => null) ?? null;
      if (!b) await new Promise((r) => setTimeout(r, 50));
    }
    if (!b) throw new Error("no check on the page");
    const v = page.viewportSize()!;
    return { x: (b.x + b.width / 2) / v.width, y: (b.y + b.height / 2) / v.height };
  }
  const pages = new Map<string, Page>();
  const fill = driver.fill;
  driver.fill = (page, ctx) => { pages.set(ctx.applicationId, page); return fill(page, ctx); };

  it("late code: the wait ends, nothing is sent, and the late code is not typed into the next form", async () => {
    const app = await approved("hosted", "code", { mail: async (_to, code) => { app.e.codes.add(code); } });
    expect(await driveApplication(t.db, app.id, deps({ codeTimeoutMs: 1500 }))).toMatchObject({ status: "needs_user" });
    expect((await row(app.id)).error).toMatch(/none reached Nori in time/);
    await codeMail(app.address, app.name, "L4teAAAA");
    await new Promise((r) => setTimeout(r, 5500)); // past the few seconds allowed for two machines' clocks
    app.e.mail = async (to, code) => { app.e.codes.add(code); await codeMail(to, app.name, code); };
    expect((await clearSubmitClick(t.db, app.id)).ok).toBe(true);
    await retryApplication(t.db, app.id);
    expect(await driveApplication(t.db, app.id, deps()), await said(app.id)).toMatchObject({ status: "submitted" });
    expect(app.e.posts.map((p) => p.code)).not.toContain("L4teAAAA");
    expect(app.e.taken).toBe(1);
  }, TIMEOUT);

  it("a stranger's code is never typed, and a mail delivered twice counts once", async () => {
    const app = await approved("hosted", "code", { mail: async (to, code) => {
      app.e.codes.add(code);
      await codeMail(to, app.name, "Fak3AAAA", "Greenhouse <no-reply@greenhouse-mail.io.evil.example>");
      await codeMail(to, app.name, code, GREENHOUSE, `twice-${app.id}`);
      await codeMail(to, app.name, code, GREENHOUSE, `twice-${app.id}`);
    } });
    expect(await driveApplication(t.db, app.id, deps()), await said(app.id)).toMatchObject({ status: "submitted" });
    expect(app.e.posts.map((p) => p.code)).toEqual(["", [...app.e.codes][0]]);
    expect(await t.db.select().from(inboxMessages).where(eq(inboxMessages.userId, app.userId))).toHaveLength(2);
  }, TIMEOUT);

  it("two applications waiting for a code at once each get their own", async () => {
    const who = await person();
    const [a, b] = [await approved("hosted", "code", {}, who), await approved("hosted", "code", {}, who)];
    const done = await Promise.all([driveApplication(t.db, a.id, deps()), driveApplication(t.db, b.id, deps())]);
    expect(done.map((d) => d.status), `${await said(a.id)}\n\n${await said(b.id)}`).toEqual(["submitted", "submitted"]);
    for (const x of [a, b]) expect(x.e.posts.map((p) => p.code)).toEqual(["", [...x.e.codes][0]]);
  }, TIMEOUT);

  it("a code for the second application is not taken for the first one, sent from the same address", async () => {
    const who = await person();
    const first = await approved("hosted", "ok", {}, who);
    expect(await driveApplication(t.db, first.id, deps())).toMatchObject({ status: "submitted" });
    // One mail names the company, the other does not.
    for (const company of [null, "Greenhouse"]) {
      const next = await approved("hosted", "code", {}, who);
      if (company) next.e.mail = async (to, code) => { next.e.codes.add(code); await codeMail(to, company, code); };
      expect(await driveApplication(t.db, next.id, deps()), await said(next.id)).toMatchObject({ status: "submitted" });
      expect(next.e.taken).toBe(1);
    }
  }, TIMEOUT);

  it("two runs of one application at the same moment send it once", async () => {
    const app = await approved("hosted", "ok");
    await Promise.all([driveApplication(t.db, app.id, deps()), driveApplication(t.db, app.id, deps())]);
    expect((await row(app.id)).status).toBe("submitted");
    expect(app.e.taken).toBe(1);
  }, TIMEOUT);

  it("the worker dies: before the click it starts over, after the click it never sends again, also not while it waited for a code", async () => {
    // A worker that dies leaves the row as it last wrote it. Each case puts back a row caught at that moment.
    type Row = typeof applications.$inferSelect;
    const caught: Record<string, Row> = {};
    const app = await approved("hosted", "code");
    caught.before = await row(app.id);
    const wait = createVerificationWaiter(t.db);
    await driveApplication(t.db, app.id, deps({ verification: async (a) => { caught.waiting = await row(app.id); return wait(a); } }));
    expect(app.e.taken).toBe(1);
    const restore = (r: Row) => t.db.update(applications).set({ status: r.status, receipt: r.receipt, attempts: r.attempts, error: r.error, submittedAt: null, pressOpenAt: r.pressOpenAt, pressHolder: r.pressHolder, pressAnswers: sql`${applications.pressAnswers} + 1` }).where(eq(applications.id, app.id));

    app.e.taken = 0;
    await restore(caught.before);
    expect(await driveApplication(t.db, app.id, deps())).toMatchObject({ status: "submitted" });
    expect(app.e.taken).toBe(1);

    app.e.taken = 0;
    expect(caught.waiting!.status).toBe("awaiting_code");
    await restore(caught.waiting!);
    expect(await driveApplication(t.db, app.id, deps()), await said(app.id)).toMatchObject({ status: "needs_user" });
    expect(app.e.taken).toBe(0);
    expect(app.e.codes.size).toBe(2);

    await restore({ ...caught.before, receipt: { submitClicked: true, awaitingCode: false } });
    expect(await runApplication(t.db, app.id, deps())).toMatchObject({ status: "needs_user" });
    expect((await row(app.id)).error).toMatch(/already clicked/);
    expect(app.e.taken).toBe(0);
  }, TIMEOUT);

  it("the job closed while it waited for the person: Finish says so and opens nothing", async () => {
    const app = await approved("hosted", "ok");
    await t.db.update(applications).set({ status: "ready_to_finish" }).where(eq(applications.id, app.id));
    const [res] = await finishApplications(t.db, app.userId, [app.id], { ...deps({ stillOpen: async () => ({ state: "closed", why: "gone" }) as never }), inputs: createMemoryInputBus() } as FinishDeps);
    expect(res).toMatchObject({ status: "failed" });
    expect((await row(app.id)).error).toMatch(/closed|no longer/i);
    expect(app.e.posts).toHaveLength(0);
  }, TIMEOUT);
});
