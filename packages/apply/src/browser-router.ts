import { chromium, type Browser, type Page } from "playwright";
import { createBrowserPool, type BrowserPool, type PoolRunOptions, type RunHandle } from "./pool.js";

const managed = new Set(["workday", "icims", "oracle", "careers-site", "stagehand"]);

export function browserTier(ats: string, env = process.env) {
  return managed.has(ats) && env.CLOUD_BROWSER_PROVIDER === "browserbase" && env.BROWSERBASE_API_KEY
    ? "managed-cloud" : "local-fly";
}

// The signed endpoint belongs only to this run. Never put it in a driver context, event or receipt.
const endpoints = new WeakMap<Browser, string>();

export function managedEndpoint(page: Page) {
  const browser = page.context().browser();
  return browser ? endpoints.get(browser) : undefined;
}

export function stagehandEnabled(url: string, env = process.env) {
  return /^https:\/\//i.test(url) && env.STAGEHAND_FALLBACK === "true" && !!env.OPENAI_API_KEY && browserTier("stagehand", env) === "managed-cloud";
}

async function launchManaged(timeoutMs: number) {
  try {
    const response = await fetch("https://api.browserbase.com/v1/sessions", {
      method: "POST", signal: AbortSignal.timeout(15_000),
      headers: { "Content-Type": "application/json", "X-BB-API-Key": process.env.BROWSERBASE_API_KEY! },
      body: JSON.stringify({
        projectId: process.env.BROWSERBASE_PROJECT_ID,
        timeout: Math.ceil(timeoutMs / 1000) + 60,
        browserSettings: { recordSession: false, logSession: false, solveCaptchas: false },
      }),
    });
    if (!response.ok) throw new Error();
    const { connectUrl } = await response.json() as { connectUrl: string };
    const url = new URL(connectUrl);
    if (url.protocol !== "wss:" || !url.hostname.endsWith(".browserbase.com")) throw new Error();
    const browser = await chromium.connectOverCDP(connectUrl, { timeout: 20_000 });
    endpoints.set(browser, connectUrl);
    return browser;
  } catch {
    // Playwright connection errors may contain the signed endpoint.
    throw new Error("Could not start managed browser");
  }
}

export async function runBrowser<T>(local: BrowserPool, ats: string, id: string,
  run: (page: Page, handle: RunHandle) => Promise<T>, options: PoolRunOptions) {
  if (browserTier(ats) === "local-fly") return local.run(id, run, options);
  const cloud = createBrowserPool({
    size: 1, spareContexts: 0, artifactsDir: local.artifactsDir,
    launch: () => launchManaged(options.timeoutMs ?? 180_000),
  });
  try {
    return await cloud.run(id, run, { ...options, personal: true });
  } finally {
    await cloud.close();
  }
}
