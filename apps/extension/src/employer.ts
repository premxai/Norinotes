import { ASHBY_RECEIPT_BOX, ASHBY_REFUSAL_BOX, ASHBY_REJECTION, UNSURE_RE } from "../../../packages/apply/src/dom.js";
import { fillForm, fillLever, fillMenus, until } from "./form.js";
import { after, heard, personPressed, reached, send, watchPerson, type SendPage } from "./send.js";
import { samePosting, type Ask, type Bundle } from "./types.js";
import { ask, wait } from "./wait.js";

declare const noriReceipts: (() => string[]) | undefined;
declare const noriUploadReady: (() => boolean) | undefined;
declare const noriPage: { asksForCode(): string | null };

const state = globalThis as typeof globalThis & { nori?: AbortController; noriAuto?: boolean };

/** This page is on the site Nori opened, or is the same posting at another address. */
const mine = (applyUrl: string) => new URL(applyUrl).origin === location.origin || samePosting(location.href, applyUrl);

// Re-filling a wizard step replaces the previous listeners, not the user's values.
function fresh() {
  state.nori?.abort();
  return (state.nori = new AbortController()).signal;
}
const learn = (change: Extract<Ask, { change: unknown }>["change"]) => void ask({ change });

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (sender.id === chrome.runtime.id && !sender.tab && (msg.auto === "stop" || msg.auto === "answered")) heard(msg.auto);
});
chrome.runtime.onMessage.addListener(function receive(msg, sender, reply) {
  if (sender.url !== chrome.runtime.getURL("popup.html") || !mine(msg.bundle.applyUrl)) return;
  chrome.runtime.onMessage.removeListener(receive);
  void fillAll(msg.bundle, new Set(), fresh()).then(reply);
  return true;
});

/** `seen` and `again`: a later pass, for the questions an answer brought up. */
async function fillAll(bundle: Bundle, typed: Set<EventTarget>, signal: AbortSignal, seen = new WeakSet<Element>(), again = false) {
  // Greenhouse's file box breaks for good when a file arrives before its own page is ready for one.
  if (typeof noriUploadReady === "function") await until(noriUploadReady, 8000);
  const { filled, missing, controls, login } = await fillForm(bundle, learn, signal, seen, again);
  if (login) return { filled, missing, login };
  const lever = again ? 0 : await fillLever(bundle, typed);
  const menus = await fillMenus(bundle, typed, controls);
  return { filled: filled + lever + menus.filled, missing: missing - lever - menus.required };
}

/** Nori's note in the corner of the page: what it did, and that Submit is the person's. */
let box: HTMLElement | undefined;
function note(text: string) {
  if (!box?.isConnected) {
    box = document.createElement("div");
    box.setAttribute("role", "status");
    box.style.cssText = "position:fixed;top:16px;right:16px;z-index:2147483647;max-width:300px;padding:12px 14px;border-radius:12px;background:#165848;color:#fff;font:14px/1.45 system-ui;box-shadow:0 6px 24px #0004;cursor:pointer";
    box.title = "Click to hide";
    box.addEventListener("click", () => box?.remove());
    document.body.append(box);
  }
  box.textContent = "Nori: " + text;
}

/** The words in one of Ashby's own boxes when it shows. The company can write them, so the box counts, not the words. */
const boxText = (selector: string) => {
  const el = Array.from(document.querySelectorAll<HTMLElement>(selector)).find(e => e.getClientRects().length);
  return el ? el.innerText.replace(/\s+/g, " ").trim().slice(0, 500) || "The site shows its own message" : null;
};
const receipts = () => [boxText(ASHBY_RECEIPT_BOX) ?? [], (typeof noriReceipts === "function" && noriReceipts()) || []].flat().filter(text => !box?.textContent?.includes(text));
/** The page's own words, without Nori's note: that may quote a refusal. */
const pageText = () => document.body.innerText.replace(box?.isConnected ? box.innerText : "", "");
/** Ashby said no, in its own words. */
const refusal = () => boxText(ASHBY_REFUSAL_BOX) ?? ASHBY_REJECTION.exec(pageText())?.[0] ?? null;

