/**
 * Workday's candidate sites (`{tenant}.wd{n}.myworkdayjobs.com`, `wd{n}.myworkdaysite.com`).
 *
 * Workday needs an account per employer, so the application is a wizard behind a sign-in page: Create Account/Sign In,
 * My Information, My Experience, Application Questions, Voluntary Disclosures, Review. Without an authorized
 * vault the sign-in page parks as one step left (`ready_to_finish`, kind `account`).
 *
 * At prepare time the public questionnaire API is read (no account needed) so the answer bank and profile can cover
 * tenant questions before Finish. Contact pages stay behind the wall and are filled after the person signs in.
 *
 * Every tenant lays its wizard out its own way, so nothing here is a per-tenant field map. Each page is read with the
 * generic field discovery (labels, required marks, options), plus Workday's own widget shapes the generic discovery does
 * not cover: a button that opens a listbox (Workday's dropdowns) and a search prompt that picks an item. The answers come
 * from the plan prepared before the click, the profile and the recipe cache; a required field nobody can answer is a
 * pending question, never a guess.
 */
import type { Page } from "playwright";
import { runScript, ERRORS_SCRIPT, PASSWORD_SCRIPT } from "../dom.js";
import { fillFields, type FillOutcome } from "../fill.js";
import { detectCaptcha, discoverFields, findSubmitButton, PREFERRED_FORM_SELECTORS, type DiscoveredField } from "../form.js";
import { BLOCKED_RE, BOT_CHECK_RE, CAPTCHA_REASON, BLOCKED_REASON, declineCookies, submitAllowed, submitFlow } from "../flow.js";
import type { Driver, DriverContext, FillResult, SubmitResult } from "../types.js";
import { parseHttpUrl } from "./util.js";

/**
 * The clear message for a Workday tenant whose flow Nori cannot walk: the person applies there themselves. Kept for the
 * same reason the typed stub had it, so nothing about an unsupported tenant regresses.
 */
export const WORKDAY_REASON = "This Workday site did not show an application form Nori can fill. Open the posting and apply yourself.";
/** The sign-in wall of a Workday application, as one step left rather than a dead end. */
export const WORKDAY_SIGN_IN_REASON =
  "One step left: Workday asks you to sign in or create an account with this employer. Press Finish and sign in yourself in Nori's live view. Without your permission Nori never creates accounts and never stores your password.";

const WORKDAY_HOST = /(^|\.)(myworkdayjobs|myworkdaysite)\.com$/i;
const LOCALE = /^[a-z]{2}-[a-z]{2}$/i;
/** Workday's wizard pages are each a fresh step; a form that never reaches Review is not something to keep clicking. */
const PAGE_CAP = 8;
const STEP_WAIT_MS = 25_000;

/** A Workday site: who runs it, which host, which career site, and the posting's own path. */
export type WorkdaySite = { tenant: string; host: string; site: string; jobPath: string };

/** What a URL points at on a Workday site, or null when it is not a Workday posting. */
export function workdaySite(url: string): WorkdaySite | null {
  const u = parseHttpUrl(url);
  if (!u || !WORKDAY_HOST.test(u.hostname)) return null;
  const parts = u.pathname.split("/").filter(Boolean).map((p) => decodeURIComponent(p));
  const jobs = /^([a-z0-9][a-z0-9-]*)\.(wd\d+)\.myworkdayjobs\.com$/i.exec(u.hostname);
  if (jobs) {
    const rest = parts.filter((_, i) => !(i === 0 && LOCALE.test(parts[0]!)));
    const site = rest[0];
    const jobPath = rest.slice(1).join("/");
    // A board index is not a posting: the driver handles postings only.
    if (!site || !/^(job|details)\b/i.test(jobPath)) return null;
    return { tenant: jobs[1]!, host: u.hostname, site, jobPath };
  }
  // A shared host serves many tenants: /[<locale>/]recruiting/<tenant>/<site>/job/...
  const rest = parts.filter((_, i) => !(i === 0 && LOCALE.test(parts[0]!)));
  if (rest[0] !== "recruiting" || !rest[1] || !rest[2]) return null;
  const jobPath = rest.slice(3).join("/");
  if (!/^(job|details)\b/i.test(jobPath)) return null;
  return { tenant: rest[1]!, host: u.hostname, site: rest[2]!, jobPath };
}

