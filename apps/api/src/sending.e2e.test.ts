/**
 * Automatic sending, whole: the built extension in a real Chromium, Nori's real API on a database in memory, and made-up job sites
 * answered from this file. The browser can reach nothing else. Tabs Nori opens stay in the background unless a test says otherwise.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium, type BrowserContext, type Page, type Route } from "playwright";
import { createFakeProvider, setProvider } from "@norinote/ai";
import { applications, careerPoints, eq, inboxMessages, jobs, resumes, users } from "@norinote/db";
import { approveAndSubmit, transitionApplication } from "@norinote/apply";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { makeApi, seedApplication, seedJob, type Api } from "./testkit.js";
import { ASHBY_CHECK, ASHBY_GATE, ASHBY_PLACES, AshbyServer, type AshbyPage } from "../../../packages/apply/src/ashby-page.js";
import { LEVER_CHECK, LEVER_THANKS, leverPage } from "../../../packages/apply/src/lever-page.js";
import { chromiumInstalled } from "../../../packages/apply/src/test-helpers.js";

type Lever = { captcha?: boolean; refuse?: boolean; more?: string; dead?: boolean; formAfter?: number };
type Item = { applicationId: string; state: string; reason: string | null; message: string | null; tab: boolean };

type Chrome = { chrome: { tabs: { query(q: object): Promise<{ url?: string; active: boolean }[]> } } };

const SLOW = 60_000, LONG = 240_000;
const cors = { "access-control-allow-origin": "https://norinote.xyz", "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type" };
const html = (route: Route, body: string, status = 200) => route.fulfill({ status, contentType: "text/html; charset=utf-8", body });
const asks = (name: string, question: string, answer = `<textarea name="${name}" required></textarea>`) =>
  `<li class="application-question custom-question"><div><div class="application-label full-width"><div class="text">${question}<span class="required">✱</span></div></div><div class="application-field">${answer}</div></div></li>`;

/** Greenhouse's page: a code asked for after the first press, and a menu that shows its choices only when opened. */
const greenhousePage = (o: { code?: string; menu?: boolean }) => `<title>Acme</title><form id="application-form">
  <label for="first_name">First Name*</label><input id="first_name" required>
  <label for="last_name">Last Name*</label><input id="last_name" required>
  <label for="email">Email*</label><input id="email" type="email" required>
  <div role="group" aria-labelledby="r"><span id="r">Resume/CV*</span><input id="resume" type="file"></div>
  ${o.menu ? `<div id="menu"><label id="q-label" for="q">Favourite colour?*</label><div class="select__control"><span></span><input class="select__input" id="q" type="text" role="combobox" aria-required="true" aria-labelledby="q-label"></div></div>` : ""}
  <div id="extra"></div><button type="submit">Submit application</button></form>
  <script>window.pressed = 0;
  const box = document.querySelector("#menu"), input = box && box.querySelector("input"), close = () => { const m = box.querySelector(".select__menu"); if (m) m.remove(); };
  if (box) { box.querySelector(".select__control").addEventListener("mousedown", e => { e.preventDefault(); input.focus(); close();
    const menu = document.createElement("div"); menu.className = "select__menu"; menu.addEventListener("mousedown", e => e.preventDefault()); box.append(menu);
    for (const text of ["Red", "Blue"]) { const o = document.createElement("div"); o.className = "select__option"; o.textContent = text; menu.append(o);
      o.addEventListener("click", () => { const v = document.createElement("div"); v.className = "select__single-value"; v.textContent = text; box.querySelector("span").replaceChildren(v); close(); }); } });
    input.addEventListener("blur", close); }
  document.querySelector("form").addEventListener("submit", e => { e.preventDefault(); window.pressed++;
    fetch("/pressed", { method: "POST" });
    const typed = [...document.querySelectorAll("#extra input")].map(i => i.value).join("");
    if (${JSON.stringify(o.code ?? "")} && typed !== ${JSON.stringify(o.code ?? "")}) document.querySelector("#extra").innerHTML = '<p>A verification code was sent to your email.</p>' + ${JSON.stringify(o.code ?? "")}.split("").map((c, i) => '<input id="security-input-' + i + '" maxlength="1">').join("");
    else location.href = location.pathname + "/confirmation"; });</script>`;

