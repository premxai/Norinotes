import { handoff, type Bundle } from "./types.js";

const status = document.querySelector("#status")!;
async function start() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url) return;
  const tabId = tab.id;
  const session = await handoff(tabId);
  if (!session) return;
  const { id, dashboard, origin, title } = session;
  const current = new URL(tab.url);
  if (current.origin !== origin) {
    status.textContent = "Return to the original employer site to continue.";
    return;
  }
  document.querySelector("#job")!.textContent = title + " · " + current.host;
  const actions = document.querySelector<HTMLElement>("#actions")!;
  actions.hidden = false;
  status.textContent = "Fills your details and résumé. Edits to eligible questions are kept for review until you confirm or close this tab.";
  function action(selector: string, run: () => Promise<string>) {
    document.querySelector(selector)!.addEventListener("click", async () => {
      const buttons = document.querySelectorAll("button");
      buttons.forEach(b => b.disabled = true);
      status.textContent = "Working…";
      try {
        if (!await handoff(tabId)) throw new Error();
        status.textContent = await run();
      } catch {
        status.textContent = "Could not connect. Keep Norinote open and signed in, and check your application status.";
      } finally {
        buttons.forEach(b => b.disabled = false);
      }
    });
  }

  action("#fill", async () => {
    const bundle: Bundle = await chrome.tabs.sendMessage(dashboard, { id });
    if (new URL(bundle.applyUrl).origin !== origin) throw new Error();
    const [injected] = await chrome.scripting.executeScript({ target: { tabId }, files: ["employer.js"] });
    const { filled, missing, login } = await chrome.tabs.sendMessage(tabId, { bundle }, { documentId: injected!.documentId });
    if (login) return "Finish signing in or verifying your account, then fill again.";
    return `Filled ${filled}. ${missing} required fields need review.${bundle.pdf ? "" : " No tailored PDF yet."} Reopen on each new step.`;
  });

  action("#done", async () => {
    const changes = Object.entries(await chrome.storage.session.get(null))
      .filter(([key]) => key.startsWith(tabId + ":")).slice(0, 50).map(([, value]) => value);
    const completion = {
      submitted: true, confirmationText: document.querySelector("input")!.value.trim() || "User confirmed submission in Chrome",
      confirmationUrl: current.origin + current.pathname, changes,
    };
    const result = await chrome.tabs.sendMessage(dashboard, { id, completion });
    if (!result?.ok) throw new Error();
    await chrome.runtime.sendMessage({ clear: tabId });
    actions.hidden = true;
    return "Marked as submitted in Norinote.";
  });
}

void start();