function postingUrl(s: WorkdaySite): string {
  const tenantPath = s.host.endsWith(".myworkdaysite.com") ? `recruiting/${s.tenant}/` : "";
  return `https://${s.host}/${tenantPath}${s.site}/${s.jobPath}`;
}

/**
 * The wizard's own address for a posting: Workday serves `/apply/applyManually` under the posting, and loads the flow
 * from there (a stored draft resumes at My Information, a fresh one at the sign-in step).
 */
export function workdayApplyUrl(url: string): string | null {
  const s = workdaySite(url);
  if (!s) return null;
  const posting = postingUrl(s).replace(/\/apply(\/.*)?$/i, "").replace(/\/+$/, "");
  return `${posting}/apply/applyManually`;
}

/** Steps the wizard shows, reading Workday's progress bar: the current step's number, the total, and its name. */
export type WorkdayStep = { index: number; total: number; name: string };

const STEP_SCRIPT = String.raw`function () {
  function clean(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
  function visible(el) {
    if (!el || !el.isConnected) return false;
    var s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || !el.getClientRects().length) return false;
    return true;
  }
  var out = { index: 0, total: 0, name: '' };
  var nodes = Array.prototype.slice.call(document.querySelectorAll('[data-automation-id^="progressBar"], ol li, ul li, label, span, div'))
    .filter(function (el) { return visible(el) && el.children.length <= 2; });
  var entries = [];
  nodes.forEach(function (el) {
    var t = clean(el.innerText);
    var m = /^(current\s+)?step\s+(\d+)\s+of\s+(\d+)/i.exec(t);
    if (!m || t.length > 120) return;
    if (el.offsetParent === null) return;
    entries.push({ current: !!m[1], index: Number(m[2]), total: Number(m[3]), text: t });
  });
  if (!entries.length) return out;
  out.total = entries[0].total;
  var at = entries.findIndex(function (e) { return e.current; });
  if (at < 0) return out;
  var cur = entries[at];
  out.index = cur.index;
  var name = clean(cur.text.replace(/^(current\s+)?step\s+\d+\s+of\s+\d+/i, ''));
  // Some progress bars put the step's name in the element after its "step N of M".
  if (!name && entries[at + 1]) name = clean(entries[at + 1].text.replace(/^(current\s+)?step\s+\d+\s+of\s+\d+/i, ''));
  out.name = name.slice(0, 80);
  return out;
}`;

/** Read Workday's progress bar: which step of how many is showing, and what it is called. */
export async function readWorkdayStep(page: Page): Promise<WorkdayStep> {
  return runScript<WorkdayStep>(page, STEP_SCRIPT).catch(() => ({ index: 0, total: 0, name: "" }));
}

/**
 * Workday's own widgets, which the generic discovery does not read: a dropdown is a button that opens a listbox, and a
 * search prompt is a plain input that picks an item from a list. Also marks each discovered field with the tenant's own
 * stable id (`data-fkit-id`) so an answer saved on one page matches the same field on the next.
 */
