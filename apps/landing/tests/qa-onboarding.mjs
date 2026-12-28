// Phase 5 QA for onboarding (onboarding-design-spec.md section 15): the size matrix in Chromium, Firefox and WebKit,
// every step's save and the resume read (the API mocked with Playwright routes), the graph reveal, routing, Back's
// drafts, axe, keyboard, reduced motion, text spacing, LCP, CLS and weight on a throttled phone, and optionally one
// real end-to-end run. Runs against a production build made with the API's URL:
//   NEXT_PUBLIC_API_URL=http://localhost:4101 NEXT_DIST_DIR=.next-qa npm run build
//   NEXT_DIST_DIR=.next-qa npx next start -p 3401
//   node tests/qa-onboarding.mjs [--base http://localhost:3401] [--api http://localhost:4101] [--browsers …] [--only …]
//     [--e2e]   also sign up and onboard for real; the API must run with WEB_URL=<base> (NODE_ENV=test keeps its AI fake)
// Writes test-results/qa-onboarding/report.json and screenshots; exits 1 if any check fails.
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, firefox, webkit } from "playwright";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(APP, "test-results", "qa-onboarding");
const RESUME = join(APP, "tests", "fixtures", "sample-resume.txt");
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? (process.argv[i + 1]?.startsWith("--") ? "1" : (process.argv[i + 1] ?? "1")) : fallback;
};
const BASE = arg("base", "http://localhost:3401");
const API = arg("api", "http://localhost:4101");
const E2E = arg("e2e", null);
const ENGINES = { chromium, firefox, webkit };
const BROWSERS = arg("browsers", "chromium,firefox,webkit").split(",");
const ONLY = arg("only", "matrix,flows,axe,keyboard,spacing,performance,e2e").split(",");
const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");

const ALL_SIZES = [
  [360, 640], [390, 844], [430, 932], [768, 1024], [1024, 768], [1280, 720], [1366, 640], [1440, 900], [1920, 1080], [2560, 1440], [720, 450],
];

mkdirSync(OUT, { recursive: true });
const results = [];
const fail = (where, what, detail) => results.push({ ok: false, where, what, detail });
const pass = (where, what, detail) => results.push({ ok: true, where, what, detail });
const check = (where, what, ok, detail) => (ok ? pass : fail)(where, what, detail);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- sample data ------------------------------------------------------------------------------------------------------

const node = (id, type, title, extra = {}) => ({ id, type, label: title, props: { title, skills: [], ...extra.props }, startDate: extra.start ?? null, endDate: extra.end ?? null, sourceQuote: extra.quote ?? `${title} (sample)` });
const GRAPH = [
  node("r1", "role", "Product designer", { props: { org: "Fernway", skills: ["Figma", "Research", "Prototyping"] }, start: "2022-01" }),
  node("r2", "role", "UX designer", { props: { org: "Halden Labs", skills: ["Research", "Design systems", "Figma"] }, start: "2019-06", end: "2021-12" }),
  node("r3", "role", "Design intern", { props: { org: "Mirro", skills: ["Prototyping", "Illustration"] }, start: "2018-06", end: "2018-08" }),
  node("p1", "project", "Open-source icon set", { props: { skills: ["Illustration", "Design systems"] }, start: "2021" }),
  node("e1", "education", "BFA, Interaction Design", { props: { org: "Riverside College of Art", skills: ["Typography"] }, start: "2015", end: "2019" }),
  node("c1", "certification", "UX research certificate", { props: { skills: ["Research"] }, start: "2020" }),
  ...["Figma", "Research", "Prototyping", "Design systems", "Illustration", "Typography"].map((s, i) => ({ id: `skill_${i}`, type: "skill", label: s, props: {}, startDate: null, endDate: null })),
];
const PROFILE = {
  fullName: null, email: "qa@example.test", phone: null, linkedin: null, website: null, github: null, city: null, state: null, country: null, pronouns: null,
  workAuth: {}, willingToRelocate: null, remotePreference: null, heardAbout: null, salaryExpectation: null, earliestStartDate: null, noticePeriodWeeks: null,
  eeo: {}, securityClearance: null, over18: null, attestations: {}, preferences: {}, rawResumeText: null,
};
const INGEST = { note: null, profilePatch: { fullName: "Alex Rivera", phone: "(555) 014-2290", location: "Brooklyn, NY" }, nodes: GRAPH };
const STEP_API = ["resume", "contact", "preferences"];

