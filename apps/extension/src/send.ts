/**
 * Automatic sending, on the employer's page: when the form is filled, ask what is missing, press the site's own Submit once Nori's
 * server says yes, and read what the page answers (docs/applying.md, "Automatic sending").
 *
 * A check for humans is the person's: this waits until it is gone. The press is a plain `click()`. What Nori does not know the person
 * fills in here; once nothing is missing and they have stopped, Nori counts down and sends it, unless they press Stop.
 */
import { UNSURE_RE } from "../../../packages/apply/src/dom.js";
import { openQuestions } from "./form.js";
import { ask, wait } from "./wait.js";

/** Page scripts of the apply engine, written out by build.mjs: one reading of a page, on the server and here. */
declare const noriPage: { captcha(): string | null; findSubmit(): string | null; codeInputs(): number; refusedFields(): string[] };

export type SendPage = {
  /** `action`: a button in the note. */
  note(text: string, action?: { label: string; run(): void }): void;
  receipts(): string[];
  refusal(): string | null;
  confirmation(seen: string[]): string | null;
  askedForCode(): boolean;
  hasForm(): boolean;
  /** Fills what came up since the last pass. How many answers went in. */
  more(): Promise<number>;
  confirmed(text: string): Promise<void>;
};

const tell = (auto: "filling" | "needs_captcha" | "needs_page" | "stopped" | "resumed", message?: string) => ask({ auto, message: message?.slice(0, 500) });

/** When the person last did something on this page. The tab's own answers to Nori's clicks do not count. */
let touched = 0, theirPress = false, theirPresses = 0;
/** They pressed Submit themselves: the page's own watch follows that one. */
export const personPressed = () => { touched = Date.now(); theirPress = true; theirPresses++; };
/** What became of a press, said until Nori has it. A later press ends that: this answer is not about it. */
export async function tellResult(result: "refused" | "unsure", message: string) {
  const press = theirPresses, said = async () => await ask({ result, message }) !== false;
  if (await said()) return;
  void (async () => { do await pause(10_000); while (press === theirPresses && !await said()); })();
}
const theirs = (event: Event) => {
  if (event.isTrusted && event.target instanceof Element && event.target.closest("input,select,textarea,button,label,a,[role]") && !event.target.closest("[data-nori-note]")) touched = Date.now();
};
export function watchPerson() {
  for (const type of ["pointerdown", "keydown", "change"]) document.addEventListener(type, theirs, { capture: true });
}

/** Word from the worker: this application is not Nori's to send any more. */
let stopped = false;
export const stop = () => { stopped = true; };
/** The person pressed Stop. It holds until their "Send it now", also when the page loads again. */
let halted = false;
export const startStopped = () => { halted = true; };
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** A check for humans that is not passed yet. A box that was ticked stays on the page, with its answer in a hidden field. */
const captcha = () => !!noriPage.captcha()
  && !Array.from(document.querySelectorAll<HTMLInputElement>("[name=g-recaptcha-response],[name=h-captcha-response],[name=cf-turnstile-response]")).some(el => el.value);

async function passedByPerson(page: SendPage) {
  page.note("A check for humans is waiting for you. Nori goes on once you have passed it.");
  await tell("needs_captcha", "A check for humans. Only you can do this one.");
  // Whoever passes it looks at this tab, so its own slow timer is fast enough.
  while (captcha() && !stopped && !theirPress) await pause(1000);
  if (stopped || theirPress) return;
  page.note("Thank you. Nori goes on.");
  await tell("filling");
}

/** Seconds between the last thing the person did and the press. Long enough to read, and to press Stop. */
const COUNT = 5;
/** Still typing, or thinking about it: a box they are in gets longer. */
const quiet = () => Date.now() - touched > (!document.hidden && document.activeElement?.matches("input:not([type=checkbox],[type=radio],[type=file]),textarea,[contenteditable=true]") ? 8000 : 2500);