describe.skipIf(!chromiumInstalled())("automatic sending (built extension, real API, nothing leaves the machine)", () => {
  let api: Api, context: BrowserContext, dir: string;
  let shift = 0, n = 0;
  let cookie: string, userId: string;
  let lever: Record<string, Lever>, ashby: Record<string, AshbyPage>, greenhouse: Record<string, { code?: string; menu?: boolean }>;
  /** What each company got: the posted forms, or the presses. */
  let got: Record<string, string[]>;
  let site: AshbyServer;
  let apiDown: boolean;
  /** Runs before the API answers. A throw is an API that cannot be reached. */
  let hold: ((path: string) => Promise<void>) | undefined;

  const count = (company: string, what: string) => void (got[company] ??= []).push(what);

  let closeBrowser = async () => {};
  /**
   * Playwright tells every tab that it is being looked at, and switches off Chrome's slowing down of the others. `hidden`: a Chromium
   * started without that, as on the person's computer.
   */
  async function launch({ hidden = false } = {}) {
    const dist = path.resolve("apps/extension/dist");
    const args = [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, "--host-resolver-rules=MAP * ~NOTFOUND"];
    if (hidden) {
      const profile = await mkdtemp(path.join(os.tmpdir(), "norinote-hidden-"));
      const browser = spawn(chromium.executablePath(), [...args, "--headless=new", "--no-first-run", "--window-size=1280,900", `--user-data-dir=${profile}`, "--remote-debugging-port=0",
        ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore" });
      const port = path.join(profile, "DevToolsActivePort");
      await expect.poll(() => existsSync(port) && readFileSync(port, "utf8").includes("\n"), { timeout: SLOW }).toBe(true);
      const connected = await chromium.connectOverCDP(`http://127.0.0.1:${readFileSync(port, "utf8").split("\n")[0]}`, { noDefaults: true });
      context = connected.contexts()[0]!;
      closeBrowser = async () => {
        const gone = new Promise((r) => browser.once("exit", r));
        browser.kill();
        await gone;
        await connected.close().catch(() => {});
        await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
      };
    } else {
      const launched = context = await chromium.launchPersistentContext(dir, { channel: "chromium", viewport: { width: 1280, height: 900 }, args });
      closeBrowser = () => launched.close();
    }
    context.setDefaultTimeout(SLOW);
    // A tab opened behind the others can ask for its page before this file can answer it: load it again.
    context.on("page", (page) => void (async () => {
      for (let i = 0; i < 60 && !page.isClosed(); i++) {
        if (page.url().startsWith("chrome-error")) await page.reload().catch(() => {});
        await new Promise((r) => setTimeout(r, 250));
      }
    })());
    await context.route("**/*", async (route) => {
      const req = route.request(), url = new URL(req.url());
      if (url.protocol === "chrome-extension:") return route.continue();
      if (url.host === "norinote.xyz") return html(route, `<button data-nori-tab="${url.searchParams.get("tab") ?? ""}">Open the tab</button><script>window.said = []; window.news = 0;
        document.addEventListener("nori-news", () => news++); document.querySelector("button").addEventListener("nori-status", e => said.push(e.detail));</script>`);
      if (url.host === "api.norinote.xyz") {
        if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
        if (apiDown) return route.abort();
        try { await hold?.(url.pathname); } catch { return route.abort(); }
        const res = await api.app.request(url.pathname + url.search, { method: req.method(), headers: { cookie, ...(req.postData() ? { "content-type": "application/json" } : {}) }, body: req.postData() ?? undefined });
        return route.fulfill({ status: res.status, headers: { ...cors, "content-type": res.headers.get("content-type") ?? "application/json" }, body: Buffer.from(await res.arrayBuffer()) });
      }
      const company = url.pathname.split("/")[1]!;
      if (url.host === "jobs.ashbyhq.com") {
        const own = ashby[company] ?? {};
        if (url.pathname === "/turnstile-box.html") return html(route, ASHBY_CHECK);
        if (req.method() !== "POST") return html(route, own.gate && !(await req.allHeaders()).cookie?.includes("human") ? ASHBY_GATE : site.open(own));
        const op = url.searchParams.get("op")!;
        const v = (req.postDataJSON() as { variables: { form: string; path: string; text: string; filename: string } }).variables;
        if (op === "ApiAutocompleteGeoLocation") return route.fulfill({ json: { data: { places: ASHBY_PLACES.filter((p) => p.toLowerCase().startsWith(v.text.toLowerCase())) } } });
        if (op === "ApiCreateFileUploadHandle") return route.fulfill({ json: { data: { handle: v.filename } } });
        if (op.startsWith("ApiSetFormValue")) {
          if (own.slow) await new Promise((r) => setTimeout(r, own.slow));
          return route.fulfill({ json: site.save(op, v, own) });
        }
        if (op !== "ApiSubmitSingleApplicationFormAction") return route.fulfill({ json: {} });
        count(company, JSON.stringify(site.stored(v.form)));
        const corrections = site.missing(v.form);
        return route.fulfill({ json: corrections.length ? { corrections } : own.says?.error ? { error: own.says.error } : own.says?.blocked ? { blocked: own.says.blocked } : { sent: "Your application was successfully submitted." } });
      }
      if (/^(job-)?boards\.greenhouse\.io$/.test(url.host)) {
        if (req.method() === "POST") { count("greenhouse", "pressed"); return route.fulfill({ json: {} }); }
        return html(route, url.pathname.endsWith("/confirmation") ? "<h1>All done</h1>" : greenhousePage(greenhouse[company] ?? {}));
      }
      if (url.host !== "jobs.lever.co") return route.abort();
      if (url.pathname === "/hcaptcha-enclave.html") return html(route, LEVER_CHECK);
      if (url.pathname === "/parseResume") return route.fulfill({ json: { ok: true } });
      if (url.pathname.endsWith("/thanks")) return html(route, LEVER_THANKS);
      const own = lever[company] ?? {};
      if (req.method() !== "POST") {
        const page = leverPage({ captcha: own.captcha }).replace('<div id="sign">', (own.more ?? "") + '<div id="sign">');
        if (own.formAfter) return html(route, `<h1>Engineer</h1><script>setTimeout(() => { const d = new DOMParser().parseFromString(${JSON.stringify(page).replaceAll("</script", "<\\/script")}, "text/html"); document.head.append(d.querySelector("style")); document.body.replaceChildren(...d.body.childNodes); for (const s of document.body.querySelectorAll("script")) { const n = document.createElement("script"); n.textContent = s.textContent; s.replaceWith(n); } }, ${own.formAfter})</script>`);
        return html(route, own.dead ? page.replace("function solved() {", "function solved() { return;") : page);
      }
      count(company, req.postDataBuffer()?.toString("latin1") ?? "");
      if (own.refuse) return html(route, leverPage({ error: "There was an error verifying your application. Please try again." }), 400);
      return html(route, `<script>location.replace(${JSON.stringify(url.pathname.replace(/\/apply$/, "/thanks"))})</script>`);
    });
  }

  beforeAll(async () => {
    // Built once beforehand when parts of this file run side by side.
    if (!process.env.NORI_EXTENSION_BUILT) execFileSync(process.execPath, ["build.mjs"], { cwd: "apps/extension" });
    dir = await mkdtemp(path.join(os.tmpdir(), "norinote-sending-"));
    api = await makeApi({ now: () => new Date(Date.now() + shift), config: { allowRealSubmit: true }, // the sites are this file
      addJob: async (db, url) => {
        const { job } = await seedJob(db, { title: "Backend Engineer", company: "One" });
        await db.update(jobs).set({ atsType: "lever", applyUrl: url }).where(eq(jobs.id, job.id));
        return { job: { ...job, atsType: "lever", applyUrl: url }, created: true };
      } });
    await launch();
  }, 120_000);
  afterAll(async () => {
    await closeBrowser();
    await api?.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  });
  beforeEach(async () => {
    for (const page of context.pages().slice(1)) await page.close();
    await context.clearCookies(); // a passed check is remembered in one
    [lever, ashby, greenhouse, got, site, apiDown, hold] = [{}, {}, {}, {}, new AshbyServer(), false, undefined];
    const person = await api.signup(`send-e2e-${++n}@example.com`);
    cookie = person.cookie;
    userId = person.user.id;
    expect((await call("PUT", "/api/sending", { mode: "on" })).status).toBe(200);
  }, 60_000);

  const call = (method: string, url: string, body?: unknown) => api.call(method, url, { cookie, ...(body ? { body } : {}) });
  const item = async (id: string): Promise<Item> => (await call("GET", "/api/sending")).json.items.find((i: Item) => i.applicationId === id);
  const state = async (id: string, want: string, timeout = SLOW) => {
    let last: Item | undefined;
    await expect.poll(async () => (last = await item(id)).state, { timeout, interval: 300 }).toBe(want).catch((e) => { throw new Error(`${e.message}: ${JSON.stringify(last)}`); });
  };
  const row = async (id: string) => (await api.db.select().from(applications).where(eq(applications.id, id)))[0]!;

  /** An approved, prepared application at a made-up company. */
  async function ready(company: string, ats: "lever" | "ashby" | "greenhouse" = "lever", answers: Record<string, string> = {}): Promise<string> {
    const { job } = await seedJob(api.db);
    const applyUrl = { lever: `https://jobs.lever.co/${company}/${job.externalId}/apply`, ashby: `https://jobs.ashbyhq.com/${company}/${job.externalId}/application`, greenhouse: `https://boards.greenhouse.io/${company}/jobs/${1000 + n}` }[ats];
    await api.db.update(jobs).set({ atsType: ats, applyUrl }).where(eq(jobs.id, job.id));
    const app = await seedApplication(api.db, userId, job.id, {
      status: "ready_to_finish", approvedAt: new Date(), receipt: { needsUser: { kind: "own_chrome" } },
      answers: { ...(ats === "lever" ? { "field:cards[1][field0]": "I like the work." } : ats === "ashby" ? { "field:q-why": "I like the work.", "field:q-onsite": "No", "field:q-team": "Platform", "field:q-pay": "165,000" } : {}), ...answers },
    });
    const pdfPath = path.join(api.artifactsDir, "resumes", userId, `${app.id}.pdf`);
    mkdirSync(path.dirname(pdfPath), { recursive: true });
    writeFileSync(pdfPath, "%PDF-fixture");
    const [owner] = await api.db.select({ version: users.evidenceVersion }).from(users).where(eq(users.id, userId));
    const [pdf] = await api.db.insert(resumes).values({ applicationId: app.id, content: {}, pdfPath, evidenceVersion: owner!.version }).returning();
    await api.db.update(applications).set({ resumeId: pdf!.id }).where(eq(applications.id, app.id));
    return app.id;
  }
  async function board(tab = ""): Promise<Page> {
    const nori = await context.newPage();
    await nori.goto(`https://norinote.xyz/jobs?tab=${tab}`);
    await nori.waitForTimeout(1000); // the dashboard script starts when the page is idle
    return nori;
  }
  const look = (nori: Page) => nori.evaluate('void document.dispatchEvent(new Event("nori-look"))');
  /** The person's Send on the board. */
  async function send(nori: Page, ...ids: string[]) {
    expect((await call("POST", "/api/sending/start", { applicationIds: ids })).status).toBe(200);
    await look(nori);
  }
  const worker = () => context.serviceWorkers()[0]!;
  const tabs = () => context.pages().filter((p) => /^https:\/\/(jobs|job-boards|boards)\./.test(p.url()));
  const tab = async (company: string): Promise<Page> => {
    await expect.poll(() => tabs().filter((p) => p.url().includes(`/${company}/`)).length, { timeout: SLOW }).toBe(1);
    return tabs().find((p) => p.url().includes(`/${company}/`))!;
  };
  const front = () => worker().evaluate(async () => (await (globalThis as unknown as Chrome).chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.url);
  const note = (page: Page, words: RegExp) => page.getByText(words).first().waitFor({ timeout: SLOW }).catch(async () => {
    throw new Error(`No note ${words}: ${JSON.stringify([await page.locator("[role=status]").allInnerTexts(), page.url()])}`);
  });

  it("Lever, Ashby and Greenhouse: fills and sends in tabs nobody looks at, marks them sent and closes them", async () => {
    const [a, b, c] = [await ready("one"), await ready("two", "ashby"), await ready("three", "greenhouse")];
    ashby.two = { slow: 1500 };
    const nori = await board();
    await send(nori, a, b, c);
    await tab("one");
    for (const id of [a, b, c]) await state(id, "sent", 120_000);
    expect(got.one).toHaveLength(1);
    expect(got.one![0]).toContain("I like the work.");
    expect(got.two).toHaveLength(1);
    expect(JSON.parse(got.two![0]!)).toMatchObject({ "q-why": "I like the work.", "q-onsite": "false", "q-pay": "165000", _systemfield_name: "Ada Lovelace" });
    expect(got.greenhouse).toEqual(["pressed"]);
    await expect.poll(() => tabs().length, { timeout: SLOW }).toBe(0);
    expect((await row(a)).receipt).toMatchObject({ submitted: true, extensionConfirmed: true, sentByNori: true });
    expect(await nori.evaluate("news")).toBeGreaterThan(0);
  }, LONG);

  it("a form that comes after Nori said there is none is still filled in and sent", async () => {
    lever.late = { formAfter: 24_000 };
    const id = await ready("late");
    await send(await board(), id);
    await state(id, "needs_page");
    await state(id, "sent", 120_000);
    expect(got.late).toHaveLength(1);
  }, LONG);

  it("two Nori tabs and a page that asks again and again: one tab and one press for each", async () => {
    const [a, b] = [await ready("one"), await ready("two")];
    const [x, y] = [await board(), await board()];
    await send(x, a, b);
    let most = 0;
    for (let i = 0; i < 20; i++) { await Promise.all([look(x), look(y)]); most = Math.max(most, tabs().length); await x.waitForTimeout(100); }
    for (const id of [a, b]) await state(id, "sent");
    expect(most).toBeLessThanOrEqual(2);
    expect([got.one!.length, got.two!.length]).toEqual([1, 1]);
  }, LONG);

  it("the icon on a job page the person found: one yes, then Nori takes the job, sends it, and leaves their tab alone", async () => {
    await call("PUT", "/api/sending", { mode: "off" });
    const theirs = await context.newPage();
    await theirs.goto("https://jobs.lever.co/one/55555555-5555-4555-8555-555555555555");
    const id = new URL(worker().url()).host;
    // The popup itself, told that the job's tab is the one in front: a test cannot press Chrome's own toolbar.
    const popup = await context.newPage();
    const trouble: string[] = [];
    popup.on("pageerror", (e) => trouble.push(e.message));
    popup.on("console", (m) => trouble.push(m.text()));
    popup.on("requestfailed", (r) => trouble.push(r.url()));
    await popup.addInitScript(`{ const all = chrome.tabs.query.bind(chrome.tabs); chrome.tabs.query = async q => q.active ? (await all({ url: "https://jobs.lever.co/*" })).slice(0, 1) : all(q); }`);
    await popup.goto(`chrome-extension://${id}/popup.html`);
    await popup.getByRole("button", { name: "Apply with Nori" }).click({ timeout: 10_000 }).catch(async () => { throw new Error(JSON.stringify([await popup.innerText("body"), trouble])); });
    // No Nori tab was open: one is, behind.
    await popup.getByRole("button", { name: "Yes, apply for me" }).click();
    await popup.getByText(/Nori has it: Backend Engineer/).waitFor();
    expect(context.pages().filter((p) => p.url().startsWith("https://norinote.xyz/"))).toHaveLength(1);
    const [app] = await api.db.select().from(applications).where(eq(applications.userId, userId));
    expect(app).toMatchObject({ approvedAt: expect.any(Date) });

    // What the worker does: the resume and the answers, then on to the line.
    const pdfPath = path.join(api.artifactsDir, "resumes", userId, `${app!.id}.pdf`);
    mkdirSync(path.dirname(pdfPath), { recursive: true });
    writeFileSync(pdfPath, "%PDF-fixture");
    const [pdf] = await api.db.insert(resumes).values({ applicationId: app!.id, content: {}, pdfPath }).returning();
    await transitionApplication(api.db, app!.id, "preparing");
    await api.db.update(applications).set({ resumeId: pdf!.id, answers: { "field:cards[1][field0]": "I like the work." } }).where(eq(applications.id, app!.id));
    await transitionApplication(api.db, app!.id, "prepared");
    await approveAndSubmit(api.db, app!.id, { now: new Date() });
    await state(app!.id, "sent");
    expect(got.one).toHaveLength(1);
    expect(theirs.isClosed()).toBe(false);
    await expect.poll(() => tabs().length, { timeout: SLOW }).toBe(1);
  }, LONG);

  it("off, nothing opens and nothing is pressed", async () => {
    const id = await ready("one");
    await call("PUT", "/api/sending", { mode: "off" });
    const nori = await board();
    expect((await call("POST", "/api/sending/start", { applicationIds: [id] })).status).toBe(409);
    await look(nori);
    await nori.waitForTimeout(3000);
    expect(tabs()).toHaveLength(0);
  }, LONG);

  it("asked for: what Nori wrote opens no tab before it is read, and goes out as the person changed it", async () => {
    await call("PUT", "/api/sending", { showWritten: true });
    const id = await ready("one"), why = "field:cards[1][field0]";
    const text = { id: why, text: "Why do you want this job?", type: "textarea", options: [], required: true };
    await api.db.update(applications).set({ receipt: { needsUser: { kind: "own_chrome" }, prepared: { questions: [text], notes: { [why]: { group: "drafted", value: "I like the work." } } } } }).where(eq(applications.id, id));
    const nori = await board();
    await send(nori, id);
    await nori.waitForTimeout(3000);
    expect((await item(id)).state).toBe("needs_check");
    expect(tabs()).toHaveLength(0);
    expect((await call("POST", `/api/applications/${id}/approve`, { answers: { [why]: "My own words." } })).status).toBe(200);
    await look(nori);
    await state(id, "sent");
    expect(got.one).toHaveLength(1);
    expect(got.one![0]).toContain("My own words.");
    expect(got.one![0]).not.toContain("I like the work.");
  }, LONG);

  it("what Nori does not know is filled in on the form: Nori counts down, sends it, closes the tab and brings Nori back", async () => {
    lever.one = { more: asks("cards[2][field0]", "What is your favourite tool?")
      + asks("cards[2][field1]", "Which shift suits you?", `<ul>${["Day", "Night"].map((o) => `<li><label><input type="radio" name="cards[2][field1]" value="${o}" required><span class="application-answer-alternative">${o}</span></label></li>`).join("")}</ul>`) };
    greenhouse.two = { menu: true };
    const [a, b] = [await ready("one"), await ready("two", "greenhouse")];
    const nori = await board(a);
    await send(nori, a, b);
    await state(a, "needs_page");
    await state(b, "needs_page");
    expect((await item(a)).message).toBe("2 things need you: “What is your favourite tool?” and “Which shift suits you?”.");
    expect((await item(b)).message).toBe("One thing needs you: “Favourite colour?”.");
    expect(got).toEqual({});

    await nori.bringToFront();
    await nori.click("[data-nori-tab]");
    await expect.poll(front, { timeout: SLOW }).toContain("/one/");
    const one = await tab("one");
    await one.fill('[name="cards[2][field0]"]', "A pencil.");
    await one.waitForTimeout(3000);
    expect((await item(a)).state).toBe("needs_page"); // one of two is not enough
    await one.getByText("Night").click();
    await note(one, /Sending in \d/);
    expect(got).toEqual({});
    await state(a, "sent");
    expect(got.one).toHaveLength(1);
    expect(got.one![0]).toContain("A pencil.");
    expect(got.one![0]).toContain("Night");
    await expect.poll(() => tabs().filter((p) => p.url().includes("/one/")).length, { timeout: SLOW }).toBe(0);
    // Chrome does not tell the extension the address of Nori's tab, only which one it is.
    const noriInFront = () => worker().evaluate(async () => {
      const { chrome } = globalThis as unknown as { chrome: { tabs: { query(q: object): Promise<{ id: number }[]> }; storage: { session: { get(k: null): Promise<object> } } } };
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      return `nori:${tab?.id}` in await chrome.storage.session.get(null);
    });
    await expect.poll(noriInFront, { timeout: SLOW }).toBe(true);

    const two = await tab("two");
    await two.click(".select__control");
    await two.click(".select__option >> text=Blue");
    await state(b, "sent");
    expect(got.greenhouse).toEqual(["pressed"]);
  }, LONG);

  it("a question Nori first sees on the page is answered there, and the application goes out by itself", async () => {
    const fact = "Built payment APIs in TypeScript serving 2 million requests per day", said = "I built payment APIs in TypeScript serving 2 million requests per day.";
    await api.db.insert(careerPoints).values({ userId, kind: "role", title: "Engineer", org: "Globex", text: fact, startDate: "2022-01" });
    setProvider(createFakeProvider({ chat: (req) => {
      if (req.jsonSchema?.name !== "long_answers") return { fields: [] };
      const { questions } = JSON.parse(req.messages.at(-1)!.content) as { questions: { key: string }[] };
      return { answers: questions.map(({ key }) => ({ key, answerable: true, need: { text: "", support: "" }, examples: [{ text: said, support: fact }], tie: { text: "", support: "" } })) };
    } }));
    try {
      lever.one = { more: asks("cards[2][field0]", "What did you build most recently?") };
      const id = await ready("one");
      const nori = await board();
      // The first answer gets lost on the way: the page asks again.
      let lost = 0;
      hold = async (path) => { if (path.endsWith("/extension/answers") && !lost++) throw new Error("lost"); };
      await send(nori, id);
      await state(id, "sent");
      expect(lost).toBe(2);
      expect(got.one).toHaveLength(1);
      expect(got.one![0]).toContain(said);
      expect((await row(id)).answers["field:What did you build most recently?"]).toBe(said);
    } finally {
      setProvider(null);
    }
  }, LONG);

  it("Stop holds it, a change starts the count again, and Send it now sends it", async () => {
    lever.one = { more: asks("cards[2][field0]", "What is your favourite tool?") };
    const id = await ready("one");
    const nori = await board();
    await send(nori, id);
    await state(id, "needs_page");
    const page = await tab("one");
    await page.bringToFront();
    const box = page.locator('[name="cards[2][field0]"]');
    await box.fill("A pencil.");
    await box.press("Tab");
    await page.getByRole("button", { name: "Stop" }).click({ timeout: SLOW });
    await note(page, /Stopped\. Nothing was sent/);
    await page.waitForTimeout(7000);
    expect(got).toEqual({});
    expect((await item(id)).state).toBe("needs_page");
    await box.fill("A hammer.");
    await page.waitForTimeout(7000);
    expect(got).toEqual({});
    await page.getByRole("button", { name: "Send it now" }).click();
    await state(id, "sent");
    expect(got.one).toHaveLength(1);
    expect(got.one![0]).toContain("A hammer.");
  }, LONG);

  it("Stop outlives a reload of the page, and one at the very last moment still counts", async () => {
    lever.one = { more: asks("cards[2][field0]", "What is your favourite tool?") };
    lever.two = { more: asks("cards[2][field0]", "What is your favourite tool?") };
    const [a, b] = [await ready("one"), await ready("two")];
    const nori = await board();
    await send(nori, a, b);
    await state(a, "needs_page");
    await state(b, "needs_page");
    const one = await tab("one");
    await one.bringToFront();
    await one.fill('[name="cards[2][field0]"]', "A pencil.");
    await one.getByRole("button", { name: "Stop" }).click({ timeout: SLOW });
    await note(one, /Stopped\. Nothing was sent/);
    await one.waitForTimeout(1500);
    await one.reload();
    await one.fill('[name="cards[2][field0]"]', "A hammer.");
    await note(one, /Stopped\. Nothing was sent/);
    await one.waitForTimeout(8000);
    expect(got).toEqual({});
    await one.getByRole("button", { name: "Send it now" }).click();
    await state(a, "sent");
    expect(got.one).toHaveLength(1);

    // The server is slow with its yes, and the person presses Stop meanwhile.
    let asked = () => {}, go = () => {};
    const asking = new Promise<void>((r) => { asked = r; }), answer = new Promise<void>((r) => { go = r; });
    hold = async (path) => { if (path.endsWith("/press")) { asked(); await answer; } };
    const two = await tab("two");
    await two.bringToFront();
    await two.fill('[name="cards[2][field0]"]', "A saw.");
    await asking;
    await two.getByRole("button", { name: "Stop" }).click({ timeout: SLOW });
    go();
    await state(b, "unsure");
    expect((await item(b)).message).toContain("did not press it");
    await two.waitForTimeout(3000);
    expect(got.two).toBeUndefined();
  }, LONG);

  it("no resume to attach: the form waits for the person, also where the site would take it without", async () => {
    const id = await ready("one");
    await api.db.update(applications).set({ resumeId: null }).where(eq(applications.id, id));
    const nori = await board();
    await send(nori, id);
    await state(id, "needs_page");
    expect((await item(id)).message).toMatch(/Attach a file/);
    expect(got).toEqual({});
  }, LONG);

  it("a closed tab the server did not hear of does not open again", async () => {
    lever.one = { more: asks("cards[2][field0]", "What is your favourite tool?") };
    const id = await ready("one");
    const nori = await board();
    await send(nori, id);
    await state(id, "needs_page");
    apiDown = true;
    await (await tab("one")).close();
    await nori.waitForTimeout(3000);
    apiDown = false;
    await look(nori);
    await state(id, "ready");
    await nori.waitForTimeout(3000);
    expect(tabs().filter((p) => p.url().includes("/one/"))).toHaveLength(0);
  }, LONG);

  it("nothing goes out while the person is still typing", async () => {
    lever.one = { more: asks("cards[2][field0]", "What is your favourite tool?") };
    const id = await ready("one");
    const nori = await board();
    await send(nori, id);
    await state(id, "needs_page");
    const page = await tab("one");
    await page.bringToFront();
    const box = page.locator('[name="cards[2][field0]"]');
    for (const word of ["A ", "pencil, ", "because ", "it ", "never ", "crashes."]) { await box.pressSequentially(word); await page.waitForTimeout(3000); }
    expect(got).toEqual({});
    await state(id, "sent");
    expect(got.one![0]).toContain("A pencil, because it never crashes.");
  }, LONG);

  it("a check for humans in front of the form and one after the press wait for the person", async () => {
    ashby.one = { gate: true };
    lever.two = { captcha: true };
    const [a, b] = [await ready("one", "ashby"), await ready("two")];
    const nori = await board();
    await send(nori, a, b);
    await state(a, "needs_captcha");
    await state(b, "needs_captcha");
    await nori.waitForTimeout(3000);
    expect(got).toEqual({});
    expect((await call("POST", `/api/applications/${b}/cancel`)).status).toBe(409); // pressed already
    for (const company of ["two", "one"]) {
      const page = await tab(company);
      await page.bringToFront();
      await page.frameLocator("iframe").locator("#ok").click();
    }
    await state(b, "sent");
    await state(a, "sent", 120_000);
    expect([got.one!.length, got.two!.length]).toEqual([1, 1]);
  }, LONG);

  it("types the emailed code, from the inbox or from the board, and presses once more", async () => {
    greenhouse.one = { code: "481516" };
    greenhouse.two = { code: "2342" };
    const [a, b] = [await ready("one", "greenhouse"), await ready("two", "greenhouse")];
    const nori = await board();
    await send(nori, a, b);
    await state(a, "awaiting_code");
    await state(b, "awaiting_code");
    expect(got.greenhouse).toHaveLength(2);
    await api.db.insert(inboxMessages).values({ userId, applicationId: a, kind: "verification_code", code: "481516", fromAddress: "no-reply@greenhouse.io", messageId: `e2e-${n}`, subject: "Your code", meta: { trusted: true }, receivedAt: new Date() });
    await state(a, "sent");
    expect((await call("POST", `/api/applications/${b}/code`, { code: "2342" })).status).toBe(200);
    await state(b, "sent");
    expect(got.greenhouse).toHaveLength(4);
  }, LONG);

  it("a refusal is shown in the site's words, never pressed again, and one about bots pauses that system", async () => {
    lever.one = { refuse: true };
    ashby.three = { says: { blocked: "You can apply to two jobs every 90 days." } };
    const [a, b, c] = [await ready("one"), await ready("two"), await ready("three", "ashby")];
    const nori = await board();
    await send(nori, a, c);
    await state(a, "refused");
    await state(c, "refused");
    expect((await item(a)).message).toContain("There was an error verifying your application");
    expect((await item(c)).message).toContain("two jobs every 90 days");
    expect((await call("GET", "/api/sending")).json.pausedSystems).toMatchObject([{ ats: "lever" }]);
    await send(nori, b);
    await nori.waitForTimeout(4000);
    expect(await item(b)).toMatchObject({ state: "waiting", reason: "system_paused" });
    expect([got.one!.length, got.three!.length, got.two]).toEqual([1, 1, undefined]);

    // The form is filled again, for the person's own try.
    const page = await tab("one");
    await page.bringToFront();
    await note(page, /did not take your application.*Check everything, then press the site's Submit button yourself/);
    lever.one = {};
    await page.click("#btn-submit");
    await state(a, "sent");
    expect(got.one).toHaveLength(2);
  }, LONG);

  it("the site's no gets lost on the way to Nori: it is said again", async () => {
    lever.one = { refuse: true };
    let lost = 0;
    hold = async (path) => { if (path.endsWith("/result") && lost++ < 1) throw new Error("down"); };
    const id = await ready("one");
    await send(await board(), id);
    await state(id, "refused");
    expect(lost).toBeGreaterThan(1);
    expect(got.one).toHaveLength(1);
  }, LONG);

  it("the person's form is open already when they press Send: no second tab, and their press is followed", async () => {
    const id = await ready("one"), nori = await board();
    await nori.evaluate(`document.querySelector("button").dataset.noriFill = "${id}"`);
    await nori.click("button");
    const page = await tab("one");
    await note(page, /press the site's Submit button yourself/);
    await send(nori, id);
    await state(id, "needs_page");
    expect((await item(id)).message).toMatch(/open in a tab already/);
    expect(tabs()).toHaveLength(1);
    await page.bringToFront();
    await page.click("#btn-submit");
    await state(id, "sent");
    expect(got.one).toHaveLength(1);
  }, LONG);

  it("a site that ignores the press: unsure, in words, and not pressed again", async () => {
    lever.one = { dead: true };
    const id = await ready("one");
    const nori = await board();
    await send(nori, id);
    await state(id, "sending");
    await state(id, "unsure", 120_000);
    expect((await item(id)).message).toContain("did not react");
    await look(nori);
    await nori.waitForTimeout(3000);
    expect(got).toEqual({});
    expect(tabs()).toHaveLength(1);
  }, LONG);

  it("cancelled on the board while the tab waits: the tab stops", async () => {
    lever.one = { more: asks("cards[2][field0]", "What is your favourite tool?") };
    ashby.two = { gate: true };
    const [a, b] = [await ready("one"), await ready("two", "ashby")];
    const nori = await board();
    await send(nori, a, b);
    await state(a, "needs_page");
    await state(b, "needs_captcha");
    for (const id of [a, b]) expect((await call("POST", `/api/applications/${id}/cancel`)).status).toBe(200);
    await look(nori);
    await note(await tab("one"), /Nori has stopped/);
    const page = await tab("two");
    await page.bringToFront();
    await page.frameLocator("iframe").locator("#ok").click();
    await page.waitForTimeout(6000);
    for (const id of [a, b]) expect(await item(id)).toMatchObject({ state: "stopped" });
    expect(got).toEqual({});
  }, LONG);

  it("a closed tab before the press leaves the line; after it nobody can say", async () => {
    lever.one = { more: asks("cards[2][field0]", "What is your favourite tool?") };
    lever.two = { captcha: true };
    const [a, b] = [await ready("one"), await ready("two")];
    const nori = await board();
    await send(nori, a, b);
    await state(a, "needs_page");
    await state(b, "needs_captcha");
    await (await tab("one")).close();
    await (await tab("two")).close();
    await expect.poll(async () => (await item(a)).tab, { timeout: SLOW }).toBe(false);
    await state(b, "unsure");
    await look(nori);
    await nori.waitForTimeout(3000);
    expect(tabs()).toHaveLength(0);
    expect(got).toEqual({});
  }, LONG);

  it("paused before the press: filled, it waits, and goes out when sending is on again", async () => {
    ashby.one = { gate: true };
    const id = await ready("one", "ashby");
    const nori = await board();
    await send(nori, id);
    await state(id, "needs_captcha");
    await call("PUT", "/api/sending", { mode: "paused" });
    const page = await tab("one");
    await page.bringToFront();
    await page.frameLocator("iframe").locator("#ok").click();
    await note(page, /Sending is paused/);
    expect(await item(id)).toMatchObject({ state: "waiting", reason: "paused" });
    expect(got).toEqual({});
    await call("PUT", "/api/sending", { mode: "on" });
    await state(id, "sent");
    expect(got.one).toHaveLength(1);
  }, LONG);

  it("the person presses Submit themselves during the count: one application, and it is followed", async () => {
    lever.one = { more: asks("cards[2][field0]", "What is your favourite tool?") };
    const id = await ready("one");
    const nori = await board();
    await send(nori, id);
    await state(id, "needs_page");
    const page = await tab("one");
    await page.bringToFront();
    await page.fill('[name="cards[2][field0]"]', "A hammer.");
    await page.locator('[name="cards[2][field0]"]').press("Tab");
    await note(page, /Sending in/);
    await page.click("#btn-submit");
    await state(id, "sent");
    expect(got.one).toHaveLength(1);
  }, LONG);

  it("tabs that wait for the person do not hold up the others", async () => {
    const stuck = [1, 2, 3, 4, 5, 6].map((i) => `a${i}`);
    for (const name of stuck) lever[name] = { more: asks("cards[2][field0]", "What is your favourite tool?") };
    const ids: string[] = [];
    for (const name of [...stuck, "free"]) ids.push(await ready(name));
    const nori = await board();
    await send(nori, ...ids);
    await state(ids[6]!, "sent", 120_000);
    for (const id of ids.slice(0, 6)) await state(id, "needs_page");
    expect(Object.keys(got)).toEqual(["free"]);
  }, LONG);

  it("Nori cannot be reached at the moment of the press: nothing is pressed until it can", async () => {
    ashby.one = { gate: true };
    const id = await ready("one", "ashby");
    const nori = await board();
    await send(nori, id);
    await state(id, "needs_captcha");
    const page = await tab("one");
    await page.bringToFront();
    await page.frameLocator("iframe").locator("#ok").click();
    await note(page, /I filled/);
    apiDown = true;
    await note(page, /can't be reached/);
    expect(got).toEqual({});
    apiDown = false;
    await state(id, "sent");
    expect(got.one).toHaveLength(1);
  }, LONG);

  it("the person presses Submit while the server says yes to Nori: one application, not two", async () => {
    lever.one = { dead: true };
    let asked = () => {}, go = () => {};
    const asks = new Promise<void>((r) => { asked = r; }), answers = new Promise<void>((r) => { go = r; });
    hold = async (path) => { if (path.endsWith("/press")) { asked(); await answers; } };
    const id = await ready("one");
    const nori = await board();
    await send(nori, id);
    await asks;
    const page = await tab("one");
    await page.bringToFront();
    // Counted here: a real site may take seconds, and a second click would send again.
    await page.evaluate('window.presses = 0; document.querySelector("#btn-submit").addEventListener("click", e => { e.preventDefault(); e.stopImmediatePropagation(); window.presses++; })');
    await page.click("#btn-submit");
    go();
    await page.waitForTimeout(3000);
    expect(await page.evaluate("window.presses")).toBe(1);
  }, LONG);

  it("the answers could not be fetched: the board says so instead of filling for good", async () => {
    let down = true;
    hold = async (path) => { if (down && path.endsWith("/bundle")) throw new Error("down"); };
    const id = await ready("one");
    const nori = await board();
    await send(nori, id);
    await state(id, "needs_page", 90_000);
    expect((await item(id)).message).toMatch(/could not fetch your answers/);
    down = false;
    await (await tab("one")).reload();
    await state(id, "sent");
    expect(got.one).toHaveLength(1);
  }, LONG);

  it("Chrome closed midway: what was not pressed opens again, what was pressed does not", async () => {
    lever.one = { more: asks("cards[2][field0]", "What is your favourite tool?") };
    lever.two = { captcha: true };
    const [a, b] = [await ready("one"), await ready("two")];
    await send(await board(), a, b);
    await state(a, "needs_page");
    await state(b, "needs_captcha");
    await closeBrowser();
    shift = 200_000; // the computer's hold on them has run out
    try {
      expect(await item(b)).toMatchObject({ state: "unsure" });
      expect(await item(a)).toMatchObject({ state: "waiting", reason: "chrome_closed" });
      await launch();
      await look(await board());
      await (await tab("one")).fill('[name="cards[2][field0]"]', "A pencil.");
      await state(a, "sent");
      expect(await item(b)).toMatchObject({ state: "unsure" });
      expect([got.one!.length, got.two]).toEqual([1, undefined]);
    } finally { shift = 0; }
  }, LONG);

  it("tabs Chrome really hides and slows down are filled, asked for, and sent all the same", async () => {
    await closeBrowser();
    await launch({ hidden: true });
    lever.one = { more: asks("cards[2][field0]", "What is your favourite tool?") };
    greenhouse.three = { code: "2342" };
    ashby.two = { slow: 1500 };
    const [a, b, c] = [await ready("one"), await ready("two", "ashby"), await ready("three", "greenhouse")];
    const nori = await board();
    await send(nori, a, b, c);
    await state(b, "sent", 120_000);
    await state(a, "needs_page", 120_000);
    await state(c, "awaiting_code", 120_000);
    const [page, other] = [await tab("one"), await tab("three")];
    expect(await Promise.all([nori, page, other].map((p) => p.evaluate("document.visibilityState")))).toEqual(["visible", "hidden", "hidden"]);
    // Once a second is all a timer gets there. After five minutes it is once a minute, but for its first few turns: NORI_HIDDEN_MS=330000
    // waits for that.
    const long = Number(process.env.NORI_HIDDEN_MS ?? 0);
    await nori.waitForTimeout(long);
    expect(await page.evaluate("new Promise(r => { let n = 0; const t = setInterval(() => n++, 500); const c = new MessageChannel(), end = Date.now() + 20_000; c.port1.onmessage = () => Date.now() < end ? c.port2.postMessage(0) : (clearInterval(t), r(n)); c.port2.postMessage(0); })")).toBeLessThan(long ? 10 : 25);
    await page.fill('[name="cards[2][field0]"]', "A pencil.");
    await call("POST", `/api/applications/${c}/code`, { code: "2342" });
    await look(nori);
    await state(a, "sent", 120_000);
    await state(c, "sent", 120_000);
    expect([got.one!.length, got.two!.length, got.greenhouse!.length]).toEqual([1, 1, 2]);
  }, 900_000);
});
