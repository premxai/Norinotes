/** The worker with a made-up Chrome: what it keeps, and what it says to the API when a word gets lost. */
import { beforeEach, expect, it, vi } from "vitest";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- stands in for all of chrome.*
const ID = "11111111-1111-4111-8111-111111111111", LEASE = "22222222-2222-4222-8222-222222222222", URL_ = "https://jobs.lever.co/acme/33333333-3333-4333-8333-333333333333/apply";
const NORI = 1;

let tabs: Map<number, { id: number; url: string; active: boolean; status: string }>;
let session: Record<string, Any>, local: Record<string, Any>;
let on: Record<string, Any>;
/** What the Nori tab was asked, and what it answers. */
let asked: { what: string; body: Any }[];
let answer: (what: string, body: Any) => Any;
let opens: Any[];

const area = (get: () => Record<string, Any>) => ({
  get: async (key: string | null) => structuredClone(key === null ? get() : key in get() ? { [key]: get()[key] } : {}),
  set: async (values: Record<string, Any>) => void Object.assign(get(), structuredClone(values)),
  remove: async (keys: string | string[]) => { for (const key of [keys].flat()) delete get()[key]; },
});
const event = (name: string) => ({ addListener: (f: Any) => { on[name] = f; } });

/** Chrome starts the worker anew; what it kept is still there. */
async function startWorker() {
  on = {};
  let last = 100;
  vi.stubGlobal("chrome", {
    storage: { session: area(() => session), local: area(() => local) },
    alarms: { create: async () => {}, clear: async () => {}, onAlarm: event("alarm") },
    action: { setBadgeText: async () => {} },
    scripting: { executeScript: async () => [] },
    runtime: { getURL: (p: string) => "chrome-extension://x/" + p, getManifest: () => ({ version: "0.3.0" }), onMessage: event("message") },
    windows: { update: async () => {} },
    tabs: {
      onRemoved: event("removed"), onUpdated: event("updated"),
      query: async () => [...tabs.values()],
      get: async (id: number) => tabs.get(id),
      create: async ({ url, active }: { url: string; active: boolean }) => { const tab = { id: ++last, url, active, status: "loading" }; tabs.set(last, tab); return tab; },
      remove: async (id: number) => { tabs.delete(id); await on.removed!(id, { isWindowClosing: false }); },
      update: async (id: number) => tabs.get(id),
      reload: async () => {},
      sendMessage: async (tab: number, msg: Any) => {
        if (tab !== NORI || msg.news) return null;
        const what = msg.api ? msg.api.split("/").pop() : msg.clicked ? "clicked" : msg.completion ? "completion" : "bundle";
        const body = msg.api ? msg.body : msg;
        asked.push({ what, body });
        return answer(what, body);
      },
    },
  });
  vi.resetModules();
  await import("./worker.js");
}
const say = (tab: number, msg: Any, url = URL_) => new Promise<Any>((resolve) => on.message!(msg, { tab: { id: tab }, frameId: 0, url, origin: new URL(url).origin }, resolve));
const nori = (msg: Any) => say(NORI, msg, "https://norinote.xyz/jobs");
const settle = () => new Promise((r) => setTimeout(r, 30));
const said = () => asked.map((a) => a.what);
const formTabs = () => [...tabs.values()].filter((t) => t.url === URL_).map((t) => t.id);

beforeEach(async () => {
  tabs = new Map([[NORI, { id: NORI, url: "https://norinote.xyz/jobs", active: true, status: "complete" }]]);
  [session, local, asked, opens] = [{}, {}, [], []];
  answer = (what, body) => what === "next" ? { status: 200, json: { on: true, open: opens.splice(0), held: [], pressed: (body.pressed ?? []).map((p: Any) => p.id) } } : what === "clicked" || what === "completion" ? { ok: true } : { status: 200, json: {} };
  await startWorker();
  await nori({ ready: true });
  await settle();
});
/** Nori opens the application in a tab of its own. */
async function opened() {
  opens = [{ id: ID, lease: LEASE, applyUrl: URL_, title: "Engineer" }];
  await nori({ look: true });
  await settle();
  asked = [];
  return formTabs()[0]!;
}

it("a press the API did not hear of is told with the next round, and its tab is never said to be closed before", async () => {
  const tab = await opened(), works = answer;
  answer = () => null;
  await say(tab, { clicked: { seen: [] } });
  await chrome.tabs.remove(tab);
  await settle();
  expect(said()).not.toContain("state");
  answer = works;
  asked = [];
  await nori({ look: true });
  await settle();
  expect(asked).toMatchObject([{ what: "next", body: { pressed: [{ id: ID, lease: LEASE, ago: expect.any(Number) }] } }]);
  await nori({ look: true });
  await settle();
  expect(asked.at(-1)!.body.pressed).toBeUndefined();
});

