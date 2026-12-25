/**
 * The shared apply flow every driver uses: open the form (straight to its own URL when it can be derived), wait for the
 * first field (never network idle), decline a cookie banner, discover, fill the prepared plan, follow a multi-page form up
 * to a page cap, then stop (dry run, pending questions, captcha, email code) or submit and race the outcome signals.
 *
 * Safety: submit is only ever clicked through `clickSubmit`, which re-checks `submitAllowed`. Password fields are never
 * filled (an account wall returns needs_user), and captchas are never solved, evaded or bypassed (needs_user).
 */
import path from "node:path";
import type { Page, Request, Response } from "playwright";
import { SERVER_SENDS } from "./person-sends.js";
import type { DriverContext, FillResult, PendingQuestion, SubmitResult } from "./types.js";
import { confirmUpload, appendReceipts, fillFields, uploadBlocked, uploadsConfirmed, type FillOutcome } from "./fill.js";
import { detectCaptcha, discoverFields, findSubmitButton, manualUploadReason, PREFERRED_FORM_SELECTORS, type DiscoveredField } from "./form.js";
import {
  runScript, CONFIRM_RE, RECEIPTS_SCRIPT, REFUSED_FIELDS_SCRIPT, CODE_INPUTS_SCRIPT, ERRORS_SCRIPT, PASSWORD_SCRIPT, FORM_VISIBLE_SCRIPT, EMAIL_CODE_SCRIPT, UNSURE_RE,
} from "./dom.js";

export type FlowOptions = {
  name: string;
  submitRejection?: RegExp;
  /** The address of the system's own receipt page ("/confirmation"): proof on its own, whatever text a company put there. */
  receiptUrl?: RegExp;
  /** The system's own box for "we have it", whatever words the company put in it. Proof on its own. */
  receiptBox?: string;
  /** The system's own box for "we did not take it", read out to the person. */
  refusalBox?: string;
  /** The address of the request that sends the application, on a site that also posts every answer as it is given. */
  submitRequest?: RegExp;
  /** The form's selector on a site that answers a refused form by loading the form page again (no script marks the errors). */
  returnedForm?: string;
  /** Never click submit again after a solved captcha, even when the form is still there. */
  singleClick?: boolean;
  preferredForms?: string[];
  /** Replace generic Apply matching when only a specific entry point opens the form safely. */
  revealForm?: (page: Page) => Promise<void>;
  /** Where the form is when the page only embeds it (looked up each time: the frame may reload). Default: the page itself. */
  frame?: () => Promise<Page | null>;
  /** The form's own address when it can be derived from the posting URL (skips the job page). */
  formUrl: (url: string) => string | null;
  /** Site-specific step before discovery (e.g. leave an embedding career page for the hosted form). */
  beforeDiscover?: (page: Page, ctx: DriverContext) => Promise<void>;
  /**
   * Site-specific read after each discovery pass: relabels fields the generic labels miss (an upload's widget text), tags
   * the system's own widget shapes, and rewrites unstable keys to stable ones. Returns the fields the flow fills.
   */
  enrich?: (page: Page, fields: DiscoveredField[]) => Promise<DiscoveredField[]>;
  /** Selector of the first field to wait for after navigation. */
  firstField?: string;
};

const NAV_TIMEOUT = 30_000;
const FIRST_FIELD_TIMEOUT = 15_000;
const PAGE_CAP = 5;
/**
 * A bot check that waits for a human (Cloudflare Turnstile's "Performing security verification", "Just a moment..."). The
 * person can pass it in Nori's live view; Nori never solves or gets around it.
 */
export const BOT_CHECK_RE = /performing security verification|verify(ing)? you are (a )?human|checking (if the site connection is secure|your browser)|just a moment\.\.\.|are you a robot|press (&|and) hold|complete the security check/i;
/** A page that turns automation away outright (Akamai's Access Denied, a WAF block). Nori hands these to the person. */
export const BLOCKED_RE = /access denied|you don't have permission to access|access to this page has been denied|request (was )?blocked|sorry, you have been blocked|access is temporarily restricted|unusual activity from your (device|network)|automated \(bot\) activity/i;
const BOT_CHECK_WAIT_MS = 8000;
const FAIL_TEXT_RE = /(there (was|were) (an )?(error|problem)s?|please (correct|fix|complete) the (errors?|required|highlighted)|something went wrong|could not (be )?submit)/i;

