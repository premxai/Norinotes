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

/** One CDP session per handoff. The worker only dials our configured API, never a viewer-supplied address. */
export function openScreencast(page: Page, receive: (input: LiveInput) => void) {
  const peers = new Set<WebSocket>();
  let session: CDPSession | undefined;
  let latest: string | undefined;
  let stopped = false;
  let starting: Promise<void> | undefined;
  async function start() {
    const cdp = await page.context().newCDPSession(page);
    if (stopped) return cdp.detach();
    session = cdp;
    let timer: NodeJS.Timeout | undefined;
    let nextFrame = 0;
    let pending = "";
    cdp.on("Page.screencastFrame", ({ data, sessionId }) => {
      void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
      if (stopped) return;
      pending = data;
      if (timer) return;
      // Coalesce instead of dropping the final frame when the page becomes still.
      timer = setTimeout(() => {
        timer = undefined;
        if (stopped) return;
        nextFrame = Date.now() + 100;
        latest = JSON.stringify({ url: displayUrl(page.url()), jpeg: pending });
        for (const peer of peers) {
          if (peer.readyState === WebSocket.OPEN && !peer.bufferedAmount) peer.send(latest);
        }
      }, Math.max(0, nextFrame - Date.now()));
    });
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 70, everyNthFrame: 1 });
  }
  return {
    connect(token: string, instance: string) {
      if (stopped || peers.size >= 3) return;
      const base = process.env.API_URL || "http://localhost:" + (process.env.PORT || 4000);
      const peer = new WebSocket(base.replace(/^http/, "ws") + "/api/live/worker", {
        handshakeTimeout: 5000, maxPayload: 4096, perMessageDeflate: false,
        headers: { Authorization: "Bearer " + token, ...(instance ? { "fly-force-instance-id": instance } : {}) },
      });
      peers.add(peer);
      peer.on("error", () => peer.terminate());
      peer.on("close", () => peers.delete(peer));
      peer.on("open", () => {
        if (latest) peer.send(latest);
        starting ??= start().catch(() => {
          for (const socket of peers) socket.terminate();
          starting = undefined;
        });
      });
      peer.on("message", (data) => {
        if (stopped) return;
        try {
          const input = LiveInput.safeParse(JSON.parse(data.toString()));
          if (input.success) receive(input.data);
        } catch { /* invalid input */ }
      });
    },
    async stop() {
      stopped = true;
      for (const peer of peers) peer.terminate();
      if (session) {
        await session.send("Page.stopScreencast").catch(() => {});
        await session.detach().catch(() => {});
      }
    },
  };
}
