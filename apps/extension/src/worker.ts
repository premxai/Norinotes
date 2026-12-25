import { AUTO, editsOf, handoff, samePosting, type Ask, type Handoff } from "./types.js";
import { safeCorrection } from "@norinote/shared/autofill";

const storage = chrome.storage.session;
/** Start opens this many at a time; the next ones open as these are sent. */
const MAX_OPEN = 5;
const dashboards = ["https://norinote.xyz", "https://www.norinote.xyz"];
async function clear(tab: number) {
  const keys = Object.keys(await storage.get(null));
  await storage.remove(keys.filter(key => key === String(tab) || key.startsWith(tab + ":")));
  await chrome.alarms.clear(String(tab));
  await chrome.action.setBadgeText({ tabId: tab, text: "" }).catch(() => {});
}

chrome.tabs.onRemoved.addListener(tab => void clear(tab));
chrome.alarms.onAlarm.addListener(alarm => void clear(Number(alarm.name)));

// Only tabs opened from Nori, only on the posting they were opened for, only on the hosts in the manifest.
async function fill(tabId: number) {
  const session = await handoff(tabId);
  if (!session || !AUTO.test(session.origin)) return;
  const tab = await chrome.tabs.get(tabId);
  if (tab.status !== "complete") return;
  // Without a host permission there is no address to read: the job site sent the person on to the company's own site.
  if (!tab.url) return void chrome.tabs.sendMessage(session.dashboard, { id: session.id, moved: session.title }).catch(() => {});
  if (!samePosting(tab.url, session.applyUrl)) return;
  await inject({ tabId });
}
const inject = (target: chrome.scripting.InjectionTarget) => chrome.scripting.executeScript({ target, files: ["receipts.js", "employer.js"] });
// A failure means site access was turned off for the extension: the popup still works.
chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.status === "complete") void fill(tabId).catch(() => {}); });

/** News for Nori goes through its tab. With none open it waits here until one is. */
async function report(session: Handoff, news: { clicked: true } | { completion: object }) {
  const key = "out:" + session.id;
  const result = await chrome.tabs.sendMessage(session.dashboard, { id: session.id, ...news }).catch(() => null);
  if (result?.ok) await storage.remove(key);
  else await storage.set({ [key]: { id: session.id, ...news } });
  return !!result?.ok;
}

/** One was sent: Nori opens the next one Start left waiting. */
async function sent(tab: number) {
  const session = await handoff(tab);
  await clear(tab);
  if (session) await chrome.tabs.sendMessage(session.dashboard, { next: true }).catch(() => {});
}

async function resend(dashboard: number) {
  const all = await storage.get(null);
  for (const [key, value] of Object.entries(all)) {
    if (key.startsWith("out:")) {
      const result = await chrome.tabs.sendMessage(dashboard, value).catch(() => null);
      if (result?.ok) await storage.remove(key);
    } else if (/^\d+$/.test(key)) {
      const session: Handoff = value;
      const alive = await chrome.tabs.sendMessage(session.dashboard, { ping: true }).catch(() => null);
      if (!alive) await storage.set({ [key]: { ...session, dashboard } });
    }
  }
}

async function ask(msg: Exclude<Ask, { frame: true }>, tab: number, session: Handoff) {
  const auto = AUTO.test(session.origin);
  if ("hello" in msg) return auto ? { applyUrl: session.applyUrl, clicked: session.clicked ?? null } : null;
  if ("need" in msg) return chrome.tabs.sendMessage(session.dashboard, { id: session.id });
  // A form in a freshly loaded page: whatever was pressed before, the site did not take it.
  if ("form" in msg) return storage.set({ [tab]: { ...session, clicked: undefined } });
  if ("clicked" in msg) {
    await storage.set({ [tab]: { ...session, clicked: msg.clicked } });
    await report(session, { clicked: true });
    return true;
  }
  if ("confirmed" in msg) {
    const { text, url } = msg.confirmed;
    if (!auto || !session.clicked || !samePosting(url, session.applyUrl)) return;
    const at = new URL(url);
    const told = await report(session, { completion: {
      submitted: true, detected: true, confirmationText: text.slice(0, 500), confirmationUrl: at.origin + at.pathname, changes: await editsOf(tab),
    } });
    await sent(tab);
    return { told };
  }
  const { change } = msg;
  if (safeCorrection(change.label, change.value)) {
    const key = tab + ":" + change.label;
    if (change.value) await storage.set({ [key]: change });
    else await storage.remove(key);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  async function handle() {
    if (sender.url === chrome.runtime.getURL("popup.html") && msg.clear) return sent(msg.clear);
    const source = sender.tab?.id;
    if (!source) return;
    const framed = sender.frameId !== 0;
    if (!framed && dashboards.includes(sender.origin ?? "")) {
      if (msg.ready) return resend(source);
      if (!msg.open) return;
      const url = new URL(msg.applyUrl);
      if (url.protocol !== "https:" || url.username || url.password) return;
      if (msg.start) {
        // A tab closed while its page was talking to this script can leave its entry behind: only tabs still there count.
        const tabs = new Set((await chrome.tabs.query({})).map(t => String(t.id)));
        const open = Object.entries(await storage.get(null)).filter(([key]) => tabs.has(key)).map(([, value]) => value as Handoff).filter(s => s.expires > Date.now());
        if (open.some(s => s.id === msg.id)) return { already: true };
        if (open.length >= MAX_OPEN) return { full: true };
      }
      const tab = (await chrome.tabs.create({ url: url.href, active: !msg.start?.behind })).id!;
      const data: Handoff = { id: msg.id, dashboard: source, title: msg.title, origin: url.origin, applyUrl: url.href, expires: Date.now() + 3600000 };
      await storage.set({ [tab]: data });
      void fill(tab).catch(() => {}); // It may have loaded before the line above; the page's script starts once.
      await chrome.alarms.create(String(tab), { when: data.expires });
      await chrome.action.setBadgeText({ tabId: tab, text: "Fill" });
      return { auto: AUTO.test(url.origin) };
    }
    const session = await handoff(source);
    if (!session) return;
    // In a frame, only a form about the job this tab was opened for.
    if (!samePosting(sender.url ?? "", session.applyUrl) && (framed || session.origin !== sender.origin)) return;
    if (msg.frame) return void await inject({ tabId: source, frameIds: [sender.frameId!] });
    return ask(msg, source, session);
  }
  handle().then(reply, () => reply(null));
  return true;
});
