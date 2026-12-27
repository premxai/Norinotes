import { afterEach, describe, expect, it, vi } from "vitest";
import { inChrome } from "./extension";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});
const load = async (address: string) => {
  vi.stubEnv("NEXT_PUBLIC_EXTENSION_URL", address);
  vi.resetModules();
  return import("./extension");
};

describe("asking people to add the extension", () => {
  it("nobody is asked before it is in the store", async () => {
    expect(await load("")).toMatchObject({ STORE: null, STEP_COUNT: 3, AFTER_STEPS: "/onboarding/done" });
  });
  it("once it is, onboarding has it as its last step", async () => {
    expect(await load("https://chromewebstore.google.com/detail/x")).toMatchObject({ STORE: "https://chromewebstore.google.com/detail/x", STEP_COUNT: 4, AFTER_STEPS: "/onboarding/chrome" });
  });
  it("tells one that was never there from one that is away", () => {
    const at = "2026-12-26T10:00:00Z";
    expect([inChrome({ connected: true, lastSeenAt: at }), inChrome({ connected: false, lastSeenAt: at }), inChrome({ connected: false, lastSeenAt: null })]).toEqual(["connected", "away", "never"]);
  });
});