export const CAPTCHA_REASON = "The site showed a captcha. Nori never solves or bypasses captchas: open the posting and finish the application yourself.";
export const BLOCKED_REASON = "The employer's site refused to open its form for Nori just now. Nothing was sent. Try again later, or open the posting and apply yourself.";
export const ACCOUNT_REASON = "The site asks you to sign in or create an account. Nori never does that: open the posting and apply yourself.";
/** The same two walls when the application parks as ready_to_finish: everything else is done, the person does this one step. */
export const FINISH_CAPTCHA_REASON = "One step left: the site shows a captcha. Nori never solves those: send it from your own Chrome, where the form is filled for you and you press Submit.";
export const FINISH_ACCOUNT_REASON = "One step left: the site asks you to sign in. Send it from your own Chrome: sign in there yourself, and the form is filled for you. Nori never sees your password.";
/** How a site's refusal after the click starts: its own page said no, so the person may send it themselves. */
export const REFUSED_BY_SITE = "The site did not accept the form";
/** The site itself does not know: the form may have arrived, so this is never read as a refusal. */
const UNSURE_BY_SITE = "The site could not say whether it took the form";
/** Clicked, and neither a receipt nor a refusal: only the employer or the person's inbox can tell. */
export const UNCONFIRMED_REASON = "Nori clicked submit, but the site never confirmed it. Check your email or the employer’s site, then tell Nori whether it went through.";
export const WRONG_CODE_REASON = "The site did not accept the emailed code. Try again and type the newest code when Nori asks, or finish on the employer's page.";
export const EMAIL_CODE_REASON = "The employer emailed you a verification code and none reached Nori in time. Retry and type the code in Nori when asked, or finish on the employer's page.";

/** HTTP 429: too many requests for now, not a refusal. Nothing was typed, so the queue tries again a little later. */
export const SITE_BUSY_REASON = "The employer's site is too busy right now and did not open the form. Nothing was sent. Try again in a few minutes.";
export function throwIfBusy(status: number | undefined): void {
  if (status === 429) throw new Error(SITE_BUSY_REASON);
}

/** The one and only place the submit gate is decided: not a dry run, ALLOW_REAL_SUBMIT is exactly "true", and Nori sends anything itself (SERVER_SENDS). */
export function submitAllowed(ctx: Pick<DriverContext, "dryRun">): boolean {
  return ctx.dryRun === false && process.env.ALLOW_REAL_SUBMIT === "true" && SERVER_SENDS.size > 0;
}

async function bodyText(page: Page): Promise<string> {
  return page.evaluate("document.body ? document.body.innerText : ''").then(String).catch(() => "");
}

const FIELD_SEL = "input:not([type=hidden]):not([type=submit]):not([type=button]), textarea, select";

async function goto(page: Page, ctx: DriverContext, url: string, firstField: string): Promise<number | undefined> {
  ctx.onEvent("navigate", `Opening ${url}`, { url });
  const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
  // The first field is what matters, not every analytics request settling.
  await page.locator(firstField).first().waitFor({ state: "attached", timeout: FIRST_FIELD_TIMEOUT }).catch(() => {});
  await waitForHydration(page);
  return res?.status();
}

/**
 * A bot check or a refusal in place of the page. A check that clears on its own (Cloudflare often passes a browser after
 * a few seconds) gets that long, untouched; one still showing is a captcha for the person. A refusal (403, Access Denied)
 * is blocked: no one can pass it in the live view.
 */
async function botWall(page: Page, status: number | undefined): Promise<"captcha" | "blocked" | null> {
  const showing = async () => {
    const text = await bodyText(page);
    const title = await page.title().catch(() => "");
    return BOT_CHECK_RE.test(title) || (text.length < 1500 && BOT_CHECK_RE.test(text));
  };
  if (await showing()) {
    const until = Date.now() + BOT_CHECK_WAIT_MS;
    while (Date.now() < until && (await showing())) await page.waitForTimeout(1000);
    if (await showing()) return "captcha";
    return null;
  }
  const text = await bodyText(page);
  const title = await page.title().catch(() => "");
  if (status === 401 || status === 403 || status === 429 || BLOCKED_RE.test(title) || (text.length < 2000 && BLOCKED_RE.test(text))) return "blocked";
  return null;
}

/**
 * A bot check where the form should be: Cloudflare's / Turnstile's interstitial, a challenge frame, "verify you are
 * human", "press and hold". The text cap keeps a form that merely mentions a captcha from counting; the challenge frame
 * and the title are checked whatever the page's length.
 */
async function botWallInsteadOfForm(page: Page, status: number | undefined): Promise<boolean> {
  if (status === 401 || status === 403 || status === 429) return false;
  const title = await page.title().catch(() => "");
  if (BOT_CHECK_RE.test(title)) return true;
  const challenge = page.frames().some((f) => f !== page.mainFrame() && /challenges\.cloudflare\.com|turnstile|hcaptcha\.com\/captcha|recaptcha\/(api2|enterprise)\/anchor/i.test(f.url()) && !/size=invisible/i.test(f.url()));
  if (challenge) return true;
  const text = await bodyText(page);
  return text.length < 4000 && BOT_CHECK_RE.test(text);
}

/**
 * A server-rendered form (Greenhouse's Remix boards, Next.js pages) shows its fields before React has attached its
 * handlers: an upload or a menu used before then is silently ignored. Wait for the load event (fast: heavy resources are
 * blocked), then for React's own marker on a form field. Pages rendered on the client already pass.
 */
