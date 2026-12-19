import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { formRecipes } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { chromium, type BrowserContext, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as router from "./browser-router.js";
import { applyYourselfReason } from "./prepare.js";
import { stagehandFallback } from "./stagehand-fallback.js";
import { chromiumInstalled } from "./test-helpers.js";
import type { DriverContext } from "./types.js";

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it("only admits unsupported forms when explicitly enabled with a managed browser and model", () => {
  vi.stubEnv("CLOUD_BROWSER_PROVIDER", "browserbase");
  vi.stubEnv("BROWSERBASE_API_KEY", "fixture");
  vi.stubEnv("OPENAI_API_KEY", "fixture");
  vi.stubEnv("STAGEHAND_FALLBACK", "false");
  for (const host of ["jobs.smartrecruiters.com", "careers.icims.com", "acme.oraclecloud.com", "acme.bamboohr.com", "acme.test"]) {
    const url = `https://${host}/jobs/1`;
    expect(applyYourselfReason(url)).not.toBeNull();
    vi.stubEnv("STAGEHAND_FALLBACK", "true");
    expect(applyYourselfReason(url)).toBeNull();
    vi.stubEnv("STAGEHAND_FALLBACK", "false");
  }
  vi.stubEnv("STAGEHAND_FALLBACK", "true");
  vi.stubEnv("OPENAI_API_KEY", "");
  expect(router.stagehandEnabled("https://acme.test")).toBe(false);
});

const origin = "https://acme.bamboohr.com";
const allow = async () => true;
const form = `<form>
  <label>Prénom<input required></label><label>Last name<input required></label>
  <label>Email<input type="email" required></label><label>Resume<input type="file" required></label>
  <button type="submit">Submit</button></form>`;
const selector = "xpath=/html[1]/body[1]/form[1]/label[1]/input[1]";
const observe = vi.fn(async () => [
  { method: "fill", description: "first_name", selector, arguments: ["never store"] },
  { method: "click", description: "email", selector: "xpath=/html/body/form/button" },
  { method: "fill", description: "email", selector: "xpath=/html/body/input[@value='never store']" },
]);
const act = vi.fn(async () => { throw new Error("private details"); });
const close = vi.fn(async () => {});
const connect = vi.fn(async () => ({ observe, act, close }));

describe.skipIf(!chromiumInstalled())("Stagehand fallback on isolated application pages", () => {
  let tmp: string, browser: BrowserContext, page: Page, t: TestDb, ctx: DriverContext;
  let html = form;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "stagehand-test-"));
    t = await createTestDb();
    browser = await chromium.launchPersistentContext(tmp, { headless: true, args: ["--remote-debugging-port=0"] });
    page = await browser.newPage();
    await page.route("**/*", route => route.fulfill({ contentType: "text/html; charset=utf-8", body: html }));
    const resumePdfPath = path.join(tmp, "resume.pdf");
    await writeFile(resumePdfPath, "%PDF-1.4\n%%EOF\n");
    ctx = {
      applicationId: "test", applyUrl: origin + "/jobs/10", resumePdfPath, dryRun: true, answers: {},
      profile: { fullName: "Ada Example", firstName: "Ada", lastName: "Example", email: "test@example.test", workAuth: {} },
      recordSubmitClick: async () => { throw new Error("unexpected submit"); }, onEvent: vi.fn(),
    };
  });
  afterAll(async () => {
    await browser?.close();
    await t?.close();
    await rm(tmp, { recursive: true, force: true });
  });
  afterEach(() => { html = form; vi.clearAllMocks(); });

  it("replays verified positional selectors across applicants and heals a layout change", async () => {
    const handler = stagehandFallback(t.db, "acme", "bamboohr", { connect, allow, settleMs: 0 });
    expect(await handler.handle(page, ctx)).toMatchObject({ status: "filled" });
    expect(await page.locator("input").first().inputValue()).toBe("Ada");
    expect(act).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
    const second = { ...ctx, applyUrl: origin + "/jobs/11", profile: { ...ctx.profile, firstName: "Grace" } };
    await handler.handle(page, second);
    expect(await page.locator("input").first().inputValue()).toBe("Grace");
    expect(connect).toHaveBeenCalledOnce();
    const rows = await t.db.select().from(formRecipes);
    expect(rows).toMatchObject([{ hits: 1, fields: [{ selector, slot: "first_name" }] }]);
    expect(JSON.stringify(rows)).not.toMatch(/Ada|Grace|never store|@example/);
    html = form.replace("<form>", "<section><form>").replace("</form>", "</form></section>");
    observe.mockResolvedValueOnce([{ method: "fill", description: "first_name", selector: selector.replace("/form", "/section/form") }]);
    expect(await handler.handle(page, ctx)).toMatchObject({ status: "filled" });
    expect(observe).toHaveBeenCalledTimes(2);
    expect(await t.db.select().from(formRecipes)).toMatchObject([{ heals: 1 }]);
  });

  it("rediscovers a contact when the previous applicant lacked its value", async () => {
    html = form.replace("</form>", "<label>Portable<input required></label></form>");
    const actions = [
      { method: "fill", description: "first_name", selector },
      { method: "fill", description: "phone", selector: selector.replace("label[1]", "label[5]") },
    ];
    observe.mockResolvedValueOnce(actions).mockResolvedValueOnce(actions);
    const handler = stagehandFallback(t.db, "partial", "unknown", { connect, allow, settleMs: 0 });
    expect(await handler.handle(page, ctx)).toMatchObject({ status: "needs_user" });
    const next = { ...ctx, profile: { ...ctx.profile, phone: "4155550134" } };
    expect(await handler.handle(page, next)).toMatchObject({ status: "filled" });
    expect(observe).toHaveBeenCalledTimes(2);
    expect(await page.locator("input").last().inputValue()).toBe(next.profile.phone);
  });

  it("parks a required follow-up revealed by filling an answer", async () => {
    html = form.replace("</form>", '<label hidden>What inspires you?<textarea required></textarea></label></form>')
      .replace("type=\"email\"", 'type="email" oninput="this.form.lastElementChild.hidden=false"');
    const handler = stagehandFallback(t.db, "followup", "unknown", { connect, allow, settleMs: 0 });
    expect(await handler.handle(page, ctx)).toMatchObject({
      status: "needs_user", pending: [{ text: "What inspires you?" }],
    });
  });

  it("does not reuse the resume for a newly required transcript", async () => {
    html = form.replace("</form>", '<label hidden>Transcript<input type="file" required disabled></label></form>')
      .replace('type="email"', 'type="email" oninput="this.form.lastElementChild.hidden=false;this.form.lastElementChild.firstElementChild.disabled=false"');
    const handler = stagehandFallback(t.db, "transcript", "unknown", { connect, allow, settleMs: 0 });
    expect(await handler.handle(page, ctx)).toMatchObject({
      status: "needs_user", pending: [{ text: "Transcript" }],
    });
    expect(await page.locator("input").last().inputValue()).toBe("");
  });

  it("rechecks previously required answers cleared by a follow-up", async () => {
    html = form.replace("</form>", '<label hidden>Phone<input required oninput="this.form.elements[1].value=String()"></label></form>')
      .replace('type="email"', 'type="email" oninput="this.form.lastElementChild.hidden=false"');
    const handler = stagehandFallback(t.db, "cleared", "unknown", { connect, allow, settleMs: 0 });
    const next = { ...ctx, profile: { ...ctx.profile, phone: "4155550134" } };
    expect(await handler.handle(page, next)).toMatchObject({
      status: "needs_user", pending: [{ text: "Last name" }],
    });
  });

  it("accepts an upload verified by a filename chip after the input resets", async () => {
    html = form.replace('type="file"', 'type="file" onchange="this.after(this.files[0].name);this.value=String()"');
    const handler = stagehandFallback(t.db, "chip", "unknown", { connect, allow, settleMs: 0 });
    expect(await handler.handle(page, ctx)).toMatchObject({ status: "filled" });
    expect(await page.locator("input").last().inputValue()).toBe("");
  });

  it.each(["password", "code"] as const)("substitutes %s only on a bound origin, without observation or error disclosure", async key => {
    html = form + (key === "password" ? "<input type=password>" : "<input autocomplete=one-time-code>");
    const secrets = { origin, [key]: "private details" };
    const handler = stagehandFallback(t.db, "acme", "unknown", { connect, allow, settleMs: 0, secrets: async () => secrets });
    await handler.handle(page, ctx);
    expect(connect).not.toHaveBeenCalled();
    const result = await handler.handle(page, { ...ctx, dryRun: false });
    expect(act).toHaveBeenCalledWith(expect.objectContaining({ arguments: [`%${key}%`] }), expect.objectContaining({ variables: { [key]: "private details" } }));
    expect(observe).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain("private details");
    expect(close).toHaveBeenCalledOnce();
  });

  it("does not forward a credential to another origin or observe a prefilled form", async () => {
    const handler = stagehandFallback(t.db, "other", "unknown", {
      connect, allow, settleMs: 0, secrets: async () => ({ origin: "https://elsewhere.test", password: "fixture" }),
    });
    html = "<input type=password>";
    await handler.handle(page, { ...ctx, dryRun: false });
    expect(connect).not.toHaveBeenCalled();
    html = form.replace("<input required>", '<input required value="private">');
    expect(await handler.handle(page, ctx)).toMatchObject({ status: "needs_user" });
    expect(observe).not.toHaveBeenCalled();
  });

  it("uses the active Playwright tab over real local CDP with deterministic variable substitution", async () => {
    html = "<input type=password>";
    const [port, endpoint] = (await readFile(path.join(tmp, "DevToolsActivePort"), "utf8")).split("\n");
    vi.spyOn(router, "managedEndpoint").mockReturnValue(`ws://127.0.0.1:${port}${endpoint}`);
    vi.stubEnv("OPENAI_API_KEY", "unused");
    const handler = stagehandFallback(t.db, "acme", "unknown", { allow, settleMs: 0, secrets: async () => ({ origin, password: "fixture" }) });
    await handler.handle(page, { ...ctx, dryRun: false });
    expect(await page.locator("input").inputValue()).toBe("fixture");
  });

  it("discovers and replays ten intercepted posting URLs over CDP with only the model stubbed", async () => {
    const { Stagehand } = await import("@browserbasehq/stagehand");
    const [port, endpoint] = (await readFile(path.join(tmp, "DevToolsActivePort"), "utf8")).split("\n");
    const createChatCompletion = vi.fn(async ({ options }: { options: { messages: unknown[] } }) => {
      const prompt = JSON.stringify(options.messages);
      const elementId = /\[(\d+-\d+)\] textbox: Prénom/.exec(prompt)?.[1];
      return { data: { elements: [{ elementId, description: "first_name", method: "fill", arguments: [] }] } };
    });
    const open = async () => {
      const client = new Stagehand({
        env: "LOCAL", localBrowserLaunchOptions: { cdpUrl: `ws://127.0.0.1:${port}${endpoint}` },
        disableAPI: true, verbose: 0, logger: () => {}, llmClient: { createChatCompletion } as never,
      });
      await client.init();
      return client;
    };
    for (const host of ["jobs.smartrecruiters.com", "careers.icims.com", "acme.oraclecloud.com", "acme.bamboohr.com", "acme.test"]) {
      const handler = stagehandFallback(t.db, "example", "unknown", { connect: open, allow, settleMs: 0 });
      for (const id of [1, 2]) {
        const applyUrl = `https://${host}/jobs/${id}`;
        expect(await handler.handle(page, { ...ctx, applyUrl })).toMatchObject({ status: "filled" });
        expect(await page.locator("input").first().inputValue()).toBe("Ada");
      }
    }
    expect(createChatCompletion).toHaveBeenCalledTimes(5);
    expect(JSON.stringify(createChatCompletion.mock.calls)).not.toMatch(/test@example.test|Ada Example/);
  });

  it("skips an Apply button to follow a later link without clicking", async () => {
    await page.route("**/jobs/10", route => route.fulfill({
      contentType: "text/html", body: '<button>Apply now</button><a href="/apply">Apply online</a>',
    }), { times: 1 });
    const handler = stagehandFallback(t.db, "link", "unknown", { connect, allow, settleMs: 0 });
    expect(await handler.handle(page, ctx)).toMatchObject({ status: "filled" });
    expect(page.url()).toBe(origin + "/apply");
  });

  it("parks robots refusals and challenges without connecting", async () => {
    const denied = stagehandFallback(t.db, "acme", "unknown", { connect, allow: async () => false });
    expect(await denied.handle(page, ctx)).toMatchObject({ status: "needs_user" });
    html = "<title>Just a moment...</title>" + form;
    const handler = stagehandFallback(t.db, "acme", "unknown", { connect, allow, settleMs: 0 });
    expect(await handler.handle(page, ctx)).toMatchObject({ needsUser: { kind: "captcha" } });
    expect(connect).not.toHaveBeenCalled();
  });
});
