import { safeReason } from "@norinote/shared";
import { createBotClient } from "./client.js";

/** Sends `text` to the operator's own chat, at most once per `key` per cooldown. */
export type OperatorAlert = (key: string, text: string, cooldownMs?: number) => void;

export type OperatorAlertOptions = {
  token?: string;
  chatId?: string;
  cooldownMs?: number;
  now?: () => number;
  /** Told when Telegram refused or could not be reached; `error` is a `safeReason`. */
  onFailed?: (key: string, error: string) => void;
  /** Replaces Telegram (tests). */
  send?: (chatId: string, text: string) => Promise<void>;
};

const DEFAULT_COOLDOWN_MS = 60 * 60_000;
/** An alert Telegram did not take may be tried again after this long, not after the whole cooldown. */
const FAILED_SEND_RETRY_MS = 5 * 60_000;

/**
 * Alerts for the person running Nori, separate from messages to users. Null unless both the bot token and
 * ALERT_TELEGRAM_CHAT_ID are set. Callers pass fixed sentences, counts, queue names, route patterns and `safeReason`
 * values only: never an error message, an id, an address or a token.
 */
export function createOperatorAlert(opts: OperatorAlertOptions): OperatorAlert | null {
  const token = opts.token?.trim();
  const chatId = opts.chatId?.trim();
  const send = opts.send ?? (token ? async (id: string, text: string) => { await createBotClient({ token }).sendMessage({ chat_id: id, text }); } : null);
  if (!chatId || !send) return null;
  const now = opts.now ?? (() => Date.now());
  const quietUntil = new Map<string, number>();

  return (key, text, cooldownMs = opts.cooldownMs ?? DEFAULT_COOLDOWN_MS) => {
    const t = now();
    if (t < (quietUntil.get(key) ?? 0)) return;
    quietUntil.set(key, t + cooldownMs);
    void send(chatId, text).catch((err) => {
      quietUntil.set(key, Math.min(t + cooldownMs, now() + FAILED_SEND_RETRY_MS));
      opts.onFailed?.(key, safeReason(err));
    });
  };
}
