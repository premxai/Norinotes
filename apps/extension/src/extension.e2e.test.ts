/**
 * The built extension in a real Chromium: Nori's page, its API and the job sites are all answered from this file, and the
 * browser can reach nothing else. The person's clicks are real input. Automatic sending is off: the extension must never press Submit.
 */
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { chromium, type BrowserContext, type Page, type Route } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ASHBY_PLACES, AshbyServer, type AshbyPage } from "../../../packages/apply/src/ashby-page.js";
import { LEVER_CHECK, LEVER_THANKS, leverPage, PLACES } from "../../../packages/apply/src/lever-page.js";
import { chromiumInstalled } from "../../../packages/apply/src/test-helpers.js";

const ID = "11111111-2222-4333-8444-555555555555";
const LEVER = "https://jobs.lever.co/acme/abc/apply";
const ASHBY = "https://jobs.ashbyhq.com/acme/abc/application";
/** Six applications for Start: more than it opens at once. */
const SIX = [1, 2, 3, 4, 5, 6].map((n) => `${ID.slice(0, -1)}${"abcdef"[n - 1]}`);
const cors = { "access-control-allow-origin": "https://norinote.xyz", "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type" };
const html = (route: Route, body: string, status = 200) => route.fulfill({ status, contentType: "text/html; charset=utf-8", body });

const ashbyPage = (old = "") => `<title>Acme</title><main id="root">${old}<div class="ashby-application-form-container">
  <div data-field-path="_systemfield_name"><label class="_required" for="n">Name</label><input id="n" name="_systemfield_name" required></div>
  <div data-field-path="_systemfield_email"><label class="_required" for="e">Email</label><input id="e" type="email" name="_systemfield_email" required></div>
  <div data-field-path="r"><label for="f">Resume</label><input id="f" type="file"></div>
  <button class="ashby-application-form-submit-button"><span>Submit Application</span></button></div></main>
  <script>window.pressed = 0; document.querySelector("button").onclick = () => { window.pressed++; setTimeout(() => window.answer(), 300); };
  window.answer = () => { document.querySelector("#root").innerHTML = "<p>Your application was successfully submitted. We'll contact you if there are next steps.</p>"; };</script>`;

/** Greenhouse's page: menus that take a choice only (react-select), a searched place, and a code asked for on the way. */
const greenhousePage = `<title>Acme</title><form id="application-form">
  <label for="first_name">First Name*</label><input id="first_name" required>
  <label for="last_name">Last Name*</label><input id="last_name" required>
  <label for="email">Email*</label><input id="email" type="email" required>
  <div role="group" aria-labelledby="r"><span id="r">Resume/CV*</span><input id="resume" type="file"></div>
  <div id="menus"></div><div id="extra"></div><button type="submit">Submit application</button></form>
  <script>window.pressed = 0;
  const places = ["Francisco Morazán, Honduras", "San Francisco, California, United States"];
  for (const [id, label, options] of [["country", "Country*", ["Canada +1", "United States Minor Outlying Islands +1", "United States +1"]],
    ["candidate-location", "Location (City)*", null], ["question_1", "Are you authorized to work in the US?*", ["Yes", "No"]],
    ["question_2", "Which offices?*", ["Berlin", "New York", "London"]], ["question_3", "Favourite colour?*", ["Red", "Blue"]]]) {
    const box = document.createElement("div");
    box.innerHTML = '<label id="' + id + '-label" for="' + id + '"></label><div class="select__control"><span></span><input class="select__input" id="' + id + '" type="text" role="combobox" aria-required="true" aria-labelledby="' + id + '-label"></div>';
    document.querySelector("#menus").append(box);
    box.querySelector("label").textContent = label;
    const input = box.querySelector("input"), many = id === "question_2";
    const close = () => box.querySelector(".select__menu")?.remove();
    const open = list => { close(); if (!list.length) return; const menu = document.createElement("div"); menu.className = "select__menu"; menu.addEventListener("mousedown", e => e.preventDefault());
      for (const text of list) { const o = document.createElement("div"); o.className = "select__option"; o.textContent = text; menu.append(o);
        o.addEventListener("click", () => { const v = document.createElement("div"); v.className = many ? "select__multi-value" : "select__single-value"; v.textContent = text;
          if (!many) box.querySelector("span").replaceChildren(); box.querySelector("span").append(v); input.value = ""; close(); }); }
      box.append(menu); };
    box.querySelector(".select__control").addEventListener("mousedown", e => { e.preventDefault(); input.focus(); open(options ?? []); });
    input.addEventListener("input", () => { if (!options) setTimeout(() => open(input.value ? places.filter(p => p.toLowerCase().includes(input.value.toLowerCase())) : []), 300); });
    input.addEventListener("blur", () => { input.value = ""; close(); });
  }
  document.querySelector("form").addEventListener("submit", e => { e.preventDefault(); window.pressed++;
    if (window.pressed === 1) document.querySelector("#extra").innerHTML = '<p>A verification code was sent to your email.</p><input id="security-input-0" maxlength="1">';
    else location.href = "/acme/jobs/1/confirmation"; });</script>`;