async function waitForHydration(page: Page): Promise<void> {
  await page.waitForLoadState("load", { timeout: 10_000 }).catch(() => {});
  await page.waitForFunction(`(function () {
    var ssr = window.__remixContext || window.__NEXT_DATA__ || document.querySelector('[data-reactroot]');
    if (!ssr) return true;
    var el = document.querySelector('form input:not([type=hidden]), form textarea');
    return !el || Object.keys(el).some(function (k) { return k.indexOf('__react') === 0; });
  })()`, undefined, { timeout: 5000, polling: 100 }).catch(() => {});
}

/**
 * A page can report loaded before its application form mounts (Ashby renders it from script a beat later). Wait, bounded,
 * for evidence of a form: a resume upload, an email box, an Ashby question entry or a form element. Polled with a plain
 * expression rather than page.waitForFunction, whose injected script some sites' CSP refuses.
 */
async function waitForFormMount(page: Page): Promise<void> {
  const mounted = () => page.evaluate(`document.querySelectorAll('[data-field-path], input[type=file], input[type=email], form').length`)
    .then((n) => Number(n) > 0, () => false);
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (await mounted()) return;
    await page.waitForTimeout(200);
  }
}

/** Decline a cookie banner when one covers the form: the privacy-preserving choice, never "accept". */
export async function declineCookies(page: Page): Promise<void> {
  const deny = page.getByRole("button", { name: /^(deny|decline|reject)( all| non-essential| optional)?( cookies)?$|^(use )?only (necessary|essential)( cookies)?$|^necessary only$/i }).first();
  if (await deny.isVisible().catch(() => false)) await deny.click({ timeout: 2000 }).catch(() => {});
}

/** Click an "Apply" button/tab/link when the form is not visible yet. */
async function revealForm(page: Page, ctx: DriverContext, preferred: string[]): Promise<void> {
  if (await runScript<boolean>(page, FORM_VISIBLE_SCRIPT, preferred)) return;
  const candidates = [
    page.getByRole("button", { name: /^\s*apply\b/i }),
    page.getByRole("link", { name: /^\s*apply\b/i }),
    page.getByRole("tab", { name: /apply|application/i }),
  ];
  for (const c of candidates) {
    const first = c.first();
    if (await first.isVisible().catch(() => false)) {
      ctx.onEvent("reveal_form", "Opening the application form");
      await first.click().catch(() => {});
      await page.waitForFunction(`(${FORM_VISIBLE_SCRIPT})(${JSON.stringify(preferred)})`, undefined, { timeout: 8000 }).catch(() => {});
      return;
    }
  }
}

/** Upload the resume through an "Attach" button + file chooser when no file input was found. */
async function attachResumeFallback(page: Page, ctx: DriverContext): Promise<boolean | null> {
  const attach = page.locator("[data-norinote-form]").getByRole("button", { name: /attach|upload/i }).first();
  if (!(await attach.isVisible().catch(() => false))) return null;
  try {
    await attach.evaluate((el) => (el as unknown as { setAttribute(key: string, value: string): void }).setAttribute("data-norinote-attach", ""));
    const upload = await confirmUpload(page, "[data-norinote-attach]", ctx.resumePdfPath, async () => {
      const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: 5000 }), attach.click()]);
      await chooser.setFiles(ctx.resumePdfPath);
    });
    ctx.uploadChecks?.set("[data-norinote-attach]", upload);
    ctx.onEvent("field_filled", "Attached resume through file chooser", { label: "Resume/CV", kind: "file" });
    return true;
  } catch {
    ctx.onEvent("field_error", "The site did not confirm the resume upload", { label: "Resume/CV", kind: "file" }, "warn");
    return false;
  }
}

/** A Next/Continue button of a multi-page form, when there is no submit button on this page. */
async function nextButton(page: Page) {
  if (await findSubmitButton(page)) return null;
  const next = page.locator("[data-norinote-form]").getByRole("button", { name: /^\s*(next|continue|save and continue|next step)\b(?! (slide|image|photo|item|post|article|job|testimonial))/i }).first();
  return (await next.isVisible().catch(() => false)) ? next : null;
}

const base = (started: number) => ({ durationMs: Date.now() - started });

/** In a Finish session the person takes this step in the live view; otherwise the wall parks the application. */
const handOff = (ctx: DriverContext, kind: "captcha" | "account"): Promise<boolean> => (ctx.handoff ? ctx.handoff(kind) : Promise.resolve(false));

