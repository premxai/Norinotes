import { AUTO, editsOf, handoff, samePosting, type Ask, type Handoff } from "./types.js";
import { safeCorrection } from "@norinote/shared/autofill";
import type { Applied, PageJob } from "./page.js";

const storage = chrome.storage.session;
/** The person's presses the API has not confirmed. They outlive Chrome: a form that went out unheard would be sent a second time. */
const presses = chrome.storage.local;
type Press = { id: string; lease?: string; at: number; code?: boolean };
const untold = async (): Promise<Press[]> => Object.entries(await presses.get(null)).filter(([key]) => key.startsWith("pressed:")).map(([, value]) => value as Press);
/** Says it now. A page's own answer to a press never goes before the press itself. */
async function tellPress(press: Press, first?: number) {
  const { id, lease, at, code } = press;
  const told = await report({ id, clicked: true, lease, code, ago: Math.max(0, Date.now() - at) }, first);
  if (told) await heardOf(press);
  return told;
}
/** Only the press that was told: a later one in the same form has its own word. */
async function heardOf({ id, at }: Press) {
  const key = "pressed:" + id, kept: Press | undefined = (await presses.get(key))[key];
  if (kept?.at === at) await presses.remove(key);
}
/** Tabs the person closed. False: one of them the API has not heard of. */
async function tellClosed(): Promise<boolean> {
  for (const [key, { id, lease }] of Object.entries(await presses.get(null)).filter(([key]) => key.startsWith("closed:")) as [string, { id: string; lease: string }][]) {
    const answer = await api(id + "/state", { lease, state: "closed" });
    if (!answer || answer.status === 401 || answer.status === 429 || answer.status >= 500) return false;
    await presses.remove(key);
  }
  return true;
}
/** Start opens this many at a time; the next ones open as these are sent. */
const MAX_OPEN = 5;
const dashboards = ["https://norinote.xyz", "https://www.norinote.xyz"];
async function clear(tab: number) {
  const keys = Object.keys(await storage.get(null));
  await storage.remove(keys.filter(key => key === String(tab) || key === "nori:" + tab || key.startsWith(tab + ":")));
  await chrome.alarms.clear(String(tab));
  await chrome.action.setBadgeText({ tabId: tab, text: "" }).catch(() => {});
}

chrome.tabs.onRemoved.addListener(async (tab, { isWindowClosing }) => {
  const session = await handoff(tab);
  await clear(tab);
  if (!session?.lease) return;
  // Chrome itself closing is not the person's no: the application opens again next time, unless Submit was pressed.
  // Nor is a tab whose press the API has not heard of: that one goes first, with the round below.
  if (!isWindowClosing && !(await untold()).some(press => press.id === session.id)) {
    // Kept until the API has it, like a press: unheard, the form would open again and go out.
    await presses.set({ ["closed:" + session.id]: { id: session.id, lease: session.lease } });
    await tellClosed();
  }
  news();
  void round();
});
chrome.alarms.onAlarm.addListener(alarm => void (alarm.name === LOOK ? round() : clear(Number(alarm.name))));

// ---- Automatic sending. What to open and whether to press is the API's word, asked through a signed-in Nori tab.

const LOOK = "look";
/** Nori tabs, the newest first. One that went elsewhere or was closed does not answer. */
async function noris(first?: number): Promise<number[]> {
  const all: [number, number][] = Object.entries(await storage.get(null)).filter(([key]) => key.startsWith("nori:")).map(([key, at]) => [Number(key.slice(5)), at as number]);
  const tabs = all.sort((a, b) => b[1] - a[1]).map(([tab]) => tab);
  return first === undefined ? tabs : [first, ...tabs.filter(tab => tab !== first)];
}
/** Chrome can put a tab to sleep: one that does not answer must not hold up the rest. */
const tell = (tab: number, msg: object, ms = 20_000) => Promise.race([chrome.tabs.sendMessage(tab, msg).catch(() => null), new Promise<null>(resolve => setTimeout(resolve, ms, null))]);
async function api(path: string, body: unknown, under = "/api/sending/", ms?: number): Promise<{ status: number; json: any } | null> { // eslint-disable-line @typescript-eslint/no-explicit-any -- each path has its own answer
  for (const tab of await noris()) {
    const answer = await tell(tab, { api: under + path, body }, ms);
    if (answer) return answer;
  }
  return null;
}
const news = () => void noris().then(tabs => tabs.forEach(tab => chrome.tabs.sendMessage(tab, { news: true }).catch(() => {})));