describe.skipIf(!chromiumInstalled())("send from my Chrome (built extension, nothing leaves the machine)", () => {
  let context: BrowserContext;
  let dir: string;
  let bundle: Record<string, unknown>;
  let calls: { path: string; body: unknown }[];
  /** The same receipt once more: the extension says it again when no answer came in time, and Nori takes it once. */
  let repeats: number;
  let slowReceipt: number;
  let posts: string[];
  let lever: { captcha?: boolean; refuse?: boolean; more?: string };
  let ashby: string;
  let greenhouse: string;
  let own: AshbyPage | null;
  let site: AshbyServer;
  let ops: string[];
  let sentForms: Record<string, string>[];
  let bundleStatus: number;
  let embedHost: string;

  beforeAll(async () => {
    execFileSync(process.execPath, ["build.mjs"], { cwd: "apps/extension" });
    dir = await mkdtemp(path.join(os.tmpdir(), "norinote-extension-"));
    const dist = path.resolve("apps/extension/dist");
    context = await chromium.launchPersistentContext(dir, {
      channel: "chromium", viewport: { width: 1280, height: 900 },
      args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, "--host-resolver-rules=MAP * ~NOTFOUND"],
    });
    context.setDefaultTimeout(60_000); // the whole suite shares the computer
    await context.route("**/*", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.host === "norinote.xyz") {
        return html(route, `<button id="go" data-nori-fill="${ID}">Send from my Chrome</button><button id="saved" data-nori-fill="${ID}" data-nori-wait>Save and send</button>
          <button id="start" data-nori-fill="${SIX.join(",")}">Start</button>
          <script>window.said = []; for (const b of document.querySelectorAll("button")) { b.addEventListener("nori-status", e => said.push(e.detail)); b.addEventListener("nori-news", () => said.push("news")); }</script>`);
      }
      if (url.host === "api.norinote.xyz") {
        if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
        if (url.pathname.endsWith(".pdf")) return route.fulfill({ headers: cors, contentType: "application/pdf", body: "%PDF-fixture" });
        // Automatic sending is off here; the extension asks all the same.
        if (url.pathname === "/api/sending/next") return route.fulfill({ headers: cors, json: { on: false, open: [], held: [] } });
        // These are about filling: Nori knows no more here than it did.
        if (url.pathname === "/api/extension/answers") return route.fulfill({ headers: cors, json: { answers: {} } });
        const six = SIX.indexOf(url.pathname.split("/")[3]!) + 1;
        if (url.pathname.endsWith("/autofill-bundle")) return route.fulfill({ status: bundleStatus, headers: cors, json: six ? { ...bundle, applyUrl: `https://jobs.ashbyhq.com/acme/job${six}/application`, answers: {} } : bundle });
        const call = { path: url.pathname.split("/").pop()!, body: req.postDataJSON() as unknown };
        if (call.path === "extension-complete" && isDeepStrictEqual(calls.at(-1), call)) repeats++;
        else calls.push(call);
        if (call.path === "extension-complete" && slowReceipt) await new Promise((r) => setTimeout(r, slowReceipt));
        return route.fulfill({ headers: cors, json: { ok: true } });
      }
      if (url.host === "jobs.ashbyhq.com" && own) {
        if (req.method() !== "POST") return html(route, site.open(own));
        const op = url.searchParams.get("op")!;
        const v = (req.postDataJSON() as { variables: { form: string; path: string; text: string; filename: string } }).variables;
        ops.push(op);
        if (op === "ApiAutocompleteGeoLocation") return route.fulfill({ json: { data: { places: ASHBY_PLACES.filter((p) => p.toLowerCase().startsWith(v.text.toLowerCase())) } } });
        if (op === "ApiCreateFileUploadHandle") return route.fulfill({ json: { data: { handle: v.filename } } });
        if (op.startsWith("ApiSetFormValue")) return route.fulfill({ json: site.save(op, v, own) });
        if (op !== "ApiSubmitSingleApplicationFormAction") return route.fulfill({ json: {} });
        sentForms.push(site.stored(v.form));
        const corrections = site.missing(v.form);
        return route.fulfill({ json: corrections.length ? { corrections } : own.says?.error ? { error: own.says.error } : own.says?.blocked ? { blocked: own.says.blocked } : { sent: own.thanks ?? "Your application was successfully submitted." } });
      }
      if (url.host === "jobs.ashbyhq.com") return html(route, ashby);
      // The company's own site, with Greenhouse's form in a frame. The second frame is another job's.
      if (url.host === "careers.acme.test") return html(route, `<h1>Careers</h1><iframe id="grnhse_iframe" width="900" height="1200" src="https://${embedHost}/embed/job_app?for=acme&token=2"></iframe>
        <iframe id="other" width="900" height="600" src="https://job-boards.greenhouse.io/embed/job_app?for=acme&token=3"></iframe>`);
      if (/^(job-)?boards\.greenhouse\.io$/.test(url.host)) {
        if (url.pathname === "/embed/job_app") return html(route, greenhouse.replace("/acme/jobs/1/confirmation", `/embed/job_app/confirmation?for=acme&token=${url.searchParams.get("token")}`));
        if (url.pathname === "/acme/jobs/9") return html(route, `<script>location.replace("https://boards.greenhouse.io/acme/jobs/10")</script>`);
        if (url.pathname === "/acme/jobs/4") return html(route, url.host === "boards.greenhouse.io" ? greenhouse.replace("/jobs/1/", "/jobs/4/") : `<script>location.replace("https://boards.greenhouse.io/acme/jobs/4")</script>`);
        if (url.pathname === "/acme/jobs/2") return html(route, `<script>location.replace("https://careers.acme.test/jobs/2")</script>`);
        return html(route, url.pathname.endsWith("/confirmation") ? "<h1>All done</h1>" : greenhouse);
      }
      if (url.host !== "jobs.lever.co") return route.abort();
      if (url.pathname === "/hcaptcha-enclave.html") return html(route, LEVER_CHECK);
      if (url.pathname === "/searchLocations") return route.fulfill({ json: PLACES.filter((p) => p.name.toLowerCase().startsWith(url.searchParams.get("text")!.toLowerCase())) });
      if (url.pathname === "/parseResume") return route.fulfill({ json: { ok: true } });
      if (url.pathname.endsWith("/thanks")) return html(route, LEVER_THANKS);
      if (req.method() !== "POST") return html(route, leverPage({ location: true, captcha: lever.captcha }).replace('<div id="sign">', (lever.more ?? "") + '<div id="sign">'));
      posts.push(req.postDataBuffer()?.toString("latin1") ?? "");
      if (lever.refuse) return html(route, leverPage({ location: true, error: "There was an error verifying your application. Please try again." }), 400);
      return html(route, `<script>location.replace("/acme/abc/thanks")</script>`);
    });
  }, 60_000);
  afterAll(async () => {
    await context?.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  });
  beforeEach(async () => {
    for (const page of context.pages().slice(1)) await page.close();
    calls = [];
    repeats = slowReceipt = 0;
    posts = [];
    lever = {};
    ashby = ashbyPage();
    greenhouse = greenhousePage;
    own = null;
    site = new AshbyServer();
    ops = [];
    sentForms = [];
    bundleStatus = 200;
    embedHost = "job-boards.greenhouse.io";
    bundle = {
      applyUrl: LEVER, title: "Engineer", hints: [], blank: ["urls[LinkedIn]"],
      answers: { "field:cards[1][field0]": "I like the work.", "field:location": "Portland, Maine, United States" },
      slots: { full_name: "Ada Lovelace", email: "ada@in.norinote.test", linkedin: "https://www.linkedin.com/in/ada-example" },
      resume: { url: "/api/resumes/x.pdf", filename: "Ada_Lovelace_Resume.pdf" },
    };
  });

  /** The whole suite shares the computer: how long a step may take there. Alone, each takes a second or two. */
  const SLOW = 60_000;

  async function open(selector = "#go"): Promise<{ nori: Page; job: Page }> {
    const nori = await context.newPage();
    await nori.goto("https://norinote.xyz/applications");
    await nori.waitForTimeout(1000); // the dashboard script starts when the page is idle
    const [job] = await Promise.all([context.waitForEvent("page"), nori.click(selector)]);
    await job.waitForURL(/^https:\/\/job/, { timeout: SLOW });
    return { nori, job };
  }
  /** Waits for Nori's note; one that never comes says how far the filling got. */
  const noted = (job: Page, words: RegExp) => job.getByText(words).waitFor({ timeout: SLOW }).catch(async () => {
    throw new Error(`No note ${words}: ${JSON.stringify([await job.locator("[role=status]").allInnerTexts(), ops, await values(job), job.url()])}`);
  });
  const filled = (job: Page) => noted(job, /Nori: I filled/);
  /** What Nori was told so far. It may take a moment to arrive; a later, wrong message still fails the test. */
  const reported = (paths: string[]) => expect.poll(() => calls.map((c) => c.path), { timeout: SLOW }).toEqual(paths);
  const completed = () => expect.poll(() => calls.at(-1)?.path, { timeout: SLOW }).toBe("extension-complete");
  const values = (job: Page) => job.evaluate(() => Object.fromEntries([...document.querySelectorAll("input:not([type=file]),textarea")].map((e) => [(e as HTMLInputElement).name, (e as HTMLInputElement).value])));

  it("Lever: fills it as reviewed without pressing anything, and marks it sent after the person's Submit", async () => {
    const { nori, job } = await open();
    await filled(job);
    expect(await values(job)).toMatchObject({
      name: "Ada Lovelace", email: "ada@in.norinote.test", "cards[1][field0]": "I like the work.",
      location: "Portland, ME, USA", selectedLocation: JSON.stringify(PLACES[1]),
      // What the person saw left blank, and what Lever guessed from the resume.
      "urls[LinkedIn]": "", "urls[Other]": "", org: "", phone: "",
    });
    expect(await job.locator("#resume-upload-input").evaluate((e: HTMLInputElement) => e.files![0]!.name)).toBe("Ada_Lovelace_Resume.pdf");
    await job.waitForTimeout(1000);
    expect(posts).toHaveLength(0);
    expect(calls).toEqual([]);

    await job.click("#btn-submit");
    await job.getByText(/Nori: Sent/).waitFor();
    expect(posts).toHaveLength(1);
    await reported(["extension-clicked", "extension-complete"]);
    expect(calls[1]!.body).toMatchObject({ submitted: true, detected: true, confirmationText: "Application submitted!", confirmationUrl: "https://jobs.lever.co/acme/abc/thanks" });
    await expect.poll(() => nori.evaluate("said"), { timeout: SLOW }).toContain("news");

    // The receipt is used up: opening the same page again says nothing more.
    await job.reload();
    await job.waitForTimeout(1500);
    expect(calls).toHaveLength(2);
  }, 180_000);

  it("Nori answers too late: the receipt is said again, word for word, and nothing is sent twice", async () => {
    slowReceipt = 22_000;
    const { job } = await open();
    await filled(job);
    await job.click("#btn-submit");
    await expect.poll(() => repeats, { timeout: 90_000 }).toBeGreaterThan(0);
    expect(calls).toMatchObject([{ path: "extension-clicked" }, { path: "extension-complete" }]);
    expect(posts).toHaveLength(1);
  }, 180_000);

  it("Lever: Nori hears the answers typed on the page once it is sent, and nothing from the survey", async () => {
    const ask = (question: string, answer: string) => `<li class="application-question custom-question"><div><div class="application-label full-width"><div class="text">${question}<span class="required">✱</span></div></div><div class="application-field">${answer}</div></div></li>`;
    const pick = (type: string, name: string, options: string[]) => `<ul>${options.map((o) => `<li><label><input type="${type}" name="${name}" value="${o}"><span class="application-answer-alternative">${o}</span></label></li>`).join("")}</ul>`;
    const card = (n: number) => `cards[00000000-0000-4000-8000-000000000001][field${n}]`;
    lever = { more: ask("Are you willing to relocate?", pick("radio", card(0), ["Yes", "No"]))
      + ask("What is your full address?", `<textarea name="${card(1)}" required></textarea>`)
      + ask("Do you have at least 5 years of experience?", `<textarea name="${card(2)}" required></textarea>`)
      + ask("Which languages do you speak?", pick("checkbox", card(3), ["English", "French", "Hindi"]))
      + ask("I identify my ethnicity as...", pick("checkbox", "surveysResponses[00000000-0000-4000-8000-000000000002][responses][field0]", ["Asian", "White"])) };
    const { job } = await open();
    await filled(job);
    await job.getByLabel("Yes").check();
    await job.locator(`[name="${card(1)}"]`).fill("1 Example Street, Sampletown");
    await job.locator(`[name="${card(2)}"]`).fill("Yes, six.");
    for (const box of ["English", "Hindi", "Asian"]) await job.getByLabel(box).check();
    await job.click("#btn-submit");
    await job.getByText(/Nori: Sent/).waitFor();
    await completed();
    const { changes } = calls.at(-1)!.body as { changes: { label: string }[] };
    expect(changes.sort((a, b) => a.label.localeCompare(b.label))).toEqual([
      { label: "Are you willing to relocate?", kind: "radio", value: "Yes" },
      { label: "Do you have at least 5 years of experience?", kind: "textarea", value: "Yes, six." },
      { label: "Which languages do you speak?", kind: "checkbox", value: "English; Hindi" },
    ]);
  }, 180_000);

  it("Lever: a check for humans is the person's; the application is sent once they pass it", async () => {
    lever = { captcha: true };
    const { job } = await open();
    await filled(job);
    await job.click("#btn-submit");
    await job.waitForTimeout(1500);
    expect(posts).toHaveLength(0);
    await reported(["extension-clicked"]);
    await job.frameLocator("#enclave").locator("#ok").click();
    await job.getByText(/Nori: Sent/).waitFor();
    expect(posts).toHaveLength(1);
    await completed();
  }, 180_000);

  it("Lever: a refusal is never called sent, and the form is filled again for another try", async () => {
    lever = { refuse: true };
    const { job } = await open();
    await filled(job);
    await job.click("#btn-submit");
    await job.getByText("There was an error verifying your application").waitFor();
    await filled(job);
    expect(await values(job)).toMatchObject({ name: "Ada Lovelace", "cards[1][field0]": "I like the work." });
    expect(posts).toHaveLength(1);
    await reported(["extension-clicked"]);
    // No press since then: the thanks page of an earlier visit proves nothing.
    await job.goto("https://jobs.lever.co/acme/abc/thanks");
    await job.waitForTimeout(2000);
    expect(calls).toHaveLength(1);
  }, 180_000);

  it("Ashby: a message that was there before the click is not proof; the new one is", async () => {
    bundle = { ...bundle, applyUrl: ASHBY, answers: {} };
    ashby = ashbyPage("<p>Thank you for your application to Acme.</p>").replace("window.answer = ", "window.later = ") + "<script>window.answer = () => {}</script>";
    const { job } = await open();
    await filled(job);
    expect(await job.inputValue("#n")).toBe("Ada Lovelace");
    expect(await job.evaluate("pressed")).toBe(0);
    await job.click("button:has-text('Submit Application')");
    await job.waitForTimeout(2000);
    await reported(["extension-clicked"]);
    await job.evaluate("later()");
    await job.getByText(/Nori: Sent/).waitFor();
    await completed();
    expect(calls.at(-1)!.body).toMatchObject({ detected: true, confirmationText: expect.stringContaining("successfully submitted") });
    expect(await job.evaluate("pressed")).toBe(1);
  }, 180_000);

  it("Ashby: flagged as spam, or a press made by the page's own script, is never called sent", async () => {
    bundle = { ...bundle, applyUrl: ASHBY, answers: {} };
    ashby = ashbyPage() + `<script>window.answer = () => { document.querySelector("#root").insertAdjacentHTML("afterbegin", "<p>We couldn't submit your application. It was flagged as possible spam.</p><p>Thank you for applying</p>"); };</script>`;
    const { job } = await open();
    await filled(job);
    await job.click("button:has-text('Submit Application')");
    await job.waitForTimeout(2000);
    await reported(["extension-clicked"]);

    ashby = ashbyPage();
    const again = await open();
    await filled(again.job);
    await again.job.evaluate(() => document.querySelector("button")!.click());
    await again.job.getByText("successfully submitted").waitFor();
    await again.job.waitForTimeout(1500);
    expect(calls).toHaveLength(1);
  }, 180_000);

  it("Greenhouse: chooses from its menus, waits for the emailed code, and takes its confirmation page as proof", async () => {
    bundle = {
      ...bundle, applyUrl: "https://job-boards.greenhouse.io/acme/jobs/1", blank: [],
      answers: { "field:question_1": "Yes", "field:question_2": "Berlin; London", "field:question_3": "Green" },
      slots: { first_name: "Ada", last_name: "Lovelace", email: "ada@in.norinote.test", country: "United States", location: "San Francisco, California, United States" },
    };
    const { job } = await open();
    await filled(job);
    const shows = (id: string) => job.locator(`.select__control:has(#${id})`).locator(".select__single-value,.select__multi-value").allInnerTexts();
    expect(await shows("country")).toEqual(["United States +1"]);
    expect(await shows("candidate-location")).toEqual(["San Francisco, California, United States"]);
    expect(await shows("question_1")).toEqual(["Yes"]);
    expect(await shows("question_2")).toEqual(["Berlin", "London"]);
    // No such option: nothing is made up, and it is left for the person.
    expect(await shows("question_3")).toEqual([]);
    expect(await job.getByText(/Nori: I filled/).innerText()).toContain("1 outlined in orange needs you");
    expect(await job.inputValue("#last_name")).toBe("Lovelace");
    expect(await job.evaluate("pressed")).toBe(0);
    // The person chooses it themselves.
    await job.locator(".select__control:has(#question_3)").click();
    await job.locator(".select__option", { hasText: "Red" }).click();
    expect(await shows("question_3")).toEqual(["Red"]);
    await job.click("button[type=submit]");
    await job.getByText(/emailed you a code/).waitFor();
    await reported(["extension-clicked"]);
    await job.fill("#security-input-0", "4");
    await job.click("button[type=submit]");
    await job.getByText(/Nori: Sent/).waitFor();
    await completed();
    expect(calls.at(-1)).toMatchObject({ path: "extension-complete", body: { detected: true, confirmationUrl: "https://job-boards.greenhouse.io/acme/jobs/1/confirmation" } });
    // A choice from such a menu is not learned yet: only what is typed and ticked is.
    expect(calls.at(-1)!.body).toMatchObject({ changes: [] });
  }, 180_000);

  const forGreenhouse = (applyUrl: string) => ({
    ...bundle, applyUrl, blank: [], answers: { "field:question_1": "Yes" },
    slots: { first_name: "Ada", last_name: "Lovelace", email: "ada@in.norinote.test", country: "United States", location: "San Francisco, California, United States" },
  });

  it.each(["job-boards.greenhouse.io", "boards.greenhouse.io"])("Greenhouse in a frame (%s) on the company's own site: only this job's form is filled, and its receipt counts", async (host) => {
    embedHost = host;
    bundle = forGreenhouse("https://job-boards.greenhouse.io/acme/jobs/2");
    const { nori, job } = await open();
    await job.waitForURL(/careers\.acme\.test/);
    const frame = job.frameLocator("#grnhse_iframe");
    await frame.getByText(/Nori: I filled/).waitFor({ timeout: SLOW });
    expect(await frame.locator("#first_name").inputValue()).toBe("Ada");
    expect(await frame.locator("#resume").evaluate((e: HTMLInputElement) => e.files![0]!.name)).toBe("Ada_Lovelace_Resume.pdf");
    expect(await frame.locator(".select__single-value").allInnerTexts()).toEqual(["United States +1", "San Francisco, California, United States", "Yes"]);
    expect(await job.frameLocator("#other").locator("#first_name").inputValue()).toBe("");
    expect(await job.frameLocator("#other").getByText(/^Nori:/).count()).toBe(0);
    await expect.poll(() => nori.evaluate("said.at(-1)"), { timeout: SLOW }).toContain("company’s own site");
    expect(calls).toEqual([]);

    await frame.locator("button[type=submit]").click();
    await frame.locator("#security-input-0").fill("4");
    await frame.locator("button[type=submit]").click();
    await frame.getByText(/Nori: Sent/).waitFor();
    await reported(["extension-clicked", "extension-clicked", "extension-complete"]);
    await completed();
    expect(calls.at(-1)!.body).toMatchObject({ detected: true, confirmationUrl: `https://${host}/embed/job_app/confirmation` });
  }, 180_000);

  it("Greenhouse's older address of the same job is filled, another job it leads to is not", async () => {
    bundle = forGreenhouse("https://job-boards.greenhouse.io/acme/jobs/4");
    const { job } = await open();
    await filled(job);
    expect(new URL(job.url()).host).toBe("boards.greenhouse.io");
    expect(await job.inputValue("#first_name")).toBe("Ada");
    bundle = forGreenhouse("https://job-boards.greenhouse.io/acme/jobs/9");
    const other = await open();
    await other.job.waitForURL(/jobs\/10/);
    await other.job.waitForTimeout(1500);
    expect(await other.job.inputValue("#first_name")).toBe("");
    // Nor does a frame on a company's site the person opened by themselves.
    const own = await context.newPage();
    await own.goto("https://careers.acme.test/jobs/2");
    await own.waitForTimeout(1500);
    expect(await own.frameLocator("#grnhse_iframe").locator("#first_name").inputValue()).toBe("");
  }, 180_000);

  it("Start opens five at once, filled, and the next one when one of them is sent", async () => {
    const nori = await context.newPage();
    await nori.goto("https://norinote.xyz/queue");
    await nori.waitForTimeout(1000);
    const jobs = () => context.pages().filter((p) => p.url().startsWith("https://jobs.ashbyhq.com/"));
    // A tab opened behind the others asks for its page before this test can answer it: load it again.
    const opened = async (n: number) => {
      await expect.poll(() => context.pages().filter((p) => /^(https:\/\/jobs|chrome-error)/.test(p.url())).length, { timeout: SLOW }).toBe(n);
      for (const page of context.pages()) if (page.url().startsWith("chrome-error")) await page.reload();
      await expect.poll(() => jobs().length, { timeout: SLOW }).toBe(n);
    };
    await nori.click("#start");
    await opened(5);
    for (const page of jobs()) await filled(page);
    await nori.waitForTimeout(500);
    expect(jobs()).toHaveLength(5);
    await expect.poll(() => nori.evaluate("said.at(-1)"), { timeout: SLOW }).toContain("Opened 5");
    expect(calls).toEqual([]);

    // Pressed again with five open: nothing more opens.
    await nori.bringToFront();
    await nori.click("#start");
    await expect.poll(() => nori.evaluate("said.at(-1)"), { timeout: SLOW }).toContain("Five applications are open already");
    expect(jobs()).toHaveLength(5);

    const first = jobs()[0]!;
    await first.bringToFront();
    await first.click("button:has-text('Submit Application')");
    await first.getByText(/Nori: Sent/).waitFor();
    await opened(6);
    await filled(jobs().find((p) => p.url().includes("/job6/"))!);
    await reported(["extension-clicked", "extension-complete"]);
    expect(await Promise.all(jobs().slice(1).map((p) => p.evaluate("pressed")))).toEqual([0, 0, 0, 0, 0]);
  }, 240_000);

  const forAshby = () => ({
    ...bundle, applyUrl: ASHBY, blank: ["q-phone"],
    answers: { "field:q-why": "I like the work.", "field:q-onsite": "No", "field:q-team": "Not sure", "field:q-pay": "165,000 USD per year", "field:q-start": "2027-02-01", "field:q-other": "Meeting the team." },
    slots: { full_name: "Ada Lovelace", email: "ada@in.norinote.test", phone: "+1 415 555 0134", location: "Portland, Maine, United States" },
  });

  it("Ashby: numbers, places, dates and a question an answer brings up are stored as reviewed, the resume goes in its own box, and the company's own thanks count", async () => {
    own = { location: true, thanks: "You're on our radar. Talk soon!" };
    bundle = forAshby();
    const { job } = await open();
    await filled(job);
    await noted(job, /A new question came up/);
    expect(await job.inputValue("#q-pay")).toBe("165000");
    expect(await job.locator("[data-field-path=_systemfield_location] input").inputValue()).toBe("Portland, Maine, United States");
    expect(await job.inputValue("#q-other")).toBe("Meeting the team.");
    expect(await job.locator("#autofill").evaluate((e: HTMLInputElement) => e.files!.length)).toBe(0);
    expect(ops).not.toContain("ApiAutofill");
    expect(ops).not.toContain("ApiSubmitSingleApplicationFormAction");
    expect(calls).toEqual([]);

    await job.click("#submit");
    await job.getByText(/Nori: Sent/).waitFor();
    expect(sentForms).toEqual([{
      _systemfield_name: "Ada Lovelace", _systemfield_email: "ada@in.norinote.test", _systemfield_resume: "Ada_Lovelace_Resume.pdf", _systemfield_location: "Portland, Maine, United States",
      "q-why": "I like the work.", "q-onsite": "false", "q-team": "Not sure", "q-other": "Meeting the team.", "q-pay": "165000", "q-start": "2027-02-01",
    }]);
    await completed();
    expect(calls.at(-1)).toMatchObject({ path: "extension-complete", body: { confirmationText: "Success You're on our radar. Talk soon!" } });
  }, 180_000);

  it("Ashby: a place that is not on its list and an answer without a number are left to the person; what they clear stays clear", async () => {
    own = { location: true };
    bundle = { ...forAshby(), answers: { "field:q-why": "I like the work.", "field:q-onsite": "No", "field:q-team": "Platform", "field:q-pay": "Negotiable" }, slots: { full_name: "Ada Lovelace", email: "ada@in.norinote.test", location: "Smallville, Kansas, United States" } };
    const { job } = await open();
    await filled(job);
    const place = job.locator("[data-field-path=_systemfield_location] input");
    expect(await place.inputValue()).toBe("");
    expect(await job.inputValue("#q-pay")).toBe("");
    for (const el of [place, job.locator("#q-pay")]) expect(await el.evaluate((e: HTMLElement) => e.style.outline)).toContain("solid");
    expect(await job.locator("#q-other").isVisible()).toBe(false);
    // The person clears one answer and changes another, which brings up a question Nori has no answer to.
    await job.fill("#q-why", "");
    await job.getByLabel("Not sure").check();
    await noted(job, /A new question came up.*outlined in orange needs you/);
    expect(await job.locator("#q-other").evaluate((e: HTMLElement) => e.style.outline)).toContain("solid");
    expect(await job.inputValue("#q-why")).toBe("");
    expect(await job.inputValue("#n, #_systemfield_name")).toBe("Ada Lovelace");
  }, 180_000);

  it.each([
    [{ error: "Your application submission was flagged as possible spam." }, /did not take your application: “.*flagged as possible spam/],
    [{ blocked: "You have sent too many applications. You can apply to two jobs every 90 days." }, /did not take your application: “.*two jobs every 90 days/],
    [{ error: "Something went wrong - sorry. We're looking into it!" }, /could not say whether it took your application: “.*Something went wrong/],
  ] as const)("Ashby: its refusal is shown in its own words and never called sent (%o)", async (says, expected) => {
    own = { says };
    bundle = forAshby();
    const { job } = await open();
    await noted(job, /A new question came up/);
    await job.click("#submit");
    await job.getByText(expected).waitFor();
    await job.waitForTimeout(1500);
    await reported(["extension-clicked"]);
    if ("blocked" in says) return; // the form is gone
    // The person presses again and Ashby takes it: the refusal quoted in Nori's note does not stand in the way.
    own = {};
    await job.evaluate(() => document.querySelector(".ashby-application-form-failure-container")!.remove());
    await job.click("#submit");
    await job.getByText(/Nori: Sent/).waitFor();
    await reported(["extension-clicked", "extension-clicked", "extension-complete"]);
  }, 180_000);

  it("the answers are saved before the job page opens, and nothing opens when saving fails", async () => {
    const nori = await context.newPage();
    await nori.goto("https://norinote.xyz/applications");
    await nori.waitForTimeout(1000);
    const pages = () => context.pages().length;
    const before = pages();
    await nori.click("#saved");
    await nori.evaluate(() => document.querySelector("#saved")!.dispatchEvent(new CustomEvent("nori-ready", { detail: false })));
    await nori.waitForTimeout(800);
    expect(pages()).toBe(before);
    await nori.click("#saved");
    const [job] = await Promise.all([context.waitForEvent("page"),
      nori.evaluate(() => { document.querySelector("#saved")!.dispatchEvent(new CustomEvent("nori-ready", { detail: true })); })]);
    await filled(job);
    expect(pages()).toBe(before + 1);
  }, 180_000);

  it("with Nori's tab closed, the news waits and arrives when Nori is opened again", async () => {
    const { nori, job } = await open();
    await filled(job);
    await nori.close();
    await job.bringToFront();
    await job.click("#btn-submit");
    await job.getByText(/Nori: Sent/).waitFor();
    expect(calls).toEqual([]);
    const back = await context.newPage();
    await back.goto("https://norinote.xyz/applications");
    await expect.poll(() => calls.map((c) => c.path), { timeout: SLOW }).toEqual(["extension-complete"]);
  }, 180_000);

  it("a job page the person opened by themselves is left alone", async () => {
    const page = await context.newPage();
    await page.goto(LEVER);
    await page.waitForTimeout(1500);
    expect(await values(page)).toMatchObject({ name: "", email: "" });
    expect(await page.getByText(/^Nori:/).count()).toBe(0);
  }, 180_000);
});