const WORKDAY_FIELDS_SCRIPT = String.raw`function (sels) {
  function clean(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
  function visible(el) {
    if (!el || !el.isConnected) return false;
    var s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || !el.getClientRects().length) return false;
    return true;
  }
  function cssStr(v) { return '"' + String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'; }
  function count(sel) { try { return document.querySelectorAll(sel).length; } catch (e) { return 0; } }
  function sel(el) {
    if (el.id && count('#' + CSS.escape(el.id)) === 1) return '#' + CSS.escape(el.id);
    var parts = [], node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      if (node.id && count('#' + CSS.escape(node.id)) === 1) { parts.unshift('#' + CSS.escape(node.id)); return parts.join(' > '); }
      var i = 1, s = node.previousElementSibling;
      while (s) { if (s.tagName === node.tagName) i++; s = s.previousElementSibling; }
      parts.unshift(node.tagName.toLowerCase() + ':nth-of-type(' + i + ')');
      node = node.parentElement;
    }
    return parts.join(' > ');
  }
  function wrapper(el) { return el.closest('[data-automation-id^="formField-"]'); }
  function labelOf(el) {
    var w = wrapper(el);
    var lab = w ? w.querySelector('label') : null;
    if (!lab && el.id) lab = document.querySelector('label[for=' + cssStr(el.id) + ']');
    if (!lab && el.getAttribute('aria-labelledby')) {
      var id = el.getAttribute('aria-labelledby').split(/\s+/)[0];
      lab = id ? document.getElementById(id) : null;
    }
    return lab ? clean(lab.innerText).slice(0, 300) : '';
  }
  function keyOf(el) {
    var w = wrapper(el);
    var fkit = w && w.getAttribute('data-fkit-id');
    if (fkit) return fkit;
    var aid = (w && w.getAttribute('data-automation-id')) || el.getAttribute('data-automation-id') || '';
    return aid ? aid.replace(/^formField-/, '') : null;
  }
  var out = { enrich: [], extra: [] };
  (sels || []).forEach(function (s) {
    var el = null;
    try { el = document.querySelector(s); } catch (e) {}
    if (!el) { out.enrich.push(null); return; }
    var lab = labelOf(el);
    // A file input is routinely hidden behind its upload button: its field block is what has to be showing.
    var shown = visible(el) || (el.type === 'file' && !!wrapper(el) && visible(wrapper(el)));
    out.enrich.push({
      key: keyOf(el),
      label: lab.replace(/\*+$/, '').trim(),
      required: /\*/.test(lab) || el.getAttribute('aria-required') === 'true',
      // A search prompt is an input the generic discovery reads as a text box; it is a picker.
      prompt: el.getAttribute('data-uxi-widget-type') === 'selectinput' || el.getAttribute('role') === 'combobox',
      shown: shown,
    });
  });
  // A dropdown: a button that opens the listbox it controls. Workday's selects are all of this shape.
  Array.prototype.slice.call(document.querySelectorAll('button[aria-haspopup="listbox"], [role="button"][aria-haspopup="listbox"], [aria-haspopup="listbox"][data-automation-id^="formField-"]'))
    .forEach(function (b) {
      if (!visible(b) || b.closest('[role="listbox"]')) return;
      var lab = labelOf(b);
      out.extra.push({
        label: lab.replace(/\*+$/, '').trim() || clean(b.innerText).slice(0, 80),
        kind: 'select', required: /\*/.test(lab) || b.getAttribute('aria-required') === 'true',
        selector: sel(b), key: keyOf(b), widget: 'button-select', options: [],
      });
    });
  // A search prompt: type, then pick an item from the list.
  Array.prototype.slice.call(document.querySelectorAll('input[data-uxi-widget-type="selectinput"]'))
    .forEach(function (i) {
      if (!visible(i)) return;
      var lab = labelOf(i);
      out.extra.push({
        label: lab.replace(/\*+$/, '').trim(), kind: 'select', required: /\*/.test(lab) || i.getAttribute('aria-required') === 'true',
        selector: sel(i), key: keyOf(i), widget: 'prompt', options: [],
      });
    });
  return out;
}`;

/**
 * Every field on the wizard page Workday is showing: the generic discovery, with Workday's own stable ids and required
 * marks folded in, plus the dropdowns and search prompts only Workday renders.
 */
export async function workdayFields(page: Page): Promise<DiscoveredField[]> {
  const generic = await discoverFields(page, PREFERRED_FORM_SELECTORS);
  const info = await runScript<{
    enrich: ({ key: string | null; label: string; required: boolean; prompt: boolean; shown: boolean } | null)[];
    extra: DiscoveredField[];
  }>(page, WORKDAY_FIELDS_SCRIPT, generic.map((f) => f.selector)).catch(() => ({ enrich: [], extra: [] as DiscoveredField[] }));

  const fields: DiscoveredField[] = [];
  for (const [i, f] of generic.entries()) {
    const e = info.enrich[i];
    // The search prompts come back from the extra pass, as pickers rather than text boxes; a field on a page the
    // wizard has already left is not this page's form.
    if (e?.prompt || e?.shown === false) continue;
    fields.push({
      ...f,
      key: e?.key ?? f.key ?? null,
      label: e?.label || f.label,
      required: f.required || e?.required === true,
    });
  }
  const taken = new Set(fields.map((f) => f.selector));
  for (const f of info.extra) if (f.label && !taken.has(f.selector)) fields.push(f);
  // The dialing code beside the phone number is the phone country picker, as it is on every form.
  for (const f of fields) {
    if (/^(country )?phone( country)? code$/i.test(f.label) || /^(country|phone) code$/i.test(f.label) || /countryPhoneCode$/i.test(f.key ?? "")) {
      f.group = "phone_country";
      f.label = "Phone country code";
    }
  }
  return fields;
}

