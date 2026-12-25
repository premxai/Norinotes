/**
 * One Ashby application from "applying" to its ending, on a page that behaves like Ashby's (packages/apply/src/ashby-page.ts)
 * with everything else real. See send-kit.ts. Skipped when Chromium is not installed.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applications, eq } from "@norinote/db";
import { ashbyDriver, driveApplication, markSent, preparedQuestions, retryApplication, runApplication, saveAnswers, storedCorrections } from "@norinote/apply";
import { ASHBY_CHECK, ASHBY_GATE, ASHBY_PLACES, AshbyServer, type AshbyPage } from "../../../packages/apply/src/ashby-page.js";
import { chromiumInstalled } from "../../../packages/apply/src/test-helpers.js";
import { breakOff, html, json, startSendKit, type SendKit } from "./send-kit.js";

const TIMEOUT = 180_000; // the whole suite can share the computer
const ANSWERS = { "field:q-why": "I like the work.", "field:q-onsite": "No", "field:q-team": "Platform", "field:q-pay": "165,000 USD per year" };
const THANKS = "Your application was successfully submitted. We'll contact you if there are next steps.";
const text = async (req: AsyncIterable<unknown>) => { let s = ""; for await (const c of req) s += String(c); return s; };

describe.skipIf(!chromiumInstalled()).concurrent("an Ashby application, start to end (local copies only)", () => {
  let kit: SendKit;
  const options = new Map<string, AshbyPage>();
  const site = new AshbyServer();
  /** The page's own "Autofill from resume" was used, by employer. */
  const autofilled: string[] = [];
  beforeAll(async () => {
    kit = await startSendKit({
      ats: "ashby", driver: ashbyDriver, path: (id) => `/${id}/application`,
      async serve(req, res, url, employers) {
        const [, id = "", step] = url.pathname.split("/");
        if (url.pathname === "/turnstile-box.html") return html(res, ASHBY_CHECK);
        const e = employers.get(id);
        if (!e) return false;
        const o = options.get(e.name) ?? {};
        if (step === "application") return html(res, o.gate && !/human=1/.test(req.headers.cookie ?? "") ? ASHBY_GATE : site.open(o));
        const op = url.searchParams.get("op") ?? "";
        const { variables: v } = JSON.parse(await text(req)) as { variables: { form: string; path: string; text: string; filename: string } };
        if (op === "ApiAutofill") { autofilled.push(e.name); return json(res, {}); }
        if (op === "ApiAutocompleteGeoLocation") return json(res, { data: { places: ASHBY_PLACES.filter((p) => p.toLowerCase().startsWith(v.text.split(",")[0]!.toLowerCase())) } });
        if (op === "ApiCreateFileUploadHandle") return json(res, { data: { handle: v.filename } });
        if (op.startsWith("ApiSetFormValue")) { await new Promise((r) => setTimeout(r, o.slow ?? 20)); return json(res, site.save(op, v, o)); }
        e.posts.push(site.stored(v.form));
        await e.onPost?.();
        const corrections = o.says?.corrections ?? site.missing(v.form);
        if (corrections.length) return json(res, { corrections });
        if (o.says?.error) return json(res, { error: o.says.error });
        if (e.reply === "silent") return true;
        if (o.says?.blocked) return json(res, { blocked: o.says.blocked });
        e.taken++;
        return e.reply === "dropped" ? breakOff(res) : json(res, { sent: o.thanks ?? THANKS });
      },
    });
  });
  afterAll(() => kit.close());
  const start = async (o: AshbyPage = {}, answers: Record<string, string> = ANSWERS, reply: "ok" | "silent" | "dropped" = "ok", contact: Record<string, unknown> = {}) => {
    const app = await kit.approved(reply, answers, {}, contact);
    options.set(app.e.name, o);
    return app;
  };

  it("accepted: Ashby holds exactly what the receipt shows, and it is sent once from the Nori address", async () => {
    const app = await start({ slow: 250 }, { ...ANSWERS, "field:q-start": "2027-02-01" }, "ok", { location: "Portland, Maine, United States", phone: "+1 415 555 0134" });
    expect(await driveApplication(kit.db, app.id, kit.deps()), await kit.said(app.id)).toMatchObject({ status: "submitted" });
    expect(app.e.posts).toHaveLength(1);
    expect(app.e.posts[0]).toMatchObject({
      _systemfield_name: "Ada Lovelace", _systemfield_email: app.address, "q-phone": "+1 415 555 0134", _systemfield_resume: "Ada_Lovelace_Resume.pdf", _systemfield_location: "Portland, Maine, United States",
      "q-why": "I like the work.", "q-onsite": "false", "q-team": "Platform", "q-pay": "165000", "q-start": "2027-02-01",
    });
    // Left empty by the plan, so the filler does not put today's city in it.
    expect(app.e.posts[0]).not.toHaveProperty("q-where");
    expect(autofilled).not.toContain(app.e.name);
    expect((await kit.row(app.id)).receipt).toMatchObject({ submitClicked: true, confirmationText: `Success ${THANKS}` });
    // A second queue message, or a second tap, finds it done.
    await driveApplication(kit.db, app.id, kit.deps());
    expect((await retryApplication(kit.db, app.id)).ok).toBe(false);
    expect(app.e.taken).toBe(1);
  }, TIMEOUT);

  it("what the person corrected before sending is what Ashby holds, also in a renamed number box, and emptied boxes stay empty", async () => {
    const { "field:q-pay": _pay, "field:q-why": _why, ...rest } = ANSWERS;
    const app = await start({}, rest, "ok", { location: "Portland, Maine, United States", phone: "+1 415 555 0134" });
    const field = (key: string, label: string, type: "text" | "textarea" | "number" = "text", required = false) => ({ key, label, type, required, options: [] });
    const fields = [field("q-phone", "Phone Number"), field("_systemfield_location", "Location"), field("q-start", "When can you start?"),
      field("gone-1", "Why do you want to work here?", "textarea", true), field("gone-2", "What is your desired pay?", "number", true)];
    const receipt = { prepared: { questions: preparedQuestions(fields, { entries: [] }) } };
    // The last two have names the page no longer uses: found by their question.
    await saveAnswers(kit.db, app.id, storedCorrections(receipt, { "field:q-phone": "", "field:_systemfield_location": "", "field:q-start": "", "field:gone-1": "My own words.", "field:gone-2": "$150,000" }));
    expect(await driveApplication(kit.db, app.id, kit.deps()), await kit.said(app.id)).toMatchObject({ status: "submitted" });
    expect(app.e.posts).toMatchObject([{ "q-why": "My own words.", "q-pay": "150000", "q-team": "Platform" }]);
    for (const empty of ["q-phone", "_systemfield_location", "q-start"]) expect(app.e.posts[0]![empty] ?? "").toBe("");
    expect(JSON.stringify([app.e.posts, (await kit.row(app.id)).receipt!.sections])).not.toContain("@blank");
  }, TIMEOUT);

  it("an optional box the person was shown as left blank goes out blank, though the profile could fill it", async () => {
    const app = await start({}, ANSWERS, "ok", { location: "Portland, Maine, United States", phone: "+1 415 555 0134" });
    const receipt = { prepared: { questions: [{ id: "field:q-phone", text: "Phone Number", type: "text", options: [], required: false }] } };
    await kit.db.update(applications).set({ receipt }).where(eq(applications.id, app.id));
    expect(await driveApplication(kit.db, app.id, kit.deps()), await kit.said(app.id)).toMatchObject({ status: "submitted" });
    expect(app.e.posts).toMatchObject([{ _systemfield_location: "Portland, Maine, United States" }]);
    expect(app.e.posts[0]!["q-phone"] ?? "").toBe("");
  }, TIMEOUT);

  it("a company's own thank-you words are a receipt too, because they stand in Ashby's receipt box", async () => {
    const app = await start({ thanks: "You're on our radar. Talk soon!" });
    expect(await driveApplication(kit.db, app.id, kit.deps()), await kit.said(app.id)).toMatchObject({ status: "submitted" });
    expect((await kit.row(app.id)).receipt).toMatchObject({ confirmationText: "Success You're on our radar. Talk soon!" });
  }, TIMEOUT);

  it("a required place Ashby does not list is asked with Ashby's own list", async () => {
    const asked = await start({ location: true }, ANSWERS, "ok", { location: "Portland, Texas, United States" });
    expect(await driveApplication(kit.db, asked.id, kit.deps()), await kit.said(asked.id)).toMatchObject({ status: "needs_user" });
    const [q] = (await kit.row(asked.id)).pendingQuestions as { id: string }[];
    expect(q).toMatchObject({ text: "Location", type: "select", options: ASHBY_PLACES.slice(0, 2) });
    await saveAnswers(kit.db, asked.id, { [q!.id]: ASHBY_PLACES[1]! });
    await retryApplication(kit.db, asked.id);
    expect(await driveApplication(kit.db, asked.id, kit.deps()), await kit.said(asked.id)).toMatchObject({ status: "submitted" });
    expect(asked.e.posts).toMatchObject([{ _systemfield_location: ASHBY_PLACES[1] }]);
  }, TIMEOUT);

  it("an optional place Ashby does not list stays empty, and the receipt does not claim it", async () => {
    const empty = await start({}, ANSWERS, "ok", { location: "Smallville, Kansas, United States" });
    expect(await driveApplication(kit.db, empty.id, kit.deps()), await kit.said(empty.id)).toMatchObject({ status: "submitted" });
    expect(empty.e.posts[0]).not.toHaveProperty("_systemfield_location");
    expect(JSON.stringify((await kit.row(empty.id)).receipt)).not.toContain("Smallville");
  }, TIMEOUT);

  it("a question that an answer brings up is asked, and answered on the next opening of the page", async () => {
    const app = await start({}, { ...ANSWERS, "field:q-team": "Not sure" });
    expect(await driveApplication(kit.db, app.id, kit.deps()), await kit.said(app.id)).toMatchObject({ status: "needs_user" });
    expect((await kit.row(app.id)).pendingQuestions).toMatchObject([{ id: "field:q-other", text: "What would help you decide?" }]);
    await saveAnswers(kit.db, app.id, { "field:q-other": "Meeting the team." });
    await retryApplication(kit.db, app.id);
    expect(await driveApplication(kit.db, app.id, kit.deps()), await kit.said(app.id)).toMatchObject({ status: "submitted" });
    expect(app.e.posts).toMatchObject([{ "q-team": "Not sure", "q-other": "Meeting the team." }]);
  }, TIMEOUT);

  it("an answer with no number in it for a number box is asked again, saying so", async () => {
    const app = await start({}, { ...ANSWERS, "field:q-pay": "Negotiable" });
    expect(await driveApplication(kit.db, app.id, kit.deps()), await kit.said(app.id)).toMatchObject({ status: "needs_user" });
    expect((await kit.row(app.id)).pendingQuestions).toMatchObject([{ id: "field:q-pay", text: "What is your desired pay? (numbers only)" }]);
    expect(app.e.posts).toHaveLength(0);
  }, TIMEOUT);

  it("an answer Ashby failed to store: nothing is sent, and the next try sends it whole", async () => {
    const app = await start({ loses: { path: "q-onsite", times: 1 } });
    expect((await driveApplication(kit.db, app.id, kit.deps())).status, await kit.said(app.id)).not.toBe("submitted");
    expect(app.e.posts).toHaveLength(0);
    expect(await kit.said(app.id)).toMatch(/did not save every answer/);
    for (let n = 0; n < 2 && (await kit.row(app.id)).status === "applying"; n++) await driveApplication(kit.db, app.id, kit.deps());
    expect((await kit.row(app.id)).status, await kit.said(app.id)).toBe("submitted");
    expect(app.e.posts).toMatchObject([{ "q-onsite": "false" }]);
  }, TIMEOUT);

  it("a required second file goes to the person, and nothing is sent", async () => {
    const app = await start({ portfolio: true });
    expect(await driveApplication(kit.db, app.id, kit.deps())).toMatchObject({ status: "needs_user" });
    expect((await kit.row(app.id)).error).toMatch(/requires a file for “Portfolio”/);
    expect(app.e.posts).toHaveLength(0);
  }, TIMEOUT);

  it("a check for humans in front of the form: the person passes it in the live view, and it is sent once", async () => {
    const app = await start({ gate: true });
    expect(await driveApplication(kit.db, app.id, kit.deps()), await kit.said(app.id)).toMatchObject({ status: "ready_to_finish" });
    expect(await kit.finish(app, /turnstile-box/, "#ok"), await kit.said(app.id)).toMatchObject({ status: "submitted" });
    expect(app.e.taken).toBe(1);
  }, TIMEOUT);

  it("a check for humans in front of the form while the person is there: handed over at once, and sent once", async () => {
    const app = await start({ gate: true });
    const done = await kit.solveNow(app, /turnstile-box/, "#ok");
    expect(done, await kit.said(app.id)).toMatchObject({ status: "submitted" });
    expect(app.e.taken).toBe(1);
    expect(await kit.said(app.id)).not.toMatch(/ready_to_finish/);
  }, TIMEOUT);

  it.each([
    ["flagged by the hidden check", { error: "Your application submission was flagged as possible spam." }, /rejected this submission \(“.*flagged as possible spam/],
    ["over the company's limit", { blocked: "You can apply to two jobs every 90 days." }, /rejected this submission \(“.*two jobs every 90 days/],
    ["a field Ashby does not accept", { corrections: ["Invalid entry for: Phone Number"] }, /did not accept the form \(Invalid entry for: Phone Number\)/],
    ["an error that explains nothing", { error: "Something went wrong - sorry. We're looking into it!" }, /could not say whether it took the form \(.*Something went wrong.*check the employer/],
  ] as const)("refused, %s: the person reads what the site said, and it is not sent again", async (_name, says, expected) => {
    const app = await start({ says: says as AshbyPage["says"] });
    expect(await driveApplication(kit.db, app.id, kit.deps()), await kit.said(app.id)).toMatchObject({ status: "needs_user" });
    expect((await kit.row(app.id)).error, await kit.said(app.id)).toMatch(expected);
    await driveApplication(kit.db, app.id, kit.deps());
    expect((await retryApplication(kit.db, app.id)).ok).toBe(false);
    expect(app.e.posts).toHaveLength(1);
  }, TIMEOUT);

  it.each(["dropped", "silent"] as const)("no answer (%s): unclear, so never sent again, and the person can say it went", async (reply) => {
    const app = await start({}, ANSWERS, reply);
    expect(await driveApplication(kit.db, app.id, kit.deps()), await kit.said(app.id)).toMatchObject({ status: "needs_user" });
    expect((await kit.row(app.id)).error, await kit.said(app.id)).toMatch(/never confirmed|whether it went through/);
    await driveApplication(kit.db, app.id, kit.deps());
    expect((await retryApplication(kit.db, app.id)).ok).toBe(false);
    expect(app.e.posts).toHaveLength(1);
    expect((await markSent(kit.db, app.id)).ok).toBe(true);
  }, TIMEOUT);

  it("the browser dies before the click: it starts over and is sent once", async () => {
    const app = await start();
    let died = false;
    const dying = { ...kit.driver, submit: async (...a: Parameters<typeof kit.driver.submit>) => { if (!died) { died = true; await a[0].close(); } return kit.driver.submit(...a); } };
    expect((await driveApplication(kit.db, app.id, kit.deps({ drivers: [dying] }))).status, await kit.said(app.id)).toBe("applying");
    expect(await driveApplication(kit.db, app.id, kit.deps({ drivers: [dying] })), await kit.said(app.id)).toMatchObject({ status: "submitted" });
    expect(app.e.taken).toBe(1);
  }, TIMEOUT);

  it("the browser dies after the click: the employer may have it, so it is never sent again", async () => {
    const app = await start();
    app.e.onPost = async () => { await kit.pages.get(app.id)!.close(); };
    expect(["needs_user", "failed"]).toContain((await driveApplication(kit.db, app.id, kit.deps())).status);
    await driveApplication(kit.db, app.id, kit.deps());
    expect((await retryApplication(kit.db, app.id)).ok).toBe(false);
    expect(app.e.taken).toBe(1);
  }, TIMEOUT);

  it("the worker dies after the click, or two runs start at the same moment: it is sent once", async () => {
    const app = await start();
    const before = await kit.row(app.id);
    await Promise.all([driveApplication(kit.db, app.id, kit.deps()), driveApplication(kit.db, app.id, kit.deps())]);
    expect((await kit.row(app.id)).status, await kit.said(app.id)).toBe("submitted");
    // The row as a worker that died right after recording the click leaves it.
    await kit.db.update(applications).set({ status: "applying", receipt: { submitClicked: true }, attempts: before.attempts, submittedAt: null }).where(eq(applications.id, app.id));
    expect(await runApplication(kit.db, app.id, kit.deps())).toMatchObject({ status: "needs_user" });
    expect((await kit.row(app.id)).error).toMatch(/already clicked/);
    expect(app.e.taken).toBe(1);
  }, TIMEOUT);
});
