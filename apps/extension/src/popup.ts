import { NOT_READ, readPage, type Applied, type PageJob } from "./page.js";
import { AUTO, editsOf, handoff, samePosting, type Bundle } from "./types.js";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const status = $("#status");
/** What the worker heard from Nori. `error`: Nori's own words. */
type Heard = { status: number; json: (Applied | { state: "agree" } | { error?: string; detail?: string }) | null } | null;

async function start() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || !/^https?:/.test(tab.url)) return void (status.textContent = "Open a job, then press Nori.");
  const current = new URL(tab.url);
  if (/^(www\.)?norinote\.xyz$/.test(current.hostname)) return void (status.textContent = "Press Apply on any job here. On other sites, open a job and press Nori.");
  if (await handoff(tab.id)) return known(tab.id, current);
  if (NOT_READ.test(current.hostname)) return void (status.textContent = "Nori doesn't read this site. Open the job on the company's own site, then press Nori there.");
  const page = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPage }).then(([r]) => r?.result, () => undefined);
  if (!page) return void (status.textContent = "Nori can't read this page. Open a job, then press Nori.");
  offer(tab.id, page);
}

/** A job page Nori has not seen: one press, and it is on its way. */
function offer(tabId: number, page: PageJob) {
  $("#new").hidden = false;
  $("#found").textContent = page.title || new URL(page.url).host;
  const button = $<HTMLButtonElement>("#apply");
  let agreed = false;
  button.addEventListener("click", async () => {
    button.disabled = true;
    status.textContent = "Reading the job…";
    const heard: Heard = await chrome.runtime.sendMessage({ apply: { ...page, agreed }, tab: tabId }).catch(() => null);
    button.disabled = false;
    if (heard?.status === 401) { status.textContent = "Sign in to Nori first, then press this again."; return openNori(); }
    const json = heard?.json;
    if (!heard || heard.status !== 200 || !json || !("state" in json)) {
      const said = json && "error" in json ? [json.error, json.detail].filter(Boolean).join(". ") : "";
      status.textContent = said || "Nori can't be reached. Check your connection and try again.";
      return;
    }
    if (json.state === "agree") {
      agreed = true;
      $("#promise").textContent = "From now on, one press is enough: Nori makes your resume, fills in the form and sends it for you. It asks only when something is missing.";
      button.textContent = "Yes, apply for me";
      status.textContent = "";
      return;
    }
    $("#new").hidden = true;
    const name = `${json.title}${json.company ? ` at ${json.company}` : ""}`;
    if (json.status === "submitted") status.textContent = `You already applied: ${name}.`;
    else if (json.status === "failed") status.textContent = `Nori stopped this one before: ${name}. Open it in Nori to try again.`;
    else if (json.auto) status.textContent = `Nori has it: ${name}. You can close this and go on. If something is missing, Nori shows it under Applications.`;
    else return known(tabId, new URL(page.url));
    openNori(json.id);
  });
}
function openNori(id?: string) {
  const button = $("#open");
  button.hidden = false;
  button.onclick = () => void chrome.runtime.sendMessage({ nori: id ? `/applications/${id}` : "/" });
}

/** A tab Nori knows the application of: opened from Nori, or taken from this very page. */
async function known(tabId: number, current: URL) {
  const session = await handoff(tabId);
  if (!session) return;
  const { id, dashboard, origin, title } = session;
  if (!session.here && current.origin !== origin && !samePosting(current.href, session.applyUrl)) {
    status.textContent = "This isn’t the page Nori opened. Go back to it, or use the resume and answers on the application’s page in Nori.";
    return;
  }
  $("#job").textContent = title;
  $("#actions").hidden = false;
  const buttons = [$<HTMLButtonElement>("#fill"), $<HTMLButtonElement>("#done")];
  const bundle = (): Promise<Bundle | null> => chrome.runtime.sendMessage({ bundle: tabId }).catch(() => null);
  if (session.here) {
    buttons[0]!.disabled = true;
    status.textContent = "Nori is making your resume and answers for this job. That takes about half a minute.";
    // Not ready is no error: the resume comes with the answers.
    for (let i = 0; i < 60 && !(await bundle())?.pdf; i++) await new Promise(resolve => setTimeout(resolve, 3000));
    buttons[0]!.disabled = false;
  }
  status.textContent = AUTO.test(current.origin) ? "" : "Open the form, then let Nori fill it in. Check it and send it yourself on this site.";
  function action(button: HTMLButtonElement, run: () => Promise<string>) {
    button.addEventListener("click", async () => {
      buttons.forEach(b => b.disabled = true);
      status.textContent = "Working…";
      try {
        if (!await handoff(tabId)) throw new Error();
        status.textContent = await run();
      } catch {
        status.textContent = "Could not connect. Keep Nori open and signed in, and check your application’s status.";
      } finally {
        buttons.forEach(b => b.disabled = false);
      }
    });
  }

  action(buttons[0]!, async () => {
    const data = await bundle();
    if (!data || (!session.here && new URL(data.applyUrl).origin !== origin)) throw new Error();
    // The person pressed the icon on this very page: it is where they want it filled in.
    if (session.here) data.applyUrl = current.href;
    const [injected] = await chrome.scripting.executeScript({ target: { tabId }, files: ["receipts.js", "employer.js"] });
    const { filled, missing, login } = await chrome.tabs.sendMessage(tabId, { bundle: data }, { documentId: injected!.documentId });
    if (login) return "Finish signing in first, then fill again.";
    return `Filled ${filled}. ${missing ? `${missing} required ${missing === 1 ? "field needs" : "fields need"} you. ` : ""}${data.pdf ? "" : "No resume PDF yet. "}Press Nori again on each new step.`;
  });

  action(buttons[1]!, async () => {
    const completion = {
      submitted: true, confirmationText: $<HTMLInputElement>("#note").value.trim() || "User confirmed submission in Chrome",
      confirmationUrl: session.here ?? current.origin + current.pathname, changes: await editsOf(tabId),
    };
    const result = await chrome.tabs.sendMessage(dashboard, { id, completion });
    if (!result?.ok) throw new Error();
    await chrome.runtime.sendMessage({ clear: tabId });
    $("#actions").hidden = true;
    return "Marked as sent in Nori.";
  });
}

void start();
