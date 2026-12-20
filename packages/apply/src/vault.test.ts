import { randomBytes } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { inboxAddresses, profiles, users } from "@norinote/db";
import { createTestDb } from "@norinote/db/testing";
import { decryptSecret, encryptSecret, generatePortalPassword, getTenantAccount, tenantAccount } from "./vault.js";
import { chromium } from "playwright";
import { browserTier, runBrowser } from "./browser-router.js";
import { createBrowserPool } from "./pool.js";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("authenticates the tenant binding and fails closed on key errors or tampering", () => {
  vi.stubEnv("VAULT_MASTER_KEY", randomBytes(32).toString("base64"));
  const password = generatePortalPassword();
  expect(password).toMatch(/^(?=.*[A-Z])(?=.*[a-z])(?=.*\d)(?=.*[!@#$%*])[^IOlo01]{16}$/);
  const row = encryptSecret(password, "tenant");
  expect(decryptSecret(row, "tenant")).toBe(password);
  expect(() => decryptSecret(row, "other")).toThrow();
  expect(() => decryptSecret({ ...row, authTag: randomBytes(16).toString("base64") }, "tenant")).toThrow();
  vi.stubEnv("VAULT_MASTER_KEY", "");
  expect(() => decryptSecret(row, "tenant")).toThrow();
});

it("reserves one credential per tenant only with consent and an owned inbox", async () => {
  vi.stubEnv("VAULT_MASTER_KEY", randomBytes(32).toString("base64"));
  const t = await createTestDb();
  try {
    const [user] = await t.db.insert(users).values({ email: "ada@example.com", passwordHash: "unused" }).returning();
    const userId = user!.id;
    const lookup = tenantAccount(t.db, userId, "workday");
    const host = "acme.wd5.myworkdayjobs.com";
    await t.db.insert(inboxAddresses).values({ userId, address: "ada@in.norinote.xyz" });
    expect(await lookup(host)).toBeNull();
    await t.db.insert(profiles).values({ userId, preferences: { allowAccountCreation: true } });
    const first = (await lookup(host))!;
    const second = (await lookup(host))!;
    expect(await first.reserve()).toBe(true);
    expect(await second.reserve()).toBe(false);
    await first.rejected();
    const retry = (await lookup(host))!;
    expect(retry.create).toBe(true);
    expect(await retry.reserve()).toBe(true);
    expect(await lookup(host)).toMatchObject({ create: false, password: retry.password });
    await retry.verified();
    await retry.rejected();
    const other = tenantAccount(t.db, userId, "icims");
    expect(await other(host)).toBeNull();
    const portal = "jobs.example.com";
    const credential = (await other(portal))!;
    expect(await credential.reserve()).toBe(true);
    expect(await credential.rotate("unused")).toBe(false);
    expect((await getTenantAccount(t.db, userId, portal))?.atsType).toBe("icims");
    await credential.verified();
    const saved = (await other(portal))!;
    const rotated = generatePortalPassword();
    expect(await saved.rotate(rotated)).toBe(true);
    expect(await saved.rotate("stale")).toBe(false);
    expect((await other(portal))?.password).toBe(rotated);
    expect(await lookup(portal)).toBeNull();
    expect((await getTenantAccount(t.db, userId, host))?.status).toBe("verified");
  } finally { await t.close(); }
});

it("doesn't expose a signed browser URL or fall back to local after a CDP failure", async () => {
  vi.stubEnv("CLOUD_BROWSER_PROVIDER", "browserbase");
  vi.stubEnv("BROWSERBASE_API_KEY", "fixture");
  const connectUrl = "wss://connect.browserbase.com/?fixture=private";
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ id: "fixture", connectUrl })));
  const cdp = vi.spyOn(chromium, "connectOverCDP").mockRejectedValue(new Error(connectUrl));
  const pool = createBrowserPool();
  try {
    await expect(runBrowser(pool, "workday", "fixture", async () => {}, {}))
      .rejects.toThrow(/^Could not start managed browser$/);
    expect(cdp).toHaveBeenCalledOnce();
    expect(pool.stats().launches).toBe(0);
  } finally { await pool.close(); }
});

it("keeps Tier 1 local and requires both Browserbase settings for Tier 2", () => {
  const env = { CLOUD_BROWSER_PROVIDER: "browserbase", BROWSERBASE_API_KEY: "test" };
  expect(browserTier("workday", {})).toBe("local-fly");
  expect(browserTier("workday", { CLOUD_BROWSER_PROVIDER: "browserbase" })).toBe("local-fly");
  expect(browserTier("workday", env)).toBe("managed-cloud");
  expect(browserTier("lever", env)).toBe("local-fly");
});
