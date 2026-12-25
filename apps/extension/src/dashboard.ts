import type { Bundle } from "./types.js";

// Only this isolated script on the dashboard talks to the API. Never send cookies or answers through page events.
const api = "https://api.norinote.xyz";
async function request(path: string, body?: unknown) {
  const response = await fetch(api + path, {
    credentials: "include", redirect: "error", cache: "no-store",
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new Error("Check your sign-in and application status in Norinote.");
  return response;
}

const bundle = async (id: string): Promise<Bundle> =>
  (await request(`/api/applications/${id}/autofill-bundle`)).json();

document.addEventListener("click", async event => {
  if (!event.isTrusted || !(event.target instanceof Element)) return;
  const button = event.target.closest<HTMLButtonElement>("button[data-nori-fill]");
  const id = button?.dataset.noriFill;
  if (!button || !id || !/^[a-f0-9-]{36}$/i.test(id)) return;
  button.setAttribute("data-nori-connected", "");
  const notify = (message: string) => button.dispatchEvent(new CustomEvent("nori-status", { detail: message }));
  // The page saves the person's answers first and says when it has (or that it could not).
  if (button.hasAttribute("data-nori-wait") && !await new Promise(resolve =>
    button.addEventListener("nori-ready", e => resolve((e as CustomEvent<boolean>).detail), { once: true }))) return;
  notify("Opening application…");
  try {
    const { applyUrl, title } = await bundle(id);
    const opened = await chrome.runtime.sendMessage({ open: true, id, applyUrl, title });
    if (!opened) throw new Error();
    notify(opened.auto ? "Opened in a new tab. Nori fills it there; check it and press Submit yourself. Keep this tab open."
      : "Open Norinote from Chrome’s Extensions menu in the job tab. Keep this dashboard open.");
  } catch {
    notify("Could not start. Check your sign-in and application status before trying again.");
  }
}, true);

/** The page shows the news at once instead of on its next look. */
const tell = (id: string) => document.querySelectorAll(`button[data-nori-fill="${id}"]`).forEach(b => b.dispatchEvent(new CustomEvent("nori-news")));

async function receive({ id, completion, clicked, ping, moved }: { id: string; completion?: unknown; clicked?: true; ping?: true; moved?: true }) {
  if (ping) return true;
  if (moved) {
    const detail = "This job opened on the company’s own site, where the extension can’t fill it. Use the resume and answers on the application’s page in Nori, then mark it as sent.";
    return document.querySelectorAll(`button[data-nori-fill="${id}"]`).forEach(b => b.dispatchEvent(new CustomEvent("nori-status", { detail })));
  }
  if (completion || clicked) {
    const result = await (await request(`/api/applications/${id}/${completion ? "extension-complete" : "extension-clicked"}`, completion ?? {})).json();
    tell(id);
    return result;
  }
  const data = await bundle(id);
  if (data.resume) {
    const pdf = await (await request(data.resume.url)).blob();
    data.pdf = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1]!);
      reader.onerror = reject;
      reader.readAsDataURL(pdf);
    });
  }
  return data;
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // The popup or the worker, never a page's own script.
  if (sender.id !== chrome.runtime.id || sender.tab) return;
  receive(msg).then(reply, () => reply(null));
  return true;
});

void chrome.runtime.sendMessage({ ready: true }).catch(() => {});