/** Greenhouse may email a code after Submit: the form is not sent until it is typed. */
const askedForCode = () => !!document.querySelector('input[autocomplete="one-time-code"], input[id^="security-input"]') || !!noriPage.asksForCode();

/**
 * What the employer's page says after the person's own click, or null while it says nothing. A message that was there
 * before the click, a refusal, or a page still asking for a code proves nothing.
 */
function confirmation(applyUrl: string, seen: string[]): string | null {
  if (!samePosting(location.href, applyUrl)) return null;
  if (refusal() || askedForCode()) return null;
  const text = receipts().find(t => !seen.includes(t));
  // Lever's and Greenhouse's own receipt pages are proof whatever a company wrote on them.
  if ((/lever\.co$/.test(location.hostname) && /^\/[^/]+\/[^/]+\/thanks\/?$/.test(location.pathname))
    || (/greenhouse\.io$/.test(location.hostname) && /^\/([^/]+\/jobs\/\d+|embed\/job_app)\/confirmation\/?$/.test(location.pathname))) return text ?? "The site opened its confirmation page";
  return text ?? null;
}

const SUBMIT = "#btn-submit, .ashby-application-form-submit-button, button[type=submit], input[type=submit]";
const isSubmit = (target: Element) => !!target.closest(SUBMIT) || /\bsubmit\b|^\s*(send|apply)\b/i.test(target.closest("button")?.innerText ?? "");
const hasForm = () => !!document.querySelector("input[type=file], input[type=email]");