export async function fillFlow(page: Page, ctx: DriverContext, opts: FlowOptions): Promise<FillResult> {
  const started = Date.now();
  const timings: Record<string, number> = {};
  ctx.uploadChecks ??= new Map();
  const preferred = opts.preferredForms ?? PREFERRED_FORM_SELECTORS;
  const firstField = opts.firstField ?? FIELD_SEL;
  const derived = opts.formUrl(ctx.applyUrl);
  const targets = [...new Set([derived, ctx.applyUrl].filter((u): u is string => Boolean(u)))];
  const needsUser = (kind: NonNullable<FillResult["needsUser"]>["kind"], reason: string, extra: Partial<FillResult> = {}): FillResult =>
    ({ status: "needs_user", formUrl: page.url(), fields: [], files: [], pending: [], needsUser: { kind, reason }, timings, ...extra, ...base(started) });

  let fields: DiscoveredField[] = [];
  for (const [i, target] of targets.entries()) {
    const t = Date.now();
    const status = await goto(page, ctx, target, firstField);
    const wall = await botWall(page, status);
    if (wall === "captcha") {
      ctx.onEvent("captcha", "A bot check is showing instead of the page; leaving it for the user", { status }, "warn");
      if (!(await handOff(ctx, "captcha"))) return needsUser("captcha", CAPTCHA_REASON);
      // The person passed it: the site's own page loads in its place.
      await page.locator(firstField).first().waitFor({ state: "attached", timeout: FIRST_FIELD_TIMEOUT }).catch(() => {});
      await waitForHydration(page);
    }
    if (wall === "blocked") {
      throwIfBusy(status);
      ctx.onEvent("needs_user", "The site turned automated access away; Nori does not try to get around that", { status }, "warn");
      return needsUser("blocked", BLOCKED_REASON);
    }
    if (opts.beforeDiscover) await opts.beforeDiscover(page, ctx);
    await declineCookies(page);
    await (opts.revealForm ?? revealForm)(page, ctx, preferred);
    timings.openMs = Date.now() - t;

    if (await runScript<boolean>(page, PASSWORD_SCRIPT)) {
      ctx.onEvent("needs_user", "The site asks for a password; Nori never signs in or creates accounts", undefined, "warn");
      if (!(await handOff(ctx, "account"))) return needsUser("account", ACCOUNT_REASON);
      // The person signed in: open the form again, now with their session.
      await goto(page, ctx, target, firstField);
      if (opts.beforeDiscover) await opts.beforeDiscover(page, ctx);
      await declineCookies(page);
      await (opts.revealForm ?? revealForm)(page, ctx, preferred);
      if (await runScript<boolean>(page, PASSWORD_SCRIPT)) return needsUser("account", ACCOUNT_REASON);
    }
    const captcha = await detectCaptcha(page);
    if (captcha) {
      ctx.onEvent("captcha", `Captcha challenge on load (${captcha}); leaving it for the user`, { captcha }, "warn");
      if (!(await handOff(ctx, "captcha"))) return needsUser("captcha", CAPTCHA_REASON);
    }

    const td = Date.now();
    fields = await discoverFields(page, preferred);
    if (!fields.length) {
      // A client-rendered form (Ashby) can still be mounting when the page reports loaded: give it a moment and look
      // again before calling the form missing. The wait is for evidence of an application form (a resume upload, an
      // email box, an Ashby question entry), not just any input — a jobs page's search box is not the form.
      await waitForFormMount(page);
      await waitForHydration(page);
      fields = await discoverFields(page, preferred);
    }
    if (opts.enrich) fields = await opts.enrich(page, fields);
    timings.discoverMs = Date.now() - td;
    ctx.onEvent("discovered", `Found ${fields.length} fields`, { fields: fields.map((f) => ({ label: f.label, kind: f.kind, required: f.required, widget: f.widget })) });
    if (fields.length) break;

    // No fields can also mean the page is a bot check that rendered in place of the form, or one whose interstitial
    // words are wrapped in the site's own chrome. That is the person's to pass, never a failed run.
    if (await botWallInsteadOfForm(page, status)) {
      ctx.onEvent("captcha", "The page shows a bot check instead of the form; leaving it for the user", undefined, "warn");
      if (!(await handOff(ctx, "captcha"))) return needsUser("captcha", CAPTCHA_REASON);
      fields = await discoverFields(page, preferred);
      if (opts.enrich) fields = await opts.enrich(page, fields);
      if (fields.length) break;
    }
    if (BLOCKED_RE.test(await bodyText(page))) {
      ctx.onEvent("needs_user", "The site turned automated access away; Nori does not try to get around that", undefined, "warn");
      return needsUser("blocked", BLOCKED_REASON);
    }
    if (i < targets.length - 1) ctx.onEvent("form_not_found", "No form at the derived address; trying the posting URL", { url: target }, "warn");
  }
  if (!fields.length) {
    return { status: "failed", formUrl: page.url(), fields: [], files: [], pending: [], error: "No application form fields found", timings, ...base(started) };
  }

  const formUrl = page.url();
  const all: FillOutcome = { filled: [], pending: [], files: [], strategies: {}, unresolved: [], healed: false, timings: { filesMs: 0, textMs: 0, choicesMs: 0, validateMs: 0 } };
  const seenAll = new Set<string>();
  for (let pageNo = 1, round = 0; ; round++) {
    const manual = manualUploadReason(fields);
    if (manual) return needsUser("other", manual, { formUrl, fields: all.filled, files: all.files });
    for (const f of fields) seenAll.add(f.selector);
    const out = await fillFields(page, ctx, fields, ctx.strategyHints ?? {});
    if (out.uploadFailed) return uploadBlocked(needsUser("other", "", { fields: [...all.filled, ...out.filled] }));
    appendReceipts(all, out);
    all.pending.push(...out.pending);
    all.unresolved.push(...out.unresolved);
    Object.assign(all.strategies, out.strategies);
    all.healed ||= out.healed;
    for (const k of Object.keys(out.timings) as (keyof FillOutcome["timings"])[]) all.timings[k] += out.timings[k];
    if (out.pending.length) break;
    // An answer can reveal follow-up fields (Greenhouse shows Race after the Hispanic/Latino answer): fill those too.
    if (round < 3) {
      // A replacement upload control can have a new selector and widget text but the same enriched label.
      let current = await discoverFields(page, preferred);
      if (opts.enrich) current = await opts.enrich(page, current);
      const revealed = current.filter((f) => !seenAll.has(f.selector) && !all.filled.some((x) => x.label === f.label));
      if (revealed.length) {
        ctx.onEvent("revealed_fields", `${revealed.length} follow-up field(s) appeared`, { labels: revealed.map((f) => f.label) });
        fields = revealed;
        continue;
      }
    }
    const next = await nextButton(page);
    if (!next) break;
    const control = await ctx.checkpoint?.();
    if (control === "cancel") return needsUser("other", "You stopped the live view.");
    if (control === "resume") {
      fields = await discoverFields(page, preferred);
      if (opts.enrich) fields = await opts.enrich(page, fields);
      continue;
    }
    pageNo++;
    if (pageNo > PAGE_CAP) {
      return needsUser("other", `The form has more than ${PAGE_CAP} pages; finish it yourself.`, { fields: all.filled, files: all.files });
    }
    const before = new Set(fields.map((f) => f.selector));
    ctx.onEvent("next_page", `Going to page ${pageNo} of the form`);
    if (!await uploadsConfirmed(ctx)) return uploadBlocked(needsUser("other", "", { fields: all.filled }));
    await next.click({ timeout: 4000 });
    ctx.uploadChecks?.clear();
    await page.waitForFunction(`document.querySelectorAll(${JSON.stringify(FIELD_SEL)}).length > 0`, undefined, { timeout: 8000 }).catch(() => {});
    fields = await discoverFields(page, preferred);
    if (opts.enrich) fields = await opts.enrich(page, fields);
    fields = fields.filter((f) => !before.has(f.selector) || !all.filled.some((x) => x.label === f.label));
    if (!fields.length) break;
  }
  timings.filesMs = all.timings.filesMs;
  timings.textMs = all.timings.textMs;
  timings.choicesMs = all.timings.choicesMs;
  timings.validateMs = all.timings.validateMs;
  const { filled, files } = all;
  const pending: PendingQuestion[] = dedupePending(all.pending);

  const attachment = !files.length && ctx.resumePdfPath && !fields.some((f) => f.manualUpload) && !pending.some((p) => p.type === "file")
    ? await attachResumeFallback(page, ctx) : null;
  if (attachment === false || !await uploadsConfirmed(ctx)) {
    return uploadBlocked(needsUser("other", "", { fields: filled }));
  }
  if (attachment) {
    files.push({ label: "Resume/CV", path: ctx.resumePdfPath });
    filled.push({ label: "Resume/CV", value: path.basename(ctx.resumePdfPath), kind: "file" });
  }
  timings.readyMs = Date.now() - started;
  ctx.onEvent("timing", `Form ready in ${(timings.readyMs / 1000).toFixed(1)} s`, { ...timings, fields: filled.length });
  const extra = { strategies: all.strategies, healed: all.healed, timings };

  const captcha = pending.length ? null : await detectCaptcha(page);
  if (captcha) {
    ctx.onEvent("captcha", `Captcha challenge (${captcha}); leaving it for the user`, { captcha }, "warn");
    if (!(await handOff(ctx, "captcha"))) return needsUser("captcha", CAPTCHA_REASON, { formUrl, fields: filled, files, pending, ...extra });
  }
  if (await runScript<string | null>(page, EMAIL_CODE_SCRIPT).catch(() => null)) {
    ctx.onEvent("verification", "The site asks for an emailed code before submit", undefined, "warn");
    return needsUser("verification_code", EMAIL_CODE_REASON, { formUrl, fields: filled, files, pending, ...extra });
  }
  if (pending.length) {
    ctx.onEvent("needs_user", `${pending.length} question(s) need the user`, { pending: pending.map((p) => p.text), unresolved: all.unresolved }, "warn");
    const n = pending.length;
    const why = all.unresolved.length ? ` (${all.unresolved.length} could not be set on the page)` : "";
    return needsUser("questions", `The form asks ${n} required question${n === 1 ? "" : "s"} Nori has no answer for${why}.`, { formUrl, fields: filled, files, pending, ...extra });
  }
  return { status: "filled", formUrl, fields: filled, files, pending: [], ...extra, ...base(started) };
}

