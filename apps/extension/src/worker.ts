import { handoff, type Handoff } from "./types.js";
import { safeCorrection } from "@norinote/shared/autofill";

const storage = chrome.storage.session;
async function clear(tab: number) {
  const keys = Object.keys(await storage.get(null));
  await storage.remove(keys.filter(key => key === String(tab) || key.startsWith(tab + ":")));
  await chrome.alarms.clear(String(tab));
  await chrome.action.setBadgeText({ tabId: tab, text: "" }).catch(() => {});
}

chrome.tabs.onRemoved.addListener(tab => void clear(tab));
chrome.alarms.onAlarm.addListener(alarm => void clear(Number(alarm.name)));

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  async function handle() {
    if (sender.url === chrome.runtime.getURL("popup.html") && msg.clear) return clear(msg.clear);
    const source = sender.tab?.id;
    if (!source || sender.frameId !== 0) return;
    if (msg.open && ["https://norinote.xyz", "https://www.norinote.xyz"].includes(sender.origin ?? "")) {
      const url = new URL(msg.applyUrl);
      if (url.protocol !== "https:" || url.username || url.password) return;
      const tab = (await chrome.tabs.create({ url: url.href })).id!;
      const data: Handoff = { id: msg.id, dashboard: source, title: msg.title, origin: url.origin, expires: Date.now() + 3600000 };
      await storage.set({ [tab]: data });
      await chrome.alarms.create(String(tab), { when: data.expires });
      await chrome.action.setBadgeText({ tabId: tab, text: "Fill" });
      return true;
    }
    const session = await handoff(source);
    if (!session || session.origin !== sender.origin) return;
    const change = msg.change;
    if (change && safeCorrection(change.label, change.value)) {
      const key = source + ":" + change.label;
      if (change.value) await storage.set({ [key]: change });
      else await storage.remove(key);
    }
  }
  handle().then(reply, () => reply(null));
  return true;
});
