import { describe, expect, it } from "vitest";
import { createWorkerAlert } from "./worker-alert.js";

function harness() {
  const h = { clock: 1_000, sent: [] as string[] };
  return Object.assign(h, { alert: createWorkerAlert({ chatId: "12345", now: () => h.clock, send: async (_, text) => { h.sent.push(text); } }) });
}

describe("createWorkerAlert", () => {
  it("is a no-op without chatId or token", () => {
    const sent: string[] = [];
    const alert = createWorkerAlert({ send: async (_c, t) => { sent.push(t); } });
    alert.event("ai.unavailable", { reason: "auth", status: 401 });
    alert.problem("database", "x");
    expect(sent).toEqual([]);
  });

  it("alerts once per AI reason within the hour and ignores unrelated events", () => {
    const h = harness();
    h.alert.event("other.event", { reason: "auth" });
    h.alert.event("ai.unavailable", { reason: "auth", status: 401, cooldownSeconds: 300 });
    h.alert.event("ai.unavailable", { reason: "auth", status: 401, cooldownSeconds: 300 });
    expect(h.sent).toEqual(["Nori AI unavailable: auth (HTTP 401). Cooldown 300s. Check /api/health/ai and OPENAI_API_KEY."]);
    h.alert.event("ai.unavailable", { reason: "not_configured" });
    expect(h.sent).toHaveLength(2);
    h.clock += 60 * 60_000;
    h.alert.event("ai.unavailable", { reason: "auth", status: 401 });
    expect(h.sent).toHaveLength(3);
  });

  it("stays quiet about a short AI hiccup and alerts when it keeps happening", () => {
    const h = harness();
    // Spread out: never five within ten minutes.
    for (let i = 0; i < 8; i++) { h.alert.event("ai.unavailable", { reason: "network" }); h.clock += 3 * 60_000; }
    expect(h.sent).toEqual([]);
    h.clock += 60 * 60_000;
    for (let i = 0; i < 6; i++) { h.alert.event("ai.unavailable", { reason: "server", status: 503 }); h.clock += 30_000; }
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]).toContain("server (HTTP 503)");
  });

  it("alerts once per exhausted queue with the safe reason, without payloads or errors", () => {
    const h = harness();
    for (const queue of ["match.user", "match.user", "apply.run", "private"]) {
      h.alert.event("job.exhausted", { queue, reason: "TypeError", error: "private", payload: "private" });
    }
    expect(h.sent).toHaveLength(2);
    expect(h.sent[0]).toContain("match.user failed on its final attempt (TypeError)");
    expect(h.sent[1]).toContain("apply.run");
    expect(h.sent.join("")).not.toContain("private");
  });

  it("does not alert for one board or one posting out of thousands", () => {
    const h = harness();
    h.alert.event("job.exhausted", { queue: "ingest.poll-board", reason: "Error" });
    h.alert.event("job.exhausted", { queue: "understand.job", reason: "Error" });
    expect(h.sent).toEqual([]);
  });

  it("repeats a lasting problem every six hours", () => {
    const h = harness();
    for (let hour = 0; hour < 12; hour++) { h.alert.problem("waiting:match.user", "waiting"); h.clock += 60 * 60_000; }
    expect(h.sent).toHaveLength(2);
  });
});