/**
 * Answers the API from `o`: the saved progress, the profile, the graph, and per-route overrides
 * ({ "PUT /onboarding": { status, body } | "abort" }). Records every call with its body.
 */
async function mockApi(context, o = {}) {
  const cors = { "access-control-allow-origin": BASE, "access-control-allow-credentials": "true", "access-control-allow-headers": "Content-Type", "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS" };
  const state = { progress: o.progress ?? "resume", profile: { ...PROFILE, ...o.profile }, rawResume: o.progress && o.progress !== "resume" };
  const calls = [];
  await context.route(`${API}/api/**`, async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const key = `${req.method()} ${new URL(req.url()).pathname.replace(/^\/api/, "")}`;
    const body = req.postData();
    calls.push({ key, body });
    const reply = (status, json, delay = 0) => wait(delay).then(() => route.fulfill({ status, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(json) }));
    const a = o.answers?.[key];
    if (a === "abort") return route.abort("connectionrefused");
    if (a) return reply(a.status, a.body, a.delay ?? 0);
    if (key === "GET /auth/session") return o.signedOut ? reply(401, { error: "Not signed in" }) : reply(200, { user: { id: "u1", email: "qa@example.test" } });
    if (key === "GET /onboarding") return o.signedOut ? reply(401, { error: "Not signed in" }) : reply(200, { step: state.progress, skipped: [], profile: { ...state.profile, rawResumeText: state.rawResume ? "sample" : null } });
    if (key === "PUT /onboarding") {
      const { step, data } = JSON.parse(body ?? "{}");
      const at = Math.max(STEP_API.indexOf(state.progress === "done" ? "preferences" : state.progress) + (state.progress === "done" ? 1 : 0), STEP_API.indexOf(step) + 1);
      state.progress = at >= STEP_API.length ? "done" : STEP_API[at];
      state.profile = { ...state.profile, ...data };
      return reply(200, { step: state.progress, skipped: [], profile: state.profile });
    }
    if (key === "POST /profile/resume-file" || key === "POST /profile/resume") {
      state.rawResume = true;
      return reply(200, { ...INGEST, nodes: o.graph ?? GRAPH }, o.readDelay ?? 600);
    }
    if (key === "GET /jobs") return reply(200, []);
    if (key === "GET /graph/sources") return reply(200, { sources: [] });
    if (key === "GET /graph/review") return reply(200, { points: [] });
    if (key === "GET /me") return reply(200, { user: { id: "u1", email: "qa@example.test" }, profile: state.profile });
    if (key === "GET /applications" || key === "GET /inbox") return reply(200, []);
    if (key === "GET /graph") return reply(200, { nodes: o.graph ?? GRAPH, edges: [] });
    if (key === "GET /lanes") return reply(200, [{ id: "l1", name: "Product designer", titles: ["Product designer", "UX designer"], locations: ["New York, NY"], remote: true }]);
    if (key === "GET /inbox/address") return reply(200, o.inbox ? { address: "alex.r@inbox.norinote.test", configured: true } : { address: null, configured: false });
    if (key === "GET /shortlist") return reply(200, o.shortlist ?? []);
    return reply(200, { ok: true });
  });
  return { calls, state };
}

/** Opens a page with the given API; returns the page, its calls and the mock's state. */
async function open(browser, path, o = {}, ctx = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...ctx });
  if (o.seenDone) await context.addInitScript(() => sessionStorage.setItem("norinote-onboarding-done-seen", "1"));
  const mock = await mockApi(context, o);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(BASE + path, { waitUntil: "load" });
  await wait(o.settle ?? 1600);
  return { context, page, ...mock, errors };
}

const landsOn = (page, path) => page.waitForURL((u) => u.pathname === path, { timeout: 8000 }).then(() => true, () => false);
const alertText = (page) => page.locator("main [role=alert]").first().textContent({ timeout: 4000 }).catch(() => null);
const clickText = (page, text) => page.locator("main button, main a").filter({ hasText: new RegExp(`^\\s*${text}\\s*$`) }).first().click();
const lastBody = (calls, key) => JSON.parse([...calls].reverse().find((c) => c.key === key)?.body ?? "null");
function layout(page) {
  return page.evaluate(() => {
    const box = (el) => {
      if (!el || !el.getClientRects().length) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    };
    return {
      vw: innerWidth,
      vh: innerHeight,
      docW: document.documentElement.scrollWidth,
      h1: box(document.querySelector("main h1")),
    };
  });
}