function dedupePending(list: PendingQuestion[]): PendingQuestion[] {
  const seen = new Set<string>();
  return list.filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
}

type Outcome = "blocked" | "confirmed" | "verify" | "errors" | "captcha" | "timeout";

/** Proof the employer's site took the application: its own words, or the address of its receipt page. */
type Receipt = { text?: string; url?: string; box?: boolean };

export type AfterSubmit = {
  startUrl: string;
  ms: number;
  /** The answer to the submit request, null when none came. */
  response: Promise<Response | null>;
  /** Receipt-like messages that were on the page before the click ("Thank you for your interest"): never proof. */
  seen: readonly string[];
  receiptUrl?: RegExp;
  receiptBox?: string;
  refusalBox?: string;
  rejection?: RegExp;
  returnedForm?: string;
  frame?: FlowOptions["frame"];
  /** A code was just typed: the same prompt still showing means "wrong code" only once the site refused the request. */
  codeEntered?: boolean;
};

const ERRORS_LAST_MS = 3000;
const pathOf = (url: string) => { try { return new URL(url).pathname; } catch { return url; } };

const receiptsOn = (root: Page): Promise<string[]> => runScript<string[]>(root, RECEIPTS_SCRIPT);

/** The page or frame that holds the form. */
const formOf = async (page: Page, frame: FlowOptions["frame"]): Promise<Page> => (await frame?.().catch(() => null)) ?? page;

