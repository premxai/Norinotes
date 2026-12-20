import { chromium, type Browser, type Page } from "playwright";
import { afterEach, expect, it, vi } from "vitest";
import { browserTier, managedEndpoint, prepareManagedView, runBrowser, stagehandEnabled, verificationBudget } from "./browser-router.js";
import { blockHeavy, createBrowserPool } from "./pool.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const cdpUrl = "wss://connect.browser-use.com/private";
const liveUrl = "https://live.browser-use.com/view";
const base = "https://api.browser-use.com/api/v4/browsers";

function fixture(session: object = { id: "abc", cdpUrl, liveUrl }) {
  vi.stubEnv("CLOUD_BROWSER_PROVIDER", "");
  vi.stubEnv("BROWSER_USE_API_KEY", "fixture");
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(session)).mockResolvedValue(Response.json({}));
  vi.stubGlobal("fetch", request);
  const page = { context: () => context, evaluate: async () => "agent", setDefaultTimeout() {}, bringToFront() {}, isClosed: () => false };
  const context = { newPage: async () => page, browser: (): Browser => browser, route: vi.fn(), unroute: vi.fn(), close: async () => {} };
  const browser = { on() {}, newContext: async () => context, close: vi.fn(async () => {}) } as unknown as Browser;
  const connect = vi.spyOn(chromium, "connectOverCDP").mockResolvedValue(browser);
  return { request, connect, context, browser, page: page as unknown as Page };
}

it("keeps Tier 1 local and enables Stagehand for either configured provider", () => {
  const env = { BROWSER_USE_API_KEY: "fixture", STAGEHAND_FALLBACK: "true", OPENAI_API_KEY: "fixture" };
  for (const ats of ["greenhouse", "lever", "ashby", "workable", "rippling"]) expect(browserTier(ats, env)).toBe("local-fly");
  expect(browserTier("workday", env)).toBe("managed-cloud");
  expect(stagehandEnabled("https://example.test", env)).toBe(true);
  expect(stagehandEnabled("http://example.test", env)).toBe(false);
  expect(stagehandEnabled("https://example.test", { ...env, CLOUD_BROWSER_PROVIDER: "browserbase" })).toBe(false);
  expect(stagehandEnabled("https://example.test", { ...env, CLOUD_BROWSER_PROVIDER: "browserbase", BROWSERBASE_API_KEY: "fixture" })).toBe(true);
});

it("scopes CDP and live access to one run and filters automated traffic", async () => {
  const { request, context, browser, page } = fixture();
  const result = await runBrowser(createBrowserPool(), "workday", "test", async (p) => {
    expect(managedEndpoint(p)).toBe(cdpUrl);
    expect(context.route).toHaveBeenCalledWith("**/*", blockHeavy);
    expect(await prepareManagedView(p)).toBe(true);
    return "done";
  }, { timeoutMs: 60_001 });
  expect(result).toEqual({ value: "done", artifacts: {} });
  expect(request).toHaveBeenCalledWith(base, expect.objectContaining({
    method: "POST", headers: expect.objectContaining({ "X-Browser-Use-API-Key": "fixture" }),
  }));
  expect(JSON.parse(String(request.mock.calls[0]![1]!.body))).toMatchObject({
    timeout: 3, solveCaptchas: false, enableRecording: false, proxyCountryCode: null,
  });
  expect(request).toHaveBeenLastCalledWith(base + "/abc", expect.objectContaining({ method: "PATCH", body: '{"action":"stop"}' }));
  expect(browser.close).toHaveBeenCalledOnce();
  expect(managedEndpoint(page)).toBeUndefined();
  expect(await prepareManagedView(page)).toBe(false);
});

it("lets manual Finish load challenge images before detecting a wall but still filters fonts and media", async () => {
  const { context } = fixture();
  await runBrowser(createBrowserPool(), "workday", "test", async () => {
    const filter = context.route.mock.calls[0]![1];
    for (const type of ["image", "font", "media"]) {
      const resource = { request: () => ({ resourceType: () => type }), continue: vi.fn(async () => {}), abort: vi.fn(async () => {}) };
      await filter(resource);
      expect(type === "image" ? resource.continue : resource.abort).toHaveBeenCalledOnce();
    }
  }, { manualFinish: true });
});

