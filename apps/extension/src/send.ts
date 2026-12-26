/**
 * Automatic sending, on the employer's page: when the form is filled, ask what is missing, press the site's own Submit once Nori's
 * server says yes, and read what the page answers (docs/applying.md, "Automatic sending").
 *
 * A check for humans is the person's: this waits until it is gone. The press is a plain `click()`. A page the person works on
 * themselves is theirs to submit.
 */
import { UNSURE_RE } from "../../../packages/apply/src/dom.js";
import { openQuestions } from "./form.js";
import { ask, wait } from "./wait.js";

/** Page scripts of the apply engine, written out by build.mjs: one reading of a page, on the server and here. */
declare const noriPage: { captcha(): string | null; findSubmit(): string | null; codeInputs(): number; refusedFields(): string[] };

export type SendPage = {
  note(text: string): void;
  receipts(): string[];
  refusal(): string | null;
  confirmation(seen: string[]): string | null;
  askedForCode(): boolean;
  hasForm(): boolean;
  /** Fills what came up since the last pass. How many answers went in. */
  more(): Promise<number>;
  /** Gets the answers again and fills these questions. */
  again(controls: Element[]): Promise<void>;
  confirmed(text: string): Promise<void>;
};

const tell = (auto: "filling" | "needs_captcha" | "needs_page", message?: string) => ask({ auto, message: message?.slice(0, 500) });

/** The person works on this page: from then on Submit is theirs. The tab's own answers to Nori's clicks do not count. */
let touched = false, theirPress = false, theirPresses = 0;
/** They pressed Submit themselves: the page's own watch follows that one. */
export const personPressed = () => { touched = theirPress = true; theirPresses++; };
/** What became of a press, said until Nori has it. A later press ends that: this answer is not about it. */
export async function tellResult(result: "refused" | "unsure", message: string) {
  const press = theirPresses, said = async () => await ask({ result, message }) !== false;
  if (await said()) return;
  void (async () => { do await pause(10_000); while (press === theirPresses && !await said()); })();
}
const theirs = (event: Event) => {
  if (event.isTrusted && event.target instanceof Element && event.target.closest("input,select,textarea,button,label,a,[role]:not([role=status])")) touched = true;
};
export function watchPerson() {
  for (const type of ["pointerdown", "keydown", "change"]) document.addEventListener(type, theirs, { capture: true });
}

/** News from the worker: the person answered on the board, or this application is not Nori's to send any more. */
let stopped = false;
const waiters: (() => void)[] = [];
export function heard(news: "answered" | "stop") {
  if (news === "stop") stopped = true;
  for (const go of waiters.splice(0)) go();
}
const nextNews = () => new Promise<void>(resolve => waiters.push(resolve));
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

const handOver = async (page: SendPage) => {
  if (theirPress) return;
  page.note("You're working on this page, so Nori leaves it to you. Press the site's Submit button when you're done.");
  await tell("needs_page", "You're filling this one in yourself. Press Submit on its page when you're done.");
};

/** A page that just loaded. True: there is a form to fill. A check for humans may stand in front of it. */
export async function reached(page: SendPage): Promise<boolean> {
  for (let end = Date.now() + 20_000; !page.hasForm();) {
    if (stopped) return false;
    if (captcha()) { await passedByPerson(page); end = Date.now() + 20_000; }
    if (Date.now() > end) {
      page.note("I can't find the form on this page. The job may be closed.");
      await tell("needs_page", "Nori could not find the form on this page. The job may be closed.");
      return false;
    }
    await wait(300);
  }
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
  const asked = new Set<string>();
  for (;;) {
    // An answer can bring up the next question.
    do await wait(700); while (!stopped && await page.more() > 0);
    if (stopped) return page.note("Nori has stopped. This application is not being sent.");
    if (theirPress) return;
    if (touched) return handOver(page);
    if (captcha()) { await passedByPerson(page); continue; }

    const { questions, rest, controls } = await openQuestions();
    if (touched) return handOver(page);
    const again = questions.find(q => asked.has(q.id));
    const left = rest[0] ?? (again && `Nori could not enter your answer to “${again.text}”.`);
    if (left) {
      page.note(`${left} Please do it here, then press the site's Submit button.`);
      await tell("needs_page", left);
      // A menu whose answer did not fit is opened once, not again and again under the person's hands.
      while (!stopped && !touched && (!rest[0] || (await openQuestions(false)).rest.includes(left))) await pause(2000);
      if (touched) return; // the board keeps saying what is left
      await tell("filling");
      continue;
    }
    if (questions.length) {
      page.note(`This form asks ${questions.length === 1 ? "something" : `${questions.length} things`} Nori does not know. Answer in Nori; you don't need to stay here.`);
      questions.forEach(q => asked.add(q.id));
      const news = nextNews();
      if (!await ask({ questions })) { await pause(10_000); questions.forEach(q => asked.delete(q.id)); continue; }
      await Promise.race([news, (async () => { while (!touched) await pause(1000); })()]);
      if (!touched && !stopped) await page.again(controls);
      continue;
    }

    if (!noriPage.findSubmit()) {
      page.note("Nori can't find the Submit button. Please check the page and press it yourself.");
      await tell("needs_page", "Nori could not find the Submit button on this page.");
      while (!stopped && !touched && !noriPage.findSubmit()) await pause(2000);
      if (touched) return;
      await tell("filling");
      continue;
    }
    if (storing()) { await wait(500); continue; }
    if (touched) continue;
    const pressed = await press(page);
    if (pressed === "wait") continue;
    if (pressed) await after(page, pressed);
    return;
  }
}

/** What the page said before the press: none of it is an answer to it. */
type Before = { seen: string[]; no: string | null; errors: string[] };

/** Presses Submit when the server has stored the press and said yes. */
async function press(page: SendPage): Promise<Before | "wait" | null> {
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
    noriPage.findSubmit();
    const button = document.querySelector<HTMLElement>("[data-norinote-submit]");
    page.note("Sending your application…");
    button?.click();
    return before;
  }
  if (["paused", "daily_limit", "system_paused", "limit_off", "questions"].includes(answer.why ?? "")) {
    page.note({ paused: "Sending is paused.", daily_limit: "Your limit for today is used up. This one goes out tomorrow." }[answer.why!] ?? "Nori does not send this one right now.");
    await pause(15_000);
    return "wait";
  }
  // Pressed already, and the answer to that never came: nobody can say what became of it.
  if (answer.why === "pressed") await tellResult("unsure", "Nori may have pressed Submit already and could not see what the site said. Check your email, then tell Nori whether it was sent.");
  page.note(answer.why === "check" ? "Nori waits until you have read what it wrote, on the Jobs page in Nori. Nothing was sent." : "Nori has stopped. Check the page before you press anything.");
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
  touched = false;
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
        const pressed = await press(page);
        if (pressed !== "wait") return !!pressed;
        if (stopped || touched) return false;
      }
    }
    if (answer && !answer.waiting) page.note("No code has come yet. Type it in Nori, or here and press Submit.");
    await wait(5000);
  }
}