it("the press is remembered when Chrome is closed before anybody heard of it", async () => {
  const tab = await opened();
  answer = () => null;
  await say(tab, { clicked: { seen: [] } });
  session = {};
  tabs.delete(tab);
  answer = () => ({ status: 200, json: { on: true, open: [], held: [] } });
  await startWorker();
  asked = [];
  await nori({ ready: true });
  await settle();
  expect(asked[0]).toMatchObject({ what: "next", body: { pressed: [{ id: ID }] } });
});

it("a press of a person who is signed out waits for them, whoever is signed in now", async () => {
  const tab = await opened(), works = answer;
  answer = () => null;
  await say(tab, { clicked: { seen: [], code: true } });
  await chrome.tabs.remove(tab);
  await settle();
  answer = () => ({ status: 200, json: { on: true, open: [], held: [], pressed: [] } });
  for (const _ of [1, 2]) { await nori({ look: true }); await settle(); }
  answer = works;
  asked = [];
  await nori({ look: true });
  await settle();
  expect(asked[0]).toMatchObject({ what: "next", body: { pressed: [{ id: ID, code: true }] } });
  expect(local).toEqual({});
});

it("a page's answer to a press never goes before the press", async () => {
  const tab = await opened(), works = answer;
  answer = (what, body) => what === "clicked" ? null : works(what, body);
  await say(tab, { clicked: { seen: [] } });
  asked = [];
  expect(await say(tab, { result: "refused", message: "Phone" })).toBe(false);
  expect(said()).not.toContain("result");
  answer = works;
  asked = [];
  expect(await say(tab, { result: "refused", message: "Phone" })).toBe(true);
  expect(said().slice(0, 2)).toEqual(["clicked", "result"]);
});

it("a tab that went to another page has the form no more: Nori opens its own", async () => {
  await nori({ open: true, id: ID, applyUrl: URL_, title: "Engineer" });
  const [theirs] = formTabs();
  Object.assign(tabs.get(theirs!)!, { url: "https://example.com/", status: "complete" });
  expect(await opened()).not.toBe(theirs);
  expect(said()).not.toContain("state");
});

it("a press that was heard is told once", async () => {
  const tab = await opened();
  await say(tab, { clicked: { seen: [] } });
  await chrome.tabs.remove(tab);
  await settle();
  expect(said()).toEqual(["clicked", "state", "next"]);
  expect(asked[2]!.body.pressed).toBeUndefined();
  expect(local).toEqual({});
});

it("a receipt that did not arrive is told again before the next round, with Nori open all the time", async () => {
  const tab = await opened(), works = answer;
  await say(tab, { clicked: { seen: [] } });
  answer = (what, body) => what === "completion" ? null : works(what, body);
  await say(tab, { confirmed: { text: "Thank you", url: URL_ } });
  await settle();
  answer = works;
  asked = [];
  await nori({ look: true });
  await settle();
  expect(said()).toEqual(["completion", "next"]);
});

it("the person has the form open already: no second tab, and theirs is the one that counts", async () => {
  await nori({ open: true, id: ID, applyUrl: URL_, title: "Engineer" });
  const [theirs] = formTabs();
  opens = [{ id: ID, lease: LEASE, applyUrl: URL_, title: "Engineer" }];
  asked = [];
  await nori({ look: true });
  await settle();
  expect(formTabs()).toEqual([theirs]);
  expect(asked.find((a) => a.what === "state")!.body).toMatchObject({ lease: LEASE, state: "needs_page" });
  await say(theirs!, { clicked: { seen: [] } });
  expect(asked.at(-1)).toMatchObject({ what: "clicked", body: { id: ID, lease: LEASE } });
});

it("a tab Nori opened for an earlier try is closed when a new one opens", async () => {
  const old = await opened();
  opens = [{ id: ID, lease: "44444444-4444-4444-8444-444444444444", applyUrl: URL_, title: "Engineer" }];
  await nori({ look: true });
  await settle();
  expect(formTabs()).toHaveLength(1);
  expect(formTabs()).not.toContain(old);
  expect(said()).not.toContain("state");
});

it("what the site said is kept by the tab until the API has it", async () => {
  const tab = await opened(), works = answer;
  for (const lost of [null, { status: 500, json: null }]) {
    answer = (what, body) => what === "result" ? lost : works(what, body);
    expect(await say(tab, { result: "refused", message: "Phone" })).toBe(false);
    expect(session[tab].lease).toBe(LEASE);
  }
  answer = works;
  expect(await say(tab, { result: "refused", message: "Phone" })).toBe(true);
  expect(session[tab].lease).toBeUndefined();
});

it("the answers for a tab of the line are asked for with its lease", async () => {
  await say(await opened(), { need: true });
  expect(asked.at(-1)).toMatchObject({ what: "bundle", body: { id: ID, lease: LEASE } });
});
