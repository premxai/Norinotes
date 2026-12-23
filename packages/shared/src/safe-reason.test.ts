import { expect, it } from "vitest";
import { safeReason } from "./safe-reason.js";

it("names the class, status and code, and never the message", () => {
  class StatusError extends Error { constructor(readonly status: number) { super("https://private.example failed"); } }
  expect(safeReason(new StatusError(429))).toBe("StatusError 429");
  const db = Object.assign(new Error("Key (email)=(private@example.com) exists"), { code: "23505" });
  expect(safeReason(new Error("insert private", { cause: db }))).toBe("Error < Error 23505");
  expect(safeReason(Object.assign(new Error("x"), { name: "private@example.com", code: "private text", status: 7 }))).toBe("Error");
  expect(safeReason("private")).toBe("unknown");
});
