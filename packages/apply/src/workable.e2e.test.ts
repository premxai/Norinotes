/**
 * Workable's application form, replayed locally (packages/apply/src/fixtures/forms/workable-*.html, see
 * scripts/eval/apply-fixtures.mts).
 *
 * The form is one client-rendered page (no per-tenant layout to map): First/Last/Email/Phone, an optional address block
 * some boards ask, the resume upload, and the employer's own questions — factual ones (years with a skill, salary) and
 * story ones. Three boards cover the shapes: an address block with factual custom questions, a salary question, and a
 * story question with a required LinkedIn field. Submit is stubbed by the local server; nothing leaves the machine.
 * Skipped when Chromium is not installed.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createBrowserPool, workableDriver, type BrowserPool, type DriverContext } from "./index.js";
import { CONFIRM_RE } from "./dom.js";
import { manualUploadReason } from "./form.js";
import { parseJobUrl, schemaFieldsFromDom } from "./schema.js";
import { chromiumInstalled, startFormServer, type FormServer } from "./test-helpers.js";
import { letServerSend } from "./let-server-send.js";

letServerSend();

it("does not mistake conditional instructions for a receipt", () => {
  expect("If we have received your application, you will get an email.").not.toMatch(CONFIRM_RE);
  expect("Confirmation\nWe’ve received your application.").toMatch(CONFIRM_RE);
});

describe("Workable routing", () => {
  it.each(["/acme/j/ABC123", "/j/ABC123"])("recognises a posting and its direct application URL: %s", (path) => {
    const url = `https://apply.workable.com${path}`;
    expect(workableDriver.detect(url)).toBe(true);
    expect(workableDriver.formUrl(`${url}/?ref=board#tab`)).toBe(`${url}/apply?ref=board`);
    expect(workableDriver.detect(`${url}/apply/`)).toBe(true);
    expect(workableDriver.formUrl(`${url}/apply/?ref=board#tab`)).toBe(`${url}/apply/?ref=board`);
  });

  it("keeps legacy postings but excludes non-job paths and unrelated hosts", () => {
    expect(workableDriver.detect("https://acme.workable.com/jobs/123-abc")).toBe(true);
    for (const url of ["https://apply.workable.com/api/j/ABC", "https://apply.workable.com/acme/j/ABC/apply/thanks",
      "https://acme.workable.com/jobs/123/other", "https://notworkable.com/jobs/123"]) {
      expect(workableDriver.detect(url)).toBe(false);
      expect(workableDriver.formUrl(url)).toBeNull();
    }
  });
});

const run = chromiumInstalled();
const TIMEOUT = 90_000;

describe.skipIf(!run)("Workable boards, replayed locally", () => {
  let tmp: string;
  let resumePath: string;
  let server: FormServer;
  let pool: BrowserPool;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "norinote-workable-"));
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
  const by = (fill: Awaited<ReturnType<typeof workableDriver.fill>>, re: RegExp) => fill.fields.find((f) => re.test(f.label));

  const boardUrl = "https://jobs.workable.com/view/ab23XYZ/remote-test-role";
  it("opens the board dialog for preparation and filling without touching search or the avatar", async () => {
    expect(workableDriver.detect(boardUrl)).toBe(true);
    expect(workableDriver.detect("https://jobs.workable.com/search")).toBe(false);
    expect(parseJobUrl(boardUrl)?.jobId).toBe("ab23XYZ");
    expect(parseJobUrl("https://apply.workable.com/acme/j/ab23XYZ/apply")?.jobId).toBe("ab23XYZ");
    const { ctx } = ctxFor("board", {}, { applyUrl: boardUrl });
    const result = (await pool.run("wk-board", async (page) => {
      await page.route(boardUrl, (route) => route.fulfill({ contentType: "text/html", body: `
        <form><label>Search<input type="search"></label></form>
        <button data-ui="sticky-apply-now" hidden>Apply now</button>
        <button data-ui="overview-apply-now" onclick="document.querySelector('dialog').showModal()">Apply now</button>
        <dialog><form data-ui="application-form">
          <label>First name<input required></label><label>Last name<input required></label>
          <label>Email<input type="email" required></label>
          <label>Choose file<input type="file" data-ui="avatar"></label>
          <div><label><span id="prompt">Choose file</span><input id="upload" type="file" data-ui="resume" required
            onchange="chip.textContent='Upload complete: '+this.files[0].name; chip.dataset.count++; this.id='replace'; promptLabel()"></label>
            <span id="chip" data-count="0"></span></div>
          <script>function promptLabel(){document.getElementById('prompt').textContent='Replace file'}</script>
          <button data-ui="apply-button" type="submit">Submit application</button>
        </form></dialog>` }));
      const fields = await workableDriver.readForm!(page, boardUrl);
      const fill = await workableDriver.fill(page, ctx);
      const uploads = await page.locator('input[type=file]').evaluateAll((els) => els.map((e) => (e as unknown as { files?: { length: number } }).files?.length));
      return { fields, fill, uploads, count: await page.locator("#chip").getAttribute("data-count") };
    })).value;
    expect(result.fields.map((f) => f.label)).toEqual(["First name", "Last name", "Email", "Photo", "Resume/CV"]);
    expect(result.fill.status).toBe("filled");
    expect(result.uploads).toEqual([0, 1]);
    expect(result.count).toBe("1");
    expect(result.fill.files).toEqual([{ label: "Resume/CV", path: resumePath }]);
  }, TIMEOUT);

  it.each([true, false])("never puts a resume into a photo-only form (required: %s)", async (required) => {
    const { ctx } = ctxFor("avatar", { Photo: "@resume" }, { applyUrl: boardUrl });
    const result = (await pool.run("wk-avatar", async (page) => {
      await page.route(boardUrl, (route) => route.fulfill({ contentType: "text/html", body: `
        <dialog open><form data-ui="application-form">
          <label>Email<input type="email" required></label>
          <label>Choose file<input id="avatar" type="file" data-ui="avatar" ${required ? "required" : ""}></label>
          <button type="button" onclick="document.querySelector('#avatar').click()">Upload photo</button>
        </form></dialog>` }));
      const schema = schemaFieldsFromDom(await workableDriver.readForm!(page, boardUrl));
      expect(Boolean(manualUploadReason(schema))).toBe(required);
      return workableDriver.fill(page, ctx);
    })).value;
    expect(result.files).toEqual([]);
    expect(result.status).toBe(required ? "needs_user" : "filled");
    expect(result.pending).toEqual([]);
    if (required) expect(result.needsUser).toMatchObject({ kind: "other", reason: /Photo.*employer/ });
  }, TIMEOUT);

  it("does not treat the board search as an application if opening the modal leads to sign-in", async () => {
    const { ctx } = ctxFor("signin", {}, { applyUrl: boardUrl });
    const result = (await pool.run("wk-board-login", async (page) => {
      await page.route(boardUrl, (route) => route.fulfill({ contentType: "text/html", body: `
        <form><label>Email<input type="email"></label></form>
        <button data-ui="overview-apply-now" onclick="document.querySelector('dialog').showModal()">Apply now</button>
        <dialog><input type="password"></dialog>` }));
      const fields = await workableDriver.readForm!(page, boardUrl);
      return { fields, fill: await workableDriver.fill(page, ctx) };
    })).value;
    expect(result.fields).toEqual([]);
    expect(result.fill).toMatchObject({ status: "needs_user", needsUser: { kind: "account" }, fields: [], files: [] });
  }, TIMEOUT);

  it("reads only Workable's application and keeps a second upload distinct from the resume", async () => {
    const fields = (await pool.run("wk-two-files", async (page) => {
      const url = `${server.origin}/two-files`;
      await page.route(url, (route) => route.fulfill({ contentType: "text/html", body: `
        <form id="application_form"><label>Newsletter<input type="email"></label></form>
        <form data-ui="application-form">
          <label>Email<input type="email" required></label>
          <div>Choose file<input type="file" data-ui="resume" required></div>
          <label>Portfolio<input type="file"></label>
        </form>` }));
      return workableDriver.readForm!(page, url);
    })).value;
    expect(fields.map(({ label }) => label)).toEqual(["Email", "Resume/CV", "Portfolio"]);
    expect(fields[1]?.required).toBe(true);
  }, TIMEOUT);

  it("Berry Street (minimal): the contact fields and the resume upload, nothing else", async () => {
    const { ctx, events } = ctxFor("workable-berry-street-4782C909", { "field:resume": "@resume" });
    const fill = (await pool.run("wk-berry", (page) => workableDriver.fill(page, ctx))).value;
    expect(fill.status, JSON.stringify(fill.needsUser ?? fill.error)).toBe("filled");
    expect(by(fill, /^first name/i)?.value).toBe("Test");
    expect(by(fill, /^last name/i)?.value).toBe("Applicant");
    expect(by(fill, /^email/i)?.value).toBe("test.applicant@norinote.test");
    expect(fill.files).toEqual([{ label: "Resume/CV", path: resumePath }]);
    // The optional phone gets the profile's number; the summary stays empty (the profile has none).
    expect(by(fill, /^phone$/i)?.value).toBe("+1 415 555 0134");
    expect(by(fill, /summary/i)).toBeUndefined();
    expect(fill.strategies?.["resume cv"]).toBe("file");
    expect(events.some((e) => e.step === "submit")).toBe(false);
    expect(server.submits).toBe(0);
  }, TIMEOUT);

  it("Albireo Energy (address block + factual custom questions): answers what the profile knows, pends the rest", async () => {
    const { ctx } = ctxFor("workable-albireo-energy-DB7E7E5B", {
      Address: "1 Analytical Way", City: "San Francisco", County: "San Francisco", Country: "United States",
      State: "California", Zip: "94105", "field:resume": "@resume",
    });
    const fill = (await pool.run("wk-albireo", (page) => workableDriver.fill(page, ctx))).value;
    // The HVAC years question is factual: it is never drafted, so it stays pending with the person.
    expect(fill.status, JSON.stringify(fill.pending)).toBe("needs_user");
    expect(fill.needsUser?.kind).toBe("questions");
    expect(fill.pending.map((p) => p.text)).toEqual(expect.arrayContaining(["Do you have HVAC Controls Experience?", "How many years of experience do you have working in the HVAC Controls Industry?"]));
    const b = (re: RegExp) => by(fill, re);
    expect(b(/^address$/i)?.value).toBe("1 Analytical Way");
    expect(b(/^city$/i)?.value).toBe("San Francisco");
    expect(b(/^country$/i)?.value).toBe("United States");
    expect(b(/^state$/i)?.value).toBe("California");
    expect(b(/^zip$/i)?.value).toBe("94105");
    // Work authorization and sponsorship come from the profile, their YES/NO radios by label.
    expect(b(/legally authorized/i)).toMatchObject({ kind: "radio", value: /YES/i });
    expect(b(/require sponsorship/i)).toMatchObject({ kind: "radio", value: /NO/i });
    expect(fill.files).toHaveLength(1);
  }, TIMEOUT);

  it("Andromeda Robotics (story question + LinkedIn): a prepared answer fills the story, the profile fills the rest", async () => {
    const { ctx } = ctxFor("workable-andromeda-robotics-2B149282", {
      "field:resume": "@resume",
      "Of all the organizations you could apply to today, what is the single most compelling reason you chose to pursue an opportunity at Andromeda?":
        "The role needs someone to build the data pipeline end to end. I led the rebuild of an event ingestion pipeline in Go on AWS, cutting p95 latency from 900 ms to 120 ms for 40 enterprise customers. That is the kind of scale Andromeda's robots have to run at.",
      "field:Headline": "Senior Software Engineer",
    });
    const fill = (await pool.run("wk-andromeda", (page) => workableDriver.fill(page, ctx))).value;
    expect(fill.status, JSON.stringify(fill.pending)).toBe("filled");
    expect(by(fill, /single most compelling reason/i)?.value).toContain("event ingestion pipeline");
    expect(by(fill, /share your linkedin/i)?.value).toContain("linkedin.com/in/test-applicant-norinote");
    expect(by(fill, /^headline$/i)?.value).toBe("Senior Software Engineer");
    expect(by(fill, /legally authorized/i)?.value).toBe("YES");
    expect(by(fill, /require sponsorship/i)?.value).toBe("NO");
  }, TIMEOUT);

  it("Amprius (salary question): a factual salary question is never drafted, it waits for the person", async () => {
    const { ctx } = ctxFor("workable-amprius-50D1F790", { "field:resume": "@resume" });
    const fill = (await pool.run("wk-amprius", (page) => workableDriver.fill(page, ctx))).value;
    expect(fill.status).toBe("needs_user");
    expect(fill.pending.map((p) => p.text)).toEqual(expect.arrayContaining(["What is your base salary/hourly rate requirement?"]));
    expect(fill.fields.some((f) => /salary/i.test(f.label))).toBe(false);
  }, TIMEOUT);

  it.each(["receipt", "received", "disabled without a receipt"])("local submit clicks once: %s", async (outcome) => {
    process.env.ALLOW_REAL_SUBMIT = "true";
    const before = server.submits;
    let clicks = 0;
    const { ctx, events } = ctxFor("workable-berry-street-4782C909", { "field:resume": "@resume" }, { dryRun: false, recordSubmitClick: async () => { clicks++; } });
    const out = (await pool.run("wk-submit", async (page) => {
      const fill = await workableDriver.fill(page, ctx);
      if (outcome === "received") {
        await page.evaluate(`window.addEventListener("click", e => {
          e.preventDefault();
          e.stopImmediatePropagation();
          document.body.innerHTML = "<h2>Confirmation<br>We have received your application.</h2>";
        }, true)`);
      } else if (outcome !== "receipt") {
        await page.evaluate(`window.addEventListener("click", e => {
          e.preventDefault();
          e.stopImmediatePropagation();
          document.querySelectorAll("button").forEach(b => b.disabled = true);
        }, true)`);
      }
      const submit = await workableDriver.submit(page, ctx);
      return { fill, submit };
    })).value;
    expect(out.fill.status).toBe("filled");
    expect(clicks).toBe(1);
    if (outcome === "received") {
      expect(out.submit).toMatchObject({ status: "submitted", confirmationText: "Confirmation We have received your application." });
      return;
    }
    if (outcome !== "receipt") {
      expect(out.submit).toMatchObject({ status: "needs_user", submitClicked: true, needsUser: { kind: "other" } });
      expect(events.some(e => e.step === "submit_unconfirmed")).toBe(true);
      expect(events.some(e => e.step === "submitted")).toBe(false);
      expect(server.submits).toBe(before);
      return;
    }
    expect(out.submit).toMatchObject({ status: "submitted", submitClicked: true });
    expect(out.submit.confirmationText).toMatch(/Thank you for applying/);
    expect(server.submits).toBe(before + 1);
  }, TIMEOUT);

  it("does not click submit when the click cannot be recorded (local stub only)", async () => {
    process.env.ALLOW_REAL_SUBMIT = "true";
    const before = server.submits;
    const { ctx, events } = ctxFor("workable-berry-street-4782C909", { "field:resume": "@resume" }, {
      dryRun: false, recordSubmitClick: async () => { throw new Error("database unavailable"); },
    });
    const out = (await pool.run("wk-submit-unrecorded", async (page) => {
      const fill = await workableDriver.fill(page, ctx);
      const submit = await workableDriver.submit(page, ctx);
      return { fill, submit };
    })).value;
    expect(out.fill.status).toBe("filled");
    expect(out.submit).toMatchObject({ status: "failed", submitClicked: false, error: "database unavailable" });
    expect(events.some((e) => e.step === "submit")).toBe(false);
    expect(server.submits).toBe(before);
  }, TIMEOUT);
});
