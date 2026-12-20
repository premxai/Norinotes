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
  notify("Opening application…");
  try {
    const { applyUrl, title } = await bundle(id);
    if (!await chrome.runtime.sendMessage({ open: true, id, applyUrl, title })) throw new Error();
    notify("Open Norinote from Chrome’s Extensions menu in the job tab. Keep this dashboard open.");
  } catch {
    notify("Could not start. Check your sign-in and application status before trying again.");
  }
}, true);

async function receive({ id, completion }: { id: string; completion?: unknown }) {
  if (completion) return (await request(`/api/applications/${id}/extension-complete`, completion)).json();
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
  if (sender.url !== chrome.runtime.getURL("popup.html")) return;
  receive(msg).then(reply, () => reply(null));
  return true;
});