/** The person filled in something here: they see that it goes out now. False: they went on, or pressed Stop. */
async function countDown(page: SendPage): Promise<boolean> {
  while (!quiet()) { if (stopped || theirPress) return false; await wait(500); }
  const last = touched;
  for (let left = COUNT; left > 0; left--) {
    page.note(`Everything is filled in. Sending in ${left}…`, STOP);
    for (let i = 0; i < 4; i++) {
      await wait(250);
      if (stopped || theirPress || halted || touched !== last) return false;
    }
  }
  return true;
}
const STOP = { label: "Stop", run: () => { halted = true; } };

/** Until "Send it now". Said to Nori until it is heard: closing Chrome or opening another computer does not undo a Stop. */
async function halt(page: SendPage) {
  page.note("Stopped. Nothing was sent. Change what you like.", { label: "Send it now", run: () => { halted = false; } });
  for (let told = false, next = 0; halted && !stopped && !theirPress; await pause(300)) {
    if (told || Date.now() < next) continue;
    told = await tell("stopped", "You stopped it. Open its tab to send it.") === true;
    next = Date.now() + 5000;
  }
  // All of it is looked at again, perhaps after a change, and that button was their word.
  touched = 0;
  while (!stopped && !theirPress && !halted && await tell("resumed") !== true) await pause(3000);
}

/** "2 things need you: “Visa status” and “Start date”." */
const needs = (left: string[]) => {
  const few = left.slice(0, 2).map(t => `“${t.length > 80 ? t.slice(0, 79) + "…" : t}”`).join(left.length === 2 ? " and " : ", ");
  return left.length === 1 ? `One thing needs you: ${few}.` : `${left.length} things need you: ${few}${left.length > 2 ? ` and ${left.length - 2} more` : ""}.`;
};

/** A page that just loaded. True: there is a form to fill. A check for humans may stand in front of it, and a slow one may still come after Nori said that there is none. */
export async function reached(page: SendPage): Promise<boolean> {
  let said = false;
  for (let end = Date.now() + 20_000; !page.hasForm();) {
    if (stopped) return false;
    if (captcha()) { await passedByPerson(page); end = Date.now() + 20_000; }
    if (!said && Date.now() > end) {
      said = true;
      page.note("I can't find the form on this page. The job may be closed.");
      await tell("needs_page", "Nori could not find the form on this page. The job may be closed.");
    }
    await (said ? pause(1000) : wait(300));
  }
  if (said) await tell("filling");
  return true;
}

/**
 * Ashby stores every answer as it is given, and ignores Submit while it does. A request shows up here once it is answered, so the
 * page has to be quiet for longer than its slowest one took.
 */
let saved = 0, slowest = 0;
function watchSaves() {
  if (!/(^|\.)ashbyhq\.com$/.test(location.hostname)) return;
  saved = Date.now();
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) if (entry.name.includes("/api/non-user-graphql")) { saved = Date.now(); slowest = Math.max(slowest, entry.duration); }
  }).observe({ type: "resource", buffered: true });
}
const storing = () => !!saved && (Date.now() - saved < 3000 + 2 * slowest || !!document.querySelector('[data-field-path] [class*="_loadingIcon"]'));