const leased = async () => Object.entries(await storage.get(null)).filter(([key, value]) => /^\d+$/.test(key) && (value as Handoff).lease).map(([key, value]) => ({ tab: Number(key), session: value as Handoff }));
/** The application is not this tab's to send any more; the person may still finish it there. */
async function release(tab: number) {
  const session = await handoff(tab);
  if (session) await storage.set({ [tab]: { ...session, lease: undefined } });
}

/** One after the other, so two events never open the same thing twice. */
let running: Promise<unknown> = Promise.resolve(), queued = false;
function round() {
  if (queued) return running;
  queued = true;
  return (running = running.then(() => { queued = false; return look(); }).catch(() => {}));
}
async function look() {
  if (!(await noris()).length) return void await chrome.alarms.clear(LOOK);
  const open = new Set((await chrome.tabs.query({})).map(tab => tab.id));
  const held = [];
  for (const { tab, session } of await leased()) {
    if (open.has(tab)) held.push({ tab, session });
    else await clear(tab);
  }
  await resend();
  // Before anything opens: one of these may be what would open.
  if (!await tellClosed()) return;
  await Promise.all(held.map(({ tab, session }) => stillThere(tab, session)));
  const pressed = (await untold()).slice(0, 100), now = Date.now();
  const answer = await api("next", { version: chrome.runtime.getManifest().version, held: held.map(({ session }) => ({ id: session.id, lease: session.lease })),
    ...(pressed.length ? { pressed: pressed.map(({ id, lease, at, code }) => ({ id, lease, code, ago: Math.min(Math.max(0, now - at), 30 * 86_400_000) })) } : {}) });
  if (answer?.status !== 200) return;
  // Not one of another person who used this Chrome: that word waits until they are back.
  for (const press of pressed) if (answer.json.pressed?.includes(press.id) || now - press.at > 30 * 86_400_000) await heardOf(press);
  if (pressed.length) news();
  for (const { id, do: what } of answer.json.held as { id: string; do: "go" | "stop" }[]) {
    const tab = held.find(h => h.session.id === id)?.tab;
    if (!tab || what !== "stop") continue;
    await release(tab);
    await chrome.tabs.sendMessage(tab, { auto: "stop" }).catch(() => {});
  }
  const [dashboard] = await noris();
  for (const { id, lease, applyUrl, title } of answer.json.open as { id: string; lease: string; applyUrl: string; title: string }[]) {
    const url = new URL(applyUrl);
    if (url.protocol !== "https:" || !AUTO.test(url.origin)) {
      await api(id + "/state", { lease, state: "cannot_open", message: "This form is on a site Nori does not fill by itself. Open the job and send it there." });
      continue;
    }
    // Never a second tab with the same form: either could be sent.
    const others = await opened(id, url.href), theirs = others.find(o => !o.session.nori || o.active);
    if (theirs) {
      const expires = Date.now() + 12 * 3600000;
      await storage.set({ [theirs.tab]: { ...theirs.session, lease, clicked: undefined, said: "needs_page", silent: 0, expires } });
      await chrome.alarms.create(String(theirs.tab), { when: expires });
      const said = await api(id + "/state", { lease, state: "needs_page", message: "You have this form open in a tab already. Reload that tab and Nori fills it in anew and sends it, or check it and press Submit there yourself." });
      // Not heard: let it go, and the next claim says it again.
      if (said?.status !== 200) await release(theirs.tab);
      continue;
    }
    for (const old of others) { await clear(old.tab); await chrome.tabs.remove(old.tab).catch(() => {}); }
    const tab = (await chrome.tabs.create({ url: url.href, active: false })).id!;
    const data: Handoff = { id, lease, nori: true, dashboard: dashboard!, title, origin: url.origin, applyUrl: url.href, expires: Date.now() + 12 * 3600000 };
    await storage.set({ [tab]: data });
    void fill(tab).catch(() => {});
    await chrome.alarms.create(String(tab), { when: data.expires });
  }
  if (answer.json.open.length) news();
}

/** Changes what is kept about a tab, as it is now: the page and the rounds both write to it. */
async function mark(tab: number, change: Partial<Handoff>) {
  const session = await handoff(tab);
  if (session) await storage.set({ [tab]: { ...session, ...change } });
}