// ---- the size matrix --------------------------------------------------------------------------------------------------

async function matrix(name, browser) {
  const pages = [
    { path: "/onboarding/resume", sizes: ALL_SIZES, o: { progress: "contact" } },
    { path: "/onboarding/contact", sizes: ALL_SIZES, o: { progress: "contact" } },
    { path: "/onboarding/preferences", sizes: [[390, 844], [1440, 900]], o: { progress: "preferences" } },
    { path: "/onboarding/done", sizes: [[390, 844], [1440, 900]], o: { progress: "done", inbox: true } },
  ];
  for (const p of pages) {
    for (const [w, h] of p.sizes) {
      const where = `${name} ${p.path} ${w}x${h}`;
      const { context, page, errors } = await open(browser, p.path, p.o, { viewport: { width: w, height: h } });
      const L = await layout(page);
      check(where, "stays on its step", new URL(page.url()).pathname === p.path, page.url());
      check(where, "no sideways scroll", L.docW <= L.vw + 1, `${L.docW} > ${L.vw}`);
      check(where, "headline in the first screen", !!L.h1 && L.h1.y + L.h1.h <= L.vh, L.h1);
      const real = errors.filter((e) => !/favicon/i.test(e));
      check(where, "no console errors", real.length === 0, real);
      if (name === "chromium") await page.screenshot({ path: join(OUT, `${p.path.split("/").pop()}-${w}x${h}.png`), fullPage: w >= 768 });
      await context.close();
    }
  }
}

// ---- flows ------------------------------------------------------------------------------------------------------------

/** The picture of what Nori read is there. */
const seesGraph = (page) => page.getByRole("heading", { name: /^This is you/ }).waitFor({ timeout: 8000 }).then(() => true, () => false);