/** The sign-in or create-account step: a password box, Workday's sign-in buttons, or the create-account form. */
async function onSignIn(page: Page): Promise<boolean> {
  if (/\/(login|register)\b/i.test(new URL(page.url()).pathname)) return true;
  if (await runScript<boolean>(page, PASSWORD_SCRIPT).catch(() => false)) return true;
  const buttons = page.locator(
    '[data-automation-id="SignInWithEmailButton"], [data-automation-id="createAccountLink"], [data-automation-id="GoogleSignInButton"], [data-automation-id="LinkedInSignInButton"], [data-automation-id="AppleSignInButton"]',
  );
  return (await buttons.first().isVisible().catch(() => false)) === true;
}

/** Workday's wizard is showing: the flow page or its first application fields. */
async function onWizard(page: Page): Promise<boolean> {
  if ((await page.locator('[data-automation-id^="formField-"]').count().catch(() => 0)) > 0) return true;
  return (await page.locator('[data-automation-id="applyFlowPage"], [data-automation-id="pageFooterNextButton"]').count().catch(() => 0)) > 0;
}

/** A page Workday has finished drawing: a field of any shape, a password box, or the tenant's sign-in buttons. */
const DRAWN = 'input:not([type=hidden]), textarea, select, [data-automation-id^="formField-"], input[type=password], [data-automation-id="SignInWithEmailButton"]';

const settle = async (page: Page, ms = 10_000): Promise<void> => {
  await page.waitForLoadState("domcontentloaded", { timeout: 15_000 }).catch(() => {});
  // Workday renders its wizard after the shell loads: wait for a field, a wall or the flow page, never for network idle.
  await page.locator(DRAWN).first().waitFor({ state: "attached", timeout: ms }).catch(() => {});
};

/** False when the page drew nothing yet: Workday sometimes needs a beat after the flow page's own heading appears. */
async function waitForFields(page: Page, ms = 10_000): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if ((await page.locator(DRAWN).count().catch(() => 0)) > 0) return;
    await page.waitForTimeout(300);
  }
}

/** What clicking "Apply" landed on: the wizard, a sign-in wall, or a page with neither. */
type Entry = "wizard" | "wall" | "missing";

/**
 * Open the application from the posting: the wizard's own address first (Workday serves it under the posting), then the
 * posting's Apply button and "Apply Manually" when that address does not answer. Never types into the account page.
 */
