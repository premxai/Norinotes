import type { Bundle } from "./types.js";

// Only this isolated script on the dashboard talks to the API. Never send cookies or answers through page events.
const api = "https://api.norinote.xyz";
async function request(path: string, body?: unknown) {
  const response = await fetch(api + path, {
    credentials: "include", redirect: "error", cache: "no-store",
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new Error("Check your sign-in and application status in Nori.");
  return response;
}

/** `lease`: the tab is the sending line's, and nobody else gets the answers of what is in it. */
const bundle = async (id: string, lease?: string): Promise<Bundle> =>
  (await (lease ? request(`/api/sending/${id}/bundle`, { lease }) : request(`/api/applications/${id}/autofill-bundle`))).json();

/** Applications the person's Start has yet to open: some now, the next ones as these are sent. */
let waiting: string[] = [];

/** Automatic sending: the worker decides nothing itself, it asks the API through this tab (docs/applying.md). */
async function sending(path: string, body: unknown): Promise<{ status: number; json: unknown } | null> {
  if (!/^\/api\/(extension\/(apply|answers)|sending\/(next|[a-f0-9-]{36}\/(state|press|code|result)))$/i.test(path)) return null;
  const response = await fetch(api + path, {
    method: "POST", credentials: "include", redirect: "error", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  return { status: response.status, json: await response.json().catch(() => null) };
}
// The page only ever says "look again": what may be opened or sent is the API's word alone.
document.addEventListener("nori-look", () => void chrome.runtime.sendMessage({ look: true }).catch(() => {}));
document.addEventListener("click", async event => {
  const button = event.isTrusted && event.target instanceof Element && event.target.closest<HTMLElement>("[data-nori-tab]");
  const show = button && button.dataset.noriTab;
  if (!button || !show) return;
  button.setAttribute("data-nori-connected", "");
  const say = (detail: string) => button.dispatchEvent(new CustomEvent("nori-status", { detail }));
  try {
    if (!await chrome.runtime.sendMessage({ show })) say("Its tab is not open in this Chrome.");
  } catch {
    say("Nori's extension was updated. Refresh this page, then press it again."); // this script is the old one
  }
}, true);

let opening: Promise<number> = Promise.resolve(0);
const openMore = (front: boolean) => (opening = opening.then(async () => {
  let opened = 0;
  while (waiting.length) {
    const id = waiting[0]!;
    const job = await bundle(id).catch(() => null); // sent, cancelled or closed since: on to the next one
    const res = job && await chrome.runtime.sendMessage({ open: true, id, applyUrl: job.applyUrl, title: job.title, start: { behind: !front || opened > 0 } });
    if (res?.full) break;
    waiting.shift();
    if (res && !res.already) opened++;
  }
  return opened;
}).catch(() => 0));

document.addEventListener("click", async event => {
  if (!event.isTrusted || !(event.target instanceof Element)) return;
  const button = event.target.closest<HTMLButtonElement>("button[data-nori-fill]");
  const ids = button?.dataset.noriFill?.split(",") ?? [];
  const id = ids[0];
  if (!button || !id || !ids.every(i => /^[a-f0-9-]{36}$/i.test(i))) return;
  button.setAttribute("data-nori-connected", "");
  const notify = (message: string) => button.dispatchEvent(new CustomEvent("nori-status", { detail: message }));
  // The page saves the person's answers first and says when it has (or that it could not).
  if (button.hasAttribute("data-nori-wait") && !await new Promise(resolve =>
    button.addEventListener("nori-ready", e => resolve((e as CustomEvent<boolean>).detail), { once: true }))) return;
  if (ids.length > 1) {
    notify("Opening applications…");
    waiting = ids;
    const opened = await openMore(true);
    return notify(opened
      ? `Opened ${opened} in new tabs. Nori fills them; check each one and press Submit yourself. The next ones open as you send these. Keep this tab open.`
      : waiting.length ? "Five applications are open already. Send one or close its tab, then press Start again."
      : "Could not start. Check your sign-in in Nori and try again.");
  }
  notify("Opening application…");
  try {
    const { applyUrl, title } = await bundle(id);
    const opened = await chrome.runtime.sendMessage({ open: true, id, applyUrl, title });
    if (!opened) throw new Error();
    notify(opened.auto ? "Opened in a new tab. Nori fills it there; check it and press Submit yourself. Keep this tab open."
      : "Open Nori from Chrome’s Extensions menu in the job tab. Keep this dashboard open.");
  } catch {
    notify("Could not start. Check your sign-in and application status before trying again.");
  }
}, true);

/** The page shows the news at once instead of on its next look. */
const tell = (id: string) => document.querySelectorAll(`button[data-nori-fill*="${id}"]`).forEach(b => b.dispatchEvent(new CustomEvent("nori-news")));

type News = { id: string; completion?: unknown; clicked?: true; lease?: string; code?: boolean; ago?: number; ping?: true; moved?: string; next?: true; news?: true; api?: string; body?: unknown };
async function receive({ id, completion, clicked, lease, code, ago, ping, moved, next, news, api: path, body }: News) {
  if (ping) return true;
  if (path) return sending(path, body);
  if (news) return void document.dispatchEvent(new Event("nori-news"));
  if (next) return void openMore(false);
  if (moved) {
    const detail = `“${moved}” opened on the company’s own site. Nori fills the form there if it is Greenhouse’s. If nothing is filled, use the resume and answers on the application’s page in Nori, then mark it as sent.`;
    return document.querySelectorAll(`button[data-nori-fill*="${id}"]`).forEach(b => b.dispatchEvent(new CustomEvent("nori-status", { detail })));
  }
  if (completion || clicked) {
    const result = await (await request(`/api/applications/${id}/${completion ? "extension-complete" : "extension-clicked"}`, completion ?? { lease, code, ago })).json();
    tell(id);
    document.dispatchEvent(new Event("nori-news"));
    return result;
  }
  const data = await bundle(id, lease);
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