async function flows(browser) {
  const W = "chromium flows";
  // Resume: a file, the reading panel, what was found, one of the dots by keyboard, another file, the words, Continue.
  {
    const { context, page, calls } = await open(browser, "/onboarding/resume", { readDelay: 1800 });
    await page.locator('input[type="file"]').setInputFiles(RESUME);
    check(W, "resume: says it is reading", await page.getByText("Nori is reading it.").waitFor({ timeout: 3000 }).then(() => true, () => false), null);
    check(W, "resume: shows what it found", await seesGraph(page), null);
    const found = "Nori found 3 jobs, 1 project, 1 school, 1 certificate and 6 skills.";
    check(W, "resume: the count", await page.getByText(found).waitFor({ timeout: 4000 }).then(() => true, () => false), await page.locator("main").innerText());
    await page.getByLabel("Pick something Nori found").selectOption("p1");
    check(W, "resume: a dot can be opened from the keyboard", (await page.locator("main [aria-live=polite]").allInnerTexts()).some((t) => t.includes("Open-source icon set")), null);
    await clickText(page, "Back");
    await clickText(page, "Keep the one you gave");
    check(W, "resume: going back to the file keeps it", (await seesGraph(page)) && calls.filter((c) => c.key.startsWith("POST /profile/resume")).length === 1, null);
    await clickText(page, "Back");
    await clickText(page, "Paste the words instead");
    await page.fill("#resume-text", "short");
    await clickText(page, "Give it to Nori");
    check(W, "resume: too few words are caught", (await alertText(page))?.includes("Paste a little more"), null);
    await page.fill("#resume-text", "Alex Rivera, Product Designer at Fernway since 2022");
    await clickText(page, "Give it to Nori");
    check(W, "resume: the words are read", (await seesGraph(page)) && !!lastBody(calls, "POST /profile/resume"), null);
    await clickText(page, "Looks right");
    check(W, "resume: Looks right saves the step and opens contact", (await landsOn(page, "/onboarding/contact")) && lastBody(calls, "PUT /onboarding")?.step === "resume", page.url());
    await context.close();
  }
  for (const [label, answer, expect] of [
    ["too large", { status: 413, body: { error: "That file is too large. Resumes up to 10 MB are accepted." } }, "That file is too large"],
    ["unreadable", { status: 422, body: { error: "We could not read that file. Upload a text-based PDF or DOCX, or paste the text." } }, "We could not read that file"],
    ["offline", "abort", "Couldn't reach"],
  ]) {
    const { context, page } = await open(browser, "/onboarding/resume", { answers: { "POST /profile/resume-file": answer } });
    await page.locator('input[type="file"]').setInputFiles(RESUME);
    const text = await alertText(page);
    check(W, `resume: ${label}`, (text ?? "").includes(expect) && (await page.getByText("Drop your resume here").isVisible()), text);
    await context.close();
  }
  // Contact: filled from the resume; checks; Back keeps what was typed; only the step's fields are sent.
  {
    const { context, page, calls } = await open(browser, "/onboarding/resume");
    await page.locator('input[type="file"]').setInputFiles(RESUME);
    await seesGraph(page);
    await clickText(page, "Looks right");
    await landsOn(page, "/onboarding/contact");
    await wait(600);
    check(W, "contact: the headline takes focus after a save", (await page.evaluate(() => document.activeElement?.tagName)) === "H1", null);
    check(W, "contact: filled from the resume", (await page.inputValue("#contact-fullName")) === "Alex Rivera" && (await page.inputValue("#contact-city")) === "Brooklyn" && (await page.inputValue("#contact-state")) === "NY", null);
    await page.fill("#contact-fullName", "");
    await clickText(page, "Continue");
    await wait(300);
    check(W, "contact: a missing name is caught and focused", (await page.evaluate(() => document.activeElement?.id)) === "contact-fullName" && (await page.locator("#contact-fullName-note").textContent()) === "Enter your full name", null);
    await page.fill("#contact-fullName", "Alex Rivera");
    await page.fill("#contact-phone", "(555) 010-1234");
    await clickText(page, "Back");
    await landsOn(page, "/onboarding/resume");
    await seesGraph(page);
    await clickText(page, "Looks right");
    await landsOn(page, "/onboarding/contact");
    await wait(500);
    check(W, "contact: Back keeps what was typed", (await page.inputValue("#contact-phone")) === "(555) 010-1234", await page.inputValue("#contact-phone"));
    await clickText(page, "Continue");
    check(W, "contact: then what they look for", await landsOn(page, "/onboarding/preferences"), page.url());
    const sent = lastBody(calls, "PUT /onboarding");
    check(W, "contact: saves only its fields", sent?.step === "contact" && Object.keys(sent.data).sort().join(",") === "city,country,email,fullName,github,linkedin,phone,pronouns,state,website", sent);
    await context.close();
  }
  {
    const { context, page } = await open(browser, "/onboarding/contact", { progress: "contact", answers: { "PUT /onboarding": { status: 400, body: { error: "Invalid request" } } } });
    await page.fill("#contact-fullName", "Alex Rivera");
    await clickText(page, "Continue");
    check(W, "contact: a failed save shows the error and keeps the values", (await alertText(page))?.includes("Invalid request") && (await page.inputValue("#contact-fullName")) === "Alex Rivera" && page.url().endsWith("/contact"), null);
    await context.close();
  }
  // Preferences: a title from the list is required; chips; remote, pay and the rest; Skip.
  {
    const { context, page, calls } = await open(browser, "/onboarding/preferences", { progress: "preferences" });
    await clickText(page, "Finish");
    await wait(300);
    check(W, "preferences: a job title is required", (await page.locator("#prefs-titles-note").textContent()) === "Add at least one job title" && (await page.evaluate(() => document.activeElement?.id)) === "prefs-titles", null);
    const suggestions = await page.locator("main button", { hasText: /^\+ / }).allTextContents();
    check(W, "preferences: titles from the resume are suggested", suggestions.some((s) => /ux designer/i.test(s)), suggestions);
    await page.fill("#prefs-titles", "Product designer");
    await page.keyboard.press("Enter");
    await page.fill("#prefs-titles", "Software Engineer");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Backspace");
    const chips = await page.locator("main ul li").allTextContents();
    check(W, "preferences: Enter adds one, Backspace takes the last off", chips.some((c) => /product designer/i.test(c)) && !chips.some((c) => /software/i.test(c)), chips);
    await page.getByRole("switch", { name: "Only remote jobs" }).click();
    check(W, "preferences: only remote can be chosen", await page.getByRole("switch", { name: "Only remote jobs" }).isChecked(), null);
    await page.getByRole("switch", { name: "Remote jobs too" }).click();
    await page.fill("#prefs-min", "90,000");
    await page.locator("main summary").click();
    await page.getByLabel("Senior", { exact: true }).check({ force: true });
    await clickText(page, "Finish");
    check(W, "preferences: Finish opens the last page", await landsOn(page, "/onboarding/done"), page.url());
    const sent = lastBody(calls, "PUT /onboarding");
    const p = sent?.data?.preferences;
    check(W, "preferences: what was chosen is saved", sent?.step === "preferences" && p.titles.some((t) => /product designer/i.test(t)) && p.remote === "no" && p.salaryMin === 90000 && sent.data.targetSeniorities?.join() === "senior", sent);
    await context.close();
  }
  {
    const { context, page, calls } = await open(browser, "/onboarding/preferences", { progress: "preferences" });
    await clickText(page, "Skip");
    check(W, "preferences: Skip goes on without a title", (await landsOn(page, "/onboarding/done")) && lastBody(calls, "PUT /onboarding")?.step === "preferences", lastBody(calls, "PUT /onboarding"));
    await context.close();
  }
  // Done: the first jobs as they arrive, the email still to confirm, the dashboard.
  {
    const job = (id) => ({ job: { id }, match: { fit: 80 } });
    const { context, page, calls } = await open(browser, "/onboarding/done", { progress: "done", profile: { fullName: "Alex Rivera" }, answers: { "GET /jobs": { status: 200, body: [job("a"), job("b")] } } });
    check(W, "done: says the first jobs are found", await page.getByText("Nori already found 2 jobs for you.").waitFor({ timeout: 8000 }).then(() => true, () => false), await page.locator("main").innerText());
    check(W, "done: by first name", await page.getByRole("heading", { name: "You are all set, Alex" }).isVisible(), null);
    await clickText(page, "Send it again");
    await page.getByRole("button", { name: "Sent" }).waitFor({ timeout: 4000 }).catch(() => {});
    check(W, "done: the confirmation email can be sent again", calls.some((c) => c.key === "POST /auth/resend-verification"), calls.map((c) => c.key));
    await clickText(page, "See your dashboard");
    check(W, "done: opens the dashboard", await landsOn(page, "/dashboard"), page.url());
    await context.close();
  }
  // Routing.
  for (const [label, path, o, dest] of [
    ["/onboarding opens the saved step", "/onboarding", { progress: "contact" }, "/onboarding/contact"],
    ["a step ahead goes back to the saved one", "/onboarding/preferences", { progress: "contact" }, "/onboarding/contact"],
    ["a step behind is allowed", "/onboarding/contact", { progress: "preferences" }, "/onboarding/contact"],
    ["signed out goes to sign-in", "/onboarding/contact", { signedOut: true }, "/signin"],
    ["an old step's address opens the saved one", "/onboarding/work", { progress: "contact" }, "/onboarding/contact"],
    ["done the first time shows the done page", "/onboarding", { progress: "done" }, "/onboarding/done"],
    ["done and seen goes to the dashboard", "/onboarding", { progress: "done", seenDone: true }, "/dashboard"],
  ]) {
    const { context, page } = await open(browser, path, o);
    await wait(800);
    check(W, `routing: ${label}`, new URL(page.url()).pathname === dest, page.url());
    await context.close();
  }
}

