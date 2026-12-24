/**
 * The built extension in a real Chromium: Nori's page, its API and the job sites are all answered from this file, and the
 * browser can reach nothing else. The person's clicks are real input; the extension must never press Submit.
 */
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium, type BrowserContext, type Page, type Route } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LEVER_CHECK, LEVER_THANKS, leverPage, PLACES } from "../../../packages/apply/src/lever-page.js";
import { chromiumInstalled } from "../../../packages/apply/src/test-helpers.js";

const ID = "11111111-2222-4333-8444-555555555555";
const LEVER = "https://jobs.lever.co/acme/abc/apply";
const ASHBY = "https://jobs.ashbyhq.com/acme/abc/application";
const cors = { "access-control-allow-origin": "https://norinote.xyz", "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type" };
const html = (route: Route, body: string, status = 200) => route.fulfill({ status, contentType: "text/html; charset=utf-8", body });

const ashbyPage = (old = "") => `<title>Acme</title><main id="root">${old}<div class="ashby-application-form-container">
  <div data-field-path="_systemfield_name"><label class="_required" for="n">Name</label><input id="n" name="_systemfield_name" required></div>
  <div data-field-path="_systemfield_email"><label class="_required" for="e">Email</label><input id="e" type="email" name="_systemfield_email" required></div>
  <div data-field-path="r"><label for="f">Resume</label><input id="f" type="file"></div>
  <button class="ashby-application-form-submit-button"><span>Submit Application</span></button></div></main>
  <script>window.pressed = 0; document.querySelector("button").onclick = () => { window.pressed++; setTimeout(() => window.answer(), 300); };
  window.answer = () => { document.querySelector("#root").innerHTML = "<p>Your application was successfully submitted. We'll contact you if there are next steps.</p>"; };</script>`;

