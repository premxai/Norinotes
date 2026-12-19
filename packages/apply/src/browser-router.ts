import { chromium, type Browser, type Page, type Route } from "playwright";
import { blockHeavy, createBrowserPool, PoolRunError, type BrowserPool, type PoolRunOptions, type RunHandle } from "./pool.js";

const managed = new Set(["workday", "icims", "smartrecruiters", "bamboohr", "jazzhr", "oracle", "careers-site", "stagehand"]);

function provider(env = process.env) {
  const name = env.CLOUD_BROWSER_PROVIDER || "browser-use";
  if (name === "browser-use" && env.BROWSER_USE_API_KEY) return name;
  if (name === "browserbase" && env.BROWSERBASE_API_KEY) return name;
}

export function browserTier(ats: string, env = process.env) {
  return managed.has(ats) && provider(env) ? "managed-cloud" : "local-fly";
}

// The signed endpoint belongs only to this run. Never put it in a driver context, event or receipt.
const endpoints = new WeakMap<Browser, string>();
const views = new WeakMap<Page, { expiresAt: number; view: () => Promise<string | undefined>; liveUrl?: string }>();

/** Leave time to enter the code and observe the response before the provider closes the browser. */
export function verificationBudget(page: Page, requestedMs: number) {
  const managed = views.get(page);
  if (!managed) return requestedMs;
  return page.isClosed() ? 0 : Math.max(0, Math.min(requestedMs, managed.expiresAt - Date.now() - 30_000));
}

// Provider links grant control until session stop, even after our handoff closes. Never return them to callers.
export async function prepareManagedView(page: Page) {
  const managed = views.get(page);
  if (!managed) return false;
  managed.liveUrl ??= await managed.view().catch(() => undefined);
  return !!managed.liveUrl;
}

// Challenges can load before detection, including inside a sign-in wall. Failed requests won't be replayed.
function finishResources(route: Route) {
  return route.request().resourceType() === "image" ? route.continue().catch(() => {}) : blockHeavy(route);
}

export function managedEndpoint(page: Page) {
  const browser = page.context().browser();
  return browser ? endpoints.get(browser) : undefined;
}

export function stagehandEnabled(url: string, env = process.env) {
  return /^https:\/\//i.test(url) && env.STAGEHAND_FALLBACK === "true" && !!env.OPENAI_API_KEY && browserTier("stagehand", env) === "managed-cloud";
}

function checkedUrl(value: unknown, protocol: string, domain: string) {
  if (typeof value !== "string") throw new Error();
  const url = new URL(value);
  if (url.protocol !== protocol || !url.hostname.endsWith("." + domain) || url.username || url.password) throw new Error();
  return value;
}

export async function runBrowser<T>(local: BrowserPool, ats: string, id: string,
  run: (page: Page, handle: RunHandle) => Promise<T>, options: PoolRunOptions & { manualFinish?: boolean }) {
  if (browserTier(ats) === "local-fly") return local.run(id, run, options);
  const bu = provider() === "browser-use";
  const domain = bu ? "browser-use.com" : "browserbase.com";
  const base = bu ? "https://api.browser-use.com/api/v4/browsers" : "https://api.browserbase.com/v1/sessions";
  const request = async (path: string, method: string, body?: object) => {
    const response = await fetch(base + path, {
      method, redirect: "error", signal: AbortSignal.timeout(15_000),
      headers: {
        "Content-Type": "application/json",
        [bu ? "X-Browser-Use-API-Key" : "X-BB-API-Key"]: bu ? process.env.BROWSER_USE_API_KEY! : process.env.BROWSERBASE_API_KEY!,
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error();
    return response;
  };
  const seconds = Math.ceil((options.timeoutMs ?? 180_000) / 1000) + 60;
  const minutes = Math.min(4, Math.ceil(seconds / 60));
  const expiresAt = Date.now() + (bu ? minutes * 60_000 : seconds * 1000);
  let path: string | undefined;
  let browser: Browser | undefined;
  try {
    const response = await request("", "POST", bu ? {
      timeout: minutes, solveCaptchas: false, enableRecording: false, proxyCountryCode: null,
    } : {
      projectId: process.env.BROWSERBASE_PROJECT_ID, timeout: seconds,
      browserSettings: { recordSession: false, logSession: false, solveCaptchas: false },
    });
    const { id: sessionId, cdpUrl, connectUrl, liveUrl } = await response.json() as Record<string, unknown>;
    if (typeof sessionId === "string" && /^[\w-]+$/.test(sessionId)) path = "/" + sessionId;
    if (bu && !path) throw new Error();
    const endpoint = checkedUrl(bu ? cdpUrl : connectUrl, "wss:", domain);
    const connected = await chromium.connectOverCDP(endpoint, { timeout: 20_000 });
    browser = connected;
    endpoints.set(browser, endpoint);
    const cloud = createBrowserPool({
      size: 1, spareContexts: 0, artifactsDir: local.artifactsDir, launch: async () => connected,
    });
    return await cloud.run(id, async (page, handle) => {
      // Personal contexts suppress traces but normally skip the bandwidth filter too.
      await handle.context.route("**/*", options.manualFinish ? finishResources : blockHeavy);
      const view = async () => {
        await page.bringToFront();
        if (bu) return checkedUrl(liveUrl, "https:", domain);
        if (!path) return;
        const debug = await request(path + "/debug", "GET");
        const { debuggerFullscreenUrl } = await debug.json() as Record<string, unknown>;
        return checkedUrl(debuggerFullscreenUrl, "https:", domain);
      };
      views.set(page, { expiresAt, view });
      try {
        return await run(page, handle);
      } finally {
        views.delete(page);
      }
    }, { ...options, personal: true });
  } catch (err) {
    // Playwright errors and their causes can contain the signed endpoint.
    const timedOut = err instanceof PoolRunError && err.timedOut;
    throw new PoolRunError(browser ? "Managed browser run failed" : "Could not start managed browser", {}, timedOut, undefined);
  } finally {
    if (browser) endpoints.delete(browser);
    // Closing CDP alone does not stop billing. Never turn a completed submit into a retry on cleanup failure.
    if (path) {
      await request(path, bu ? "PATCH" : "POST", bu ? { action: "stop" } : { status: "REQUEST_RELEASE" })
        .catch(() => console.warn("Managed browser stop failed; relying on provider timeout"));
    }
    await browser?.close().catch(() => {});
  }
}