/** Receipt-like messages on the page and in the frame it embeds the form in. */
async function receiptsAround(page: Page, form: Page): Promise<string[]> {
  return form === page ? receiptsOn(page) : [...await receiptsOn(page).catch(() => []), ...await receiptsOn(form).catch(() => [])];
}

/** The words in one of the system's own boxes when it shows, or null. */
async function boxText(form: Page, selector: string | undefined): Promise<string | null> {
  const box = selector ? form.locator(selector).first() : null;
  if (!box || !(await box.isVisible().catch(() => false))) return null;
  return (await box.innerText().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 500) || "The site shows its own message";
}
/** A receipt that was not there before the click, or null. */
async function freshReceipt(page: Page, after: Pick<AfterSubmit, "startUrl" | "seen" | "receiptUrl" | "receiptBox" | "frame">): Promise<Receipt | null> {
  const form = await formOf(page, after.frame);
  const own = await boxText(form, after.receiptBox);
  if (own) return { text: own, box: true };
  const text = (await receiptsAround(page, form)).find((t) => !after.seen.includes(t));
  const url = form.url();
  const onReceiptPage = !!after.receiptUrl && after.receiptUrl.test(pathOf(url)) && !after.receiptUrl.test(pathOf(after.startUrl));
  return text || onReceiptPage ? { ...(text ? { text } : {}), ...(onReceiptPage ? { url } : {}) } : null;
}

/**
 * Race what can happen after the click: a fresh receipt against a rejection, a captcha challenge, an email-code prompt or
 * error text. A 2xx answer or a form that went away is not success by itself (a login page or an error page does the
 * same), so the race then keeps looking for the receipt until time runs out. Event-driven waits; a short poll only reads
 * the page state when something happened.
 */
export async function raceAfterSubmit(page: Page, after: AfterSubmit): Promise<Outcome> {
  const deadline = Date.now() + after.ms;
  let answered: Response | null = null;
  let settled = false;
  let errorsSince: number | null = null;
  void after.response.then((r) => { answered = r; settled = true; });
  const refused = () => answered !== null && answered.status() >= 400;
  const tick = () => new Promise((r) => setTimeout(r, 250));
  // Once the site has answered, the page changes within moments: look more often.
  const signal = (form: Page) => {
    const timeout = settled ? 500 : 2000;
    return Promise.race([
      settled ? new Promise(() => {}) : after.response,
      form.waitForURL((u) => u.toString() !== after.startUrl, { timeout }).catch(() => {}),
      form.locator("[data-norinote-form]").waitFor({ state: "detached", timeout }).catch(() => {}),
      form.getByText(CONFIRM_RE).first().waitFor({ state: "visible", timeout }).catch(() => {}),
    ]);
  };
  const look = async (): Promise<Outcome | null> => {
    await signal(await formOf(page, after.frame)).catch(() => {});
    try {
      const form = await formOf(page, after.frame);
      const text = await bodyText(form);
      const no = await boxText(form, after.refusalBox);
      if (no ? !UNSURE_RE.test(no) : after.rejection?.test(text)) return "blocked";
      if (no) return "errors";
      if (await detectCaptcha(page)) return "captcha";
      const receipt = await freshReceipt(page, after);
      if (receipt?.url || receipt?.box) return "confirmed";
      if (await runScript<string | null>(form, EMAIL_CODE_SCRIPT)) {
        if (!after.codeEntered || refused()) return "verify";
      } else {
        if (receipt) return "confirmed";
        const marked = await form.locator("[data-norinote-form]").count();
        // A fresh copy of the form, in a new page, is the site's way of saying no.
        if (after.returnedForm && settled && !marked && (await form.locator(after.returnedForm).count()) > 0) return "errors";
        const formGone = marked === 0 || form.url() !== after.startUrl;
        // An error left over from before the click may still show while a slow site answers: it has to last.
        const wrong = (await runScript<number>(form, ERRORS_SCRIPT)) > 0 || (FAIL_TEXT_RE.test(text) && !formGone);
        errorsSince = wrong ? errorsSince ?? Date.now() : null;
        if (errorsSince !== null && (refused() || Date.now() - errorsSince >= ERRORS_LAST_MS)) return "errors";
      }
    } catch {
      // Navigation in progress; the next signal will tell.
    }
    await tick();
    return null;
  };
  // A form that goes out as a page load holds every read of the page until the site answers, so the time limit is kept out here.
  while (Date.now() < deadline) {
    let timer: NodeJS.Timeout | undefined;
    const outcome = await Promise.race([look(), new Promise<null>((resolve) => { timer = setTimeout(resolve, deadline - Date.now(), null); })]);
    clearTimeout(timer);
    if (outcome) return outcome;
  }
  await stopLoading(page);
  return "timeout";
}