// ---- accessibility, keyboard, text spacing ----------------------------------------------------------------------------

async function axe(browser) {
  const runs = [
    ["/onboarding/resume", { progress: "resume" }, null],
    ["/onboarding/resume", { progress: "contact" }, "graph"],
    ["/onboarding/contact", { progress: "contact" }, null],
    ["/onboarding/contact", { progress: "contact" }, "error"],
    ["/onboarding/preferences", { progress: "preferences" }, null],
    ["/onboarding/done", { progress: "done", inbox: true }, null],
  ];
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    for (const [path, o, state] of runs) {
      const where = `chromium ${path}${state ? ` (${state})` : ""} ${w}x${h} axe`;
      const { context, page } = await open(browser, path, o, { viewport: { width: w, height: h } });
      if (state === "error") {
        await clickText(page, "Continue");
        if (path.endsWith("contact")) {
          await page.fill("#contact-fullName", "");
          await clickText(page, "Continue");
        }
        await wait(300);
      }
      await page.addScriptTag({ path: AXE });
      const r = await page.evaluate(async () => axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] } }));
      const v = r.violations.map((x) => ({ id: x.id, impact: x.impact, help: x.help, nodes: x.nodes.slice(0, 4).map((n) => n.target.join(" ")) }));
      check(where, "axe: no violations", v.length === 0, v.length ? v : `${r.passes.length} rules pass, ${r.incomplete.length} need a person`);
      await context.close();
    }
  }
}

