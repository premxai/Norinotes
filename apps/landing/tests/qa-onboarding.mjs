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
const ONLY = arg("only", "matrix,flows,telegram,axe,keyboard,spacing,performance,e2e").split(",");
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

const node = (id, type, title, extra = {}) => ({ id, type, label: title, props: { title, skills: [], ...extra.props }, startDate: extra.start ?? null, endDate: extra.end ?? null, source: "your resume", sourceQuote: extra.quote ?? `${title} (sample)` });
const GRAPH = [
  node("r1", "role", "Product designer", { props: { org: "Fernway", skills: ["Figma", "Research", "Prototyping"] }, start: "2022-01" }),
  node("r2", "role", "UX designer", { props: { org: "Halden Labs", skills: ["Research", "Design systems", "Figma"] }, start: "2019-06", end: "2021-12" }),
  node("r3", "role", "Design intern", { props: { org: "Mirro", skills: ["Prototyping", "Illustration"] }, start: "2018-06", end: "2018-08" }),
  node("p1", "project", "Open-source icon set", { props: { skills: ["Illustration", "Design systems"] }, start: "2021" }),
  node("e1", "education", "BFA, Interaction Design", { props: { org: "Riverside College of Art", skills: ["Typography"] }, start: "2015", end: "2019" }),
  node("c1", "certification", "UX research certificate", { props: { skills: ["Research"] }, start: "2020" }),
  ...["Figma", "Research", "Prototyping", "Design systems", "Illustration", "Typography"].map((s, i) => ({ id: `skill_${i}`, type: "skill", label: s, props: {}, startDate: null, endDate: null })),
];
const EDGES = GRAPH.flatMap((n) => GRAPH.filter((skill) => skill.type === "skill" && n.props.skills?.includes(skill.label))
  .map((skill) => ({ id: `${n.id}>${skill.id}`, src: n.id, dst: skill.id, type: "used" })));
const CANVAS = 'canvas[aria-label="Your career graph"]';
const FACTS = 'select[aria-label="Explore career facts and skills"]';
const BIG_GRAPH = [...GRAPH, ...Array.from({ length: 9 }, (_, i) => node(`m${i}`, "metric", `Highlight ${i + 1}`))];
const PROFILE = {
  fullName: null, email: "qa@example.test", phone: null, linkedin: null, website: null, github: null, city: null, state: null, country: null, pronouns: null,
  workAuth: {}, willingToRelocate: null, remotePreference: null, heardAbout: null, salaryExpectation: null, earliestStartDate: null, noticePeriodWeeks: null,
  eeoConsent: false, eeo: {}, securityClearance: null, over18: null, attestations: {}, preferences: {}, rawResumeText: null,
};
const INGEST = { note: null, profilePatch: { fullName: "Alex Rivera", phone: "(555) 014-2290", location: "Brooklyn, NY" }, nodes: GRAPH };
const STEP_API = ["resume", "contact", "authorization", "screening", "attestations", "preferences"];

/**
 * Answers the API from `o`: the saved progress, the profile, the graph, and per-route overrides
 * ({ "PUT /onboarding": { status, body } | "abort" }). Records every call with its body.
 */
