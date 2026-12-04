/**
 * Optional Telegram alert when the AI service enters a cooldown (expired key, 401/403, rate limit, 5xx).
 * Enabled only when both TELEGRAM_BOT_TOKEN and ALERT_TELEGRAM_CHAT_ID are set. Rate-limited per reason so an outage
 * produces one message per hour, never a flood, and never prints secrets.
 */
import { createBotClient } from "@norinote/telegram";
import type { Logger } from "./log.js";

const DEFAULT_COOLDOWN_MS = 60 * 60_000;

export type AiAlertOptions = {
  token?: string;
  chatId?: string;
  cooldownMs?: number;
  now?: () => number;
  log?: Logger;
  send?: (chatId: string, text: string) => Promise<void>;
};

export function createAiAlert(opts: AiAlertOptions): (event: string, fields: Record<string, unknown>) => void {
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
    if (event !== "ai.unavailable") return;
    const reason = typeof fields.reason === "string" ? fields.reason : "unknown";
    const t = now();
    const prev = lastSent.get(reason);
    if (prev !== undefined && t - prev < cooldownMs) return;
    lastSent.set(reason, t);
    const status = typeof fields.status === "number" ? ` (HTTP ${fields.status})` : "";
    const retry = typeof fields.cooldownSeconds === "number" ? ` Cooldown ${fields.cooldownSeconds}s.` : "";
    const text = `Norinote AI unavailable: ${reason}${status}.${retry} Check /api/health/ai and OPENAI_API_KEY.`;
    void send(chatId, text).catch((err) => {
      opts.log?.warn("ai.alert_failed", { error: err instanceof Error ? err.message : String(err) });
    });
  };
}
