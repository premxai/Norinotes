import { ASHBY_REJECTION } from "../../../packages/apply/src/dom.js";
import { fillForm, fillLever, fillMenus, until } from "./form.js";
import { samePosting, type Ask, type Bundle } from "./types.js";

declare const noriReceipts: (() => string[]) | undefined;
declare const noriUploadReady: (() => boolean) | undefined;

const state = globalThis as typeof globalThis & { nori?: AbortController; noriAuto?: boolean };
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each question has its own answer
const ask = (msg: Ask): Promise<any> => chrome.runtime.sendMessage(msg).catch(() => null);

/** This page is on the site Nori opened, or is the same posting at another address. */
const mine = (applyUrl: string) => new URL(applyUrl).origin === location.origin || samePosting(location.href, applyUrl);

// Re-filling a wizard step replaces the previous listeners, not the user's values.
function fresh() {
  state.nori?.abort();
  return (state.nori = new AbortController()).signal;
}
const learn = (change: Extract<Ask, { change: unknown }>["change"]) => void ask({ change });

chrome.runtime.onMessage.addListener(function receive(msg, sender, reply) {
  if (sender.url !== chrome.runtime.getURL("popup.html") || !mine(msg.bundle.applyUrl)) return;
  chrome.runtime.onMessage.removeListener(receive);
  void fillAll(msg.bundle, new Set(), fresh()).then(reply);
  return true;
});

async function fillAll(bundle: Bundle, typed: Set<EventTarget>, signal: AbortSignal) {
  // Greenhouse's file box breaks for good when a file arrives before its own page is ready for one.
  if (typeof noriUploadReady === "function") await until(noriUploadReady, 8000);
  const { filled, missing, login } = fillForm(bundle, learn, signal);
  if (login) return { filled, missing, login };
  const lever = await fillLever(bundle, typed);
  const menus = await fillMenus(bundle, typed);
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

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const receipts = () => ((typeof noriReceipts === "function" && noriReceipts()) || []).filter(text => !box?.textContent?.includes(text));

/** Greenhouse may email a code after Submit: the form is not sent until it is typed. */
const askedForCode = () => !!document.querySelector('input[autocomplete="one-time-code"], input[id^="security-input"]');

/**
 * What the employer's page says after the person's own click, or null while it says nothing. A message that was there
 * before the click, a refusal, or a page still asking for a code proves nothing.
 */
function confirmation(applyUrl: string, seen: string[]): string | null {
  if (!samePosting(location.href, applyUrl)) return null;
  if (ASHBY_REJECTION.test(document.body.innerText) || askedForCode()) return null;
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
  const start: { applyUrl: string; clicked: { seen: string[] } | null } | null = await ask({ hello: true });
  if (!start) return;
  const confirmed = async (text: string) => {
    const result: { told: boolean } | null = await ask({ confirmed: { text, url: location.href } });
    note(result?.told ? "Sent. The employer has it, and it is marked as sent in Nori." : "Sent. Open Nori in this browser and it will be marked as sent.");
  };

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

  const bundle: Bundle | null = await ask({ need: true });
  if (!bundle || !mine(bundle.applyUrl)) return note("I couldn't reach Nori. Keep Nori open and signed in in another tab, then reload this page.");
  note("Filling your application…");
  const signal = fresh();
  const typed = new Set<EventTarget>();
  document.addEventListener("input", e => { if (e.isTrusted && e.target) typed.add(e.target); }, { capture: true, signal });
  const { filled, missing: left, login } = await fillAll(bundle, typed, signal);
  if (login) return note("This page asks you to sign in. Do that first, then press the Norinote button in Chrome's toolbar.");
  note(`I filled ${filled} answers. ${bundle.pdf ? "" : "Attach your resume yourself: Nori has no PDF for this job. "}${left > 0 ? `${left} outlined in orange need${left === 1 ? "s" : ""} you. ` : ""}Check everything, then press the site's Submit button yourself.`);

  // Only the person's own press starts the watch. Nori never presses it, and a check for humans is theirs to pass.
  let watch: ReturnType<typeof setInterval> | undefined;
  document.addEventListener("click", event => {
    if (!event.isTrusted || !(event.target instanceof Element) || !isSubmit(event.target) || !samePosting(location.href, start.applyUrl)) return;
    const seen = receipts();
    void ask({ clicked: { seen } });
    clearInterval(watch);
    let told = false;
    watch = setInterval(() => {
      if (!told && askedForCode()) {
        told = true;
        note("The employer emailed you a code. If the form has your Nori address, the code shows on this application's page in Nori. Type it here, then press Submit again.");
      }
      const text = confirmation(start.applyUrl, seen);
      if (!text) return;
      clearInterval(watch);
      void confirmed(text);
    }, 500);
  }, { capture: true, signal });
}

if (!state.noriAuto) {
  state.noriAuto = true;
  void auto();
}