/** Give up on a page load that never got an answer, so the page can be read (and photographed) again. */
async function stopLoading(page: Page): Promise<void> {
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Page.stopLoading");
    await cdp.detach();
  } catch { /* the page is gone, or not Chromium */ }
}

async function enterCode(page: Page, code: string): Promise<void> {
  const n = await runScript<number>(page, CODE_INPUTS_SCRIPT);
  if (n <= 1) {
    await page.locator('[data-norinote-code="0"]').fill(code);
    return;
  }
  const chars = code.replace(/\s+/g, "").split("");
  for (let i = 0; i < Math.min(n, chars.length); i++) await page.locator(`[data-norinote-code="${i}"]`).fill(chars[i]!);
}

async function clickSubmit(form: Page, ctx: DriverContext): Promise<string> {
  if (!submitAllowed(ctx)) throw new Error("Refusing to submit: dryRun is set or ALLOW_REAL_SUBMIT is not \"true\"");
  const btn = await findSubmitButton(form);
  if (!btn) throw new Error("Submit button not found");
  await ctx.recordSubmitClick();
  ctx.onEvent("submit", `Clicking "${btn.label}"`, { label: btn.label });
  // A plain form post is a page load: waiting for it here would hide a site that never answers behind a click that "failed".
  await btn.locator.click({ noWaitAfter: true });
  return btn.label;
}

const NOT_SUBMIT = /recaptcha|hcaptcha|cdn-cgi|google|analytics|segment|sentry|datadog/i;

/**
 * The submit request: a POST, PUT or GraphQL mutation to the form's own site (not analytics, a captcha or a bot check). A
 * part of the form's own address says nothing: companies are called Datadog, Segment and Acme Analytics.
 */
