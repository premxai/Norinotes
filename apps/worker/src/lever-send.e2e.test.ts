/**
 * One Lever application from "applying" to its ending, on a page that behaves like Lever's (packages/apply/src/lever-page.ts)
 * with everything else real. See send-kit.ts. Skipped when Chromium is not installed.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applications, eq } from "@norinote/db";
import { clearSubmitClick, createMemoryInputBus, driveApplication, finishApplications, leverDriver, markSent, retryApplication, runApplication, saveAnswers, storedCorrections, type FinishDeps } from "@norinote/apply";
import { LEVER_CHECK, LEVER_THANKS, leverPage, PLACES } from "../../../packages/apply/src/lever-page.js";
import { chromiumInstalled } from "../../../packages/apply/src/test-helpers.js";
import { breakOff, formOf, html, json, startSendKit, type SendKit } from "./send-kit.js";

const TIMEOUT = 180_000; // the whole suite can share the computer
const WHY = { "field:cards[1][field0]": "I like the work." };
const CHECK = /hcaptcha-enclave/;

describe.skipIf(!chromiumInstalled()).concurrent("a Lever application, start to end (local copies only)", () => {
  let kit: SendKit;
  /** Pages that differ from the plain one, by employer. */
  const options = new Map<string, Parameters<typeof leverPage>[0]>();
  beforeAll(async () => {
    kit = await startSendKit({
      ats: "lever", driver: leverDriver, path: (id) => `/acme/${id}/apply`,
      async serve(req, res, url, employers) {
        const [, , id = "", step] = url.pathname.split("/");
        const e = employers.get(id);
        if (url.pathname === "/hcaptcha-enclave.html") return html(res, LEVER_CHECK);
        if (url.pathname === "/searchLocations") return json(res, PLACES.filter((p) => p.name.toLowerCase().startsWith(url.searchParams.get("text")!.split(",")[0]!.toLowerCase())));
        if (url.pathname === "/parseResume") return json(res, { ok: !url.search });
        if (!e) return false;
        const page = { captcha: e.reply === "captcha", ...options.get(e.name) };
        if (step === "thanks") return html(res, LEVER_THANKS);
        if (step !== "apply") return false;
        if (req.method !== "POST") return html(res, leverPage(page));
        e.posts.push(await formOf(req));
        await e.onPost?.();
        if (e.reply === "refused") return html(res, leverPage({ ...page, error: "Please enter a valid email address." }), 400);
        if (e.reply === "silent") return true;
        e.taken++;
        if (e.reply === "dropped") return breakOff(res);
        res.writeHead(302, { location: `/acme/${id}/thanks` }).end();
        return true;
      },
    });
  });
  afterAll(() => kit.close());

  it("accepted: sent once from the Nori address, with nothing on it the person did not see", async () => {
    const app = await kit.approved("ok", WHY, {}, { location: "Portland, Maine, United States", linkedin: "https://www.linkedin.com/in/ada-example" });
    expect(await driveApplication(kit.db, app.id, kit.deps()), await kit.said(app.id)).toMatchObject({ status: "submitted" });
    expect(app.e.taken).toBe(1);
    const [post] = app.e.posts;
    // The person's own state, and none of what the site guessed from the resume.
    expect(post).toMatchObject({ name: "Ada Lovelace", email: app.address, resume: "Ada_Lovelace_Resume.pdf", location: "Portland, ME, USA", selectedLocation: JSON.stringify(PLACES[1]), org: "", phone: "", "urls[Other]": "", "urls[LinkedIn]": "https://www.linkedin.com/in/ada-example" });
    // The disability question needs a signature: left blank, and nothing is signed for the person.
    expect(post).toMatchObject({ "eeo[disability]": "", "eeo[disabilitySignature]": "" });
    const done = await kit.row(app.id);
    expect(done.receipt).toMatchObject({ submitClicked: true, confirmationText: "Application submitted!" });
    expect(done.receipt!.screenshotPath).toBeTruthy();
    // A second queue message, or a second tap, finds it done.
    await driveApplication(kit.db, app.id, kit.deps());
    expect((await retryApplication(kit.db, app.id)).ok).toBe(false);
    expect(app.e.taken).toBe(1);
  }, TIMEOUT);

  it("what the person corrected before sending is what the employer gets, and a box they emptied stays empty", async () => {
    const app = await kit.approved("ok", {}, {}, { linkedin: "https://www.linkedin.com/in/ada-example", phone: "+1 415 555 0134" });
    const q = (id: string, text: string) => ({ id, text, type: "text", options: [], required: false });
    const receipt = { prepared: { questions: [q("field:urls[LinkedIn]", "LinkedIn URL"), q("field:org", "Current company"), q("field:gone", "Why do you want to work here?")] } };
    // The last one has a name the page no longer uses: found by its question.
    await saveAnswers(kit.db, app.id, storedCorrections(receipt, { "field:urls[LinkedIn]": "", "field:org": "Analytical Engines", "field:gone": "My own words." }));
    expect(await driveApplication(kit.db, app.id, kit.deps()), await kit.said(app.id)).toMatchObject({ status: "submitted" });
    expect(app.e.posts).toMatchObject([{ "urls[LinkedIn]": "", org: "Analytical Engines", phone: expect.stringContaining("415") }]);
    expect(Object.values(app.e.posts[0]!)).toContain("My own words.");
    expect(JSON.stringify((await kit.row(app.id)).receipt!.sections)).not.toContain("@blank");
  }, TIMEOUT);

  it("an optional box the person was shown as left blank goes out blank, though the profile could fill it", async () => {
    const app = await kit.approved("ok", WHY, {}, { linkedin: "https://www.linkedin.com/in/ada-example", phone: "+1 415 555 0134" });
    const receipt = { prepared: { questions: [{ id: "field:urls[LinkedIn]", text: "LinkedIn URL", type: "text", options: [], required: false }] } };
    await kit.db.update(applications).set({ receipt }).where(eq(applications.id, app.id));
    expect(await driveApplication(kit.db, app.id, kit.deps()), await kit.said(app.id)).toMatchObject({ status: "submitted" });
    expect(app.e.posts).toMatchObject([{ "urls[LinkedIn]": "", phone: expect.stringContaining("415") }]);
  }, TIMEOUT);

  it("a required place the site does not list is asked with the site's own list, and the choice is sent", async () => {
    const app = await kit.approved("ok", WHY, {}, { location: "Portland, Texas, United States" });
    options.set(app.e.name, { location: true });
    expect(await driveApplication(kit.db, app.id, kit.deps()), await kit.said(app.id)).toMatchObject({ status: "needs_user" });
    const asked = (await kit.row(app.id)).pendingQuestions as { id: string }[];
    expect(asked).toMatchObject([{ text: "Current location", type: "select", options: ["Portland, OR, USA", "Portland, ME, USA"], required: true }]);
    expect(app.e.posts).toHaveLength(0);
    await saveAnswers(kit.db, app.id, { [asked[0]!.id]: "Portland, ME, USA" });
    await retryApplication(kit.db, app.id);
    expect(await driveApplication(kit.db, app.id, kit.deps()), await kit.said(app.id)).toMatchObject({ status: "submitted" });
    expect(app.e.posts).toMatchObject([{ location: "Portland, ME, USA" }]);
  }, TIMEOUT);

  it("an optional place the site does not list stays empty, and the receipt does not claim it", async () => {
    const app = await kit.approved("ok", WHY, {}, { location: "Smallville, Kansas, United States" });
    expect(await driveApplication(kit.db, app.id, kit.deps()), await kit.said(app.id)).toMatchObject({ status: "submitted" });
    expect(app.e.posts).toMatchObject([{ location: "", selectedLocation: "" }]);
    expect(JSON.stringify((await kit.row(app.id)).receipt)).not.toContain("Smallville");
  }, TIMEOUT);

  it("a resume Lever cannot read by itself is still attached and sent", async () => {
    const app = await kit.approved("ok", WHY);
    options.set(app.e.name, { unreadable: true });
    expect(await driveApplication(kit.db, app.id, kit.deps()), await kit.said(app.id)).toMatchObject({ status: "submitted" });
    expect(app.e.posts).toMatchObject([{ resume: "Ada_Lovelace_Resume.pdf", org: "" }]);
  }, TIMEOUT);

  /** Submit was pressed, so nothing is tried again before the person says that it did not go out (press.ts). */
  async function notSent(app: Awaited<ReturnType<typeof kit.approved>>) {
    expect(await finishApplications(kit.db, app.userId, [app.id], { ...kit.deps(), inputs: createMemoryInputBus() } as FinishDeps)).toMatchObject([{ status: "ready_to_finish", advanced: false }]);
    expect(app.e.posts).toHaveLength(0);
    await clearSubmitClick(kit.db, app.id);
  }

  it("bot check after the click: once the person says it was not sent, they pass it in the live view, and it is sent once", async () => {
    const app = await kit.approved("captcha", WHY);
    expect(await driveApplication(kit.db, app.id, kit.deps()), await kit.said(app.id)).toMatchObject({ status: "ready_to_finish" });
    await notSent(app);
    expect(await kit.finish(app, CHECK, "#ok"), await kit.said(app.id)).toMatchObject({ status: "submitted" });
    expect(app.e.posts).toMatchObject([{ "h-captcha-response": "ok", email: app.address }]);
  }, TIMEOUT);

  it("bot check while the person is there: handed over on the same page, without Finish, and sent once", async () => {
    const app = await kit.approved("captcha", WHY);
    const done = await kit.solveNow(app, CHECK, "#ok");
    expect(done, await kit.said(app.id)).toMatchObject({ status: "submitted" });
    expect(app.e.taken).toBe(1);
    expect(await kit.said(app.id)).not.toMatch(/ready_to_finish/);
  }, TIMEOUT);

  it("bot check while the person is there, but nobody comes: it parks for Finish, and nothing was sent", async () => {
    const app = await kit.approved("captcha", WHY);
    const { pool } = kit.deps();
    const free = { ...pool, stats: () => ({ ...pool.stats(), active: 1, size: 2, waiting: 0 }) };
    const deps = { ...kit.deps(), pool: free, inputs: createMemoryInputBus(), handoffNowMs: 1500 };
    expect(await driveApplication(kit.db, app.id, deps)).toMatchObject({ status: "ready_to_finish" });
    expect(await kit.said(app.id)).toMatch(/handoff_done: Nobody/);
    expect(app.e.taken).toBe(0);
  }, TIMEOUT);

  it("bot check with every browser busy: it is not held, and parks for Finish at once", async () => {
    const app = await kit.approved("captcha", WHY);
    const { pool } = kit.deps();
    const full = { ...pool, stats: () => ({ ...pool.stats(), active: 2, size: 2, waiting: 0 }) };
    expect(await driveApplication(kit.db, app.id, { ...kit.deps(), pool: full, inputs: createMemoryInputBus(), handoffNowMs: 20_000 })).toMatchObject({ status: "ready_to_finish" });
    expect(await kit.said(app.id)).not.toMatch(/handoff/);
  }, TIMEOUT);

  it("bot check closed without passing it: nothing is sent, and it still waits for the person", async () => {
    const app = await kit.approved("captcha", WHY);
    await driveApplication(kit.db, app.id, kit.deps());
    await notSent(app);
    expect(await kit.finish(app, CHECK, "#close"), await kit.said(app.id)).toMatchObject({ status: "ready_to_finish" });
    expect(app.e.posts).toHaveLength(0);
  }, TIMEOUT);

  it("refused: the person sees what the site said, and it is not sent again", async () => {
    const app = await kit.approved("refused", WHY);
    expect(await driveApplication(kit.db, app.id, kit.deps())).toMatchObject({ status: "needs_user" });
    expect((await kit.row(app.id)).error, await kit.said(app.id)).toMatch(/did not accept the form \(.*Please enter a valid email address/);
    await driveApplication(kit.db, app.id, kit.deps());
    expect(app.e.posts).toHaveLength(1);
  }, TIMEOUT);

  it.each(["dropped", "silent"] as const)("no answer (%s): unclear, so never sent again, and the person can say it went", async (reply) => {
    const app = await kit.approved(reply, WHY);
    expect(await driveApplication(kit.db, app.id, kit.deps()), await kit.said(app.id)).toMatchObject({ status: "needs_user" });
    expect((await kit.row(app.id)).error, await kit.said(app.id)).toMatch(/never confirmed/);
    await driveApplication(kit.db, app.id, kit.deps());
    expect((await retryApplication(kit.db, app.id)).ok).toBe(false);
    expect(app.e.posts).toHaveLength(1);
    expect((await markSent(kit.db, app.id)).ok).toBe(true);
  }, TIMEOUT);

  it("the browser dies before the click: it starts over and is sent once", async () => {
    const app = await kit.approved("ok", WHY);
    let died = false;
    const dying = { ...kit.driver, submit: async (...a: Parameters<typeof kit.driver.submit>) => { if (!died) { died = true; await a[0].close(); } return kit.driver.submit(...a); } };
    const first = await driveApplication(kit.db, app.id, kit.deps({ drivers: [dying] }));
    expect(first.status, await kit.said(app.id)).toBe("applying");
    expect(await driveApplication(kit.db, app.id, kit.deps({ drivers: [dying] })), await kit.said(app.id)).toMatchObject({ status: "submitted" });
    expect(app.e.taken).toBe(1);
  }, TIMEOUT);

  it("the browser dies after the click: the employer may have it, so it is never sent again", async () => {
    const app = await kit.approved("ok", WHY, { onPost: async () => { await kit.pages.get(app.id)!.close(); } });
    const { status } = await driveApplication(kit.db, app.id, kit.deps());
    expect(["needs_user", "failed"], await kit.said(app.id)).toContain(status);
    await driveApplication(kit.db, app.id, kit.deps());
    expect((await retryApplication(kit.db, app.id)).ok).toBe(false);
    expect(app.e.taken).toBe(1);
  }, TIMEOUT);

  it("the worker dies: before the click it starts over, after the click it never sends again", async () => {
    const app = await kit.approved("ok", WHY);
    const before = await kit.row(app.id);
    expect(await driveApplication(kit.db, app.id, kit.deps())).toMatchObject({ status: "submitted" });
    // The row as a worker that died right after recording the click leaves it.
    await kit.db.update(applications).set({ status: "applying", receipt: { submitClicked: true }, attempts: before.attempts, submittedAt: null }).where(eq(applications.id, app.id));
    expect(await runApplication(kit.db, app.id, kit.deps())).toMatchObject({ status: "needs_user" });
    expect((await kit.row(app.id)).error).toMatch(/already clicked/);
    expect(app.e.taken).toBe(1);
  }, TIMEOUT);

  it("two runs at the same moment send it once", async () => {
    const app = await kit.approved("ok", WHY);
    await Promise.all([driveApplication(kit.db, app.id, kit.deps()), driveApplication(kit.db, app.id, kit.deps())]);
    expect((await kit.row(app.id)).status, await kit.said(app.id)).toBe("submitted");
    expect(app.e.taken).toBe(1);
  }, TIMEOUT);

  it("the job closed while it waited for the person: Finish says so and opens nothing", async () => {
    const app = await kit.approved("ok", WHY);
    await kit.db.update(applications).set({ status: "ready_to_finish" }).where(eq(applications.id, app.id));
    const [res] = await finishApplications(kit.db, app.userId, [app.id], { ...kit.deps({ stillOpen: async () => ({ state: "closed", why: "gone" }) as never }), inputs: createMemoryInputBus() } as FinishDeps);
    expect(res).toMatchObject({ status: "failed" });
    expect(app.e.posts).toHaveLength(0);
  }, TIMEOUT);
});
