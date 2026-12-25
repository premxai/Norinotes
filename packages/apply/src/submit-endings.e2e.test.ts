/**
 * What Nori reports after the submit click, on saved copies of each job system's form served from this machine. The local
 * site accepts, refuses, stays silent, goes to a sign-in page, breaks, asks for an emailed code or shows a bot check. The
 * rule: "submitted" only with a receipt the site showed after the click, and one click whatever happens (a second one only
 * to send a code the site asked for). Nothing leaves the machine. Skipped when Chromium is not installed.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import type { Page } from "playwright";
import { ashbyDriver, createBrowserPool, discoverFields, greenhouseDriver, leverDriver, ripplingDriver, workableDriver, workdayDriver, type BrowserPool, type Driver, type DriverContext, type SubmitResult } from "./index.js";
import { WRONG_CODE_REASON } from "./flow.js";
import { chromiumInstalled, startFormServer, type FormServer } from "./test-helpers.js";
import { letServerSend } from "./let-server-send.js";

letServerSend();

/** Workday's last step is a review page behind a sign-in; this stands in for it. */
const WORKDAY_REVIEW = `<form><label>Email<input name="email" value="a@example.com"></label><button type="button" data-automation-id="pageFooterNextButton">Submit</button></form>`;

type System = { name: string; driver: Driver; form: string | null; /** The saved page has no submit button. */ button?: true; accept: string; text: RegExp };
const SYSTEMS: System[] = [
  // Greenhouse's receipt page can hold only the company's own words: its address is the proof.
  { name: "greenhouse", driver: greenhouseDriver, form: "greenhouse-discord-88407560", accept: `history.pushState({}, "", "/acme/jobs/123/confirmation"); body("<h1>We'll be in touch, friend</h1>")`, text: /confirmation page/ },
  { name: "lever", driver: leverDriver, form: "lever-leverdemo-ad208490", accept: `history.pushState({}, "", "/acme/ab-12/thanks"); body("<h3>Application submitted!</h3>")`, text: /Application submitted/ },
  { name: "ashby", driver: ashbyDriver, form: "ashby-linear-d3bc1ced", button: true, accept: `body("<p>Your application was successfully submitted. We'll contact you if there are next steps.</p>")`, text: /successfully submitted/ },
  { name: "workable", driver: workableDriver, form: "workable-berry-street-4782C909", accept: `body("<h2>Thank you!</h2><p>Your application has been submitted.</p>")`, text: /Thank you|submitted/ },
  { name: "rippling", driver: ripplingDriver, form: "rippling-cintal-5a21b25f", accept: `body("<h2>Application received</h2>")`, text: /received/ },
  { name: "workday", driver: workdayDriver, form: null, accept: `body("<h2>Application Submitted</h2>")`, text: /Submitted/ },
];