export function isSubmitRequest(req: Pick<Request, "method" | "url">, formUrl: string): boolean {
  if (!["POST", "PUT"].includes(req.method())) return false;
  try {
    const to = new URL(req.url());
    const site = new URL(formUrl).hostname.split(".").slice(-2).join(".");
    const own = new Set(formUrl.split(/[/?&=#]/));
    const rest = [to.hostname, ...to.pathname.split("/")].filter((part) => !own.has(part)).join("/");
    return to.hostname.endsWith(site) && !NOT_SUBMIT.test(rest);
  } catch {
    return false;
  }
}

const waitForSubmitResponse = (page: Page, isSubmit: (r: Request) => boolean, ms: number): Promise<Response | null> =>
  page.waitForResponse((r) => isSubmit(r.request()), { timeout: ms }).catch(() => null);

/**
 * Send the filled form that `fillFlow` left on this page. `submitted` is returned only with proof: a receipt message that
 * was not there before the click, or the system's own receipt page. Every other ending after the click keeps the click
 * mark and goes to the person, with what the site said when it said anything.
 */
export async function submitFlow(page: Page, ctx: DriverContext, opts: Pick<FlowOptions, "name" | "submitRejection" | "receiptUrl" | "receiptBox" | "refusalBox" | "submitRequest" | "singleClick" | "frame" | "returnedForm">): Promise<SubmitResult> {
  const started = Date.now();
  if (!submitAllowed(ctx)) {
    ctx.onEvent("submit_refused", "Not submitting: dry run, or ALLOW_REAL_SUBMIT is not \"true\"", undefined, "warn");
    return { status: "failed", submitClicked: false, error: "Refusing to submit: dryRun is set or ALLOW_REAL_SUBMIT is not \"true\"", ...base(started) };
  }
  let clicked = false;
  let usedCode = false;
  const form = () => formOf(page, opts.frame);
  const refusal = async () => boxText(await form(), opts.refusalBox);
  const rejected = async () => { const no = await refusal(); return no ? !UNSURE_RE.test(no) : opts.submitRejection?.test(await bodyText(page)); };
  const forPerson = (kind: "captcha" | "blocked" | "verification_code" | "other", reason: string): SubmitResult =>
    ({ status: "needs_user", submitClicked: true, usedCode, finalUrl: page.url(), needsUser: { kind, reason }, ...base(started) });
  const blocked = async (): Promise<SubmitResult> => {
    const no = await refusal();
    const reason = `The site rejected this submission${no ? ` (“${no}”)` : ""}. Send it from your own Chrome.`;
    ctx.onEvent("blocked", reason, undefined, "warn");
    return forPerson("blocked", reason);
  };
  try {
    const first = await form();
    const startUrl = first.url();
    const isSubmit = (r: Request) => isSubmitRequest(r, startUrl) && (opts.submitRequest?.test(r.url()) ?? true);
    const answer = (ms: number) => waitForSubmitResponse(page, isSubmit, ms);
    const seen = await receiptsAround(page, first).catch(() => []);
    const race = (over: Partial<AfterSubmit> & Pick<AfterSubmit, "response">) =>
      raceAfterSubmit(page, { startUrl, ms: ctx.answerWaitMs ?? 25_000, seen, receiptUrl: opts.receiptUrl, receiptBox: opts.receiptBox, refusalBox: opts.refusalBox, rejection: opts.submitRejection, returnedForm: opts.returnedForm, frame: opts.frame, ...over });
    const response = answer(25_000);
    await clickSubmit(first, ctx);
    clicked = true;
    let state = await race({ response });

    if (state === "verify") {
      usedCode = true;
      ctx.onEvent("verification", "Site asked for an emailed verification code");
      const code = ctx.waitForCode ? await ctx.waitForCode(opts.name) : null;
      if (!code) return forPerson("verification_code", EMAIL_CODE_REASON);
      await enterCode(await form(), code);
      ctx.onEvent("verification", "Entered verification code");
      const again = answer(25_000);
      await clickSubmit(await form(), ctx);
      state = await race({ response: again, codeEntered: true });
      if (state === "verify") {
        ctx.onEvent("verification", WRONG_CODE_REASON, undefined, "warn");
        return forPerson("verification_code", WRONG_CODE_REASON);
      }
    }

    if (state === "blocked") return await blocked();
    if (state === "captcha" || (await detectCaptcha(page))) {
      ctx.onEvent("captcha", "Captcha challenge after submit; leaving it for the user", undefined, "warn");
      // Most sites send the form from the captcha's own callback, while the person still has the page.
      let sent = false;
      const watch = (req: Request) => { sent ||= isSubmit(req); };
      page.on("request", watch);
      try {
        if (!(await handOff(ctx, "captcha"))) return await rejected() ? await blocked() : forPerson("captcha", CAPTCHA_REASON);
        state = await race({ ms: 10_000, response: answer(10_000) });
      } finally {
        page.off("request", watch);
      }
      // Nothing went out and the form is still there: send it. Once a request has left, never a second one.
      if (!opts.singleClick && !sent && state === "timeout" && (await (await form()).locator("[data-norinote-form]").count().catch(() => 0)) > 0) {
        if (await rejected()) return await blocked();
        const again = answer(25_000);
        await clickSubmit(await form(), ctx);
        state = await race({ response: again });
      }
      if (state === "blocked") return await blocked();
      if (state === "captcha" || (await detectCaptcha(page))) return forPerson("captcha", CAPTCHA_REASON);
    }

    if (await rejected()) return await blocked();
    const receipt = state === "confirmed" ? await freshReceipt(page, { startUrl, seen, receiptUrl: opts.receiptUrl, receiptBox: opts.receiptBox, frame: opts.frame }) : null;
    if (receipt) {
      const confirmationText = receipt.text ?? "The site opened its confirmation page";
      ctx.onEvent("submitted", confirmationText, { submitMs: Date.now() - started, ...(receipt.url ? { receiptUrl: receipt.url } : {}) });
      return { status: "submitted", submitClicked: true, usedCode, confirmationText, finalUrl: page.url(), ...base(started) };
    }
    if (state === "errors") {
      const no = await refusal();
      const said = no ? [no] : await runScript<string[]>(await form(), REFUSED_FIELDS_SCRIPT).catch(() => []);
      const reason = `${no ? UNSURE_BY_SITE : REFUSED_BY_SITE}${said.length ? ` (${said.join("; ")})` : ""}. Nothing shows that it was sent: check the employer’s site, then tell Nori whether it went through.`;
      ctx.onEvent("submit_refused_by_site", reason, { said }, "warn");
      return forPerson("other", reason);
    }
    ctx.onEvent("submit_unconfirmed", UNCONFIRMED_REASON, { state }, "warn");
    return forPerson("other", UNCONFIRMED_REASON);
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    ctx.onEvent("error", error, undefined, "error");
    return { status: "failed", submitClicked: clicked, usedCode, error, ...base(started) };
  }
}