async function auto() {
  const start: { applyUrl: string; clicked: { seen: string[] } | null; auto: boolean } | null = await ask({ hello: true });
  if (!start) return;
  if (start.auto) watchPerson();
  let over = false;
  const confirmed = async (text: string) => {
    if (over) return;
    over = true;
    const result: { told: boolean } | null = await ask({ confirmed: { text, url: location.href } });
    note(result?.told ? "Sent. The employer has it, and it is marked as sent in Nori." : "Sent. Open Nori in this browser and it will be marked as sent.");
  };

  const signal = fresh();
  const typed = new Set<EventTarget>();
  const seen = new WeakSet<Element>();
  let bundle: Bundle | null = null;
  const page: SendPage = {
    note, receipts, refusal, askedForCode, confirmed, hasForm,
    confirmation: before => confirmation(start.applyUrl, before),
    more: async () => (await fillAll(bundle!, typed, signal, seen, true)).filled,
    again: async controls => {
      bundle = await ask({ need: true }) ?? bundle;
      for (const el of controls) seen.delete(el);
      await fillAll(bundle!, typed, signal, seen, true);
    },
  };
  // The person's own press starts this watch. Nori's press, if they asked for it, has its own (send.ts).
  let watch: ReturnType<typeof setInterval> | undefined;
  document.addEventListener("click", event => {
    if (!event.isTrusted || !(event.target instanceof Element) || !isSubmit(event.target) || !samePosting(location.href, start.applyUrl)) return;
    const before = receipts();
    let no = refusal();
    personPressed();
    void ask({ clicked: { seen: before } });
    clearInterval(watch);
    let told = false, noted = false;
    // A code box that was there already belongs to this press. One that comes up now holds the form, and gets time for the mail.
    const at = Date.now(), entered = askedForCode();
    // Only an application of the sending line has someone waiting for this (docs/applying.md).
    const say = (result: "refused" | "unsure", message: string) => { if (start.auto) void ask({ result, message }); };
    watch = setInterval(() => {
      const now = refusal();
      if (!told && Date.now() - at > (askedForCode() && !entered ? 600_000 : 60_000)) {
        told = true;
        say("unsure", "You pressed Submit, and the page did not say whether your application arrived. Check your email, then tell Nori whether it was sent.");
      }
      if (now && now !== no) {
        say(UNSURE_RE.test(now) ? "unsure" : "refused", now);
        note(UNSURE_RE.test(now) ? `The site could not say whether it took your application: “${now}”. Check your email before you send it again.`
          : `The site did not take your application: “${now}”. It is not marked as sent.`);
      }
      no = now;
      if (!noted && askedForCode()) {
        noted = true;
        note("The employer emailed you a code. If the form has your Nori address, the code shows on this application's page in Nori. Type it here, then press Submit again.");
      }
      const text = confirmation(start.applyUrl, before);
      if (!text) return;
      clearInterval(watch);
      void confirmed(text);
    }, 500);
  }, { capture: true, signal });

  // What the page says after Nori's press comes first. Whatever is left after a no is the person's.
  let nori = start.auto, before = "";
  if (nori && start.clicked) {
    await after(page, { seen: start.clicked.seen, no: null, errors: [] }, true);
    if (over || !hasForm()) return;
    nori = false;
    await ask({ form: true }); // that press is used up
    start.clicked = null;
    before = (box?.textContent ?? "").replace(/^Nori: /, "") + " ";
  }
  if (nori && !await reached(page)) return;

  const until = Date.now() + 20_000;
  while (!hasForm()) {
    const text = start.clicked && confirmation(start.applyUrl, start.clicked.seen);
    if (text) return confirmed(text);
    if (Date.now() > until) return note(start.clicked
      ? "This page doesn't say whether your application arrived. Check your email before sending it again."
      : "I can't find the form on this page. The job may be closed.");
    await wait(300);
  }
  if (start.clicked) await ask({ form: true });

  bundle = await ask({ need: true }) as Bundle | null;
  for (let i = 0; nori && !bundle && i < 6; i++) { await wait(5000); bundle = await ask({ need: true }); }
  if (nori && (!bundle || !mine(bundle.applyUrl))) await ask({ auto: "needs_page", message: "Nori could not fetch your answers for this form. Reload its tab, or cancel it." });
  if (!bundle || !mine(bundle.applyUrl)) return note("I couldn't reach Nori. Keep Nori open and signed in in another tab, then reload this page.");
  note("Filling your application…");
  document.addEventListener("input", e => { if (e.isTrusted && e.target) typed.add(e.target); }, { capture: true, signal });
  const { filled, missing: left, login } = await fillAll(bundle, typed, signal, seen);
  if (nori) note(`I filled ${filled} answers. Nori sends this application once everything is filled in. You don't need to stay here.`);
  else if (login) return note("This page asks you to sign in. Do that first, then press the Norinote button in Chrome's toolbar.");
  else note(`${before}I filled ${filled} answers. ${bundle.pdf ? "" : "Attach your resume yourself: Nori has no PDF for this job. "}${left > 0 ? `${left} outlined in orange need${left === 1 ? "s" : ""} you. ` : ""}Check everything, then press the site's Submit button yourself.`);

  // An answer, Nori's or the person's, can bring up another question. Only what is new is filled.
  let passes = 0, later: ReturnType<typeof setTimeout> | undefined, busy = false;
  const more = async () => {
    if (busy) return look();
    if (signal.aborted || passes++ >= 30) return changes.disconnect();
    busy = true;
    const next = await fillAll(bundle!, typed, signal, seen, true).finally(() => { busy = false; });
    if (next.filled || next.missing > 0) note(`A new question came up. ${next.filled ? "I filled in your answer. " : ""}${next.missing > 0 ? "What is outlined in orange needs you. " : ""}Check everything, then press the site's Submit button yourself.`);
  };
  const look = () => { clearTimeout(later); later = setTimeout(() => void more(), 400); };
  const changes = new MutationObserver(look);
  const watchChanges = () => {
    changes.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "class"] });
    signal.addEventListener("abort", () => changes.disconnect());
    look();
  };

  if (nori) await send(page);
  if (!over) watchChanges();
}

if (!state.noriAuto) {
  state.noriAuto = true;
  auto().catch(async error => {
    // Without a word from here the board would show it as being filled for good. A press that was made keeps its own state.
    await ask({ auto: "needs_page", message: "Nori could not fill in this form. Open its tab and finish it there." }).catch(() => {});
    throw error;
  });
}
