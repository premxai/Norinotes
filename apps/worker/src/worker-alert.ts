/**
 * Optional Telegram alert for AI cooldowns and exhausted queue retries.
 * Enabled only when both TELEGRAM_BOT_TOKEN and ALERT_TELEGRAM_CHAT_ID are set. Rate-limited per reason so an outage
 * produces one message per hour, never a flood, and never prints secrets.
 */
import { isJobName } from "@norinote/queue";
import { createBotClient } from "@norinote/telegram";
import type { Logger } from "./log.js";

const DEFAULT_COOLDOWN_MS = 60 * 60_000;

export type WorkerAlertOptions = {
  token?: string;
  chatId?: string;
  cooldownMs?: number;
  now?: () => number;
  log?: Logger;
  send?: (chatId: string, text: string) => Promise<void>;
};

export function createWorkerAlert(opts: WorkerAlertOptions): (event: string, fields: Record<string, unknown>) => void {
  const token = opts.token?.trim();
  const chatId = opts.chatId?.trim();
  const send = opts.send ?? (token && chatId
    ? async (id: string, text: string) => {
        const client = createBotClient({ token });
        await client.sendMessage({ chat_id: id, text });
      }
    : null);
  if (!chatId || !send) return () => undefined;

  const cooldownMs = opts.cooldownMs ?? DEFAULT_COOLDOWN_MS;
  const now = opts.now ?? (() => Date.now());
  const lastSent = new Map<string, number>();

  return (event, fields) => {
    let key: string;
    let text: string;
    if (event === "job.exhausted" && typeof fields.queue === "string" && isJobName(fields.queue)) {
      key = `queue:${fields.queue}`;
      text = `Nori worker: ${fields.queue} failed on its final attempt. Check worker logs before retrying.`;
    } else if (event === "ai.unavailable") {
      const reason = typeof fields.reason === "string" ? fields.reason : "unknown";
      key = `ai:${reason}`;
      const status = typeof fields.status === "number" ? ` (HTTP ${fields.status})` : "";
      const retry = typeof fields.cooldownSeconds === "number" ? ` Cooldown ${fields.cooldownSeconds}s.` : "";
      text = `Nori AI unavailable: ${reason}${status}.${retry} Check /api/health/ai and OPENAI_API_KEY.`;
    } else return;
    const t = now();
    const prev = lastSent.get(key);
    if (prev !== undefined && t - prev < cooldownMs) return;
    lastSent.set(key, t);
    void send(chatId, text).catch(() => opts.log?.warn("worker.alert_failed", { key }));
  };
}
