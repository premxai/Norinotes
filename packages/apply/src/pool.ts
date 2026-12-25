import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Page, type Route } from "playwright";
import { artifactsRoot, fileStoreFromEnv, uploadFile, userApplicationsDir, type FileStore } from "@norinote/shared/files";

/** Requests a form never needs. Captcha scripts are never blocked (a blocked captcha would only fail the application). */
const BLOCKED_TYPES = new Set(["image", "font", "media"]);
const TRACKER_HOST = /google-analytics\.com|googletagmanager\.com|doubleclick\.net|segment\.(io|com)|hotjar|fullstory|mixpanel|amplitude|browser-intake-datadoghq|datadoghq-browser|intercom|connect\.facebook|snap\.licdn|recruitics|clarity\.ms|sentry\.io|bat\.bing|quantserve|tiktok|onetrust|cookielaw/i;
const TRACKER_PATH = /facebook\.(net|com)\/tr|linkedin\.com\/(px|li)\b/i;

/**
 * A tracker by the host it is sent to, never by a word further on in the address: job-boards.greenhouse.io/mixpanel is
 * Mixpanel's job board. A page, and what a site loads from itself, always pass.
 */
export function isTracker(url: string, type: string, pageUrl = ""): boolean {
  if (type === "document") return false;
  const base = (u: string) => { try { return new URL(u).hostname.split(".").slice(-2).join("."); } catch { return ""; } };
  const host = (() => { try { return new URL(url).hostname; } catch { return ""; } })();
  if (!host || base(url) === base(pageUrl)) return false;
  return TRACKER_HOST.test(host) || TRACKER_PATH.test(url.split("?")[0]!);
}

/** Route handler for a context: block images, fonts, media and analytics; everything else passes. */
export async function blockHeavy(route: Route): Promise<void> {
  const r = route.request();
  const from = (() => { try { return r.frame().url(); } catch { return ""; } })(); // a service worker has no frame
  if (BLOCKED_TYPES.has(r.resourceType()) || isTracker(r.url(), r.resourceType(), from)) return route.abort().catch(() => {});
  return route.continue().catch(() => {});
}

export type PoolArtifacts = { screenshotPath?: string; tracePath?: string };

/** Handed to the function a run executes, next to the page. */
export interface RunHandle {
  readonly context: BrowserContext;
  /** Save a screenshot and the Playwright trace when this run ends, even though the function returned normally. */
  keepArtifacts(): void;
  /** Save a full-page screenshot now into the artifacts dir; returns its path. */
  screenshot(tag: string): Promise<string | undefined>;
}

export type PoolRunResult<T> = { value: T; artifacts: PoolArtifacts };

/** The run threw or timed out. Screenshot and trace (when they could be taken) are on `artifacts`. */
export class PoolRunError extends Error {
  readonly artifacts: PoolArtifacts;
  readonly timedOut: boolean;
  constructor(message: string, artifacts: PoolArtifacts, timedOut: boolean, cause: unknown) {
    super(message, { cause });
    this.name = timedOut ? "PoolTimeoutError" : "PoolRunError";
    this.artifacts = artifacts;
    this.timedOut = timedOut;
  }
}

/** Per-run options. `owner` is the user the run works for: their screenshots and traces go under their own folder. */
export type PoolRunOptions = {
  timeoutMs?: number;
  owner?: string;
  /**
   * The person acts on this page in the live view (solves a captcha, signs in). It gets its own context with every
   * resource loaded (a captcha needs its images), and nothing is recorded: no trace, no failure screenshot. The context,
   * with any sign-in it holds, is closed when the run ends.
   */
  personal?: boolean;
};

export type BrowserPoolOptions = {
  /** Parallel pages. Clamped to 1..4; default 3. */
  size?: number;
  headless?: boolean;
  /** Where failure screenshots and traces go. Default: a `norinote-artifacts` folder in the OS temp dir. */
  artifactsDir?: string;
  /** Object storage screenshots and traces are also copied to (keys relative to ARTIFACTS_DIR). Default: from S3_*. */
  fileStore?: FileStore | null;
  /** Per-run limit in ms (default 180 000). Applies to the function, not to the wait in the queue. */
  timeoutMs?: number;
  viewport?: { width: number; height: number };
  /** Test seam: how to launch the browser. */
  launch?: () => Promise<Browser>;
  /** Block images, fonts, media and analytics (default true). */
  blockResources?: boolean;
  /** Keep this many fresh contexts ready so a run does not wait for one (default 1; 0 turns it off). */
  spareContexts?: number;
};