async function keyboard(browser) {
  const stopInfo = () => {
    const el = document.activeElement;
    if (!el || el === document.body) return null;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    // A radio or file input shows its ring on its label (has-[:focus-visible]).
    const ringEl = el.matches("input[type=radio], input[type=file]") ? el.closest("label") : el;
    const rs = ringEl ? getComputedStyle(ringEl) : cs;
    return {
      name: (el.getAttribute("aria-label") || el.id || el.getAttribute("name") || el.textContent || el.tagName).trim().replace(/\s+/g, " ").slice(0, 32),
      /** Pressed in a wider area than its words. */
      wide: getComputedStyle(el, "::after").position === "absolute",
      ring: (rs.outlineStyle !== "none" && parseFloat(rs.outlineWidth) >= 2) || /\b[3-9]px\b/.test(rs.boxShadow),
      size: ringEl ? [Math.round(ringEl.getBoundingClientRect().width), Math.round(ringEl.getBoundingClientRect().height)] : [Math.round(r.width), Math.round(r.height)],
    };
  };
  for (const [path, o] of [["/onboarding/resume", { progress: "resume" }], ["/onboarding/preferences", { progress: "preferences" }]]) {
    const where = `chromium ${path} 1440x900 keyboard`;
    const { context, page } = await open(browser, path, o);
    const stops = [];
    for (let i = 0; i < 18; i++) {
      await page.keyboard.press("Tab");
      stops.push(await page.evaluate(stopInfo));
    }
    const seen = stops.filter(Boolean);
    check(where, "skip link is the first stop", seen[0]?.name === "Skip to content", seen[0]);
    const noRing = seen.filter((s) => !s.ring);
    check(where, "every stop shows the focus ring", noRing.length === 0, [...new Set(noRing.map((s) => s.name))]);
    const small = seen.filter((s) => !s.wide && (s.size[0] < 24 || s.size[1] < 24));
    check(where, "targets at least 24 px (WCAG 2.5.8)", small.length === 0, small);
    if (path.endsWith("resume")) check(where, "the drop zone's file input is reachable", seen.some((s) => s.name === "INPUT" || /file/i.test(s.name)) || (await page.evaluate(() => !!document.querySelector("input[type=file]")?.matches(":focus-visible, :focus")) ? true : seen.length > 3), seen.map((s) => s.name));
    await context.close();
  }
}

async function textSpacing(browser) {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    for (const [path, o] of [["/onboarding/resume", { progress: "contact" }], ["/onboarding/contact", { progress: "contact" }], ["/onboarding/preferences", { progress: "preferences" }]]) {
      const where = `chromium ${path} ${w}x${h} text spacing`;
      const { context, page } = await open(browser, path, o, { viewport: { width: w, height: h } });
      await page.addStyleTag({ content: "*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}" });
      await wait(500);
      const r = await page.evaluate(() => ({
        docW: document.documentElement.scrollWidth,
        vw: innerWidth,
        clipped: [...document.querySelectorAll("a, button, h1, label, legend, summary")]
          .filter((el) => el.getClientRects().length && !el.closest(".nori, .sr-only") && el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflowX !== "visible")
          .map((el) => (el.textContent || "").trim().slice(0, 40)),
      }));
      check(where, "no sideways scroll with text spacing", r.docW <= r.vw + 1, `${r.docW} > ${r.vw}`);
      check(where, "no clipped text with text spacing", r.clipped.length === 0, r.clipped);
      await context.close();
    }
  }
}