export async function send(page: SendPage): Promise<void> {
  watchSaves();
  await tell("filling");
  for (;;) {
    // An answer, Nori's or the person's, can bring up the next question.
    do await wait(700); while (!stopped && !theirPress && await page.more() > 0);
    if (stopped) return page.note("Nori has stopped. This application is not being sent.");
    if (theirPress) return;
    if (halted) { await halt(page); continue; }
    if (captcha()) { await passedByPerson(page); continue; }

    const missing = await left();
    if (missing.words) {
      page.note(`${missing.words} Fill it in here. Nori sends the application when nothing is missing.`);
      await tell("needs_page", missing.words);
      show(missing.first);
      for (let words: string | null = missing.words; words && !stopped && !theirPress && !captcha();) {
        await pause(1000);
        const now = await left();
        if (now.words && now.words !== words) { page.note(`${now.words} Fill it in here. Nori sends the application when nothing is missing.`); await tell("needs_page", now.words); }
        words = now.words;
      }
      // Filled in by the person, whatever they used for it: they always get the count.
      touched ||= Date.now();
      if (!stopped && !theirPress) await tell("filling");
      continue;
    }

    if (!noriPage.findSubmit()) {
      page.note("Nori can't find the Submit button. Please check the page and press it yourself.");
      await tell("needs_page", "Nori could not find the Submit button on this page.");
      while (!stopped && !theirPress && !noriPage.findSubmit()) await pause(2000);
      if (!stopped && !theirPress) await tell("filling");
      continue;
    }
    if (storing()) { await wait(500); continue; }
    if (touched) {
      if (!await countDown(page)) continue;
      // What they typed last may have brought something up, or still be on its way to the site.
      if ((await left()).words || captcha() || storing()) continue;
    }
    if (stopped || theirPress || halted) continue;
    const pressed = await press(page);
    if (pressed === "wait") continue;
    if (pressed) await after(page, pressed);
    return;
  }
}

/** What is still required and empty, in words. */
async function left(): Promise<{ words: string | null; first?: Element }> {
  const { questions, rest, controls } = await openQuestions();
  const words = [questions.length ? needs(questions.map(q => q.text)) : [], rest].flat().join(" ");
  return { words: words || null, first: controls[0]?.el };
}
/** The first missing answer comes into view when the person opens the tab. */
function show(first?: Element) {
  const go = () => first?.scrollIntoView({ block: "center" });
  if (!document.hidden) return go();
  document.addEventListener("visibilitychange", go, { once: true });
}

/** What the page said before the press: none of it is an answer to it. */
type Before = { seen: string[]; no: string | null; errors: string[] };

/** Presses Submit when the server has stored the press and said yes. `again`: with an emailed code, for a form that was pressed before. */
async function press(page: SendPage, again = false): Promise<Before | "wait" | null> {
  const last = touched;
  // Stop works up to the press itself.
  page.note("Sending your application…", again ? undefined : STOP);
  const seen = page.receipts(), before = { seen, no: page.refusal(), errors: noriPage.refusedFields() };
  const answer: { press: boolean; why?: string } | null = await ask({ press: { seen } });
  // They pressed Submit while the server was answering: one press is enough, and theirs is watched already.
  if (theirPress) return null;
  if (!answer) {
    page.note("Nori can't be reached. Keep Nori open and signed in in another tab. Nothing was sent.");
    await pause(10_000);
    return "wait";
  }
  if (answer.press) {
    if (halted || touched !== last) {
      // The server has put it down as pressed. It was not, and only the person can say so.
      const words = "You stopped Nori, or changed something, just before it pressed Submit. Nori did not press it. Press Submit here yourself, or tell Nori that it was not sent.";
      page.note(words);
      await tellResult("unsure", words);
      return null;
    }
    noriPage.findSubmit();
    const button = document.querySelector<HTMLElement>("[data-norinote-submit]");
    page.note("Sending your application…");
    button?.click();
    return before;
  }
  if (["paused", "daily_limit", "system_paused", "limit_off"].includes(answer.why ?? "")) {
    page.note({ paused: "Sending is paused.", daily_limit: "Your limit for today is used up. This one goes out tomorrow." }[answer.why!] ?? "Nori does not send this one right now.");
    await pause(15_000);
    return "wait";
  }
  if (answer.why === "stopped") { halted = true; return "wait"; }
  // Pressed already, and the answer to that never came: nobody can say what became of it.
  if (answer.why === "pressed") await tellResult("unsure", "Nori may have pressed Submit already and could not see what the site said. Check your email, then tell Nori whether it was sent.");
  page.note(answer.why === "check" ? "Nori waits until you have read what it wrote, in Nori. Nothing was sent." : "Nori has stopped. Check the page before you press anything.");
  return null;
}