export type PoolStats = { size: number; active: number; waiting: number; browserLaunched: boolean; launches: number };

export interface BrowserPool {
  /** Run `fn` with a page from a fresh context. Waits in a queue when all slots are busy. */
  run<T>(label: string, fn: (page: Page, run: RunHandle) => Promise<T>, opts?: PoolRunOptions): Promise<PoolRunResult<T>>;
  /** Launch the browser now so the first run does not pay for it. */
  warmUp(): Promise<void>;
  stats(): PoolStats;
  /** Reject waiting runs, let active ones finish their cleanup, close the browser. */
  close(): Promise<void>;
  readonly artifactsDir: string;
}

const safe = (s: string) => s.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80) || "run";

/**
 * One warm Chromium shared by up to `size` concurrent runs. Each run gets a fresh browser context (so cookies and storage
 * never leak between applications), closed afterwards. If the browser dies it is relaunched on the next run.
 */
export function createBrowserPool(options: BrowserPoolOptions = {}): BrowserPool {
  const size = Math.min(4, Math.max(1, Math.floor(options.size ?? 3)));
  const headless = options.headless ?? true;
  const artifactsDir = options.artifactsDir ?? path.join(os.tmpdir(), "norinote-artifacts");
  const defaultTimeout = options.timeoutMs ?? 180_000;
  const viewport = options.viewport ?? { width: 1280, height: 900 };
  const launch = options.launch ?? (() => chromium.launch({ headless }));
  const blockResources = options.blockResources ?? true;
  const spareTarget = Math.max(0, Math.min(2, options.spareContexts ?? 1));
  const spares: Promise<BrowserContext>[] = [];

  async function newContext(browser: Browser, block = blockResources): Promise<BrowserContext> {
    const ctx = await browser.newContext({ viewport });
    if (block) await ctx.route("**/*", blockHeavy);
    return ctx;
  }
  function refillSpares(browser: Browser): void {
    while (!closed && spares.length < spareTarget) {
      const p = newContext(browser);
      p.catch(() => {});
      spares.push(p);
    }
  }
  /** A spare context when one is ready (never reused: each is handed out once), else a new one. */
  async function takeContext(browser: Browser): Promise<BrowserContext> {
    const spare = spares.shift();
    refillSpares(browser);
    if (spare) {
      const ctx = await spare.catch(() => null);
      if (ctx && ctx.browser()?.isConnected()) return ctx;
    }
    return newContext(browser);
  }

  let browserPromise: Promise<Browser> | null = null;
  let launches = 0;
  let active = 0;
  let closed = false;
  const waiters: { resolve: () => void; reject: (e: Error) => void }[] = [];

  function ensureBrowser(): Promise<Browser> {
    if (!browserPromise) {
      launches++;
      const p = launch().then((b) => {
        b.on("disconnected", () => {
          if (browserPromise === p) browserPromise = null;
        });
        return b;
      });
      p.catch(() => {
        if (browserPromise === p) browserPromise = null;
      });
      browserPromise = p;
    }
    return browserPromise;
  }

  function acquire(): Promise<void> {
    if (closed) return Promise.reject(new Error("Browser pool is closed"));
    if (active < size) {
      active++;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => waiters.push({ resolve, reject }));
  }

  function release(): void {
    const next = waiters.shift();
    if (next) next.resolve(); // the slot passes straight to the next waiter
    else active--;
  }

  const store = options.fileStore === undefined ? fileStoreFromEnv() : options.fileStore;
  /** Copies a saved file to object storage. Best effort: a receipt without its copy is better than a lost result. */
  async function copyToStore(file: string): Promise<void> {
    if (store) await uploadFile(store, file, artifactsRoot()).catch(() => false);
  }

  async function takeScreenshot(page: Page | undefined, dir: string, label: string, tag: string): Promise<string | undefined> {
    if (!page || page.isClosed()) return undefined;
    try {
      await mkdir(dir, { recursive: true });
      const file = path.join(dir, `${safe(label)}-${tag}-${Date.now()}.png`);
      await page.screenshot({ path: file, fullPage: true, timeout: 8000 });
      await copyToStore(file);
      return file;
    } catch {
      return undefined;
    }
  }

  async function run<T>(label: string, fn: (page: Page, run: RunHandle) => Promise<T>, opts: PoolRunOptions = {}): Promise<PoolRunResult<T>> {
    // A user's files (filled-in forms carry their personal data) go under their folder, which account deletion removes.
    const dir = opts.owner ? path.join(artifactsDir, userApplicationsDir(opts.owner)) : artifactsDir;
    await acquire();
    let context: BrowserContext | undefined;
    let page: Page | undefined;
    let tracing = false;
    let keep = false;
    const artifacts: PoolArtifacts = {};

    const saveArtifacts = async (): Promise<void> => {
      if (opts.personal) return;
      artifacts.screenshotPath ??= await takeScreenshot(page, dir, label, "failure");
      if (context && tracing) {
        tracing = false;
        try {
          await mkdir(dir, { recursive: true });
          const file = path.join(dir, `${safe(label)}-trace-${Date.now()}.zip`);
          await context.tracing.stop({ path: file });
          artifacts.tracePath = file;
          await copyToStore(file);
        } catch {
          // The trace is a debugging aid; losing it must not hide the real error.
        }
      }
    };

    try {
      const browser = await ensureBrowser();
      context = opts.personal ? await newContext(browser, false) : await takeContext(browser);
      try {
        // DOM snapshots, no screenshots: a trace that is cheap enough to record on every run.
        if (!opts.personal) {
          await context.tracing.start({ screenshots: false, snapshots: true });
          tracing = true;
        }
      } catch {
        tracing = false;
      }
      page = await context.newPage();
      page.setDefaultTimeout(30_000);
      const ctx = context;
      const pg = page;
      const handle: RunHandle = {
        context: ctx,
        keepArtifacts: () => { keep = !opts.personal; },
        screenshot: (tag) => takeScreenshot(pg, dir, label, tag),
      };

      const timeoutMs = opts.timeoutMs ?? defaultTimeout;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const work = fn(pg, handle);
      work.catch(() => {}); // after a timeout the work rejects when its context closes; nobody is waiting for that
      let timedOut = false;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => { timedOut = true; reject(new Error(`Run timed out after ${timeoutMs} ms`)); }, timeoutMs);
        timer.unref?.();
      });
      try {
        const value = await Promise.race([work, timeout]);
        if (keep) await saveArtifacts();
        return { value, artifacts };
      } catch (err) {
        await saveArtifacts();
        throw new PoolRunError(err instanceof Error ? err.message : String(err), artifacts, timedOut, err);
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch (err) {
      if (err instanceof PoolRunError) throw err;
      // Launch or context creation failed before the function ran.
      throw new PoolRunError(err instanceof Error ? err.message : String(err), artifacts, false, err);
    } finally {
      if (context) {
        if (tracing) await context.tracing.stop().catch(() => {});
        await context.close().catch(() => {});
      }
      release();
    }
  }

  return {
    artifactsDir,
    run,
    async warmUp() {
      refillSpares(await ensureBrowser());
      await Promise.all(spares.map((p) => p.catch(() => null)));
    },
    stats: () => ({ size, active, waiting: waiters.length, browserLaunched: browserPromise !== null, launches }),
    async close() {
      closed = true;
      for (const w of waiters.splice(0)) w.reject(new Error("Browser pool is closed"));
      for (const sp of spares.splice(0)) void sp.then((c) => c.close()).catch(() => {});
      const p = browserPromise;
      browserPromise = null;
      if (p) await (await p.catch(() => null))?.close().catch(() => {});
    },
  };
}
