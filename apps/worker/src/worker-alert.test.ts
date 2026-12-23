import { describe, expect, it } from "vitest";
import { createWorkerAlert } from "./worker-alert.js";

describe("createWorkerAlert", () => {
  it("is a no-op without chatId or token", () => {
    const sent: string[] = [];
    const alert = createWorkerAlert({ send: async (_c, t) => { sent.push(t); } });
    alert("ai.unavailable", { reason: "auth", status: 401 });
    expect(sent).toEqual([]);
  });

  it("alerts once per reason within the cooldown window and ignores unrelated events", async () => {
    let clock = 1_000;
    const sent: Array<{ chatId: string; text: string }> = [];
    const alert = createWorkerAlert({
      chatId: "12345",
      cooldownMs: 60_000,
      now: () => clock,
      send: async (chatId, text) => { sent.push({ chatId, text }); },
    });

    alert("other.event", { reason: "auth" });
    alert("ai.unavailable", { reason: "auth", status: 401, cooldownSeconds: 300 });
    alert("ai.unavailable", { reason: "auth", status: 401, cooldownSeconds: 300 });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({
      chatId: "12345",
      text: "Nori AI unavailable: auth (HTTP 401). Cooldown 300s. Check /api/health/ai and OPENAI_API_KEY.",
    });

    // Different reason alerts independently.
    alert("ai.unavailable", { reason: "rate_limit", status: 429 });
    expect(sent).toHaveLength(2);

    // After cooldown expires, auth alerts again.
    clock += 60_000;
    alert("ai.unavailable", { reason: "auth", status: 401 });
    expect(sent).toHaveLength(3);
  });
});

it("alerts once per exhausted queue without passing on payloads or errors", () => {
  const sent: string[] = [];
  const alert = createWorkerAlert({ chatId: "123", send: async (_, text) => { sent.push(text); } });
  for (const queue of ["match.user", "match.user", "apply.run", "private"]) {
    alert("job.exhausted", { queue, error: "private", payload: "private" });
  }
  expect(sent).toHaveLength(2);
  expect(sent[0]).toContain("match.user");
  expect(sent[1]).toContain("apply.run");
  expect(sent.join("")).not.toContain("private");
});