/** What became of the press. `fresh`: it loaded this page, so whatever the page says is the answer. */
export async function after(page: SendPage, { seen, no, errors }: Before, fresh = false): Promise<void> {
  let since = Date.now(), wrong = 0, coded = false;
  const done = async (result: "refused" | "unsure", message: string) => {
    page.note(result === "refused" ? `The site did not take your application: “${message}”. It is not marked as sent.` : message);
    await tellResult(result, message);
  };
  for (;;) {
    await wait(500);
    const text = page.confirmation(seen);
    if (text) return page.confirmed(text);
    const said = page.refusal();
    if (said && said !== no) return done(UNSURE_RE.test(said) ? "unsure" : "refused", UNSURE_RE.test(said) ? `The site could not say whether it took your application: “${said}”. Check your email.` : said);
    // The form again, in a new page: that is a no, when the site says what is wrong.
    const again = fresh && page.hasForm() && !page.askedForCode();
    const words = again ? noriPage.refusedFields().join("; ") : "";
    if (words) return done("refused", words);
    if (captcha()) { await passedByPerson(page); if (stopped || theirPress) return; since = Date.now(); continue; }
    if (again && Date.now() - since > 3000) return done("unsure", "After Submit the site showed the form again and did not say why. Check your email, then tell Nori whether it was sent.");
    // The same prompt stays up for a moment after a code was typed.
    if (page.askedForCode() && (!coded || Date.now() - since > 8000)) {
      if (!await enterCode(page)) return;
      coded = true;
      since = Date.now();
      continue;
    }
    if (page.askedForCode()) continue;
    const now = noriPage.refusedFields().filter(e => !errors.includes(e));
    wrong = now.length ? wrong || Date.now() : 0;
    if (wrong && Date.now() - wrong > 3000) return done("refused", now.join("; "));
    if (Date.now() - since > 60_000) {
      return done("unsure", noriPage.findSubmit() && !coded
        ? "Nori pressed Submit, but the site did not react. Open the tab: if the form is still there, press Submit yourself."
        : "Nori pressed Submit, and the page did not say whether your application arrived. Check your email, then tell Nori whether it was sent.");
    }
  }
}

/** The code the employer emailed, from the person's Nori inbox or typed on the board. False: the person does it on the page. */
async function enterCode(page: SendPage): Promise<boolean> {
  page.note("The employer emailed a code. Nori is looking for it in your Nori inbox.");
  touched = 0;
  for (;;) {
    if (stopped || touched) return false;
    const answer: { code: string | null; waiting?: boolean; gone?: true } | null = await ask({ code: true });
    if (stopped || touched) return false;
    // The person pressed Submit in this form: from then on it is theirs, also the code.
    if (answer?.gone) {
      page.note("The employer emailed a code. Copy it from Nori, type it here and press Submit.");
      await tell("needs_page", "The site wants the emailed code. Type it on the page and press Submit there.");
      return false;
    }
    if (answer?.code) {
      const type = (box: HTMLInputElement, value: string) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, value);
        for (const event of ["input", "change"]) box.dispatchEvent(new Event(event, { bubbles: true }));
      };
      // A code that was wrong is still in the boxes, and only empty ones are looked for.
      for (const box of document.querySelectorAll<HTMLInputElement>("[data-norinote-code]")) type(box, "");
      const n = noriPage.codeInputs();
      if (!n) {
        page.note("Nori has the code but found no box for it. Copy it from Nori, type it here and press Submit.");
        await tell("needs_page", "Nori could not type the emailed code. Type it on the page and press Submit there.");
        return false;
      }
      const chars = n > 1 ? answer.code.replace(/\s+/g, "").split("") : [answer.code];
      chars.slice(0, n).forEach((char, i) => {
        const box = document.querySelector<HTMLInputElement>(`[data-norinote-code="${i}"]`);
        if (box) type(box, char);
      });
      await wait(500);
      for (;;) {
        const pressed = await press(page, true);
        if (pressed !== "wait") return !!pressed;
        if (stopped || touched) return false;
      }
    }
    if (answer && !answer.waiting) page.note("No code has come yet. Type it in Nori, or here and press Submit.");
    await wait(5000);
  }
}