describe.skipIf(!chromiumInstalled())("send from my Chrome (built extension, nothing leaves the machine)", () => {
  let context: BrowserContext;
  let dir: string;
  let bundle: Record<string, unknown>;
  let calls: { path: string; body: unknown }[];
  let posts: string[];
  let lever: { captcha?: boolean; refuse?: boolean };
  let ashby: string;
  let bundleStatus: number;

  beforeAll(async () => {
    execFileSync(process.execPath, ["build.mjs"], { cwd: "apps/extension" });
    dir = await mkdtemp(path.join(os.tmpdir(), "norinote-extension-"));
    const dist = path.resolve("apps/extension/dist");
    context = await chromium.launchPersistentContext(dir, {
      channel: "chromium", viewport: { width: 1280, height: 900 },
      args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, "--host-resolver-rules=MAP * ~NOTFOUND"],
    });
    await context.route("**/*", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.host === "norinote.xyz") {
        return html(route, `<button id="go" data-nori-fill="${ID}">Send from my Chrome</button><button id="saved" data-nori-fill="${ID}" data-nori-wait>Save and send</button>
          <script>window.said = []; for (const b of document.querySelectorAll("button")) { b.addEventListener("nori-status", e => said.push(e.detail)); b.addEventListener("nori-news", () => said.push("news")); }</script>`);
      }
      if (url.host === "api.norinote.xyz") {
        if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
        if (url.pathname.endsWith(".pdf")) return route.fulfill({ headers: cors, contentType: "application/pdf", body: "%PDF-fixture" });
        if (url.pathname.endsWith("/autofill-bundle")) return route.fulfill({ status: bundleStatus, headers: cors, json: bundle });
        calls.push({ path: url.pathname.split("/").pop()!, body: req.postDataJSON() });
        return route.fulfill({ headers: cors, json: { ok: true } });
      }
      if (url.host === "jobs.ashbyhq.com") return html(route, ashby);
      if (url.host !== "jobs.lever.co") return route.abort();
      if (url.pathname === "/hcaptcha-enclave.html") return html(route, LEVER_CHECK);
      if (url.pathname === "/searchLocations") return route.fulfill({ json: PLACES.filter((p) => p.name.toLowerCase().startsWith(url.searchParams.get("text")!.toLowerCase())) });
      if (url.pathname === "/parseResume") return route.fulfill({ json: { ok: true } });
      if (url.pathname.endsWith("/thanks")) return html(route, LEVER_THANKS);
      if (req.method() !== "POST") return html(route, leverPage({ location: true, captcha: lever.captcha }));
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
    posts = [];
    lever = {};
    ashby = ashbyPage();
    bundleStatus = 200;
    bundle = {
      applyUrl: LEVER, title: "Engineer", hints: [], blank: ["urls[LinkedIn]"],
      answers: { "field:cards[1][field0]": "I like the work.", "field:location": "Portland, Maine, United States" },
      slots: { full_name: "Ada Lovelace", email: "ada@in.norinote.test", linkedin: "https://www.linkedin.com/in/ada-example" },
      resume: { url: "/api/resumes/x.pdf", filename: "Ada_Lovelace_Resume.pdf" },
    };
  });

  async function open(selector = "#go"): Promise<{ nori: Page; job: Page }> {
    const nori = await context.newPage();
    await nori.goto("https://norinote.xyz/applications");
    await nori.waitForTimeout(300); // the dashboard script starts when the page is idle
    const [job] = await Promise.all([context.waitForEvent("page"), nori.click(selector)]);
    await job.waitForURL(/jobs\./);
    return { nori, job };
  }
  const filled = (job: Page) => job.getByText(/Nori: I filled/).waitFor({ timeout: 25_000 });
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
    expect(calls.map((c) => c.path)).toEqual(["extension-clicked", "extension-complete"]);
    expect(calls[1]!.body).toMatchObject({ submitted: true, detected: true, confirmationText: "Application submitted!", confirmationUrl: "https://jobs.lever.co/acme/abc/thanks" });
    expect(await nori.evaluate("said")).toContain("news");

    // The receipt is used up: opening the same page again says nothing more.
    await job.reload();
    await job.waitForTimeout(1500);
    expect(calls).toHaveLength(2);
  }, 60_000);

  it("Lever: a check for humans is the person's; the application is sent once they pass it", async () => {
    lever = { captcha: true };
    const { job } = await open();
    await filled(job);
    await job.click("#btn-submit");
    await job.waitForTimeout(1500);
    expect(posts).toHaveLength(0);
    expect(calls.map((c) => c.path)).toEqual(["extension-clicked"]);
    await job.frameLocator("#enclave").locator("#ok").click();
    await job.getByText(/Nori: Sent/).waitFor();
    expect(posts).toHaveLength(1);
    expect(calls.at(-1)!.path).toBe("extension-complete");
  }, 60_000);

  it("Lever: a refusal is never called sent, and the form is filled again for another try", async () => {
    lever = { refuse: true };
    const { job } = await open();
    await filled(job);
    await job.click("#btn-submit");
    await job.getByText("There was an error verifying your application").waitFor();
    await filled(job);
    expect(await values(job)).toMatchObject({ name: "Ada Lovelace", "cards[1][field0]": "I like the work." });
    expect(posts).toHaveLength(1);
    expect(calls.map((c) => c.path)).toEqual(["extension-clicked"]);
    // No press since then: the thanks page of an earlier visit proves nothing.
    await job.goto("https://jobs.lever.co/acme/abc/thanks");
    await job.waitForTimeout(2000);
    expect(calls).toHaveLength(1);
  }, 60_000);

  it("Ashby: a message that was there before the click is not proof; the new one is", async () => {
    bundle = { ...bundle, applyUrl: ASHBY, answers: {} };
    ashby = ashbyPage("<p>Thank you for your application to Acme.</p>").replace("window.answer = ", "window.later = ") + "<script>window.answer = () => {}</script>";
    const { job } = await open();
    await filled(job);
    expect(await job.inputValue("#n")).toBe("Ada Lovelace");
    expect(await job.evaluate("pressed")).toBe(0);
    await job.click("button:has-text('Submit Application')");
    await job.waitForTimeout(2000);
    expect(calls.map((c) => c.path)).toEqual(["extension-clicked"]);
    await job.evaluate("later()");
    await job.getByText(/Nori: Sent/).waitFor();
    expect(calls.at(-1)!.body).toMatchObject({ detected: true, confirmationText: expect.stringContaining("successfully submitted") });
    expect(await job.evaluate("pressed")).toBe(1);
  }, 60_000);

  it("Ashby: flagged as spam, or a press made by the page's own script, is never called sent", async () => {
    bundle = { ...bundle, applyUrl: ASHBY, answers: {} };
    ashby = ashbyPage() + `<script>window.answer = () => { document.querySelector("#root").insertAdjacentHTML("afterbegin", "<p>We couldn't submit your application. It was flagged as possible spam.</p><p>Thank you for applying</p>"); };</script>`;
    const { job } = await open();
    await filled(job);
    await job.click("button:has-text('Submit Application')");
    await job.waitForTimeout(2000);
    expect(calls.map((c) => c.path)).toEqual(["extension-clicked"]);

    ashby = ashbyPage();
    const again = await open();
    await filled(again.job);
    await again.job.evaluate(() => document.querySelector("button")!.click());
    await again.job.getByText("successfully submitted").waitFor();
    await again.job.waitForTimeout(1500);
    expect(calls).toHaveLength(1);
  }, 60_000);

  it("the answers are saved before the job page opens, and nothing opens when saving fails", async () => {
    const nori = await context.newPage();
    await nori.goto("https://norinote.xyz/applications");
    await nori.waitForTimeout(300);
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
  }, 60_000);

  it("with Nori's tab closed, the news waits and arrives when Nori is opened again", async () => {
    const { nori, job } = await open();
    await filled(job);
    await nori.close();
    await job.click("#btn-submit");
    await job.getByText(/Nori: Sent/).waitFor();
    expect(calls).toEqual([]);
    const back = await context.newPage();
    await back.goto("https://norinote.xyz/applications");
    await expect.poll(() => calls.map((c) => c.path), { timeout: 5000 }).toEqual(["extension-complete"]);
  }, 60_000);

  it("a job page the person opened by themselves is left alone", async () => {
    const page = await context.newPage();
    await page.goto(LEVER);
    await page.waitForTimeout(1500);
    expect(await values(page)).toMatchObject({ name: "", email: "" });
    expect(await page.getByText(/^Nori:/).count()).toBe(0);
  }, 30_000);
});
