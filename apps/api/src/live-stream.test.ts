import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { chromium } from "playwright";
import { applyLiveInput, sharedMemoryInputBus, type LiveInput } from "@norinote/apply";
import { displayUrl, openScreencast } from "../../../packages/apply/src/screencast.js";
import { chromiumInstalled } from "../../../packages/apply/src/test-helpers.js";
import { attachLiveStream } from "./live-stream.js";
import { makeApi, seedApplication, seedJob, type Api } from "./testkit.js";

let api: Api;
beforeAll(async () => { api = await makeApi(); });
afterAll(() => api.close());

it("only displays the employer address without credentials or signed parameters", () => {
  expect(displayUrl("https://user:pass@example.test/jobs/42?key=private#secret")).toBe("https://example.test/jobs/42");
  for (const url of ["about:blank", "wss://cdp.browserbase.com/private", "https://live.browser-use.com/private", "https://browserbase.com/debug"]) {
    expect(displayUrl(url)).toBe("");
  }
});

it("requires an owned active filling run to request control; public input cannot initiate a relay", async () => {
  const owner = await api.signup("take@example.test");
  const other = await api.signup("other@example.test");
  const app = await seedApplication(api.db, owner.user.id, (await seedJob(api.db)).job.id, { status: "applying", receipt: { canControl: true } });
  const path = "/api/applications/" + app.id + "/live/";
  expect((await api.call("POST", path + "take", { cookie: other.cookie })).status).toBe(404);
  expect((await api.call("POST", path + "take", { cookie: owner.cookie })).status).toBe(200);
  expect((await api.call("GET", path + "turn", { cookie: owner.cookie })).status).toBe(409);
  expect((await api.call("POST", path + "input", { cookie: owner.cookie, body: { kind: "stream" } })).status).toBe(400);
});

it.skipIf(!chromiumInstalled())("relays local Chromium JPEGs and ordered drag events for the owner only", async () => {
  const owner = await api.signup("control@example.test");
  const other = await api.signup("not-owner@example.test");
  const since = new Date().toISOString();
  const app = await seedApplication(api.db, owner.user.id, (await seedJob(api.db)).job.id, {
    status: "applying", receipt: { handoff: { kind: "manual", since } },
  });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent('<body><h1>Local fixture</h1><script>window.events=[]; for(const k of ["mousedown","mouseup"]) document.addEventListener(k,e=>events.push(e.clientX))</script>');
  const bus = sharedMemoryInputBus();
  const server = serve({ fetch: api.app.fetch, hostname: "127.0.0.1", port: 0 });
  const stop = attachLiveStream(server, api.app, api.config, bus);
  await once(server, "listening");
  const base = "127.0.0.1:" + (server.address() as AddressInfo).port;
  vi.stubEnv("API_URL", "http://" + base);
  const inputs: LiveInput[] = [];
  const cast = openScreencast(page, (input) => inputs.push(input));
  const off = await bus.subscribe(app.id, (msg) => {
    if (msg.kind === "stream" && msg.since === since) cast.connect(msg.token, msg.instance);
  });
  const connect = (cookie: string, origin = api.config.webUrl) => new WebSocket("ws://" + base + "/api/applications/" + app.id + "/live/stream", { origin, headers: { cookie } });
  try {
    await expect(once(connect(other.cookie), "open")).rejects.toThrow();
    await expect(once(connect(owner.cookie, "https://other.test"), "open")).rejects.toThrow();
    const viewer = connect(owner.cookie);
    const [frame] = await once(viewer, "message", { signal: AbortSignal.timeout(10000) });
    expect(JSON.parse(frame.toString()).jpeg).toMatch(/^\/9j/);
    for (const kind of ["mousedown", "mousemove", "mouseup"]) viewer.send(JSON.stringify({ kind, x: kind === "mousedown" ? 0.25 : 0.5, y: 0.5 }));
    await vi.waitFor(() => expect(inputs).toHaveLength(3));
    for (const input of inputs) await applyLiveInput(page, input);
    expect(await page.evaluate("window.events")).toEqual([320, 640]);
    const closed = once(viewer, "close");
    await cast.stop();
    await closed;
  } finally {
    vi.unstubAllEnvs();
    await off();
    stop();
    server.close();
    await browser.close();
  }
});
