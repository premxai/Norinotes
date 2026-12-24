/**
 * Turns worker events into operator alerts: the AI service failing, and queue jobs out of retries. Off unless both
 * TELEGRAM_BOT_TOKEN and ALERT_TELEGRAM_CHAT_ID are set. One message per reason or queue per hour, never secrets,
 * payloads or error messages. Conditions no single event shows (a stalled queue) are in watch.ts.
 */
import { isJobName, JOBS, type JobName } from "@norinote/queue";
import { createOperatorAlert, type OperatorAlertOptions } from "@norinote/telegram";
import type { Logger } from "./log.js";

export type WorkerAlertOptions = Omit<OperatorAlertOptions, "onFailed"> & { log?: Logger };

export type WorkerAlert = {
  event(event: string, fields: Record<string, unknown>): void;
  /** A condition found by watch.ts, already worded. */
  problem(key: string, text: string): void;
};

/** One job here is one public board or posting out of thousands: a single failure is normal. watch.ts alerts on many. */
const BULK_QUEUES: ReadonlySet<JobName> = new Set<JobName>([JOBS.ingestPollBoard, JOBS.understandJob]);

/** A short AI hiccup ends by itself; it is a problem when calls keep being refused. Bad keys and no credit alert at once. */
const TRANSIENT_AI = new Set(["rate_limit", "server", "network"]);
const TRANSIENT_AI_LIMIT = 5;
const TRANSIENT_AI_WINDOW_MS = 10 * 60_000;
/** A lasting condition is repeated less often than a new failure. */
const PROBLEM_COOLDOWN_MS = 6 * 60 * 60_000;

export function createWorkerAlert({ log, ...opts }: WorkerAlertOptions): WorkerAlert {
  const send = createOperatorAlert({ ...opts, onFailed: (key, error) => log?.warn("worker.alert_failed", { key, error }) });
  if (!send) return { event: () => undefined, problem: () => undefined };
  const now = opts.now ?? (() => Date.now());
  let hiccups: number[] = [];

  return {
    problem: (key, text) => send(key, text, PROBLEM_COOLDOWN_MS),
    event(event, fields) {
      if (event === "job.exhausted" && typeof fields.queue === "string" && isJobName(fields.queue)) {
        if (BULK_QUEUES.has(fields.queue)) return;
        const why = typeof fields.reason === "string" ? ` (${fields.reason})` : "";
        send(`queue:${fields.queue}`, `Nori worker: ${fields.queue} failed on its final attempt${why}. Check worker logs before retrying.`);
      } else if (event === "ai.unavailable") {
        const reason = typeof fields.reason === "string" ? fields.reason : "unknown";
        if (TRANSIENT_AI.has(reason)) {
          const t = now();
          hiccups = [...hiccups.filter((at) => t - at < TRANSIENT_AI_WINDOW_MS), t];
          if (hiccups.length < TRANSIENT_AI_LIMIT) return;
        }
        const status = typeof fields.status === "number" ? ` (HTTP ${fields.status})` : "";
        const retry = typeof fields.cooldownSeconds === "number" ? ` Cooldown ${fields.cooldownSeconds}s.` : "";
        send(`ai:${reason}`, `Nori AI unavailable: ${reason}${status}.${retry} Check /api/health/ai and OPENAI_API_KEY.`);
      }
    },
  };
}