/** A tab Nori sends from keeps its place however long it waits for the person. One whose page does not answer while Nori is busy with it is said. */
async function stillThere(tab: number, session: Handoff) {
  if (session.expires < Date.now() + 6 * 3600000) {
    const expires = Date.now() + 12 * 3600000;
    await mark(tab, { expires });
    await chrome.alarms.create(String(tab), { when: expires });
  }
  if (session.clicked || (session.said && !["filling", "resumed"].includes(session.said))) return;
  if (await tell(tab, { auto: "ping" }, 5000)) return session.silent ? mark(tab, { silent: 0 }) : undefined;
  const silent = (session.silent ?? 0) + 1;
  await mark(tab, { silent });
  if (silent < 3) return;
  const answer = await api(session.id + "/state", { lease: session.lease, state: "needs_page", message: "Its page does not answer. Open the tab and reload it." });
  if (answer?.status === 200) await mark(tab, { silent: 0, said: "needs_page" });
}

/** A Nori tab that answers. None open: one opens behind the page the person is on. */
async function wake(): Promise<boolean> {
  const there = async () => { for (const tab of await noris()) if (await tell(tab, { ping: true })) return true; return false; };
  if (await there()) return true;
  await chrome.tabs.create({ url: dashboards[0] + "/applications", active: false });
  for (let i = 0; i < 40; i++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    if ((await noris()).length && await there()) return true;
  }
  return false;
}

/** The icon's Apply, on any job page: Nori takes the job, and what it can send by itself opens like any other. */
async function applyHere(page: PageJob & { agreed: boolean }, tab: number) {
  if (!await wake()) return null;
  const answer = await api("apply", page, "/api/extension/");
  const job: Applied | null = answer?.status === 200 && answer.json?.id ? answer.json : null;
  if (!job || ["submitted", "failed"].includes(job.status)) return answer;
  if (job.auto) {
    void round();
    // The resume takes about half a minute; the round every 30 seconds would find it, these find it sooner.
    for (const seconds of [10, 18, 26]) setTimeout(() => void round(), seconds * 1000);
    return answer;
  }
  const [dashboard] = await noris();
  const data: Handoff = { id: job.id, dashboard: dashboard!, title: job.title, origin: new URL(page.url).origin, applyUrl: page.url, here: job.applyUrl, expires: Date.now() + 12 * 3600000 };
  await storage.set({ [tab]: data });
  await chrome.alarms.create(String(tab), { when: data.expires });
  return answer;
}

/** The tabs that have this application's form. One that went elsewhere has not: it is nobody's any more. */
async function opened(id: string, applyUrl: string) {
  const tabs = new Map((await chrome.tabs.query({})).map(tab => [String(tab.id), tab]));
  const all = Object.entries(await storage.get(null)).filter(([key, value]) => tabs.has(key) && (value as Handoff).id === id)
    .map(([key, value]) => ({ tab: Number(key), session: value as Handoff, active: tabs.get(key)!.active, shows: tabs.get(key)! }));
  const here = ({ session, shows }: typeof all[number]) => session.framed || shows.status === "loading" || samePosting(shows.url ?? "", applyUrl);
  for (const gone of all.filter(o => !here(o))) await clear(gone.tab);
  return all.filter(here);
}

/** An open tab that no script of ours can speak for. */
async function stuck(tab: number, before: Handoff, message: string) {
  if (!before.lease) return;
  await new Promise(resolve => setTimeout(resolve, 3000)); // a frame with the form may still speak up
  const session = await handoff(tab);
  if (!session?.lease || session.framed) return;
  if (session.clicked) {
    // It may still be on its way to the receipt.
    await new Promise(resolve => setTimeout(resolve, 5000));
    const now = await chrome.tabs.get(tab).catch(() => null);
    if (!now || (now.url && samePosting(now.url, session.applyUrl))) return;
    await api(session.id + "/result", { lease: session.lease, result: "unsure", message: "After Submit the site opened another page, which Nori cannot read. Check the tab and your email, then tell Nori whether it was sent." });
    await release(tab);
  } else if ((await api(session.id + "/state", { lease: session.lease, state: "needs_page", message }))?.status === 200) await mark(tab, { said: "needs_page" });
  news();
}

