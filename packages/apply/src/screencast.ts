import type { CDPSession, Page } from "playwright";
import WebSocket from "ws";
import { LiveInput } from "./control.js";

// Never send query strings, fragments, credentials or browser-provider endpoints.
export function displayUrl(raw: string) {
  try {
    const url = new URL(raw);
    if (/^https?:$/.test(url.protocol) && !/(^|\.)(browser-use|browserbase)\.com\.?$/i.test(url.hostname)) {
      return url.origin + url.pathname;
    }
  } catch { /* not an employer page */ }
  return "";
}

/** Between two pictures: while the person acts, and while they look. Chromium's own screencast sends every repaint, and one
 * spinner on the page then costs a whole core: enough to starve every other application on the machine. */
const ACTING_MS = 120;
const LOOKING_MS = 400;
const ACTING_FOR_MS = 2500;

/** One CDP session per handoff. The worker only dials our configured API, never a viewer-supplied address. */
export function openScreencast(page: Page, receive: (input: LiveInput) => void) {
  /** Each viewer, and the picture they last got: one skipped while their line was busy goes out on the next look. */
  const peers = new Map<WebSocket, string | undefined>();
  let session: CDPSession | undefined;
  let latest: string | undefined;
  let stopped = false;
  let starting: Promise<void> | undefined;
  let actedAt = Date.now();
  let wake: (() => void) | undefined;
  async function start() {
    const cdp = await page.context().newCDPSession(page);
    if (stopped) return cdp.detach();
    session = cdp;
    void (async () => {
      while (!stopped) {
        const started = Date.now();
        if ([...peers.keys()].some((p) => p.readyState === WebSocket.OPEN)) {
          const shot = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 70, optimizeForSpeed: true }).catch(() => null);
          if (stopped) return;
          if (shot) latest = JSON.stringify({ url: displayUrl(page.url()), jpeg: shot.data });
          for (const [peer, had] of peers) {
            if (!latest || had === latest || peer.readyState !== WebSocket.OPEN || peer.bufferedAmount) continue;
            peer.send(latest);
            peers.set(peer, latest);
          }
        }
        const gap = Date.now() - actedAt < ACTING_FOR_MS ? ACTING_MS : LOOKING_MS;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, Math.max(30, gap - (Date.now() - started)));
          wake = () => { clearTimeout(timer); resolve(); };
        });
      }
    })();
  }
  return {
    connect(token: string, instance: string) {
      if (stopped || peers.size >= 3) return;
      const base = process.env.API_URL || "http://localhost:" + (process.env.PORT || 4000);
      const peer = new WebSocket(base.replace(/^http/, "ws") + "/api/live/worker", {
        handshakeTimeout: 5000, maxPayload: 4096, perMessageDeflate: false,
        headers: { Authorization: "Bearer " + token, ...(instance ? { "fly-force-instance-id": instance } : {}) },
      });
      peers.set(peer, undefined);
      peer.on("error", () => peer.terminate());
      peer.on("close", () => peers.delete(peer));
      peer.on("open", () => {
        starting ??= start().catch(() => {
          for (const socket of peers.keys()) socket.terminate();
          starting = undefined;
        });
      });
      peer.on("message", (data) => {
        if (stopped) return;
        try {
          const input = LiveInput.safeParse(JSON.parse(data.toString()));
          if (!input.success) return;
          receive(input.data);
          if (Date.now() - actedAt > ACTING_MS) wake?.();
          actedAt = Date.now();
        } catch { /* invalid input */ }
      });
    },
    async stop() {
      stopped = true;
      wake?.();
      for (const peer of peers.keys()) peer.terminate();
      await session?.detach().catch(() => {});
    },
  };
}
