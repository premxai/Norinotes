import { randomUUID } from "node:crypto";
import type { ServerType } from "@hono/node-server";
import { WebSocketServer, type WebSocket } from "ws";
import { LiveInput, type LiveInputBus } from "@norinote/apply";
import type { createApp } from "./app.js";
import type { ApiConfig } from "./config.js";
import { browserOrigins, RateLimiter } from "./security.js";

/** A single-use rendezvous sent to the worker on the private input bus. No frames go through Postgres. */
export function attachLiveStream(server: ServerType, app: ReturnType<typeof createApp>, config: ApiConfig, bus: LiveInputBus) {
  const viewers = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const workers = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
  const waiting = new Map<string, (worker: WebSocket) => void>();
  const limiter = new RateLimiter();
  server.on("upgrade", (req, socket, head) => {
    socket.on("error", () => socket.destroy());
    if (req.url === "/api/live/worker") {
      const token = req.headers.authorization?.match(/^Bearer ([a-f0-9-]+)$/)?.[1];
      const accept = token && waiting.get(token);
      if (!token || !accept) return socket.destroy();
      waiting.delete(token);
      workers.handleUpgrade(req, socket, head, accept);
      return;
    }
    const id = req.url?.match(/^\/api\/applications\/([a-f0-9-]{36})\/live\/stream$/)?.[1];
    if (!id || !browserOrigins(config).includes(req.headers.origin ?? "")) return socket.destroy();
    // Reuse the same session, owner and live-turn checks for upgrade and periodic revocation.
    const authorize = async () => {
      const res = await app.request("/api/applications/" + id + "/live/turn", { headers: { cookie: req.headers.cookie ?? "" } });
      return res.ok ? (await res.json() as { since: string }).since : null;
    };
    void authorize().then((since) => {
      if (!since || socket.destroyed) return socket.destroy();
      viewers.handleUpgrade(req, socket, head, (viewer) => {
        const token = randomUUID();
        let worker: WebSocket | undefined;
        const timeout = setTimeout(() => viewer.terminate(), 8000);
        const check = setInterval(() => {
          void authorize().then((turn) => { if (turn !== since) viewer.terminate(); }).catch(() => viewer.terminate());
        }, 10_000);
        viewer.on("error", () => viewer.terminate());
        viewer.on("close", () => {
          clearTimeout(timeout);
          clearInterval(check);
          waiting.delete(token);
          worker?.terminate();
        });
        waiting.set(token, (peer) => {
          clearTimeout(timeout);
          worker = peer;
          peer.on("error", () => peer.terminate());
          peer.on("close", () => viewer.terminate());
          peer.on("message", (frame) => {
            if (!viewer.bufferedAmount) viewer.send(frame, { binary: false });
          });
          viewer.on("message", (data) => {
            if (limiter.hit(id, 90, 1000)) return viewer.terminate();
            try {
              const input = LiveInput.safeParse(JSON.parse(data.toString()));
              if (input.success) peer.send(JSON.stringify(input.data));
            } catch { /* invalid input */ }
          });
        });
        void bus.publish(id, { kind: "stream", since, token, instance: process.env.FLY_MACHINE_ID ?? "" }).catch(() => viewer.terminate());
      });
    }).catch(() => socket.destroy());
  });
  return () => {
    for (const socket of [...viewers.clients, ...workers.clients]) socket.terminate();
  };
}