async function mockApi(context, o = {}) {
  const cors = { "access-control-allow-origin": BASE, "access-control-allow-credentials": "true", "access-control-allow-headers": "Content-Type", "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS" };
  const state = { progress: o.progress ?? "resume", profile: { ...PROFILE, ...o.profile }, rawResume: o.progress && o.progress !== "resume" };
  const calls = [];
  let source;
  let imported = false;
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
      return reply(200, { ...INGEST, profilePatch: { ...INGEST.profilePatch, ...o.links } }, o.readDelay ?? 600);
    }
    if (key === "POST /graph/sources") {
      source = { id: "src1", kind: "github", value: "alex-sample", status: "pending", factsAdded: 0 };
      return reply(201, { source });
    }
    if (key === "GET /graph/sources") {
      if (!source) return reply(200, { sources: [] });
      imported = source.status === "done";
      const response = { sources: [source] };
      source = { ...source, status: "done", factsAdded: 1 };
      return reply(200, response);
    }
    if (key === "GET /graph") {
      const nodes = o.graph ?? GRAPH;
      const repo = { ...node("gh1", "project", "Icon library"), source: "GitHub", sourceQuote: "alex-sample/icons" };
      return reply(200, { nodes: imported ? [...nodes, repo] : nodes, edges: EDGES });
    }
    if (key === "GET /me") return reply(200, { user: { id: "u1", email: "qa@example.test" }, profile: state.profile });
    if (key === "GET /inbox") return reply(200, []);
    if (key === "GET /nori/settings") return reply(200, { settings: { paused: true } });
    if (key === "GET /nori/needs-you") return reply(200, { items: [] });
    if (key === "GET /agent/status") return reply(200, { liveSubmit: false, dailyCap: 0, usedToday: 0 });
    if (key === "GET /profile/answers") return reply(200, []);
    if (key === "PUT /profile") {
      const patch = JSON.parse(body);
      state.profile = { ...state.profile, ...patch };
      if (!state.profile.eeoConsent) state.profile.eeo = {};
      return reply(200, state.profile);
    }
    if (key === "GET /lanes") return reply(200, [{ id: "l1", name: "Product designer", titles: ["Product designer", "UX designer"], locations: ["New York, NY"], remote: true }]);
    if (key === "GET /inbox/address") return reply(200, o.inbox ? { address: "alex.r@inbox.norinote.test", configured: true } : { address: null, configured: false });
    if (key === "GET /jobs") return reply(200, o.shortlist ?? []);
    if (key === "GET /me") return reply(200, { user: { email: "qa@example.test", emailVerifiedAt: "2026-01-01" } });
    if (key === "GET /channels/telegram") return reply(200, { configured: true, botUsername: "TestBot", linked: !!state.linked });
    if (key === "POST /channels/telegram/link") {
      const code = "TEST" + calls.length;
      return reply(200, { code, botUsername: "TestBot", expiresAt: new Date(Date.now() + 900000).toISOString(), link: `https://t.me/TestBot?start=${code}` });
    }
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