// Only tabs opened from Nori, only on the posting they were opened for, only on the hosts in the manifest.
async function fill(tabId: number) {
  const session = await handoff(tabId);
  if (!session || !AUTO.test(session.origin)) return;
  const tab = await chrome.tabs.get(tabId);
  if (tab.status !== "complete") return;
  // Without a host permission there is no address to read: the job site sent the person on to the company's own site.
  if (!tab.url) {
    if (session.lease) return stuck(tabId, session, "This form is on the company's own site. Open the tab and send it there.");
    return void chrome.tabs.sendMessage(session.dashboard, { id: session.id, moved: session.title }).catch(() => {});
  }
  if (!samePosting(tab.url, session.applyUrl)) return stuck(tabId, session, "The form did not open. The job may be closed.");
  await inject({ tabId }).catch(error => { if (session.lease) return stuck(tabId, session, "Nori could not open this page. Check the tab."); throw error; });
}
const inject = (target: chrome.scripting.InjectionTarget) => chrome.scripting.executeScript({ target, files: ["receipts.js", "employer.js"] });
// A failure means site access was turned off for the extension: the popup still works.
chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.status === "complete") void fill(tabId).catch(() => {}); });

/** News for Nori goes through its tab. What does not arrive is said again: a press with the next round, a receipt before it. */
async function report(news: { id: string; clicked: true; lease?: string; code?: boolean; ago?: number } | { id: string; completion: object }, first?: number): Promise<boolean> {
  for (const tab of await noris(first)) {
    const result = await tell(tab, news);
    if (result) return !!result.ok;
  }
  return false;
}
/** Receipts that did not arrive. */
async function resend() {
  for (const [key, value] of Object.entries(await storage.get(null))) if (key.startsWith("out:") && await report(value)) await storage.remove(key);
}

/** One was sent: Nori opens the next one Start left waiting. */
async function sent(tab: number) {
  const session = await handoff(tab);
  await clear(tab);
  if (session?.lease) {
    // Nori opened this tab and is done with it. The person who looks at it reads that it was sent, and is back in Nori.
    if (session.nori) {
      if ((await chrome.tabs.get(tab).catch(() => null))?.active) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        const [nori] = await noris();
        if (nori && (await chrome.tabs.get(tab).catch(() => null))?.active) await chrome.tabs.update(nori, { active: true }).catch(() => {});
      }
      await chrome.tabs.remove(tab).catch(() => {});
    }
    void round();
  } else if (session) await chrome.tabs.sendMessage(session.dashboard, { next: true }).catch(() => {});
}

/** Tabs whose Nori tab is gone belong to this one now. */
async function adopt(dashboard: number) {
  for (const [key, value] of Object.entries(await storage.get(null))) {
    if (!/^\d+$/.test(key)) continue;
    const session: Handoff = value;
    const alive = await chrome.tabs.sendMessage(session.dashboard, { ping: true }).catch(() => null);
    if (!alive) await storage.set({ [key]: { ...session, dashboard } });
  }
}

/** The answers and the resume for a tab, from whichever Nori tab is there. */
async function bundleFor(session: Handoff) {
  for (const nori of await noris(session.dashboard)) {
    const bundle = await chrome.tabs.sendMessage(nori, { id: session.id, lease: session.lease }).catch(() => null);
    if (bundle) return bundle;
  }
  return null;
}

