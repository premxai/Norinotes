// QA for the signed-in dashboard: every page and state at many sizes, light and dark, axe, and the things people do on it.
// It runs on the made-up data (?demo=…), which only a development server has, so no API, account or employer is involved:
//   npm run dev -- -p 3400
//   node tests/qa-dashboard.mjs [--base http://localhost:3400] [--only matrix,states,axe,flows] [--page /jobs] [--flow "resume"]
// Writes test-results/qa-dashboard/report.json; exits 1 if a check fails.
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const OUT = join(resolve(dirname(fileURLToPath(import.meta.url)), ".."), "test-results", "qa-dashboard");
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? (process.argv[i + 1] ?? fallback) : fallback;
};
const BASE = arg("base", "http://localhost:3400");
if (!["localhost", "127.0.0.1"].includes(new URL(BASE).hostname)) throw new Error("Only against a local development server");
const ONLY = arg("only", "matrix,states,axe,flows").split(",");
const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");

const app = (n) => `/applications/00000003-0000-4000-8000-0000000000${n}`;
const MAIL = "/inbox/00000005-0000-4000-8000-000000000001";
const JOB_NODE = "00000006-0000-4000-8000-000000000001";
/** Each stage of an application has its own page: questions, check, send, code, unsure, refused, failed, closed, working, interview, offer. */
const PAGES = [
  "/dashboard", "/jobs", "/jobs?tab=all", "/jobs?tab=saved", "/tracker", "/tracker?view=list", "/tracker/results",
  ...["01", "02", "04", "24", "23", "25", "27", "28", "03", "22", "09", "29"].map(app),
  "/inbox", MAIL, "/graph", `/graph?view=list&at=${JOB_NODE}`, "/resume", "/resume?tab=made", "/resume?tab=answers", "/resume?tab=write",
  "/settings", "/settings/profile", "/settings/search", "/settings/nori", "/settings/connections",
].filter((p) => p.startsWith(arg("page", "/")));

mkdirSync(OUT, { recursive: true });
const results = [];
const check = (where, what, ok, detail) => {
  results.push({ ok: !!ok, where, what, detail });
  if (!ok) console.log("FAIL", where, "|", what, "|", JSON.stringify(detail ?? null)?.slice(0, 400));
};
const browser = await chromium.launch();