async function openApplication(page: Page, ctx: DriverContext): Promise<Entry> {
  const direct = workdayApplyUrl(ctx.applyUrl);
  if (direct) {
    ctx.onEvent("navigate", `Opening the Workday application ${direct}`, { url: direct });
    await page.goto(direct, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
    await settle(page);
    await declineCookies(page);
    if (await onSignIn(page)) return "wall";
    if (await onWizard(page)) return "wizard";
  }

  if (!WORKDAY_HOST.test(new URL(page.url()).hostname)) {
    await page.goto(ctx.applyUrl, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
    await settle(page);
  }
  await declineCookies(page);
  if (await onSignIn(page)) return "wall";
  if (await onWizard(page)) return "wizard";
  const apply = page.locator('[data-automation-id="adventureButton"]').or(page.getByRole("link", { name: /^\s*apply\b/i })).or(page.getByRole("button", { name: /^\s*apply\b/i })).first();
  if (await apply.isVisible().catch(() => false)) {
    ctx.onEvent("apply", "Opening the Workday application");
    await apply.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(1200);
    const manual = page.locator('[data-automation-id="applyManually"]').or(page.getByRole("link", { name: /apply manually/i })).first();
    if (await manual.isVisible().catch(() => false)) await manual.click({ timeout: 5000 }).catch(() => {});
    await settle(page);
    if (await onSignIn(page)) return "wall";
    if (await onWizard(page)) return "wizard";
  }
  return "missing";
}

const verificationPrompt = /verify your (?:email|account)|check your (?:email|inbox)|verification code|activation link/i;
const confirmed = /(?:email(?: address)?|account) (?:has been |is |was )?(?:successfully )?(?:verified|activated)|verification (?:successful|complete)/i;
const short = { timeout: 6000 };

async function verifyAccount(page: Page, ctx: DriverContext, since: Date) {
  const result = await ctx.waitForVerification?.({ applicationId: ctx.applicationId, since, accept: "any", timeoutMs: 180_000 });
  if (!result) return false;
  if (result.type === "code") {
    if (new URL(page.url()).origin !== new URL(ctx.applyUrl).origin) return false;
    await page.locator('input[autocomplete="one-time-code"], input[data-automation-id="verificationCode"], input[name="verificationCode"]').fill(result.code, short);
    await page.getByRole("button", { name: /^verify(?: code| email)?$/i }).click(short);
    return "code";
  }

  // Only the inbox waiter supplies links. Don't follow a trusted site's redirects to another destination.
  const tab = await page.context().newPage();
  try {
    await tab.route("**/*", async (route) => {
      if (!route.request().isNavigationRequest()) return route.continue();
      if (route.request().url() !== result.link) return route.abort();
      const response = await route.fetch({ maxRedirects: 0, timeout: 12_000 }).catch(() => null);
      if (!response?.ok()) return route.abort();
      await route.fulfill({ response });
    });
    await tab.goto(result.link, { waitUntil: "domcontentloaded", timeout: 15_000 });
    await tab.getByText(confirmed).first().waitFor(short);
    return "link";
  } finally {
    await tab.close();
  }
}

async function enterAccount(page: Page, ctx: DriverContext, afterActivation = false): Promise<boolean> {
  if (!submitAllowed(ctx) || !ctx.tenantAccount || await detectCaptcha(page)) return false;
  const site = workdaySite(ctx.applyUrl);
  const posting = new URL(ctx.applyUrl);
  if (!site || posting.protocol !== "https:" || posting.port || !/^[a-z0-9-]+$/i.test(site.tenant)) return false;
  const shared = site.host.endsWith(".myworkdaysite.com");
  if (shared ? !/^wd\d+\.myworkdaysite\.com$/.test(site.host) : !/^[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com$/.test(site.host)) return false;
  const sameTenant = () => {
    const url = new URL(page.url());
    return url.origin === posting.origin && (!shared || workdaySite(page.url())?.tenant === site.tenant);
  };
  if (!sameTenant()) return false;
  const account = await ctx.tenantAccount(shared ? site.tenant + "." + site.host : site.host);
  if (!account || (afterActivation && account.create)) return false;

  const passwords = page.locator('input[type="password"]:visible');
  if (account.create && await passwords.count() < 2) {
    await page.locator('[data-automation-id="createAccountLink"]').or(page.getByRole("link", { name: /^create account$/i })).first().click(short);
    await passwords.nth(1).waitFor(short);
  } else if (!account.create && !await passwords.count()) {
    await page.locator('[data-automation-id="SignInWithEmailButton"]').click(short);
    await passwords.first().waitFor(short);
  }
  if (!sameTenant() || await passwords.count() !== (account.create ? 2 : 1) || await detectCaptcha(page)) return false;
  await page.locator('input[type="email"]:visible, input[data-automation-id="email"]:visible').fill(account.email, short);
  await passwords.first().fill(account.password, short);
  if (account.create) {
    await passwords.nth(1).fill(account.password, short);
    const terms = page.getByRole("checkbox", { name: /terms|conditions/i });
    const privacy = page.getByRole("checkbox", { name: /privacy (?:notice|policy)/i });
    if ((!account.terms && await terms.count()) || (!account.privacy && await privacy.count())) return false;
    for (const box of await terms.or(privacy).all()) await box.check(short);
  }
  const submit = page.getByRole("button", { name: account.create ? /^create account$/i : /^sign in(?: with email)?$/i });
  await submit.waitFor(short);
  // Reserve first: no remote creation if encryption or the unique insert failed.
  if (!sameTenant() || !submitAllowed(ctx) || await detectCaptcha(page) || !await account.reserve()) return false;
  const failureMessage = /password (?:does not meet|is too short)|account (?:could not be|was not) created/i;
  const failed = async () => failureMessage.test(await page.locator("body").innerText(short));
  const invalid = page.locator('input[type=password]:invalid, input[type=password][aria-invalid="true"]').filter({ visible: true });
  const existingError = account.create && await failed();
  const since = new Date();
  await submit.click(short);
  const wizard = page.locator('[data-automation-id="pageFooterNextButton"], [data-automation-id^="formField-"]').filter({ visible: true }).first();
  const prompt = page.getByText(verificationPrompt).filter({ visible: true }).first();
  const success = page.getByText(confirmed).filter({ visible: true });
  const next = wizard.or(prompt).or(success);
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && !await next.first().isVisible()) {
    if (account.create && sameTenant() && await passwords.count() === 2 &&
      (await invalid.count() || (!existingError && await failed()))) {
      await account.rejected();
      return false;
    }
    await page.waitForTimeout(250);
  }
  if (!sameTenant()) return false;
  if (await prompt.isVisible()) {
    if (afterActivation) return false;
    const verified = await verifyAccount(page, ctx, since);
    if (!verified) return false;
    if (verified === "link") {
      await account.verified();
      await page.reload({ waitUntil: "domcontentloaded", timeout: 15_000 });
      await settle(page);
      if (!sameTenant()) return false;
      if (await prompt.isVisible() || (!await onWizard(page) && !await onSignIn(page))) {
        const entry = await openApplication(page, ctx);
        if (entry !== "wall") return entry === "wizard";
      }
      return await onSignIn(page) ? enterAccount(page, ctx, true) : true;
    }
  }
  await wizard.or(success).first().waitFor(short);
  if (!sameTenant() || await onSignIn(page)) return false;
  await account.verified();
  return true;
}

/** Save and Continue, or the footer's Continue: the button that moves the wizard on (never the one that sends it). */
async function nextControl(page: Page) {
  if (await findSubmitButton(page)) return null;
  for (const sel of ['[data-automation-id="pageFooterNextButton"]', '[data-automation-id="bottom-navigation-next-button"]']) {
    const b = page.locator(sel).first();
    if (await b.isVisible().catch(() => false)) return b;
  }
  const named = page.getByRole("button", { name: /^(save and continue|continue|next|save)$/i }).first();
  return (await named.isVisible().catch(() => false)) ? named : null;
}

/** Errors Workday shows on a page it refuses to save. */
async function pageErrors(page: Page): Promise<string | null> {
  const banner = page.locator('[data-automation-id="errorBanner"], [data-automation-id="submissionError"]').first();
  // Read only when there is one: a locator that waits out its timeout would stall every page.
  const text = (await banner.count()) ? (await banner.innerText({ timeout: 1000 }).catch(() => "")).replace(/\s+/g, " ").trim() : "";
  if (text) return text;
  const n = await runScript<number>(page, ERRORS_SCRIPT).catch(() => 0);
  return n > 0 ? "the page shows an error" : null;
}

/** True once the wizard has moved off the page it was on: a new step, new fields, a wall, or the Review page. */
async function movedOn(page: Page, before: { step: number; signature: string }): Promise<boolean> {
  if (await onSignIn(page)) return true;
  const step = await readWorkdayStep(page);
  if (step.index && step.index !== before.step) return true;
  const fields = await page.locator('[data-automation-id^="formField-"]').count().catch(() => 0);
  return `${step.name}|${fields}` !== before.signature && fields > 0;
}

async function fillWorkday(page: Page, ctx: DriverContext): Promise<FillResult> {
  const started = Date.now();
  const sections: string[] = [];
  const all: FillOutcome = { filled: [], pending: [], files: [], strategies: {}, unresolved: [], healed: false, timings: { filesMs: 0, textMs: 0, choicesMs: 0, validateMs: 0 } };
  const done = (extra: Partial<FillResult> = {}): FillResult =>
    ({ status: "filled", durationMs: Date.now() - started, formUrl: page.url(), fields: all.filled, files: all.files, pending: all.pending, ...extra });
  const needs = (kind: NonNullable<FillResult["needsUser"]>["kind"], reason: string): FillResult =>
    done({ status: "needs_user", needsUser: { kind, reason }, strategies: all.strategies });

  ctx.onEvent("navigate", `Opening ${ctx.applyUrl}`, { url: ctx.applyUrl });
  await page.goto(ctx.applyUrl, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
  await settle(page);
  await declineCookies(page);
  const blockedBySite = await page.evaluate("document.body ? document.body.innerText : ''").then(String).catch(() => "");
  const title = await page.title().catch(() => "");
  if (BOT_CHECK_RE.test(title) || (blockedBySite.length < 2000 && BOT_CHECK_RE.test(blockedBySite))) {
    ctx.onEvent("captcha", "A bot check showed instead of the posting", undefined, "warn");
    return needs("captcha", CAPTCHA_REASON);
  }
  if (BLOCKED_RE.test(title) || (blockedBySite.length < 2000 && BLOCKED_RE.test(blockedBySite))) {
    ctx.onEvent("needs_user", "The site turned automated access away", undefined, "warn");
    return needs("blocked", BLOCKED_REASON);
  }

  let entry = await openApplication(page, ctx);
  if (entry === "wall") {
    ctx.onEvent("sign_in", "Workday asks for an account or a sign-in before the application");
    const signedIn = await enterAccount(page, ctx).catch(() => false);
    if (!signedIn && !ctx.handoff && await detectCaptcha(page)) return needs("captcha", CAPTCHA_REASON);
    const passed = signedIn || (ctx.handoff ? await ctx.handoff("account") : false);
    if (!passed) return needs("account", WORKDAY_SIGN_IN_REASON);
    ctx.onEvent("sign_in_done", "Signed in; opening the application again");
    entry = signedIn && await onWizard(page) ? "wizard" : await openApplication(page, ctx);
    if (entry === "wall") return needs("account", WORKDAY_SIGN_IN_REASON);
  }
  if (entry === "missing") {
    ctx.onEvent("unsupported_form", WORKDAY_REASON, { url: ctx.applyUrl }, "warn");
    return needs("unsupported", WORKDAY_REASON);
  }

  const seen = new Set<string>();
  for (let pageNo = 1; pageNo <= PAGE_CAP; pageNo++) {
    if (await detectCaptcha(page)) {
      ctx.onEvent("captcha", "A captcha challenge is showing; leaving it for the person", undefined, "warn");
      return needs("captcha", CAPTCHA_REASON);
    }
    if (await onSignIn(page)) return needs("account", WORKDAY_SIGN_IN_REASON);
    const step = await readWorkdayStep(page);
    if (step.name) sections.push(step.name);
    ctx.onEvent("workday_step", `Workday step ${step.index || pageNo}${step.total ? ` of ${step.total}` : ""}${step.name ? `: ${step.name}` : ""}`, { step, sections });

    let fields = await workdayFields(page);
    if (!fields.length) {
      // A page still drawing its fields is not a page without a form.
      await waitForFields(page);
      fields = await workdayFields(page);
    }
    if (!fields.length) break;
    ctx.onEvent("discovered", `Found ${fields.length} fields on ${step.name || `step ${pageNo}`}`, {
      fields: fields.map((f) => ({ label: f.label, kind: f.kind, required: f.required, widget: f.widget, key: f.key })),
    });
    if (step.name && /^review$/i.test(step.name)) break;
    // Fill this page, then the fields an answer revealed (the address after the country, a follow-up question).
    for (let round = 0; round < 3; round++) {
      const out = await fillFields(page, ctx, fields, ctx.strategyHints ?? {});
      all.filled.push(...out.filled);
      all.pending.push(...out.pending);
      all.files.push(...out.files);
      all.unresolved.push(...out.unresolved);
      Object.assign(all.strategies, out.strategies);
      all.healed ||= out.healed;
      for (const k of Object.keys(out.timings) as (keyof FillOutcome["timings"])[]) all.timings[k] += out.timings[k];
      if (out.pending.length) break;
      const revealed = (await workdayFields(page)).filter((f) => !fields.some((x) => x.selector === f.selector) && !all.filled.some((x) => x.label === f.label) && !seen.has(f.label));
      if (!revealed.length) break;
      for (const f of revealed) seen.add(f.label);
      ctx.onEvent("revealed_fields", `${revealed.length} follow-up field(s) appeared`, { labels: revealed.map((f) => f.label) });
      fields = revealed;
    }
    const pending = all.pending.filter((p) => !all.filled.some((x) => x.label === p.text));
    if (pending.length) {
      all.pending = pending;
      const n = pending.length;
      ctx.onEvent("needs_user", `${n} Workday question(s) need the person`, { pending: pending.map((p) => p.text) }, "warn");
      return done({ status: "needs_user", needsUser: { kind: "questions", reason: `Workday asks ${n} required question${n === 1 ? "" : "s"} Nori has no answer for.` }, strategies: all.strategies });
    }
    const error = await pageErrors(page);
    if (error) {
      ctx.onEvent("validation_error", `Workday stopped on this page: ${error}`, { error }, "warn");
      return done({ status: "needs_user", needsUser: { kind: "other", reason: `Workday did not accept this page: ${error.slice(0, 200)}` }, strategies: all.strategies });
    }
    if (await findSubmitButton(page)) break;
    const next = await nextControl(page);
    if (!next) break;
    const before = { step: step.index, signature: `${step.name}|${(await page.locator('[data-automation-id^="formField-"]').count().catch(() => 0))}` };
    ctx.onEvent("next_page", `Workday: going on from ${step.name || `step ${pageNo}`}`);
    await next.click({ timeout: 8000 }).catch(() => {});
    const moved = await Promise.race([
      movedOn(page, before).then((m) => m),
      page.waitForTimeout(STEP_WAIT_MS).then(() => false),
    ]);
    if (!moved) {
      const error2 = await pageErrors(page);
      if (error2) return done({ status: "needs_user", needsUser: { kind: "other", reason: `Workday did not accept this page: ${error2.slice(0, 200)}` }, strategies: all.strategies });
      ctx.onEvent("stuck", "The Workday wizard did not move on", undefined, "warn");
      break;
    }
  }

  if (await detectCaptcha(page)) return needs("captcha", CAPTCHA_REASON);
  if (!all.filled.length) {
    ctx.onEvent("unsupported_form", WORKDAY_REASON, { url: page.url() }, "warn");
    return done({ status: "needs_user", needsUser: { kind: "unsupported", reason: WORKDAY_REASON }, strategies: all.strategies });
  }
  ctx.onEvent("workday_ready", `Workday form filled over ${sections.length} step(s)`, { sections });
  return done({ status: "filled", strategies: all.strategies });
}

/** Map Workday questionnaire type descriptors onto discovery kinds. */
function questionnaireKind(descriptor: string): DiscoveredField["kind"] {
  const t = descriptor.toLowerCase();
  if (/multi|check/.test(t)) return "checkbox";
  if (/single|select|radio|drop/.test(t)) return "select";
  if (/long|essay|paragraph|area/.test(t)) return "textarea";
  if (/file|attach|upload/.test(t)) return "file";
  return "text";
}

/**
 * Prepare-time read: the posting's public questionnaire (no sign-in). Returns tenant Application Questions only —
 * My Information still appears after the person signs in and is filled then.
 */
export async function readWorkdayForm(page: Page, url: string): Promise<DiscoveredField[]> {
  const site = workdaySite(url);
  if (!site) return [];
  const posting = postingUrl(site);
  await page.goto(posting, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
  await page.locator("body").first().waitFor({ state: "attached", timeout: 15_000 }).catch(() => {});
  const slug = site.jobPath.replace(/^(job|details)\//i, "");
  const host = site.host;
  const questionnaireId = await page.evaluate(async ({ host, tenant, siteName, slug }) => {
    const r = await fetch(`https://${host}/wday/cxs/${tenant}/${siteName}/job/${slug}`, { headers: { accept: "application/json" } });
    if (!r.ok) return null;
    const j = await r.json() as { jobPostingInfo?: { questionnaireId?: string }; questionnaireId?: string };
    return j?.jobPostingInfo?.questionnaireId ?? j?.questionnaireId ?? null;
  }, { host, tenant: site.tenant, siteName: site.site, slug }).catch(() => null);
  if (!questionnaireId) return [];
  type WdQuestion = { id?: string; body?: string; required?: boolean; type?: { descriptor?: string }; possibleAnswers?: { answerText?: string }[] };
  const raw = await page.evaluate(async ({ host, tenant, id }) => {
    const r = await fetch(`https://${host}/wday/calypso/cxs/common/${tenant}/questionnaire/${id}`, { headers: { accept: "application/json" } });
    return r.ok ? r.json() as Promise<{ questions?: WdQuestion[] }> : null;
  }, { host, tenant: site.tenant, id: questionnaireId }).catch(() => null) as { questions?: WdQuestion[] } | null;
  const questions = raw?.questions ?? [];
  const fields: DiscoveredField[] = [];
  for (const q of questions) {
    if (!q.id) continue;
    const label = String(q.body ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!label) continue;
    const options = (q.possibleAnswers ?? []).map((a) => (a.answerText ?? "").trim()).filter(Boolean);
    const key = `primaryQuestionnaire--${q.id}`;
    fields.push({
      label,
      kind: questionnaireKind(q.type?.descriptor ?? "Text"),
      required: q.required !== false,
      options,
      selector: `[data-automation-id="${key}"]`,
      key,
      id: key,
      name: key,
    });
  }
  return fields;
}

export const workdayDriver: Driver = {
  name: "workday",
  detect: (url) => workdaySite(url) !== null,
  // Posting URL is enough for prepare: the public questionnaire API does not need the /apply path.
  formUrl: (url) => (workdaySite(url) ? postingUrl(workdaySite(url)!) : null),
  // Tenant questions are readable from the public API without a portal credential.
  readable: true,
  readForm: readWorkdayForm,
  fill: (page, ctx) => fillWorkday(page, ctx),
  submit: (page, ctx): Promise<SubmitResult> => submitFlow(page, ctx, { name: "workday" }),
};