async function ask(msg: Exclude<Ask, { frame: true }>, tab: number, session: Handoff) {
  const auto = AUTO.test(session.origin);
  if ("hello" in msg) return auto ? { applyUrl: session.applyUrl, clicked: session.clicked ?? null, auto: !!session.lease, stopped: session.said === "stopped" } : null;
  if ("need" in msg) return bundleFor(session);
  if ("answers" in msg) {
    // Writing takes its time. The page asks again when nothing came back.
    const answer = await api("answers", { id: session.id, lease: session.lease, noAi: msg.noAi, questions: msg.answers.map(({ text, type, options }) => ({ text, type, options })) }, "/api/extension/", 90_000);
    return answer?.status === 200 ? answer.json.answers ?? {} : !answer || answer.status >= 500 ? null : {};
  }
  if ("sleep" in msg) {
    await new Promise(resolve => setTimeout(resolve, Math.min(msg.sleep, 10_000)));
    return true;
  }
  const lease = session.lease;
  if ("auto" in msg || "press" in msg || "code" in msg || "result" in msg) {
    if (!lease) return "press" in msg ? { press: false, why: "gone" } : null;
    const untoldHere = (await untold()).find(press => press.id === session.id);
    if (untoldHere && !await tellPress(untoldHere)) return "press" in msg || "code" in msg ? null : false;
    if ("press" in msg) {
      // Kept before the server is asked: Submit may load another page at once, and that page has to know.
      await storage.set({ [tab]: { ...session, clicked: msg.press } });
      const answer = await api(session.id + "/press", { lease });
      const said = answer?.status === 200 ? answer.json : !answer || answer.status === 401 || answer.status >= 500 ? null : { press: false, why: "gone" };
      // Only Nori's own mark goes: the person may have pressed Submit meanwhile, and theirs has a `code`.
      if (!said?.press && !((await handoff(tab))?.clicked && "code" in (await handoff(tab))!.clicked!)) await mark(tab, { clicked: session.clicked });
      news();
      return said;
    }
    if ("code" in msg) {
      const answer = await api(session.id + "/code", { lease });
      return answer?.status === 200 ? answer.json : answer?.status === 409 ? { code: null, gone: true } : null;
    }
    if ("result" in msg) {
      const answer = await api(session.id + "/result", { lease, result: msg.result, message: msg.message.slice(0, 500) });
      // Not heard: the page says it again. The tab stays the application's until then.
      if (!answer || answer.status === 401 || answer.status === 429 || answer.status >= 500) return false;
      await release(tab);
      news();
      void round();
      return true;
    }
    // A tab that loads again fills its form, and is still stopped.
    if (session.said !== "stopped" || msg.auto === "resumed") await mark(tab, { said: msg.auto });
    const answer = await api(session.id + "/state", { lease, state: msg.auto, ...(msg.message ? { message: msg.message } : {}) });
    news();
    if (msg.auto !== "filling") void round(); // the next one may take its place
    return answer?.status === 200;
  }
  // A form in a freshly loaded page: whatever was pressed before, the site did not take it.
  if ("form" in msg) return storage.set({ [tab]: { ...session, clicked: undefined } });
  if ("clicked" in msg) {
    const press: Press = { id: session.id, lease: session.lease, at: Date.now(), code: msg.clicked.code };
    await presses.set({ ["pressed:" + press.id]: press });
    await storage.set({ [tab]: { ...session, clicked: msg.clicked } });
    await tellPress(press, session.dashboard);
    return true;
  }
  if ("confirmed" in msg) {
    const { text, url } = msg.confirmed;
    if (!auto || !session.clicked || !samePosting(url, session.applyUrl)) return;
    const at = new URL(url);
    const receipt = { id: session.id, completion: {
      submitted: true, detected: true, confirmationText: text.slice(0, 500), confirmationUrl: at.origin + at.pathname, changes: await editsOf(tab),
    } };
    const told = await report(receipt, session.dashboard);
    if (!told) await storage.set({ ["out:" + session.id]: receipt });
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
    if (sender.url === chrome.runtime.getURL("popup.html")) {
      if (msg.clear) return sent(msg.clear);
      if (msg.apply) return applyHere(msg.apply, msg.tab);
      if (msg.nori) return void await chrome.tabs.create({ url: dashboards[0] + msg.nori });
      const session = msg.bundle && await handoff(msg.bundle);
      return session ? bundleFor(session) : null;
    }
    const source = sender.tab?.id;
    if (!source) return;
    const framed = sender.frameId !== 0;
    if (!framed && dashboards.includes(sender.origin ?? "")) {
      if (msg.ready) {
        await storage.set({ ["nori:" + source]: Date.now() });
        await chrome.alarms.create(LOOK, { periodInMinutes: 0.5 });
        void adopt(source).catch(() => {});
        return void round();
      }
      if (msg.look) return void round();
      if (msg.show) {
        const [found] = Object.entries(await storage.get(null)).filter(([key, value]) => /^\d+$/.test(key) && (value as Handoff).id === msg.show);
        const shown = found && await chrome.tabs.update(Number(found[0]), { active: true }).catch(() => null);
        if (shown) await chrome.windows.update(shown.windowId, { focused: true }).catch(() => {});
        return !!shown;
      }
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
      const data: Handoff = { id: msg.id, dashboard: source, title: msg.title, origin: url.origin, applyUrl: url.href, expires: Date.now() + 12 * 3600000 };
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
    if (msg.frame && !session.framed) await storage.set({ [source]: { ...session, framed: true } });
    if (msg.frame) return void await inject({ tabId: source, frameIds: [sender.frameId!] });
    return ask(msg, source, session);
  }
  handle().then(reply, () => reply(null));
  return true;
});