async function open({ w = 1440, h = 900, theme = "light", ...more } = {}) {
  const phone = w < 768;
  const context = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: theme, isMobile: phone, hasTouch: phone, reducedMotion: "reduce", permissions: ["clipboard-read", "clipboard-write"], ...more });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text().slice(0, 200)));
  return { context, page, errors };
}
const go = async (page, path, demo = "1") => {
  await page.goto(`${BASE}${path}${path.includes("?") ? "&" : "?"}demo=${demo}`, { waitUntil: "load", timeout: 120_000 });
  await page.locator(".desk main h1").first().waitFor({ state: "attached", timeout: 60_000 });
  await page.waitForFunction(() => !document.querySelector(".desk main [class*=animate-pulse]"), null, { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(300);
};

/** What must hold on every page: it fits, nothing is broken, and Nori stands on no button. */
async function sound(page, where, errors, w) {
  const look = () => page.evaluate(() => {
    // A page without grass has no Nori: it is there, but hidden.
    const body = document.querySelector(".nori-body");
    const nori = body && getComputedStyle(body).visibility === "visible" ? body.getBoundingClientRect() : null;
    const under = !nori?.width ? [] : [...document.querySelectorAll(".desk main button, .desk main a[href], .desk main input")].filter((el) => {
      const b = el.getBoundingClientRect();
      return b.width && Math.min(b.right, nori.right) - Math.max(b.left, nori.left) > 6 && Math.min(b.bottom, nori.bottom) - Math.max(b.top, nori.top) > 6;
    }).map((el) => el.textContent);
    return { over: document.documentElement.scrollWidth - innerWidth, h1: document.querySelectorAll("main h1").length, main: document.querySelectorAll("main").length, under };
  });
  // Nori steps to its place a moment after a list above it grows.
  let seen = await look();
  for (let i = 0; i < 5 && seen.under.length; i++) {
    await page.waitForTimeout(300);
    seen = await look();
  }
  check(where, "no sideways scroll", seen.over <= 0, `${seen.over}px at ${w}`);
  check(where, "one heading and one main part", seen.h1 === 1 && seen.main === 1, seen);
  check(where, "Nori covers no button", !seen.under.length, seen.under);
  check(where, "no errors", !errors.length, errors.splice(0));
}

async function sweep(kind, runs) {
  for (const [w, h, theme, demo] of runs) {
    const { context, page, errors } = await open({ w, h, theme });
    for (const path of PAGES) {
      const where = `${kind} ${path} ${w}x${h} ${theme} ${demo}`;
      try {
        await go(page, path, demo);
        await sound(page, where, errors, w);
        if (kind === "axe") {
          await page.addScriptTag({ path: AXE });
          const found = await page.evaluate(async () => {
            const r = await window.axe.run(".desk", { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] });
            return { ran: r.passes.length, wrong: r.violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.nodes.slice(0, 5).map((n) => n.html.slice(0, 160)).join(" , ")}`) };
          });
          check(where, "axe", found.ran > 10 && !found.wrong.length, found);
        }
      } catch (e) {
        check(where, "opens", false, e.message.slice(0, 200));
      }
    }
    console.log("done", kind, w, theme, demo);
    await context.close();
  }
}

// ---- what people do -------------------------------------------------------------------------------------------------------

const flows = {
  async "jobs: search, filters, the open job and Back"({ page, ok }) {
    await go(page, "/jobs");
    const card = page.locator("main h2, main h3").getByRole("link", { name: "Product Designer, Mobile", exact: true }).or(page.locator("main").getByRole("button", { name: "Product Designer, Mobile", exact: true })).first();
    await card.click();
    const panel = page.getByRole("dialog");
    await panel.getByRole("heading", { name: "Product Designer, Mobile" }).waitFor();
    ok("the open job is in the address", page.url().includes("job="), page.url());
    await page.reload();
    await panel.getByRole("heading", { name: "Product Designer, Mobile" }).waitFor();
    ok("a refresh keeps it open", true);
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    ok("Escape closes it", !page.url().includes("job="), page.url());
    await card.click();
    await panel.waitFor();
    await page.goBack();
    await panel.waitFor({ state: "hidden" });
    ok("Back closes it and stays on Jobs", new URL(page.url()).pathname === "/jobs", page.url());
    await page.getByRole("searchbox").fill("zzzz");
    await page.waitForFunction(() => location.search.includes("zzzz"));
    ok("a search is in the address", true);
    await page.getByText(/zzzz/).first().waitFor();
    await page.reload();
    ok("a refresh keeps the search", (await page.getByRole("searchbox").inputValue()) === "zzzz");
  },
  async "jobs: a double press applies once"({ page, ok }) {
    await go(page, "/jobs");
    const before = await page.getByRole("button", { name: /^Apply to/ }).count();
    await page.getByRole("button", { name: /^Apply to/ }).first().dblclick();
    await page.waitForTimeout(1500);
    const after = await page.getByRole("button", { name: /^Apply to/ }).count();
    ok("one job left the list of new ones", before - after <= 1 && after < before + 1, { before, after });
    await page.getByRole("link", { name: /^Tracker/ }).first().click();
    await page.getByRole("heading", { name: "Tracker", level: 1 }).waitFor();
    const n = await page.getByText("Larkfield Studio").count();
    ok("it is on the Tracker once", n === 1, n);
  },
  async "tracker: view and refresh, open one and come back"({ page, ok }) {
    await go(page, "/tracker");
    await page.getByRole("button", { name: "List", exact: true }).click();
    await page.waitForFunction(() => location.search.includes("view=list"));
    await page.reload();
    await page.locator('button[aria-pressed="true"]', { hasText: "List" }).waitFor();
    ok("a refresh keeps the list", true);
    await page.locator('main a[href^="/applications/"]').first().click();
    await page.waitForURL(/\/applications\//);
    await page.goBack();
    await page.locator('button[aria-pressed="true"]', { hasText: "List" }).waitFor();
    ok("Back comes to the list", page.url().includes("view=list"), page.url());
  },
  /* The extension in people's Chrome depends on these names (components/app/send/ChromeSend.tsx). */
  async "sending: what the extension hears"({ page, ok }) {
    await go(page, app("04"));
    const button = page.locator("button[data-nori-fill]").first();
    await button.waitFor();
    ok("the button carries the application's id", (await button.getAttribute("data-nori-fill")) === app("04").split("/").pop(), await button.getAttribute("data-nori-fill"));
    await button.click();
    await page.getByRole("dialog", { name: /extension is not on/ }).waitFor();
    ok("without the extension it says how to turn it on", true);
    await page.keyboard.press("Escape");
    await page.evaluate(() => document.addEventListener("click", (e) => e.target.closest?.("button[data-nori-fill]")?.setAttribute("data-nori-connected", ""), true));
    await button.click();
    await page.waitForTimeout(400);
    ok("with the extension it does not", !(await page.getByRole("dialog").count()));
    await button.evaluate((b) => b.dispatchEvent(new CustomEvent("nori-status", { detail: "Filling in the form." })));
    await page.getByText("Filling in the form.").first().waitFor();
    ok("what the extension says is shown", true);
  },
  async "sending: the page they checked is saved first"({ page, ok }) {
    await go(page, app("02"));
    const button = page.locator("button[data-nori-fill]").first();
    await button.waitFor();
    ok("it asks the extension to wait", (await button.getAttribute("data-nori-wait")) !== null);
    await page.evaluate(() => {
      window.__ready = [];
      document.addEventListener("click", (e) => {
        const b = e.target.closest?.("button[data-nori-fill]");
        if (!b) return;
        b.setAttribute("data-nori-connected", "");
        b.addEventListener("nori-ready", (x) => window.__ready.push(x.detail), { once: true });
      }, true);
    });
    await button.click();
    await page.waitForFunction(() => window.__ready.length > 0);
    ok("then says it is ready, once", JSON.stringify(await page.evaluate(() => window.__ready)) === "[true]", await page.evaluate(() => window.__ready));
  },
  async "application: the resume's PDF with what changed"({ page, context, ok }) {
    // Without an API there is no PDF: the same resume as text.
    await go(page, app("02"));
    const card = page.getByRole("region", { name: "Your resume for this job" });
    await card.getByText("The PDF did not load").waitFor();
    ok("the text stands in for the PDF", await card.getByText("Run a research session with travellers every two weeks").isVisible());
    // A PDF with some of the sample's lines, one broken over two rows.
    const maker = await context.newPage();
    await maker.setContent("<body style='font:14px serif'><h1>Alex Rivera</h1><ul><li>Cut support calls by 30% with a clearer trip page</li><li style='width:20em'>Tested early ideas with 40 patients, then built prototypes in Figma</li><li>Run a research session with travellers every two weeks</li></ul>");
    const body = await maker.pdf({ format: "Letter" });
    await maker.close();
    await page.route("**/api/resumes/*.pdf", (r) => r.fulfill({ contentType: "application/pdf", headers: { "access-control-allow-origin": new URL(BASE).origin, "access-control-allow-credentials": "true" }, body }));
    await go(page, app("02"));
    const marks = card.getByRole("button", { name: /^Changed line:/ });
    await marks.first().waitFor();
    ok("only changed lines are marked", (await marks.count()) === 2, await marks.count());
    ok("a line over two rows has two marks", (await marks.nth(1).locator("span").count()) === 2, await marks.nth(1).locator("span").count());
    ok("sharp: two dots for each point", await card.locator("canvas").evaluate((c) => c.width >= 2 * c.clientWidth - 2));
    const note = card.getByRole("note");
    for (const key of ["Enter", "Space"]) {
      await marks.first().focus();
      await page.keyboard.press(key);
      ok(`${key} says what it was and why`, /Trip page redesign.*Cut support calls.*Shows the result first/s.test((await note.textContent()) ?? ""), await note.textContent());
      await page.keyboard.press("Escape");
      ok(`Escape closes it and keeps the place (${key})`, !(await note.count()) && (await marks.first().evaluate((el) => el === document.activeElement)));
    }
    await marks.nth(1).click();
    await marks.first().click();
    ok("one note at a time", (await note.count()) === 1 && (await note.textContent())?.includes("Trip page redesign"));
    await card.getByRole("heading", { name: "Your resume for this job" }).click();
    ok("a press outside closes it", !(await note.count()));
    await card.getByRole("button", { name: "Hide highlights" }).click();
    ok("the highlights can be hidden", !(await marks.count()));
    await card.getByText("4 changed lines, as a list").click();
    ok("the same changes as a list", (await card.locator("details[open] dl").count()) === 4);
  },
  async "tracker: Start opens the ready ones, at most five"({ page, ok }) {
    await go(page, "/tracker", "states");
    const ids = await page.locator("main button[data-nori-fill]").first().getAttribute("data-nori-fill");
    ok("the one for several says Start", (await page.locator('main button[data-nori-fill*=","]').first().innerText()).trim() === "Start");
    ok("it hands over ids joined by commas", !!ids && ids.split(",").every((x) => /^[\w-]{36}$/.test(x)), ids);
  },
  async "first day: one place for the email, one main button"({ page, ok }) {
    await go(page, "/dashboard", "new");
    await page.getByRole("heading", { name: "Start here" }).waitFor();
    ok("the email is asked for once", (await page.getByRole("button", { name: "Send it again" }).count()) === 1);
    ok("no promise that Nori works by itself yet", await page.getByText(/after you confirm your email/).isVisible());
    await go(page, "/jobs", "new");
    ok("on other pages the line says it", await page.getByRole("button", { name: "Send it again" }).isVisible());
  },
  async "tracker: an offer leads, and every reply has a button"({ page, ok }) {
    await go(page, "/tracker", "states");
    const cards = page.locator("#column-talks li");
    ok("the offer is first", /Offer/.test(await cards.first().innerText()), await cards.first().innerText());
    ok("each has a button", (await cards.locator("a:text-matches('^(See it|Read it)$')").count()) === (await cards.count()));
  },
  async "jobs: several ready at once"({ page, ok }) {
    await go(page, "/jobs");
    const start = page.getByRole("button", { name: "Get several ready" });
    await start.click();
    const box = page.getByRole("dialog", { name: "Get several ready" });
    await box.getByLabel("How many").selectOption("3");
    await box.getByRole("button", { name: "Get them ready" }).dblclick();
    const now = page.getByRole("dialog", { name: "Nori is getting them ready" });
    await now.getByText("0 of 3 done.").waitFor();
    ok("it says how far Nori is", true);
    await page.keyboard.press("Escape");
    await now.waitFor({ state: "hidden" });
    ok("the page says so too", await page.getByRole("button", { name: "Getting ready: 0 of 3" }).isVisible());
    await page.locator("#desk-nav").getByRole("link", { name: "Settings" }).click();
    await page.getByRole("link", { name: "Nori", exact: true }).click();
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await page.getByRole("link", { name: "See your Best Picks" }).click();
    ok("stopping it brings the button back", await start.waitFor().then(() => true));
    await page.getByRole("tab", { name: /All Jobs/ }).or(page.getByRole("button", { name: /^All Jobs/ })).or(page.getByRole("link", { name: /^All Jobs/ })).first().click();
    await start.waitFor({ state: "hidden" });
    ok("only over Best Picks", true);
  },
  async "jobs: one Nori cannot do with others says why"({ page, ok }) {
    await go(page, "/jobs");
    await page.getByRole("button", { name: "Get several ready" }).click();
    const many = page.getByLabel("How many");
    // Today's limit comes a moment later, and the list grows to it.
    await page.waitForFunction(() => document.querySelectorAll("#ready-many option").length > 3);
    await many.selectOption(await many.locator("option").last().getAttribute("value"));
    await page.getByRole("button", { name: "Get them ready" }).click();
    await page.getByText("Nori left out 1", { exact: true }).waitFor();
    ok("it names the job and what to do", await page.getByRole("dialog").getByText("Nori does this site one at a time. Press Apply on the job.").isVisible());
  },
  async "jobs: a full list of picks says it is the best 50"({ page, ok }) {
    await go(page, "/jobs", "many");
    ok("it does not say 50 is all there is", await page.getByText(/^The 50 best jobs/).isVisible());
  },
  async "inbox: reading a message"({ page, ok }) {
    await go(page, "/inbox");
    const nav = page.locator("#desk-nav a[href='/inbox']");
    const before = await nav.innerText();
    await page.locator(`a[href^="${MAIL}"]`).first().click();
    await page.getByRole("heading", { name: "Can we meet next week?" }).waitFor();
    await page.waitForFunction((t) => document.querySelector("#desk-nav a[href='/inbox']").innerText !== t, before);
    ok("it counts as read", true);
    ok("the dots and the menu agree", (await page.locator('ul[aria-label="Messages"] .bg-grass').count()) === Number((await nav.innerText()).match(/\d+/)?.[0] ?? 0));
    await page.goBack();
    await page.getByText("Pick a message to read").waitFor();
    ok("Back comes to the list", new URL(page.url()).pathname === "/inbox");
    await go(page, "/inbox");
    for (let dot = page.locator('ul[aria-label="Messages"] a:has(.bg-grass)').first(), n = 0; n < 5 && (await dot.count()); n++) {
      await dot.click();
      await page.waitForTimeout(700);
    }
    await page.getByRole("link", { name: /^Tracker/ }).first().click();
    const send = page.getByRole("main").getByRole("button", { name: "Send from my Chrome" }).or(page.getByRole("main").getByRole("link", { name: "Send from my Chrome" })).first();
    await send.waitFor();
    ok("with no news waiting, sending is the black button", await send.evaluate((el) => getComputedStyle(el).backgroundColor === "rgb(23, 23, 23)"));
  },
  async "graph: look, edit, take out, add"({ page, ok }) {
    await go(page, "/graph?view=list");
    await page.getByRole("button", { name: /^Senior Product Designer/ }).click();
    const aside = page.getByRole("complementary", { name: "Details" });
    await aside.getByRole("button", { name: "Edit" }).click();
    await page.getByLabel("Name").fill("Lead Product Designer");
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await aside.getByRole("heading", { name: "Lead Product Designer" }).waitFor();
    ok("an edit shows at once", true);
    await aside.getByRole("button", { name: "Figma" }).click();
    await aside.getByRole("heading", { name: "Figma" }).waitFor();
    ok("one it goes with opens", !(await aside.getByRole("button", { name: "Edit" }).count()));
    await page.getByRole("button", { name: /^Accessible forms course/ }).click();
    await aside.getByRole("button", { name: "Take it out" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Take it out" }).click();
    await page.getByRole("button", { name: /^Accessible forms course/ }).waitFor({ state: "detached" });
    ok("one taken out is gone", !page.url().includes("at="), page.url());
    await page.getByRole("button", { name: "Add something" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Add it" }).click();
    ok("an empty one is asked for", await page.getByText("Write a few words about it.").isVisible());
    await page.getByLabel("What did you do?").fill("x".repeat(2001));
    await page.getByRole("dialog").getByRole("button", { name: "Add it" }).click();
    ok("one too long is kept whole, and says so", (await page.getByLabel("What did you do?").inputValue()).length === 2001 && (await page.getByText("This is 1 character too long. It can have 2,000.").isVisible()));
    await page.getByLabel("What did you do?").fill("Ran a sewing club for five years.");
    await page.getByRole("dialog").getByRole("button", { name: "Add it" }).click();
    await page.getByRole("button", { name: /^Ran a sewing club/ }).waitFor();
    ok("one added is there", true);
    await page.getByRole("searchbox").fill("sewing");
    await page.waitForFunction(() => document.querySelectorAll("main ul button").length === 1);
    ok("the search finds it", true);
  },
  async "graph: new things wait for a yes"({ page, ok }) {
    await go(page, "/graph", "states");
    const first = page.getByRole("heading", { name: /^Ran a workshop on accessible forms/ });
    await first.waitFor();
    await page.getByRole("button", { name: /^Yes, use it/ }).first().click();
    await first.waitFor({ state: "detached" });
    await page.getByRole("heading", { name: /^Led hiring/ }).waitFor();
    ok("the next one comes up", await page.getByText("Check 3 new things Nori found").isVisible());
  },
  async "resume: answers and the one written here"({ page, ok }) {
    await go(page, "/resume?tab=answers");
    await page.getByRole("button", { name: /^Edit the answer to: When can you start/ }).click();
    await page.getByRole("dialog").getByRole("textbox").fill("Next week");
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await page.getByText("Next week").waitFor();
    ok("an answer changes", true);
    await page.getByRole("button", { name: /^Delete the answer to: How did you hear/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete it" }).click();
    await page.getByRole("heading", { name: "How did you hear about this job?" }).waitFor({ state: "detached" });
    ok("an answer is deleted", true);
    await page.getByRole("button", { name: "Write one here" }).click();
    await page.getByLabel("Your name").fill("Alex Q. Rivera");
    const sheet = page.frameLocator('iframe[title="Your resume as it prints"]');
    await sheet.getByRole("heading", { name: "Alex Q. Rivera" }).waitFor();
    ok("the page follows the form", true);
    await page.reload();
    await sheet.getByRole("heading", { name: "Alex Q. Rivera" }).waitFor();
    ok("a refresh keeps it", (await page.getByLabel("Your name").inputValue()) === "Alex Q. Rivera");
  },
  async "settings: roles, pause, times, leaving with changes"({ page, ok }) {
    await go(page, "/settings/search");
    const save = page.getByRole("button", { name: "Save", exact: true });
    ok("nothing to save yet", await save.isDisabled());
    await page.getByRole("button", { name: "Remove UX Designer" }).click();
    let asked = 0;
    page.once("dialog", (d) => (asked++, void d.dismiss()));
    await page.getByRole("link", { name: "Account", exact: true }).click();
    await page.waitForTimeout(300);
    ok("it asks before leaving", asked === 1 && page.url().includes("/settings/search"), page.url());
    await save.click();
    await page.getByText("Saved. Nori is looking again.").waitFor();
    ok("the role is gone", !(await page.getByRole("button", { name: "Remove UX Designer" }).count()));
    await page.getByRole("link", { name: "Nori", exact: true }).click();
    await page.getByRole("button", { name: "Pause Nori" }).click();
    await page.getByRole("heading", { name: "Nori is paused" }).waitFor();
    ok("Nori pauses", true);
    await page.getByRole("button", { name: "Sat", exact: true }).click();
    await page.locator("section", { has: page.getByRole("heading", { name: "When Nori works" }) }).getByRole("button", { name: "Save" }).click();
    await page.getByText("Saved.", { exact: true }).waitFor();
    ok("the days are saved", true);
    await page.getByText("Only close fits", { exact: true }).click();
    await page.locator("section", { has: page.getByRole("heading", { name: "How much it does" }) }).getByRole("button", { name: "Save" }).click();
    await page.locator("section", { has: page.getByRole("heading", { name: "How much it does" }) }).getByText("Saved.", { exact: true }).waitFor();
    await page.getByRole("link", { name: "Account", exact: true }).click();
    await page.getByRole("link", { name: "Nori", exact: true }).click();
    ok("which jobs it may pick is kept", await page.getByRole("radio", { name: "Only close fits" }).isChecked());
    await page.getByLabel("Most in one day").fill("500");
    ok("a limit out of range is refused", await page.getByText("Enter a whole number from 1 to 100.").isVisible());
    await page.getByRole("link", { name: "Account", exact: true }).click();
    await page.getByRole("button", { name: "Delete my account" }).click();
    await page.getByLabel(/^Type .* to delete it/).fill("someone@example.com");
    await page.getByRole("button", { name: "Delete everything" }).click();
    ok("the wrong email deletes nothing", await page.getByText("That is not the email of this account.").isVisible());
  },
  async "settings: about you keeps mistakes out"({ page, ok }) {
    await go(page, "/settings/profile");
    await page.getByLabel("Full name").fill("");
    await page.getByRole("button", { name: "Save" }).first().click();
    ok("it says what is missing and goes there", await page.evaluate(() => document.activeElement?.id === "you-fullName" && document.activeElement.getAttribute("aria-invalid") === "true"));
    await page.getByText("Pay, start date and more").click();
    await page.getByLabel(/^Pay you ask for/).fill("lots");
    ok("a wrong amount is explained", await page.getByText("Enter an amount like 120,000 or 35.50.").isVisible());
  },
  async "keyboard: panels hold the focus and give it back"({ page, ok }) {
    await go(page, "/dashboard");
    await page.keyboard.press("Tab");
    ok("the first stop skips to the page", /skip/i.test(await page.evaluate(() => document.activeElement?.textContent ?? "")), await page.evaluate(() => document.activeElement?.textContent));
    const ask = page.getByRole("button", { name: "Ask Nori to change something" });
    await ask.focus();
    await page.keyboard.press("Enter");
    const panel = page.getByRole("dialog", { name: "Ask Nori" });
    await panel.waitFor();
    for (let i = 0; i < 25; i++) await page.keyboard.press("Tab");
    ok("Tab stays in the panel", await panel.evaluate((el) => el.contains(document.activeElement)));
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    ok("the focus goes back to the button", await ask.evaluate((el) => el === document.activeElement));
    const account = page.getByRole("button", { name: /your account/i }).first();
    await account.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menu").waitFor();
    await page.keyboard.press("ArrowDown");
    ok("arrows move in a menu", await page.evaluate(() => document.activeElement?.getAttribute("role")?.startsWith("menuitem")));
    await page.keyboard.press("Escape");
    ok("Escape closes a menu", (await account.evaluate((el) => el === document.activeElement)) && !(await page.getByRole("menu").count()));
  },
  async "offline: a line, not an empty page"({ page, context, ok }) {
    await go(page, "/tracker");
    await context.setOffline(true);
    await page.getByText("You are offline.").waitFor();
    ok("what was there stays", (await page.locator('main a[href^="/applications/"]').count()) > 3);
    await context.setOffline(false);
    await page.getByText("You are offline.").waitFor({ state: "hidden" });
  },
  async "old addresses lead somewhere"({ page, ok }) {
    for (const [from, to] of [["/overview", "/dashboard"], ["/queue", "/dashboard"], ["/applications", "/tracker"], ["/nori", "/tracker"], ["/profile", "/graph"], ["/you/search", "/settings/search"], ["/you/account", "/settings"], ["/resume/abc", "/tracker"]]) {
      await go(page, from);
      ok(`${from} opens ${to}`, new URL(page.url()).pathname === to, page.url());
    }
    await go(page, "/applications?show=in-progress");
    ok("Telegram's link opens the ones Nori is getting ready", page.url().includes("/tracker?") && (await page.locator('main button[aria-pressed="true"]', { hasText: "Getting ready" }).count()) === 1, page.url());
    await go(page, app("04"));
    ok("an application keeps its address", new URL(page.url()).pathname === app("04"));
    for (const path of ["/tracker/nothing", "/settings/nothing", "/jobs/nothing", "/dashboard/old"]) ok(`${path} is a 404`, (await page.request.get(BASE + path)).status() === 404);
  },
};

if (ONLY.includes("matrix")) await sweep("matrix", [[360, 740, "light", "1"], [390, 844, "dark", "1"], [768, 1024, "light", "1"], [1024, 768, "dark", "1"], [1280, 720, "light", "1"], [720, 450, "light", "1"], [1920, 1080, "light", "1"]]);
if (ONLY.includes("states")) await sweep("states", [[1280, 800, "light", "new"], [390, 844, "light", "empty"], [390, 844, "light", "many"], [1280, 800, "dark", "many"], [1280, 800, "light", "error"], [390, 844, "dark", "states"]]);
if (ONLY.includes("axe")) await sweep("axe", [[1440, 900, "light", "1"], [390, 844, "dark", "1"], [1280, 800, "light", "states"]]);
if (ONLY.includes("flows"))
  for (const [name, run] of Object.entries(flows).filter(([n]) => n.includes(arg("flow", "")))) {
    const { context, page, errors } = await open();
    try {
      await run({ page, context, ok: (what, good, detail) => check(name, what, good, detail) });
    } catch (e) {
      check(name, "finishes", false, e.message.slice(0, 300));
    }
    check(name, "no errors", !errors.length, errors);
    await context.close();
    console.log("done flow", name);
  }
await browser.close();
const failed = results.filter((r) => !r.ok);
writeFileSync(join(OUT, "report.json"), JSON.stringify({ passed: results.length - failed.length, failed: failed.length, results }, null, 2));
console.log(`${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
