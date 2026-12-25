/**
 * Replays real saved application pages (Greenhouse, Lever, Ashby; packages/apply/src/fixtures/forms) on 127.0.0.1 with
 * the widget shim, so the filler's widget recipes run against real markup: react-select comboboxes, native selects,
 * radio and checkbox groups by label, Ashby yes/no buttons, uploads with the filename chip, location autocomplete.
 * Submit is stubbed by the local server; nothing leaves the machine. Skipped when Chromium is not installed.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ashbyDriver, createBrowserPool, greenhouseDriver, leverDriver, type BrowserPool, type DriverContext } from "./index.js";
import { chromiumInstalled, startFormServer, type FormServer } from "./test-helpers.js";
import { letServerSend } from "./let-server-send.js";
import { fillFields } from "./fill.js";

letServerSend();

const run = chromiumInstalled();
const TIMEOUT = 90_000;

describe.skipIf(!run)("saved real forms, replayed locally", () => {
  let tmp: string;
  let resumePath: string;
  let server: FormServer;
  let pool: BrowserPool;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "norinote-forms-"));
    resumePath = path.join(tmp, "Test_Applicant_Resume.pdf");
    await writeFile(resumePath, "%PDF-1.4\n%%EOF\n");
    server = await startFormServer();
    pool = createBrowserPool({ size: 2, artifactsDir: path.join(tmp, "artifacts"), timeoutMs: 80_000, spareContexts: 1 });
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
      recordSubmitClick: async () => {},
      ...over,
    };
    return { ctx, events };
  }

  it.each([
    [ashbyDriver, "blocked"], [leverDriver, "blocked"], [greenhouseDriver, "blocked"],
    [ashbyDriver, "unconfirmed"], [ashbyDriver, "chooser-error"], [ashbyDriver, "chooser-success"],
    [ashbyDriver, "success"], [ashbyDriver, "late-error"],
  ] as const)("%s verifies the upload, not selection: %s", async (driver, outcome) => {
    const { ctx, events } = ctxFor("upload", {});
    const chooser = outcome.startsWith("chooser");
    const success = outcome.endsWith("success");
    let transfers = 0;
    await pool.run("upload", async (page) => {
      await page.route(ctx.applyUrl, route => route.fulfill({ contentType: "text/html", body: `
        <form id="application-form" class="ashby-application-form-container">
          <label>Email<input name="_systemfield_email" type="email"></label>
          <p>Resume: Test_Applicant_Resume.pdf</p>
          <div data-field-path="_systemfield_resume">
            <label for="_systemfield_resume">Resume</label>
            <div class="ashby-application-form-input-file">
              ${chooser ? "" : '<input type="file" id="_systemfield_resume">'}
              <button type="button" id="attach">Attach</button>
              <div class="_file_test"><span id="chip"></span><span id="state"></span></div>
            </div>
          </div>
          <button type="submit" onclick="event.preventDefault();this.dataset.clicked=1">Submit application</button>
        </form>
        <script>
          const input = document.querySelector('input[type=file]') || document.createElement('input');
          input.type = 'file';
          attach.onclick = () => { attach.dataset.clicked = 1; input.click(); };
          input.onchange = async () => {
            const file = input.files[0];
            chip.textContent = file.name;
            if ("${outcome}" === "unconfirmed") return;
            state.className = "_loadingIcon_test";
            state.textContent = "Uploading";
            const response = await fetch('/upload', { method: 'POST', body: file });
            state.className = "_icon_test";
            state.textContent = response.ok ? "✓" : "There was an error uploading your file";
          };
          if ("${outcome}" === "late-error") document.querySelector('input[type=email]').oninput =
            () => state.textContent = "Upload failed";
        </script>` }));
      await page.route("**/upload", async route => {
        transfers++;
        expect(route.request().postDataBuffer()?.toString()).toContain("%PDF");
        await route.fulfill({ status: success || outcome === "late-error" ? 200 : 403 });
      });
      const fill = await driver.fill(page, ctx);
      expect(transfers).toBe(outcome === "unconfirmed" ? 0 : 1);
      expect(await page.locator("[type=submit][data-clicked]").count()).toBe(0);
      expect(await page.locator("#attach[data-clicked]").count()).toBe(chooser ? 1 : 0);
      expect(events.some(e => e.step === "field_filled" && e.data?.kind === "file")).toBe(success);
      if (success) {
        expect(fill.status).toBe("filled");
        expect(fill.files).toHaveLength(1);
      } else {
        expect(fill.status).toBe("needs_user");
        expect(fill.files).toEqual([]);
        expect(fill.pending).toEqual([]);
        expect(fill.fields.some(f => f.kind === "file")).toBe(false);
        expect(events.some(e => e.step === "field_error")).toBe(true);
      }
    });
  });

  it("does not advance when a revealed answer invalidates an earlier upload", async () => {
    const { ctx } = ctxFor("follow-up", {});
    await pool.run("follow-up", async (page) => {
      await page.route(ctx.applyUrl, route => route.fulfill({ contentType: "text/html", body: `
        <form class="ashby-application-form-container">
          <label>Email<input name="_systemfield_email" type="email" oninput="followup.hidden=false"></label>
          <div class="field"><label>Resume<input type="file" id="_systemfield_resume"
            onchange="chip.textContent='Upload complete: '+this.files[0].name"></label> <span id="chip"></span></div>
          <label id="followup" hidden>First name<input name="first" oninput="chip.textContent='Upload failed'"></label>
          <button type="button" onclick="this.dataset.clicked=1">Next</button>
        </form>` }));
      const fill = await ashbyDriver.fill(page, ctx);
      expect(await page.locator("#chip").innerText()).toBe("Upload failed");
      expect(fill).toMatchObject({ status: "needs_user", files: [], pending: [] });
      expect(await page.locator("[data-clicked]").count()).toBe(0);
    });
  });

  it("reuses an untouched confirmed upload when live edits resume", async () => {
    let checkpoints = 0;
    const { ctx } = ctxFor("resume", {}, { checkpoint: async () => ++checkpoints === 2 ? "resume" : undefined });
    await pool.run("resume", async (page) => {
      await page.route(ctx.applyUrl, route => route.fulfill({ contentType: "text/html", body: `
        <form class="ashby-application-form-container">
          <label>Email<input name="_systemfield_email" type="email"></label>
          <div class="field"><label>Resume<input type="file" id="_systemfield_resume"
            onchange="chip.textContent='Upload complete: '+this.files[0].name; chip.dataset.count++"></label>
            <span id="chip" data-count="0"></span></div>
          <button type="submit">Submit application</button>
        </form>` }));
      const fill = await ashbyDriver.fill(page, ctx);
      expect(fill.status).toBe("filled");
      expect(fill.files).toHaveLength(1);
      expect(await page.locator("#chip").getAttribute("data-count")).toBe("1");
    });
  });

  it("never types an internal decline marker into a required disclosure text box", async () => {
    const { ctx } = ctxFor("orientation", {});
    await pool.run("orientation", async (page) => {
      await page.setContent('<input id="orientation" required>');
      const result = await fillFields(page, ctx, [{ selector: "#orientation", label: "Sexual orientation", kind: "text", required: true, options: [] }]);
      expect(result.pending.map((p) => p.text)).toContain("Sexual orientation");
      expect(await page.inputValue("#orientation")).toBe("");
    });
  });

  it("Greenhouse (job-boards, react-select): fills combobox answers by option text, the phone country and location, uploads the resume", async () => {
    const { ctx, events } = ctxFor("greenhouse-discord-88407560", {
      "field:question_38503742002": "Yes", "field:question_38503743002": "Yes", "field:question_38503744002": "No",
      "field:question_38503738002": "I want to build the place people hang out online.", "field:question_38521719002": "A short honest story.",
      "field:4033064002": "I don't wish to answer", "field:4033065002": "I don't wish to answer", "field:4033066002": "I don't wish to answer", "field:4033067002": "I don't wish to answer",
      "field:gdpr_demographic_data_consent_given": "Yes", "field:resume": "@resume",
    });
    const fill = (await pool.run("gh", (page) => greenhouseDriver.fill(page, ctx))).value;
    expect(fill.status, JSON.stringify(fill.needsUser ?? fill.error)).toBe("filled");
    const by = (re: RegExp) => fill.fields.find((f) => re.test(f.label));
    expect(by(/^first name/i)?.value).toBe("Test");
    expect(by(/legally authorized/i)).toMatchObject({ value: "Yes" });
    expect(by(/relocate to the bay area/i)).toMatchObject({ value: "No" });
    expect(by(/^gender$/i)?.value).toBe("I don't wish to answer");
    expect(by(/phone country|^country$/i)?.value).toMatch(/United States/);
    expect(by(/location/i)?.value).toMatch(/San Francisco/);
    expect(fill.files).toEqual([{ label: "Resume/CV", path: resumePath }]);
    expect(fill.strategies).toMatchObject({ "first name": "text", gender: "combobox", "resume cv": "file" });
    expect(fill.timings?.readyMs).toBeGreaterThan(0);
    expect(events.some((e) => e.step === "timing")).toBe(true);
    expect(server.submits).toBe(0);
  }, TIMEOUT);

  it("Lever: native selects and radio groups by label with the decline fallback, checkbox cards, upload first", async () => {
    // The plan predates withdrawal; the now-empty profile must win.
    const { ctx } = ctxFor("lever-leverdemo-ad208490", { "field:eeo[gender]": "Female", "Gender": "Female", "field:org": "Acme Analytics", "field:resume": "@resume" });
    const fill = (await pool.run("lever", (page) => leverDriver.fill(page, ctx))).value;
    expect(fill.status, JSON.stringify(fill.needsUser ?? fill.error)).toBe("filled");
    const by = (re: RegExp) => fill.fields.find((f) => re.test(f.label));
    expect(by(/^full name/i)?.value).toBe("Test Applicant");
    expect(by(/^current company/i)?.value).toBe("Acme Analytics");
    expect(by(/^gender/i)).toMatchObject({ kind: "select", value: "Decline to self-identify" });
    expect(by(/^race/i)).toMatchObject({ kind: "radio", value: "Decline to self-identify" });
    expect(fill.files).toHaveLength(1);
  }, TIMEOUT);

  it.each(["valid", "empty", "stale", "malformed"])("Lever checks the required structured location: %s", async (state) => {
    const { ctx } = ctxFor("lever-location", {}, { resumePdfPath: "" });
    const selection = state === "empty" ? "" : state === "malformed" ? "{" :
      JSON.stringify({ id: "city-id", name: state === "valid" ? "San Francisco, CA" : "Other city" });
    const { value } = await pool.run("lever-location", async (page) => {
      await page.route(ctx.applyUrl, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: `
        <form id="application-form">
          <label>Full name<input name="name" required></label>
          <li data-qa="structured-contact-location-question"><label>
            <div class="application-label">Current location ✱</div>
            <input name="location" class="location-input">
            <input name="selectedLocation" type="hidden" value='${selection}'>
          </label></li>
          <div class="dropdown-results"><div onclick="document.querySelector('[name=location]').value=this.textContent">San Francisco, CA</div></div>
          <button type="submit">Submit application</button>
        </form>` }));
      const fill = await leverDriver.fill(page, ctx);
      await page.evaluate('document.querySelector("[name=selectedLocation]").value = ""');
      const submit = await leverDriver.submit(page, ctx);
      return { fill, submit };
    });
    expect(value.fill.status).toBe(state === "valid" ? "filled" : "needs_user");
    if (state !== "valid") {
      expect(value.fill.needsUser?.reason).toMatch(/location/);
      expect(value.fill.fields.map(f => f.label)).not.toContain("Current location");
    }
    expect(value.submit).toMatchObject({ status: "needs_user", submitClicked: false, needsUser: { reason: expect.stringMatching(/location/) } });
    expect(server.submits).toBe(0);
  }, TIMEOUT);

  it("Lever custom cards: questions titled by div.application-label are read by their title, not the placeholder", async () => {
    const card = (n: number) => `field:cards[00000000-0000-4000-8000-000000000001][field${n}]`;
    const { ctx, events } = ctxFor("lever-cards-synthetic", {
      "field:org": "Acme Analytics", "field:resume": "@resume", [card(1)]: "San Francisco", [card(2)]: "California", [card(3)]: "94105",
      [card(4)]: "Bachelor's Degree", [card(5)]: "No",
    });
    const fill = (await pool.run("lever-cards", (page) => leverDriver.fill(page, ctx))).value;
    const labels = (events.find((e) => e.step === "discovered")?.data?.fields as { label: string }[]).map((f) => f.label);
    expect(labels).toEqual(expect.arrayContaining(["Street Address", "City", "State", "Zip Code", "Highest Level of Education Completed", "Have you ever interviewed with us before?"]));
    expect(labels).not.toContain("Type your response");
    const by = (re: RegExp) => fill.fields.find((f) => re.test(f.label));
    expect(by(/^city$/i)?.value).toBe("San Francisco");
    expect(by(/^zip code$/i)?.value).toBe("94105");
    expect(by(/^highest level of education/i)?.value).toBe("Bachelor's Degree");
    expect(by(/petition/i)?.value).toBe("No");
    expect(fill.status).toBe("needs_user");
    expect(fill.pending.map((p) => p.text)).toEqual(expect.arrayContaining(["Street Address", "Have you ever interviewed with us before?"]));
    // The profile never answers a question its words only brush against: a job location, an "allocation" product, an
    // acknowledgement that mentions email.
    expect(by(/applying for/i)).toBeUndefined();
    expect(by(/allocation/i)).toBeUndefined();
    expect(by(/next steps/i)).toBeUndefined();
    expect(fill.pending.map((p) => p.text)).toEqual(expect.arrayContaining(["Which location are you applying for?", "I understand that next steps will be sent via email"]));
    expect(server.submits).toBe(0);
  }, TIMEOUT);

  it("Lever: an office menu is chosen by name, and a file Nori does not have goes to the person", async () => {
    const run = async (more: string) => {
      const { ctx } = ctxFor(`lever-office-${more.length}`, { "field:opportunityLocationId": "Bellevue, Washington" });
      return (await pool.run("lever-office", async (page) => {
        await page.route(ctx.applyUrl, (route) => route.fulfill({ contentType: "text/html", body: `
          <form id="application-form"><div class="application-question"><label><div class="application-label">Resume/CV ✱</div><input type="file" name="resume" required onchange="this.nextElementSibling.style.display='inline'"><span class="resume-upload-success" style="display:none">Success!</span></label></div>
            <label>Full name<input name="name" required></label>
            <li class="application-question"><div class="application-label">Which location are you applying for?</div><select name="opportunityLocationId" required><option value="">Select...</option>
              <option value="7717aa63">Boston, Massachusetts</option><option value="121c6a94">Bellevue, Washington</option></select></li>${more}
            <button type="submit">Submit application</button></form>` }));
        return leverDriver.fill(page, ctx);
      })).value;
    };
    const plain = await run("");
    expect(plain.status, JSON.stringify(plain)).toBe("filled");
    expect(plain.fields.find((f) => /applying for/.test(f.label))?.value).toBe("Bellevue, Washington");
    const more = await run(`<li class="application-question"><div class="application-label">Work sample ✱</div><input type="file" name="cards[1][field0]" required></li>`);
    expect(more).toMatchObject({ status: "needs_user", needsUser: { reason: expect.stringContaining("Work sample") } });
    expect(more.files).toEqual([]);
    const box = await run(`<li class="application-question custom-question"><div class="application-label multiple-select"><div class="text">By checking the box below I agree to be contacted about future jobs<span class="required">*</span></div></div>
      <ul><li><label><input type="checkbox" name="cards[2][field0]" value="Yes" required><span>Yes</span></label></li></ul></li>`);
    expect(box.pending.map((p) => p.text)).toEqual(["By checking the box below I agree to be contacted about future jobs"]);
    const optional = await run(`<li class="application-question"><div class="application-label">Work sample</div><input type="file" name="cards[1][field0]"></li>`);
    expect(optional.status).toBe("filled");
    expect(optional.files).toHaveLength(1);
  }, TIMEOUT);

  it("two questions with the same words keep their own answers", async () => {
    const { ctx } = ctxFor("same-label", { "field:b": "Because of the team" }, { resumePdfPath: "" });
    const { value } = await pool.run("same-label", async (page) => {
      await page.route(ctx.applyUrl, (route) => route.fulfill({ contentType: "text/html", body: `
        <form id="application-form"><label>Full name<input name="name" required></label>
          <label>If yes, please explain<input name="a"></label><label>If yes, please explain<input name="b" required></label>
          <button type="submit">Submit application</button></form>` }));
      return leverDriver.fill(page, ctx);
    });
    expect(value.status, JSON.stringify(value)).toBe("filled");
    expect(value.fields.filter((f) => /explain/.test(f.label)).map((f) => f.value)).toEqual(["Because of the team"]);
  }, TIMEOUT);

  it("Ashby: an enabled Submit button does not resolve an unanswered in-office preference", async () => {
    const url = "https://jobs.ashbyhq.com/example/123";
    const { ctx } = ctxFor("ashby-office", {}, { applyUrl: url });
    const question = "Are you excited to work in-office five days a week?";
    const { value } = await pool.run("ashby-office", async (page) => {
      await page.route("**/*", (route) => route.request().url() !== url + "/application" ? route.abort() : route.fulfill({
        contentType: "text/html",
        body: `<form class="ashby-application-form-container" onclick="if(event.target.tagName==='BUTTON')this.dataset.clicked='true'">
          <label>Name<input name="_systemfield_name" required></label>
          <label>Email<input name="_systemfield_email" type="email" required></label>
          <div data-field-path="office">
            <label class="ashby-application-form-question-title _required">${question}</label>
            <input hidden type="checkbox"><button type="button">Yes</button><button type="button">No</button>
          </div>
          <button type="submit">Submit Application</button>
        </form>`,
      }));
      const fill = await ashbyDriver.fill(page, ctx);
      expect(page.url()).toBe(url + "/application");
      expect(await page.locator("button[type=submit]").isEnabled()).toBe(true);
      expect(await page.locator("form").getAttribute("data-clicked")).toBeNull();
      return fill;
    });
    expect(value.needsUser?.kind).toBe("questions");
    expect(value.pending.map((p) => p.text)).toEqual([question]);
  }, TIMEOUT);

  it("Ashby: yes/no buttons, location autocomplete, required questions without an answer stay pending", async () => {
    const { ctx, events } = ctxFor("ashby-notion-1fc309c8", {
      "field:790b5934-74f5-46f5-897a-675b7f37f2f3": "No", "field:e01a85db-feaa-42b3-a9ad-69b1dcbbab3f": "Yes", "field:_systemfield_resume": "@resume",
    });
    const fill = (await pool.run("ashby", (page) => ashbyDriver.fill(page, ctx))).value;
    expect(fill.files).toHaveLength(1);
    const by = (re: RegExp) => fill.fields.find((f) => re.test(f.label));
    expect(by(/sponsor/i)).toMatchObject({ value: "No" });
    expect(by(/^location$/i)?.value).toMatch(/San Francisco/);
    expect(fill.strategies?.["location"]).toBe("location");
    expect(fill.status === "filled" || fill.needsUser?.kind === "questions").toBe(true);
    expect(events.some((e) => e.step === "submit")).toBe(false);
  }, TIMEOUT);

  it("submit (local stub only, ALLOW_REAL_SUBMIT=true): races the confirmation against failure signals", async () => {
    process.env.ALLOW_REAL_SUBMIT = "true";
    const { ctx } = ctxFor("lever-leverdemo-ad208490", { "field:org": "Acme Analytics", "field:resume": "@resume" }, { dryRun: false });
    const out = (await pool.run("lever-submit", async (page) => {
      const fill = await leverDriver.fill(page, ctx);
      const submit = await leverDriver.submit(page, ctx);
      return { fill, submit };
    })).value;
    expect(out.fill.status).toBe("filled");
    expect(out.submit).toMatchObject({ status: "submitted", submitClicked: true });
    expect(out.submit.confirmationText).toMatch(/Thank you for applying/);
    expect(server.submits).toBe(1);
  }, TIMEOUT);

  it("does not click submit when the click cannot be recorded (local stub only)", async () => {
    process.env.ALLOW_REAL_SUBMIT = "true";
    const before = server.submits;
    const { ctx, events } = ctxFor("lever-leverdemo-ad208490", { "field:org": "Acme Analytics", "field:resume": "@resume" }, {
      dryRun: false, recordSubmitClick: async () => { throw new Error("database unavailable"); },
    });
    const out = (await pool.run("lever-submit-unrecorded", async (page) => {
      const fill = await leverDriver.fill(page, ctx);
      const submit = await leverDriver.submit(page, ctx);
      return { fill, submit };
    })).value;
    expect(out.fill.status).toBe("filled");
    expect(out.submit).toMatchObject({ status: "failed", submitClicked: false, error: "database unavailable" });
    expect(events.some((e) => e.step === "submit")).toBe(false);
    expect(server.submits).toBe(before);
  }, TIMEOUT);
});