it.each(["bad endpoint", "connection", "driver", "timeout"])("stops and redacts on %s failure", async (failure) => {
  const { request, connect } = fixture({ id: "abc", cdpUrl: failure === "bad endpoint" ? "wss://example.test" : cdpUrl });
  if (failure === "connection") connect.mockRejectedValue(new Error(cdpUrl));
  const run = runBrowser(createBrowserPool(), "workday", "test", async () => {
    if (failure === "timeout") return new Promise(() => {});
    throw new Error(cdpUrl);
  }, { timeoutMs: failure === "timeout" ? 5 : 900_000 });
  await expect(run).rejects.toMatchObject({ cause: undefined, timedOut: failure === "timeout", message: expect.not.stringContaining("wss:") });
  if (failure === "bad endpoint") expect(connect).not.toHaveBeenCalled();
  else expect(connect).toHaveBeenCalledOnce();
  if (failure !== "timeout") expect(JSON.parse(String(request.mock.calls[0]![1]!.body)).timeout).toBe(4);
  expect(request).toHaveBeenLastCalledWith(base + "/abc", expect.objectContaining({ method: "PATCH", body: '{"action":"stop"}' }));
});

it("shortens or skips verification when the four-minute session is about to expire", async () => {
  fixture();
  const now = vi.spyOn(Date, "now").mockReturnValue(0);
  await runBrowser(createBrowserPool(), "workday", "test", async (page) => {
    expect(verificationBudget(page, 90_000)).toBe(90_000);
    now.mockReturnValue(180_000);
    expect(verificationBudget(page, 90_000)).toBe(30_000);
    now.mockReturnValue(220_000);
    expect(verificationBudget(page, 90_000)).toBe(0);
  }, { timeoutMs: 900_000 });
});

it("ignores an invalid live link and does not retry completed work if release fails", async () => {
  const { request, browser } = fixture({ id: "abc", cdpUrl, liveUrl: cdpUrl });
  request.mockResolvedValueOnce(new Response(null, { status: 503 }));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const result = await runBrowser(createBrowserPool(), "workday", "test", async (page) => {
    expect(await prepareManagedView(page)).toBe(false);
    return "done";
  }, {});
  expect(result.value).toBe("done");
  expect(warn).toHaveBeenCalledWith("Managed browser stop failed; relying on provider timeout");
  expect(browser.close).toHaveBeenCalledOnce();
});

it("uses Browserbase live debug only at handoff and releases the session", async () => {
  const { request } = fixture({ id: "abc", connectUrl: "wss://connect.browserbase.com/private" });
  vi.stubEnv("CLOUD_BROWSER_PROVIDER", "browserbase");
  vi.stubEnv("BROWSERBASE_API_KEY", "fixture");
  const view = "https://www.browserbase.com/view";
  request.mockResolvedValueOnce(Response.json({ debuggerFullscreenUrl: view }));
  await runBrowser(createBrowserPool(), "oracle", "test", async (page) => {
    expect(request).toHaveBeenCalledOnce();
    expect(await prepareManagedView(page)).toBe(true);
  }, {});
  expect(JSON.parse(String(request.mock.calls[0]![1]!.body)).browserSettings).toEqual({
    recordSession: false, logSession: false, solveCaptchas: false,
  });
  expect(request.mock.calls[1]![0]).toBe("https://api.browserbase.com/v1/sessions/abc/debug");
  expect(request.mock.calls[2]![1]!.body).toBe('{"status":"REQUEST_RELEASE"}');
});

it.each(["browser-use", "browserbase"])("caps %s and stops on park before opening a fresh Finish session", async (provider) => {
  const bu = provider === "browser-use";
  const session = { id: "abc", cdpUrl, connectUrl: "wss://connect.browserbase.com/private" };
  const { request, browser } = fixture(session);
  vi.stubEnv("CLOUD_BROWSER_PROVIDER", provider);
  vi.stubEnv("BROWSERBASE_API_KEY", "fixture");
  const pool = createBrowserPool();
  for (const manualFinish of [false, true]) {
    const id = manualFinish ? "def" : "abc";
    if (manualFinish) request.mockResolvedValueOnce(Response.json({ ...session, id }));
    await runBrowser(pool, "oracle", "test", async () => "ready_to_finish", { timeoutMs: 900_000, manualFinish });
    const [create, stop] = request.mock.calls.slice(-2);
    expect(JSON.parse(String(create![1]!.body)).timeout).toBe(bu ? 4 : 240);
    expect(stop![0]).toBe(create![0] + "/" + id);
    expect(stop![1]).toMatchObject(bu ? { method: "PATCH", body: '{"action":"stop"}' }
      : { method: "POST", body: '{"status":"REQUEST_RELEASE"}' });
    expect(browser.close).toHaveBeenCalledTimes(manualFinish ? 2 : 1);
  }
});
