/**
 * Workable's public application form (`apply.workable.com/{account}/j/{code}/apply`, and the legacy `{company}.workable.com
 * boards). Workable has no filling API (its application endpoint needs a partner token, checked 2 Nov 2026), so the form is
 * filled in the browser with the shared flow: the fields come from the prepared plan, the profile and the recipe cache, and
 * a required question nobody can answer becomes a pending question, never a guess.
 *
 * The form is one page (First/Last/Email/Phone, an optional address block, the resume upload, the employer's custom
 * questions) under a "Submit application" button. Prefer Workable's application form over unrelated page controls.
 */
import type { Page } from "playwright";
import { declineCookies, fillFlow, submitFlow, type FlowOptions } from "../flow.js";
import { runScript } from "../dom.js";
import { discoverFields, PREFERRED_FORM_SELECTORS, type DiscoveredField } from "../form.js";
import type { Driver } from "../types.js";
import { parseHttpUrl } from "./util.js";

const WORKABLE_HOST = /(^|\.)workable\.com$/i;
const HOSTED = /^\/(?:([^/]+)\/)?j\/[0-9A-Za-z]+(\/apply)?\/?$/;
const PREFERRED = ['form[data-ui="application-form"]', ...PREFERRED_FORM_SELECTORS];
const FIRST_FIELD = 'form[data-ui="application-form"] input:not([type=hidden]), input[type=email], input[type=file], input[type=password]';

const BOARD_APPLY = 'button[data-ui="overview-apply-now"], button[data-ui="sticky-apply-now"]';
const BOARD_FORM = 'dialog form[data-ui="application-form"]';

function boardPosting(url: string): boolean {
  const u = parseHttpUrl(url);
  return u?.hostname === "jobs.workable.com" && /^\/view\/[a-zA-Z0-9_-]+(?:\/[^/]+)?\/?$/.test(u.pathname);
}

function hostedPosting(u: URL) {
  if (u.hostname !== "apply.workable.com") return null;
  const match = HOSTED.exec(u.pathname);
  return match && !/^(api|static|assets|_next|jobseekers|jobs)$/i.test(match[1] ?? "") ? match : null;
}

/** Legacy boards already render the form at the posting URL. */
export function workableFormUrl(url: string): string | null {
  const u = parseHttpUrl(url);
  if (!u) return null;
  const posting = hostedPosting(u);
  if (!posting) return null;
  if (!posting[2]) {
    u.pathname = `${u.pathname.replace(/\/$/, "")}/apply`;
  }
  u.hash = "";
  return u.toString();
}

export function workableSite(url: string): boolean {
  const u = parseHttpUrl(url);
  if (!u || !WORKABLE_HOST.test(u.hostname)) return false;
  if (u.hostname === "apply.workable.com") return !!hostedPosting(u);
  if (u.hostname === "jobs.workable.com") return boardPosting(url);
  return /^\/jobs\/[0-9A-Za-z-]+(?:\/apply)?\/?$/.test(u.pathname);
}

/**
 * The resume upload is a file input labelled by its widget ("Choose file"); its section heading carries the real name
 * ("Résumé", "CV"). Relabel it so the plan and the receipt read like the form does.
 */
const FILE_SECTION_SCRIPT = String.raw`function (sels) {
  function clean(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
  function visible(el) {
    if (!el || !el.isConnected) return false;
    var s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || !el.getClientRects().length) return false;
    return true;
  }
  var RE = /resume|résumé|\bcv\b|curriculum vitae/i;
  return sels.map(function (sel) {
    var el; try { el = document.querySelector(sel); } catch (e) { el = null; }
    if (!el) return null;
    if (el.matches('[data-ui="resume"]')) return 'Resume/CV';
    if (el.matches('[data-ui="avatar"]')) return 'Photo';
    if (el.hasAttribute('data-ui') || document.querySelector('input[type=file][data-ui="resume"]')) return null;
    var node = el;
    for (var depth = 0; node && node !== document.body && depth < 10; depth++) {
      var sib = node.previousElementSibling;
      while (sib) {
        if (sib.matches('input[type=file]') || sib.querySelector('input[type=file]')) return null;
        var t = visible(sib) ? clean(sib.textContent) : '';
        if (t && t.length <= 200 && RE.test(t)) return t;
        sib = sib.previousElementSibling;
      }
      node = node.parentElement;
    }
    return null;
  });
}`;

export async function workableFields(page: Page, fields: DiscoveredField[]): Promise<DiscoveredField[]> {
  const files = fields.filter((f) => f.kind === "file");
  if (!files.length) return fields;
  const headings = await runScript<(string | null)[]>(page, FILE_SECTION_SCRIPT, files.map((f) => f.selector)).catch(() => []);
  for (const [i, f] of files.entries()) {
    const h = headings[i];
    if (h === "Photo") {
      f.label = h;
      f.manualUpload = true;
    } else if (h) f.label = "Resume/CV";
  }
  return fields;
}

const flow: FlowOptions = {
  name: "workable",
  requireConfirmation: true,
  formUrl: workableFormUrl,
  enrich: workableFields,
  preferredForms: PREFERRED,
  firstField: FIRST_FIELD,
};

/** Jobs by Workable keeps the listing and its search controls mounted behind a native dialog. */
async function openBoardForm(page: Page): Promise<void> {
  if (!boardPosting(page.url()) || await page.locator(BOARD_FORM).isVisible()) return;
  const entry = page.locator(BOARD_APPLY).filter({ visible: true }).first();
  if (!await entry.isVisible()) return;
  await entry.click({ timeout: 3000 }).catch(() => {});
  await page.locator(`${BOARD_FORM} input, input[type=password]`).first()
    .waitFor({ state: "attached", timeout: 8000 }).catch(() => {});
}

async function boardFormVisible(page: Page): Promise<boolean> {
  return boardPosting(page.url()) && await page.locator(`${BOARD_FORM}:has(input[type=email], input[data-ui="resume"])`).isVisible();
}

const boardFlow: FlowOptions = {
  ...flow,
  firstField: `${BOARD_APPLY}, ${BOARD_FORM}, input[type=password]`,
  preferredForms: [BOARD_FORM],
  revealForm: openBoardForm,
  enrich: async (page, fields) => (await boardFormVisible(page)) ? workableFields(page, fields) : [],
};

/** Read the form without filling: open the apply page, decline cookies, discover with the enrichment. */
async function readWorkableForm(page: Page, url: string): Promise<DiscoveredField[]> {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
  const opts = boardPosting(url) ? boardFlow : flow;
  await page.locator(opts.firstField!).first().waitFor({ state: "attached", timeout: 15_000 }).catch(() => {});
  await declineCookies(page);
  if (boardPosting(url)) {
    await openBoardForm(page);
    if (!await boardFormVisible(page)) return [];
  }
  const fields = await discoverFields(page, opts.preferredForms, { comboOptions: true });
  return workableFields(page, fields);
}

export const workableDriver: Driver = {
  name: "workable",
  detect: (url) => workableSite(url),
  formUrl: workableFormUrl,
  fill: (page, ctx) => fillFlow(page, ctx, boardPosting(ctx.applyUrl) ? boardFlow : flow),
  submit: (page, ctx) => submitFlow(page, ctx, flow),
  readForm: readWorkableForm,
};
