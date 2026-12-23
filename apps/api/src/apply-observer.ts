import { and, applications, eq, jobs } from "@norinote/db";
import type { Ctx } from "./types.js";

const supported = new Set(["greenhouse", "lever", "ashby", "workable", "rippling", "workday"]);

/** Best effort only. The observer cannot enqueue, approve or repeat an application. */
export function notifyApplyObserver(ctx: Ctx, userId: string, applicationId: string): void {
  const hook = ctx.config.applyObserver;
  if (!hook || hook.userId !== userId) return;

  async function notify() {
    if (!hook) return;
    const url = new URL(hook.url);
    const local = !ctx.config.production && url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if (!local && url.protocol !== "https:") throw new Error("HTTPS required");
    const [row] = await ctx.db.select({ ats: jobs.atsType }).from(applications)
      .innerJoin(jobs, eq(jobs.id, applications.jobId))
      .where(and(eq(applications.id, applicationId), eq(applications.userId, userId))).limit(1);
    if (!row || !supported.has(row.ats)) return;
    url.pathname = url.pathname.replace(/\{ats\}|%7Bats%7D/gi, row.ats);
    const response = await fetch(url, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
      headers: { "content-type": "application/json", "X-Nori-Webhook": hook.secret },
      body: JSON.stringify({ applicationId, ats: row.ats }),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error("Webhook failed");
  }
  void notify().catch(() => ctx.log("[api] Apply observer unavailable"));
}