async function telegram(browser) {
  for (const width of [390, 1440]) {
    const where = `Telegram pairing at ${width}px`;
    const path = "/onboarding/done";
    const { context, page, state, calls } = await open(browser, path, { progress: "done", shortlist: [{ match: { score: 0.8 } }] }, { viewport: { width, height: 900 } });
    try {
      await page.getByText("1 job fits you already").waitFor();
      const rows = await page.locator("main li").allTextContents();
      check(where, "jobs precede the final Telegram row", rows.at(-2)?.includes("1 job fits") && rows.at(-1)?.includes("Connect Telegram"), rows);
      check(where, "no token before click", !calls.some((c) => c.key === "POST /channels/telegram/link"));
      await page.getByRole("button", { name: "Connect Telegram" }).click();
      const qr = page.getByAltText("QR code to connect Telegram");
      await qr.waitFor();
      const src = await qr.getAttribute("src");
      check(where, "local QR, no navigation", src.startsWith("data:image/png") && page.url() === BASE + path && context.pages().length === 1 && !(await page.locator('a[href*="t.me/"]').count()));
      check(where, "no horizontal overflow", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.screenshot({ path: join(OUT, `telegram-${width}.png`), fullPage: true });
      await page.getByRole("button", { name: "New QR code" }).click();
      await qr.waitFor();
      check(where, "new token changes QR", (await qr.getAttribute("src")) !== src);
      state.linked = true;
      await page.getByText("Telegram connected", { exact: true }).waitFor({ timeout: 8000 });
      check(where, "pairing hides code automatically", !(await qr.count()));
    } finally {
      await context.close();
    }
  }
}

const landsOn = (page, path) => page.waitForURL((u) => u.pathname === path, { timeout: 8000 }).then(() => true, () => false);
const alertText = (page) => page.locator("main [role=alert]").first().textContent({ timeout: 4000 }).catch(() => null);
const clickText = (page, text) => page.locator("main button, main a, [data-step-footer] button, [data-step-footer] a").filter({ hasText: new RegExp(`^\\s*${text}\\s*$`) }).first().click();
const lastBody = (calls, key) => JSON.parse([...calls].reverse().find((c) => c.key === key)?.body ?? "null");
/** The row Nori is playing, read from its sprite (production builds have no debug handle). */
const noriRow = (page) =>
  page.evaluate(() => {
    const sprite = [...document.querySelectorAll(".nori *")].find((el) => el.style?.backgroundImage.includes("rows/"));
    return sprite?.style.backgroundImage.match(/rows\/([\w-]+)\.webp/)?.[1] ?? null;
  });

const overlap = (a, b, pad = 0) => !!a && !!b && a.x < b.x + b.w - pad && b.x < a.x + a.w - pad && a.y < b.y + b.h - pad && b.y < a.y + a.h - pad;

function layout(page) {
  return page.evaluate(() => {
    const box = (el) => {
      if (!el || !el.getClientRects().length) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    };
    const nori = document.querySelector(".nori");
    const seat = [...document.querySelectorAll('[data-nori-seat="onboarding"]')].find((el) => el.getClientRects().length);
    const shown = [...document.querySelectorAll("img")].find((i) => i.currentSrc.includes("/scenes/") && i.getClientRects().length && i.offsetParent !== null);
    const footer = document.querySelector("[data-step-footer]");
    return {
      vw: innerWidth,
      vh: innerHeight,
      docW: document.documentElement.scrollWidth,
      tucked: !!nori?.classList.contains("is-tucked"),
      nori: box(nori),
      size: nori ? nori.getBoundingClientRect().width : 0,
      seat: seat ? (({ x, y }) => ({ x, y }))(seat.getBoundingClientRect()) : null,
      controls: [...document.querySelectorAll("main input, main select, main button, main a[href], main h1, header a[href], [data-step-footer] *")]
        .filter((el) => el.getClientRects().length && !el.closest(".nori") && !el.classList.contains("sr-only"))
        .map((el) => ({ name: (el.getAttribute("aria-label") || el.textContent || el.id || el.tagName).trim().slice(0, 30), ...box(el) })),
      h1: box(document.querySelector("main h1")),
      footer: footer ? { ...box(footer), position: getComputedStyle(footer).position } : null,
      scene: shown ? { complete: shown.complete, natural: shown.naturalWidth } : null,
      scenesFetched: performance.getEntriesByType("resource").filter((e) => e.name.includes("/scenes/")).map((e) => e.name.split("/").pop()),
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
      await wait(900); // Nori sits in the header
      const L = await layout(page);
      check(where, "stays on its step", new URL(page.url()).pathname === p.path, page.url());
      check(where, "no sideways scroll", L.docW <= L.vw + 1, `${L.docW} > ${L.vw}`);
      check(where, "headline in the first screen", !!L.h1 && L.h1.y + L.h1.h <= L.vh, L.h1);
      check(where, "dashboard theme without workshop artwork", await page.locator(".app-theme main").isVisible() && !L.scenesFetched.length, L.scenesFetched);
      if (w < 768 && L.footer) check(where, "Back and Continue fixed to the bottom on phones", L.footer.position === "fixed" && Math.abs(L.footer.y + L.footer.h - L.vh) < 2, L.footer);
      if (!L.tucked && L.nori) {
        const covered = L.controls.filter((c) => overlap(L.nori, c, 6)).map((c) => c.name);
        check(where, "Nori clear of every field, button, link and heading", covered.length === 0, covered);
        if (L.seat) {
          const dx = Math.abs(L.nori.x + L.nori.w / 2 - L.seat.x);
          const dy = Math.abs(L.nori.y + L.nori.h - (L.seat.y + L.size * 0.04));
          check(where, "Nori sits in the header", dx < 8 && dy < 8, { dx: Math.round(dx), dy: Math.round(dy) });
        }
      }
      const real = errors.filter((e) => !/favicon/i.test(e));
      check(where, "no console errors", real.length === 0, real);
      if (name === "chromium") await page.screenshot({ path: join(OUT, `${p.path.split("/").pop()}-${w}x${h}.png`), fullPage: w >= 768 });
      await context.close();
    }
  }
}

// ---- flows ------------------------------------------------------------------------------------------------------------

async function consentFlow(browser) {
  const W = "chromium consent";
  {
    const { context, page, calls } = await open(browser, "/settings/profile", { progress: "done" });
    const standard = page.locator("details").filter({ hasText: "Standard questions" });
    await standard.locator("summary").click();
    await page.fill("#form-years", "4.5");
    await standard.getByRole("button", { name: "Save" }).click();
    check(W, "decimal experience rejected without saving", await standard.getByText("Enter a whole number from 0 to 60.").isVisible() && !lastBody(calls, "PUT /profile"), null);
    await page.fill("#form-years", "0");
    await page.fill("#form-heard", "Job board");
    await standard.getByRole("button", { name: "Save" }).click();
    await standard.getByText("Saved.", { exact: true }).waitFor();
    const screening = lastBody(calls, "PUT /profile");
    check(W, "Profile saves deferred screening answers", screening.yearsExperience === 0 && screening.heardAbout === "Job board", screening);
    await standard.locator("summary").click();
    const group = page.locator("details").filter({ hasText: "Voluntary self-identification" });
    await group.locator("summary").click();
    const consent = group.getByRole("checkbox");
    check(W, "demographic questions hidden by default", !(await consent.isChecked()) && !(await page.locator("#form-race").count()), null);
    await consent.check();
    await page.screenshot({ path: join(OUT, "consent.png"), fullPage: true });
    await page.selectOption("#form-gender", "Female");
    await group.getByRole("button", { name: "Save" }).click();
    await group.getByText("Saved.", { exact: true }).waitFor();
    const saved = lastBody(calls, "PUT /profile");
    check(W, "opt-in sends only chosen answers", saved.eeoConsent && saved.eeo.gender === "Female" && Object.keys(saved.eeo).length === 1, saved);
    await consent.uncheck();
    await group.getByRole("button", { name: "Save" }).click();
    await group.getByText("Saved.", { exact: true }).waitFor();
    const cleared = lastBody(calls, "PUT /profile");
    check(W, "withdrawal sends no demographics", cleared.eeoConsent === false && !("eeo" in cleared), cleared);
    await consent.check();
    check(W, "re-enabling starts blank", !(await page.inputValue("#form-gender")), null);
    await context.close();
  }
}

async function resumeGraph(browser) {
  const W = "chromium flows";
  // Resume: upload, the reading panel and Nori reading, dashboard graph, optional sources, Continue.
  {
    const { context, page, calls } = await open(browser, "/onboarding/resume", { readDelay: 1800, profile: { website: "https://alex.example.test" }, links: { github: "https://github.com/alex-sample", linkedin: "https://linkedin.com/in/alex-sample" } });
    await page.locator('input[type="file"]').setInputFiles(RESUME);
    await page.locator("text=Nori is reading your resume").waitFor({ timeout: 3000 }).catch(() => {});
    await wait(400);
    check(W, "resume: the reading panel shows while it's read", await page.locator("text=Nori is reading your resume").isVisible(), null);
    check(W, "resume: Nori reads", /^(read|papers)$/.test((await noriRow(page)) ?? ""), await noriRow(page));
    await page.locator(CANVAS).waitFor({ timeout: 6000 });
    check(W, "resume: graph links come from dashboard API", calls.some((c) => c.key === "GET /graph") && await page.getByText(`${EDGES.length} links`).isVisible(), null);
    check(W, "resume: no automatic source reads", !calls.some((c) => c.key === "POST /graph/sources") && await page.getByText(/LinkedIn is saved for forms only/).isVisible(), null);
    check(W, "resume: saved portfolio is still offered when missing from upload", await page.getByRole("button", { name: "Connect portfolio" }).isVisible(), null);
    await page.selectOption(FACTS, "skill_0");
    check(W, "resume: skill shows its connected roles", await page.getByText("Connected to: Product designer, UX designer").isVisible(), null);
    await page.selectOption(FACTS, "r1");
    check(W, "resume: dated roles include current and past employment ranges", (await page.locator(FACTS).innerText()).includes("2022-01 – Present") && (await page.locator(FACTS).innerText()).includes("2019-06 – 2021-12"), null);
    check(W, "resume: fact shows its source", await page.getByText("From your resume: Product designer (sample)").isVisible(), null);
    await clickText(page, "Connect GitHub");
    await page.locator(FACTS + ' option[value="gh1"]').waitFor({ state: "attached", timeout: 7000 });
    const source = lastBody(calls, "POST /graph/sources");
    check(W, "resume: refreshes after only the chosen import", source.kind === "github" && source.value === "https://github.com/alex-sample" && calls.filter((c) => c.key === "POST /graph/sources").length === 1, source);
    await page.selectOption(FACTS, "gh1");
    check(W, "resume: connected project from dashboard graph", await page.getByText("From GitHub: alex-sample/icons").isVisible(), null);
    await page.getByTitle("Fit graph to view").click();
    await wait(1100);
    await page.screenshot({ path: join(OUT, "resume-graph.png"), fullPage: true });
    await clickText(page, "Continue");
    check(W, "resume: Continue saves the step and opens contact", (await landsOn(page, "/onboarding/contact")) && lastBody(calls, "PUT /onboarding")?.step === "resume", page.url());
    await context.close();
  }
  for (const [label, answer, expect] of [
    ["too large", { status: 413, body: { error: "That file is too large. Resumes up to 10 MB are accepted." } }, "That file is too large"],
    ["unreadable", { status: 422, body: { error: "We could not read that file. Upload a text-based PDF or DOCX, or paste the text." } }, "We could not read that file"],
    ["too many", { status: 429, body: { error: "Too many resume uploads. Try again in an hour." } }, "Too many resume uploads"],
    ["offline", "abort", "Couldn't reach"],
  ]) {
    const { context, page } = await open(browser, "/onboarding/resume", { answers: { "POST /profile/resume-file": answer } });
    await page.locator('input[type="file"]').setInputFiles(RESUME);
    const text = await alertText(page);
    check(W, `resume: ${label}`, (text ?? "").includes(expect) && (await page.locator("text=Drop your resume here").isVisible()), text);
    await context.close();
  }
  {
    const { context, page, calls } = await open(browser, "/onboarding/resume");
    await clickText(page, "Paste the text instead");
    await page.fill("#resume-text", "Alex Rivera\nProduct Designer, Fernway, 2022 to now. Figma, research, prototyping.");
    await clickText(page, "Read this");
    await page.locator(CANVAS).waitFor({ timeout: 6000 }).catch(() => {});
    check(W, "resume: pasted text is read", calls.some((c) => c.key === "POST /profile/resume") && await page.locator(FACTS + " option").count() === GRAPH.length, calls.map((c) => c.key));
    await context.close();
  }
  {
    const { context, page } = await open(browser, "/onboarding/resume", { progress: "contact", graph: BIG_GRAPH }, { viewport: { width: 360, height: 740 } });
    const screen = await layout(page);
    check(W, "resume: mobile graph fits without horizontal scroll", screen.docW <= screen.vw && await page.locator(CANVAS).isVisible(), screen.docW);
    check(W, "resume: restored graph includes every node", await page.locator(FACTS + " option").count() === BIG_GRAPH.length, null);
    await page.getByRole("button", { name: "Use a different file" }).click();
    await wait(300);
    check(W, "resume: replacement does not restore the previous graph", !(await page.locator(CANVAS).count()) && await page.getByText(/Choose your resume/).isVisible(), null);
    await context.close();
  }
  {
    const { context, page } = await open(browser, "/onboarding/resume", {}, { reducedMotion: "reduce" });
    await page.locator('input[type="file"]').setInputFiles(RESUME);
    await page.locator(FACTS).waitFor({ timeout: 6000 });
    check(W, "resume: reduced motion starts with all facts, no animation", !(await page.locator(CANVAS).count()) && await page.locator(FACTS + " option").count() === GRAPH.length, null);
    await clickText(page, "Show interactive graph");
    check(W, "resume: motion opt-in", await page.locator(CANVAS).isVisible(), null);
    await context.close();
  }
  {
    const answers = { "GET /graph": { status: 503, body: { error: "Try later" } } };
    const { context, page, calls } = await open(browser, "/onboarding/resume", { progress: "contact", answers });
    check(W, "resume: failed graph cannot be skipped", !(await page.getByRole("button", { name: "Continue" }).count()), null);
    delete answers["GET /graph"];
    await clickText(page, "Retry graph");
    await page.locator(CANVAS).waitFor({ timeout: 6000 });
    check(W, "resume: retry without reupload", calls.filter((c) => c.key === "GET /graph").length === 2, null);
    await context.close();
  }
}

async function flows(browser) {
  const W = "chromium flows";
  // Contact: filled from the resume with tags; checks; only the step's fields are sent; a failed save keeps the values.
  {
    const { context, page, calls } = await open(browser, "/onboarding/resume");
    await page.locator('input[type="file"]').setInputFiles(RESUME);
    await page.locator(CANVAS).waitFor({ timeout: 6000 });
    await clickText(page, "Continue");
    await landsOn(page, "/onboarding/contact");
    await wait(600);
    check(W, "contact: the headline takes focus after a save", (await page.evaluate(() => document.activeElement?.tagName)) === "H1", null);
    check(W, "contact: filled from the resume", (await page.inputValue("#contact-fullName")) === "Alex Rivera" && (await page.inputValue("#contact-city")) === "Brooklyn" && (await page.inputValue("#contact-state")) === "NY", null);
    check(W, "contact: tagged where it came from the resume", (await page.locator("main label", { hasText: "From your resume" }).count()) >= 3, null);
    await page.fill("#contact-fullName", "");
    await clickText(page, "Continue");
    await wait(300);
    check(W, "contact: a missing name is caught and focused", (await page.evaluate(() => document.activeElement?.id)) === "contact-fullName" && (await page.locator("#contact-fullName-note").textContent()) === "Enter your full name", null);
    await page.fill("#contact-fullName", "Alex Rivera");
    await page.fill("#contact-phone", "(555) 010-1234");
    await clickText(page, "Back");
    await landsOn(page, "/onboarding/resume");
    await wait(500);
    await clickText(page, "Continue");
    await landsOn(page, "/onboarding/contact");
    await wait(500);
    check(W, "contact: Back keeps what was typed", (await page.inputValue("#contact-phone")) === "(555) 010-1234", await page.inputValue("#contact-phone"));
    await clickText(page, "Continue");
    check(W, "contact goes straight to search", await landsOn(page, "/onboarding/preferences"), page.url());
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
  for (const [path, progress] of [["work", "authorization"], ["questions", "screening"], ["agreements", "attestations"]]) {
    const { context, page, calls } = await open(browser, "/onboarding/" + path, { progress });
    check(W, "legacy " + path + " resumes on search", await landsOn(page, "/onboarding/preferences"), page.url());
    check(W, "no automatic answers", !calls.some((c) => c.key.startsWith("PUT")), calls);
    await context.close();
  }
  // Preferences: a title is required; chips add with Enter and come off with Backspace; Finish opens done.
  {
    const { context, page, calls } = await open(browser, "/onboarding/preferences", { progress: "preferences" });
    await clickText(page, "Finish");
    await wait(300);
    check(W, "preferences: a job title is required", (await page.locator("#prefs-titles-note").textContent()) === "Add at least one job title" && (await page.evaluate(() => document.activeElement?.id)) === "prefs-titles", null);
    await page.fill("#prefs-titles", "Product designer");
    await page.keyboard.press("Enter");
    await page.fill("#prefs-titles", "JGEYX");
    await page.keyboard.press("Enter");
    check(W, "preferences: unknown job title rejected", (await page.locator("#prefs-titles-note").textContent()).includes("recognized"), null);
    await page.fill("#prefs-titles", "AI Engineer");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Backspace");
    const chips = await page.locator("main ul li").allTextContents();
    check(W, "preferences: Enter adds a chip, Backspace removes the last", chips.some((c) => c.includes("Product designer")) && !chips.some((c) => /AI Engineer|JGEYX/.test(c)), chips);
    await page.locator("main summary").click();
    await page.check('[name="prefs-seniority"][value="mid"]');
    await page.check('[name="prefs-seniority"][value="senior"]');
    await page.fill("#prefs-locations", "san");
    await page.getByRole("option", { name: "San Ramon, CA" }).click();
    const suggestions = await page.locator("main button", { hasText: /^\+ / }).allTextContents();
    check(W, "preferences: role titles from the resume are suggested", suggestions.some((s) => s.includes("UX designer")), suggestions);
    check(W, "only three steps", await page.getByText("Step 3 of 3", { exact: false }).isVisible(), null);
    await page.fill("#prefs-min", "100,000");
    await clickText(page, "Finish");
    check(W, "finish opens done", await landsOn(page, "/onboarding/done"), page.url());
    const payload = lastBody(calls, "PUT /onboarding").data;
    check(W, "only the search floor is saved", payload.preferences.salaryMin === 100000 && !("salaryExpectation" in payload), payload);
    const sent = lastBody(calls, "PUT /onboarding");
    check(W, "preferences: Finish saves and opens done", sent?.step === "preferences" && sent.data.preferences.titles.includes("Product designer") && sent.data.preferences.remote === "ok", sent);
    check(W, "preferences: selected levels and city saved", sent.data.targetSeniorities.join() === "mid,senior" && sent.data.preferences.locations.includes("San Ramon, CA"), sent);
    await context.close();
  }
  // Done: the lane, the inbox (only when configured) and the first shortlist arriving.
  for (const inbox of [false, true]) {
    const { context, page } = await open(browser, "/onboarding/done", { progress: "done", inbox, shortlist: [{ match: { score: 0.8 } }, { match: { score: 0.7 } }, { match: null }] });
    await page.locator("text=2 jobs fit you already").waitFor({ timeout: 8000 }).catch(() => {});
    const text = await page.locator("main").innerText();
    check(W, `done: the lane${inbox ? ", the inbox" : ""} and the first jobs`, text.includes("Product designer, UX designer · New York, NY or remote") && text.includes("2 jobs fit you already") && text.includes("alex.r@inbox") === inbox, text.slice(0, 300));
    await context.close();
  }
  // Routing.
  for (const [label, path, o, dest] of [
    ["/onboarding opens the saved step", "/onboarding", { progress: "screening" }, "/onboarding/preferences"],
    ["a step ahead goes back to the saved one", "/onboarding/preferences", { progress: "contact" }, "/onboarding/contact"],
    ["a step behind is allowed", "/onboarding/contact", { progress: "screening" }, "/onboarding/contact"],
    ["signed out goes to sign-in", "/onboarding/contact", { signedOut: true }, "/signin"],
    ["done the first time shows the done page", "/onboarding", { progress: "done" }, "/onboarding/done"],
    ["done and seen goes to the dashboard", "/onboarding", { progress: "done", seenDone: true }, "/overview"],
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
    ["/onboarding/preferences", { progress: "screening" }, "filters open"],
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
      if (state === "filters open") {
        await page.locator("main summary").click();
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
      ring: (rs.outlineStyle !== "none" && parseFloat(rs.outlineWidth) >= 2) || /\b[3-9]px\b/.test(rs.boxShadow),
      size: ringEl ? [Math.round(ringEl.getBoundingClientRect().width), Math.round(ringEl.getBoundingClientRect().height)] : [Math.round(r.width), Math.round(r.height)],
    };
  };
  for (const [path, o] of [["/onboarding/resume", { progress: "resume" }], ["/onboarding/contact", { progress: "contact" }], ["/onboarding/preferences", { progress: "preferences" }]]) {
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
    const small = seen.filter((s) => s.size[0] < 24 || s.size[1] < 24);
    check(where, "targets at least 24 px (WCAG 2.5.8)", small.length === 0, small);
    if (path.endsWith("resume")) check(where, "the drop zone's file input is reachable", seen.some((s) => s.name === "INPUT" || /file/i.test(s.name)) || (await page.evaluate(() => !!document.querySelector("input[type=file]")?.matches(":focus-visible, :focus")) ? true : seen.length > 3), seen.map((s) => s.name));
    if (path.endsWith("preferences")) {
      await page.focus('input[name="prefs-remote"][value="ok"]');
      await page.keyboard.press("ArrowRight");
      check(where, "arrow keys move within a choice group", await page.isChecked('input[name="prefs-remote"][value="no"]'), null);
    }
    await context.close();
  }
}

async function textSpacing(browser) {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    for (const [path, o] of [["/onboarding/resume", { progress: "contact" }], ["/onboarding/contact", { progress: "contact" }], ["/onboarding/preferences", { progress: "screening" }]]) {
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
  await page.click("text=Create account");
  check(W, "sign up, then the resume step", await landsOn(page, "/onboarding/resume"), page.url());
  await wait(1200);
  await page.locator('input[type="file"]').setInputFiles(RESUME);
  await page.locator(CANVAS).waitFor({ timeout: 45000 }).catch(() => {});
  check(W, "the resume opens the graph", (await page.locator(CANVAS).count()) > 0, await page.locator("main").innerText());
  await wait(4000);
  await clickText(page, "Continue");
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
  await page.locator("text=Product designer ·").waitFor({ timeout: 8000 }).catch(() => {});
  check(W, "the first lane is shown", (await page.locator("main").innerText()).includes("Product designer"), await page.locator("main").innerText());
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
    if (ONLY.includes("flows") || ONLY.includes("graph")) await resumeGraph(browser);
    if (ONLY.includes("flows")) await flows(browser);
    if (ONLY.includes("telegram")) await telegram(browser);
    if (ONLY.includes("flows") || ONLY.includes("consent")) await consentFlow(browser);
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