describe.skipIf(!chromiumInstalled()).concurrent("after the submit click (local copies only)", () => {
  let server: FormServer;
  let pool: BrowserPool;
  beforeAll(async () => {
    server = await startFormServer();
    pool = createBrowserPool({ size: 3, artifactsDir: path.join(os.tmpdir(), "norinote-submit-endings"), timeoutMs: 60_000, spareContexts: 0 });
  });
  afterAll(async () => { await pool.close(); await server.close(); });
  const saved = process.env.ALLOW_REAL_SUBMIT;
  beforeAll(() => { process.env.ALLOW_REAL_SUBMIT = "true"; });
  afterAll(() => { if (saved === undefined) delete process.env.ALLOW_REAL_SUBMIT; else process.env.ALLOW_REAL_SUBMIT = saved; });

  /** Opens the form, makes its submit button run `onClick` instead, and submits. `clicks` counts recorded clicks. */
  async function send(system: System, onClick: string, over: Partial<DriverContext> = {}, before = ""): Promise<{ submit: SubmitResult; clicks: number; steps: string[] }> {
    let clicks = 0;
    const steps: string[] = [];
    const submit = (await pool.run(`ending-${system.name}`, async (page: Page) => {
      // Lever's form is checked for empty required answers before the click; these copies are not filled in, so nothing is required.
      const load = async () => {
        if (system.form) await page.goto(`${server.origin}/forms/${system.form}.html`);
        else { await page.goto(`${server.origin}/missing`); await page.evaluate(`document.body.innerHTML = ${JSON.stringify(WORKDAY_REVIEW)}`); }
        await page.evaluate(`document.querySelectorAll('[data-qa="structured-contact-location-question"]').forEach(e => e.remove()); document.querySelectorAll("[required]").forEach(e => { e.required = false; }); document.querySelectorAll(".required-field").forEach(e => e.classList.remove("required-field"))`);
      };
      await load();
      await discoverFields(page, [".ashby-application-form-container", "#application-form", "form"]);
      await page.evaluate(`(() => {
        const root = () => document.querySelector("[data-norinote-form]");
        const body = (html) => { document.body.innerHTML = html; };
        const post = (status) => fetch("/__answer/" + status + "${system.name === "ashby" ? "?op=ApiSubmitSingleApplicationFormAction" : ""}", { method: "POST", body: "{}" });
        const wrong = (text) => { const i = [...root().querySelectorAll("input:not([type=hidden]):not([type=file])")].find(e => e.getClientRects().length); i.setAttribute("aria-invalid", "true"); i.setAttribute("aria-errormessage", "why"); i.insertAdjacentHTML("afterend", '<span id="why">' + text + '</span>'); };
        const code = (then) => { window.__then = then; body('<form data-norinote-form><p>We sent you a verification code. Enter the code.</p><input name="security_code"><button>Submit application</button></form>'); };
        ${system.button ? `root().insertAdjacentHTML("beforeend", "<button type=button>Submit Application</button>");` : ""}
        document.querySelectorAll("button, input[type=submit]").forEach(b => {
          b.disabled = false; b.removeAttribute("aria-disabled");
          Object.defineProperty(b, "disabled", { get: () => false, set: () => {} }); // the replay shim switches it off again
        });
        ${before}
        let n = 0;
        window.addEventListener("click", (e) => {
          e.preventDefault(); e.stopImmediatePropagation();
          if (++n === 1) { ${onClick} } else if (window.__then) window.__then();
        }, true);
      })()`);
      return system.driver.submit(page, {
        applicationId: "a", applyUrl: page.url(), resumePdfPath: "", answers: {}, dryRun: false, answerWaitMs: 6000,
        profile: { fullName: "Test Applicant", firstName: "Test", lastName: "Applicant", email: "a@example.com", workAuth: {}, eeo: {} },
        onEvent: (step) => { steps.push(step); }, recordSubmitClick: async () => { clicks++; }, ...over,
      });
    })).value;
    return { submit, clicks, steps };
  }

  describe.each(SYSTEMS)("$name", (system) => {
    it("accepted: sent, with the site's own words", async () => {
      const { submit, clicks } = await send(system, `post(200).then(() => { ${system.accept} })`);
      expect(submit).toMatchObject({ status: "submitted", submitClicked: true });
      expect(submit.confirmationText).toMatch(system.text);
      expect(clicks).toBe(1);
    }, 60_000);

    it("refused: tells the person what the site said, and never says sent", async () => {
      const { submit, clicks } = await send(system, `post(422).then(() => wrong("Enter a valid email"))`);
      expect(submit).toMatchObject({ status: "needs_user", submitClicked: true, needsUser: { kind: "other" } });
      expect(submit.needsUser!.reason).toMatch(/did not accept the form \(.*Enter a valid email\)/);
      expect(clicks).toBe(1);
    }, 60_000);

    // Each of these answered 200 or lost the form, which used to be reported as sent.
    it.each([
      ["silence", ``],
      ["a dead connection", `fetch("http://127.0.0.1:1/x", { method: "POST" }).catch(() => {})`],
      ["a sign-in page", `post(200).then(() => { history.pushState({}, "", "/login"); body("<h1>Sign in</h1><label>Email<input></label>") })`],
      ["an error page", `post(200).then(() => body("<h1>Something went wrong</h1><p>Thank you for your patience.</p>"))`],
      ["an empty page", `post(200).then(() => body(""))`],
    ])("no proof (%s): asks the person, never says sent, never clicks again", async (_name, onClick) => {
      const { submit, clicks, steps } = await send(system, onClick);
      expect(submit).toMatchObject({ status: "needs_user", submitClicked: true, needsUser: { kind: "other" } });
      expect(steps).not.toContain("submitted");
      expect(clicks).toBe(1);
    }, 60_000);
  });

  const [greenhouse] = SYSTEMS as [System];
  it("a thank-you that was on the page before the click proves nothing, even when the page around it changes", async () => {
    const { submit } = await send(greenhouse, `post(422).then(() => document.body.append("Please try later"))`, {}, `root().insertAdjacentHTML("beforebegin", "<p>Thank you for your interest in Acme.</p>");`);
    expect(submit.status).toBe("needs_user");
  }, 60_000);

  it("an old field error does not hide a slow yes", async () => {
    const { submit } = await send(greenhouse, `setTimeout(() => body("<h1>Thank you for applying</h1>"), 2500)`, {}, `wrong("Required");`);
    expect(submit).toMatchObject({ status: "submitted", confirmationText: "Thank you for applying" });
  }, 60_000);

  it("a bot check after the click goes to the person as a captcha", async () => {
    const { submit, clicks } = await send(greenhouse, `body("<p>Complete the security check</p>")`);
    expect(submit).toMatchObject({ status: "needs_user", submitClicked: true, needsUser: { kind: "captcha" } });
    expect(clicks).toBe(1);
  }, 60_000);

  it.each([
    ["the right code is sent once and confirmed", `post(200).then(() => body("<h1>Thank you for applying</h1>"))`, { status: "submitted", usedCode: true }],
    ["a code the site refuses can be typed again", `post(422)`, { status: "needs_user", needsUser: { kind: "verification_code", reason: WRONG_CODE_REASON } }],
    // The answer never came: the site may have taken it, so it is not a "wrong code", which would allow another try.
    ["a code with no answer stays unconfirmed", ``, { status: "needs_user", needsUser: { kind: "other" } }],
  ])("emailed code: %s", async (_name, then, expected) => {
    const { submit, clicks } = await send(greenhouse, `post(200).then(() => code(() => { ${then} }))`, { waitForCode: async () => "123456" });
    expect(submit).toMatchObject(expected);
    expect(clicks).toBe(2);
  }, 60_000);

  it("no code in time: waits for the person without a second click", async () => {
    const { submit, clicks } = await send(greenhouse, `code(() => {})`, { waitForCode: async () => null });
    expect(submit).toMatchObject({ status: "needs_user", needsUser: { kind: "verification_code" } });
    expect(clicks).toBe(1);
  }, 60_000);

  it("the page dying right after the click is reported as clicked, never as sent", async () => {
    const submit = (await pool.run("ending-crash", async (page) => {
      await page.goto(`${server.origin}/forms/${greenhouse.form}.html`);
      await discoverFields(page, ["#application-form", "form"]);
      return greenhouseDriver.submit(page, {
        applicationId: "a", applyUrl: page.url(), resumePdfPath: "", answers: {}, dryRun: false, answerWaitMs: 5000,
        profile: { fullName: "Test Applicant", firstName: "Test", lastName: "Applicant", email: "a@example.com", workAuth: {}, eeo: {} },
        onEvent: () => {}, recordSubmitClick: async () => { await page.route("**/__submit", () => { void page.close(); }); },
      });
    })).value;
    expect(submit).toMatchObject({ submitClicked: true });
    expect(submit.status).not.toBe("submitted");
  }, 60_000);
});
