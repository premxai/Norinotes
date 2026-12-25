/**
 * Rippling's ATS application form, replayed locally (packages/apply/src/fixtures/forms/rippling-*.html, see
 * scripts/eval/apply-fixtures.mts).
 *
 * The form opens from the posting's "Apply now" on the same page, and every field carries a fresh random name per load,
 * so the driver's enrichment does the reading: labels from the block headings (the widgets mark their fields "Search",
 * "Select...", "textbox", "Total 0 file selected"), the dialing-code picker beside the phone number tagged as the phone
 * country, the location autocomplete tagged, and every key rewritten to the question's stable id. Four boards cover the
 * shapes: the standard form, a salary question, an employment-history follow-up, and an export-controls board. Submit is
 * stubbed by the local server; nothing leaves the machine. Skipped when Chromium is not installed.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createBrowserPool, ripplingDriver, type BrowserPool, type DriverContext } from "./index.js";
import { ripplingFields } from "./drivers/rippling.js";
import { chromiumInstalled, startFormServer, type FormServer } from "./test-helpers.js";
import { letServerSend } from "./let-server-send.js";

letServerSend();

const run = chromiumInstalled();
const TIMEOUT = 90_000;

describe.skipIf(!run)("Rippling boards, replayed locally", () => {
  let tmp: string;
  let resumePath: string;
  let server: FormServer;
  let pool: BrowserPool;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "norinote-rippling-"));
    resumePath = path.join(tmp, "Test_Applicant_Resume.pdf");
    await writeFile(resumePath, "%PDF-1.4\n%%EOF\n");
    server = await startFormServer();
    pool = createBrowserPool({ size: 1, artifactsDir: path.join(tmp, "artifacts"), timeoutMs: 80_000, spareContexts: 0 });
  });
  afterAll(async () => {
    await pool.close();
    await server.close();
    await rm(tmp, { recursive: true, force: true });
  });
  const saved = process.env.ALLOW_REAL_SUBMIT;
  beforeEach(() => { delete process.env.ALLOW_REAL_SUBMIT; });
  afterEach(() => { if (saved === undefined) delete process.env.ALLOW_REAL_SUBMIT; else process.env.ALLOW_REAL_SUBMIT = saved; });

  function ctxFor(id: string, answers: Record<string, string>, over: Partial<DriverContext> = {}) {
    const events: { step: string; message: string; data?: Record<string, unknown> }[] = [];
    const ctx: DriverContext = {
      applicationId: id, applyUrl: `${server.origin}/forms/${id}.html`,
      profile: {
        fullName: "Test Applicant", firstName: "Test", lastName: "Applicant", email: "test.applicant@norinote.test", phone: "+1 415 555 0134",
        linkedin: "https://www.linkedin.com/in/test-applicant-norinote", location: "San Francisco, CA", country: "US",
        workAuth: { authorizedUS: true, needsSponsorship: false }, eeo: {},
      },
      resumePdfPath: resumePath, answers, dryRun: true,
      onEvent: (step, message, data) => { events.push({ step, message, data }); },
      recordSubmitClick: async () => { throw new Error("a dry run never submits"); },
      ...over,
    };
    return { ctx, events };
  }
  const by = (fill: Awaited<ReturnType<typeof ripplingDriver.fill>>, re: RegExp) => fill.fields.find((f) => re.test(f.label));

  it("reads a delayed Apply now without pressing the final Apply behind a hidden file input", async () => {
    const { value } = await pool.run("rp-open", async (page) => {
      await page.route("https://example.test/**", (route) => route.fulfill({ contentType: "text/html", body: `
        <button>Menu</button>
        <template><form onsubmit="event.preventDefault(); document.title='submitted'">
          <input type=file hidden><label>Email<input type=email></label><button>Apply</button>
        </form></template>
        <script>setTimeout(() => {
          const b = document.createElement('button');
          b.textContent = 'Apply now';
          b.onclick = () => document.body.replaceChildren(document.querySelector('template').content.cloneNode(true));
          document.body.append(b);
        }, 700)</script>` }));
      const fields = await ripplingDriver.readForm!(page, "https://example.test/job");
      return { fields, title: await page.title() };
    });
    expect(value.title).not.toBe("submitted");
    expect(value.fields.some((f) => f.label === "Email")).toBe(true);
  });

  it("never clicks Apply while reading an open form, a sign-in page, a CAPTCHA or a denied page", async () => {
    await pool.run("rp-read", async (page) => {
      for (const state of ["open", "login", "captcha", "denied"]) {
        await page.route(`https://example.test/${state}`, (route) => route.fulfill({
          status: state === "denied" ? 403 : 200, contentType: "text/html",
          body: `${state === "captcha" ? "Performing security verification" : ""}<button onclick="document.title='clicked'">Apply now</button>
            <form><input type=file hidden><input type="${state === "login" ? "password" : "email"}" aria-label="Email">
            <button type=submit>Apply</button></form>`,
        }));
        const fields = await ripplingDriver.readForm!(page, `https://example.test/${state}`);
        expect(await page.title()).not.toBe("clicked");
        expect(fields.length > 0).toBe(state === "open");
      }
    });
  });

  it("keeps repeat keys stable across reloads without colliding with numbered labels", async () => {
    await pool.run("rp-repeat", async (page) => {
      await page.setContent("<textarea></textarea><textarea></textarea><textarea></textarea>");
      for (const nonce of ["first", "second"]) {
        const fields = await ripplingFields(page, ["Details", "Details", "Details 2"]
          .map((label, i) => ({ selector: `textarea:nth-child(${i + 1})`, key: nonce + i, label, kind: "text", required: false })));
        expect(fields.map((f) => f.key)).toEqual(["details", "details--2", "details-2"]);
      }
    });
  });

  it("Mytra (standard form): the widget labels are read properly and every field the profile knows is filled", async () => {
    const { ctx, events } = ctxFor("rippling-mytra-c6abb44a", { "field:resume": "@resume" });
    const fill = (await pool.run("rp-mytra", (page) => ripplingDriver.fill(page, ctx))).value;
    expect(fill.status, JSON.stringify(fill.needsUser ?? fill.pending)).toBe("filled");
    const b = (re: RegExp) => by(fill, re);
    expect(b(/^first name/i)?.value).toBe("Test");
    expect(b(/^last name/i)?.value).toBe("Applicant");
    expect(b(/^email/i)?.value).toBe("test.applicant@norinote.test");
    // The dialing-code picker beside the phone number is tagged as the phone country and picked from the profile phone.
    expect(b(/phone country/i)?.value).toMatch(/United States/);
    expect(b(/^phone number/i)?.value).toBe("+1 415 555 0134");
    // The location autocomplete: the suggestion is picked, the typed text alone never counts.
    expect(b(/^location/i)?.value).toMatch(/San Francisco/);
    expect(fill.files).toEqual([{ label: "Résumé", path: resumePath }]);
    // No field is still labelled by its widget text: every label came from the form's own headings.
    const discovered = (events.find((e) => e.step === "discovered")?.data?.fields ?? []) as { label: string }[];
    expect(discovered.some((f) => /^(search|textbox|select\.\.\.|total \d+ file selected)$/i.test(f.label))).toBe(false);
    expect(events.some((e) => e.step === "submit")).toBe(false);
    expect(server.submits).toBe(0);
  }, TIMEOUT);

  it("Cintal: fills the salary and required referral source from supplied answers", async () => {
    const { ctx } = ctxFor("rippling-cintal-5a21b25f", {
      "field:resume": "@resume", "What is your salary expectation?": "165,000", "How did you hear about Cintal?": "Indeed",
    });
    const fill = (await pool.run("rp-cintal", (page) => ripplingDriver.fill(page, ctx))).value;
    expect(fill.status, JSON.stringify(fill.pending)).toBe("filled");
    expect(by(fill, /salary expectation/i)?.value).toBe("165,000");
    expect(by(fill, /how did you hear/i)?.value).toBe("Indeed");
    expect(by(fill, /^location/i)?.value).toMatch(/San Francisco/);
    expect(fill.files).toEqual([{ label: "Résumé", path: resumePath }]);
  }, TIMEOUT);

  const employment = "Have you ever been employed by Concept Plus before?";

  it("Concept Plus: preparation distinguishes required controls from optional uploads and SMS consent", async () => {
    const { ctx } = ctxFor("rippling-conceptplus-85a81dcd", {});
    const fields = (await pool.run("rp-read", (page) => ripplingDriver.readForm!(page, ctx.applyUrl))).value;
    expect(fields).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: employment, kind: "radio", options: ["Yes", "No"], required: true }),
      expect.objectContaining({ label: "Résumé", kind: "file", required: true }),
      expect.objectContaining({ label: "Cover letter", kind: "file", required: false }),
      expect.objectContaining({ label: expect.stringMatching(/text message/i), kind: "radio", required: false }),
    ]));
  }, TIMEOUT);

  it.each(["résumé", "employment"])("Concept Plus: missing %s alone pauses the application", async (missing) => {
    const { ctx } = ctxFor("rippling-conceptplus-85a81dcd", {
      "If yes, please provide the dates of employment and the position(s) held.": "2020–2021, Test Engineer",
      "Minimum Salary:Please enter your minimum salary expectation (in USD per year)": "165,000",
      ...(missing === "résumé" ? { [employment]: "Yes" } : {}),
    }, { resumePdfPath: missing === "résumé" ? "" : resumePath });
    const fill = (await pool.run("rp-missing", (page) => ripplingDriver.fill(page, ctx))).value;
    expect(fill.status).toBe("needs_user");
    expect(fill.needsUser?.kind).toBe("questions");
    expect(fill.pending).toMatchObject([missing === "résumé"
      ? { text: "Résumé", type: "file", required: true }
      : { text: employment, type: "select", options: ["Yes", "No"], required: true }]);
    expect(server.submits).toBe(0);
  }, TIMEOUT);

  it("Concept Plus (employment-history follow-up): a required follow-up question nobody can answer pends", async () => {
    const { ctx } = ctxFor("rippling-conceptplus-85a81dcd", {
      "field:resume": "@resume",
      [employment]: "Yes",
      "Minimum Salary:Please enter your minimum salary expectation (in USD per year)": "165,000",
    });
    const fill = (await pool.run("rp-conceptplus", (page) => ripplingDriver.fill(page, ctx))).value;
    expect(fill.status).toBe("needs_user");
    expect(fill.needsUser?.kind).toBe("questions");
    expect(by(fill, /employed by Concept Plus/i)?.value).toBe("Yes");
    expect(fill.pending.some((p) => p.text === employment)).toBe(false);
    expect(fill.pending.some((p) => p.type === "file")).toBe(false);
    expect(fill.pending.map((p) => p.text)).toEqual(expect.arrayContaining([expect.stringMatching(/^If yes, please provide the dates of employment/)]));
    // Everything the profile knows still went in.
    expect(by(fill, /^first name/i)?.value).toBe("Test");
    expect(by(fill, /^minimum salary/i)?.value).toBe("165,000");
    expect(fill.files).toEqual([{ label: "Résumé", path: resumePath }]);
  }, TIMEOUT);

  it("Forterra (export controls): birth country and citizenship are never drafted, they wait for the person", async () => {
    const { ctx } = ctxFor("rippling-forterra-bb7de11c", { "field:resume": "@resume" });
    const fill = (await pool.run("rp-forterra", (page) => ripplingDriver.fill(page, ctx))).value;
    expect(fill.status).toBe("needs_user");
    expect(fill.needsUser?.kind).toBe("questions");
    expect(fill.pending.map((p) => p.text)).toEqual(expect.arrayContaining([
      expect.stringMatching(/Country of your birth/),
      expect.stringMatching(/list all countries of which you are a citizen/),
    ]));
    expect(fill.fields.some((f) => /birth|citizen/i.test(f.label))).toBe(false);
  }, TIMEOUT);

  it("submit (local stub only, ALLOW_REAL_SUBMIT=true): clicks Apply once, reads the confirmation", async () => {
    process.env.ALLOW_REAL_SUBMIT = "true";
    // The saved pages keep the Apply button exactly as captured (Cintal's was disabled while a field was empty at capture
    // time, and a static page has no script to re-enable it); Mytra's snapshot caught it enabled.
    const { ctx } = ctxFor("rippling-mytra-c6abb44a", { "field:resume": "@resume" }, { dryRun: false, recordSubmitClick: async () => {} });
    const out = (await pool.run("rp-submit", async (page) => {
      const fill = await ripplingDriver.fill(page, ctx);
      const submit = await ripplingDriver.submit(page, ctx);
      return { fill, submit };
    })).value;
    expect(out.fill.status, JSON.stringify(out.fill.needsUser ?? out.fill.pending)).toBe("filled");
    expect(out.submit).toMatchObject({ status: "submitted", submitClicked: true });
    expect(out.submit.confirmationText).toMatch(/Thank you for applying/);
    expect(server.submits).toBe(1);
  }, TIMEOUT);

  it("does not click submit when the click cannot be recorded (local stub only)", async () => {
    process.env.ALLOW_REAL_SUBMIT = "true";
    const before = server.submits;
    const { ctx, events } = ctxFor("rippling-mytra-c6abb44a", { "field:resume": "@resume" }, {
      dryRun: false, recordSubmitClick: async () => { throw new Error("database unavailable"); },
    });
    const out = (await pool.run("rp-submit-unrecorded", async (page) => {
      const fill = await ripplingDriver.fill(page, ctx);
      const submit = await ripplingDriver.submit(page, ctx);
      return { fill, submit };
    })).value;
    expect(out.fill.status).toBe("filled");
    expect(out.submit).toMatchObject({ status: "failed", submitClicked: false, error: "database unavailable" });
    expect(events.some((e) => e.step === "submit")).toBe(false);
    expect(server.submits).toBe(before);
  }, TIMEOUT);
});