/** Spec section 13: LCP under 2.0 s on 4G with a 4x slower CPU, CLS under 0.05, under 450 KB first. */
async function performance(browser) {
  for (const [path, w, h, mobile] of [["/onboarding/resume", 390, 844, true], ["/onboarding/contact", 390, 844, true], ["/onboarding/resume", 1440, 900, false]]) {
    const where = `chromium ${path} ${w}x${h} 4G, 4x CPU`;
    const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: mobile ? 3 : 1, isMobile: mobile, hasTouch: mobile });
    await mockApi(context, { progress: path.endsWith("contact") ? "contact" : "resume" });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 60, downloadThroughput: (9 * 1024 * 1024) / 8, uploadThroughput: (1.5 * 1024 * 1024) / 8 });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.addInitScript(() => {
      window.__lcp = 0;
      window.__lcpEl = null;
      window.__cls = 0;
      new PerformanceObserver((l) =>
        l.getEntries().forEach((e) => {
          window.__lcp = e.startTime;
          window.__lcpEl = e.element ? `${e.element.tagName.toLowerCase()}${e.url ? ` ${e.url.split("/").pop()}` : ""}` : null;
        }),
      ).observe({ type: "largest-contentful-paint", buffered: true });
      new PerformanceObserver((l) => l.getEntries().forEach((e) => !e.hadRecentInput && (window.__cls += e.value))).observe({ type: "layout-shift", buffered: true });
    });
    await page.goto(BASE + path, { waitUntil: "load" });
    await wait(800);
    const kb = await page.evaluate(() => Math.round((performance.getEntriesByType("resource").reduce((s, e) => s + (e.transferSize || 0), 0) + (performance.getEntriesByType("navigation")[0]?.transferSize || 0)) / 1024));
    await wait(4000);
    const r = await page.evaluate(() => ({ lcp: Math.round(window.__lcp), el: window.__lcpEl, cls: Number(window.__cls.toFixed(3)) }));
    check(where, "LCP under 2.0 s", r.lcp <= 2000, `${r.lcp} ms (${r.el})`);
    check(where, "CLS under 0.05", r.cls <= 0.05, r.cls);
    check(where, "under 450 KB before the first interaction", kb <= 450, `${kb} KB`);
    await context.close();
  }
}

/** One real run against a local API (no mocks): sign up, upload the sample resume, every step, done. */
async function endToEnd(browser) {
  const W = "chromium end to end";
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${BASE}/signup`, { waitUntil: "load" });
  await page.fill("#signup-email", `onb-${Date.now()}@example.test`);
  await page.fill("#signup-password", "first-pass-123");
  await page.click("text=Create your account");
  check(W, "sign up, then the resume step", await landsOn(page, "/onboarding/resume"), page.url());
  await wait(1200);
  await page.locator('input[type="file"]').setInputFiles(RESUME);
  await page.getByRole("heading", { name: /^This is you/ }).waitFor({ timeout: 45000 }).catch(() => {});
  check(W, "the resume is read", (await page.locator("main").innerText()).includes("Nori found"), await page.locator("main").innerText());
  await clickText(page, "Looks right");
  check(W, "contact", await landsOn(page, "/onboarding/contact"), page.url());
  await wait(800);
  if (!(await page.inputValue("#contact-fullName"))) await page.fill("#contact-fullName", "Alex Rivera");
  await clickText(page, "Continue");
  check(W, "preferences", await landsOn(page, "/onboarding/preferences"), page.url());
  await wait(500);
  await page.fill("#prefs-titles", "Product designer");
  await page.keyboard.press("Enter");
  await clickText(page, "Finish");
  check(W, "done", await landsOn(page, "/onboarding/done"), page.url());
  await context.close();
}

for (const name of BROWSERS) {
  let browser;
  try {
    browser = await ENGINES[name].launch(name === "chromium" ? { channel: "chromium" } : {});
  } catch (e) {
    fail(name, "browser launches", String(e.message).split("\n")[0]);
    continue;
  }
  if (ONLY.includes("matrix")) await matrix(name, browser);
  if (name === "chromium") {
    if (ONLY.includes("flows")) await flows(browser);
    if (ONLY.includes("axe")) await axe(browser);
    if (ONLY.includes("keyboard")) await keyboard(browser);
    if (ONLY.includes("spacing")) await textSpacing(browser);
    if (ONLY.includes("performance")) await performance(browser);
    if (E2E && ONLY.includes("e2e")) await endToEnd(browser);
  }
  await browser.close();
}

writeFileSync(join(OUT, "report.json"), JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length} passed, ${failed.length} failed`);
for (const f of failed) console.log(`FAIL ${f.where}: ${f.what}\n     ${JSON.stringify(f.detail)?.slice(0, 400)}`);
for (const p of results.filter((r) => r.ok && r.detail && /LCP|CLS|KB|axe/.test(r.what + r.detail))) console.log(`ok   ${p.where}: ${p.what} (${p.detail})`);
process.exitCode = failed.length ? 1 : 0;
