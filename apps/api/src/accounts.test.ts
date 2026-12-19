import { afterAll, beforeAll, expect, it } from "vitest";
import { atsAccounts, eq, profiles } from "@norinote/db";
import { makeApi, type Api } from "./testkit.js";

let api: Api;
beforeAll(async () => { api = await makeApi(); });
afterAll(() => api.close());

it("opts in explicitly and exposes only the owner's portal metadata", async () => {
  const owner = await api.signup("owner@example.com");
  const other = await api.signup("other@example.com");
  const cookie = owner.cookie;
  const preferences = { allowAccountCreation: true };
  expect((await api.call("PUT", "/api/profile", { cookie, body: { preferences } })).status).toBe(200);
  const [profile] = await api.db.select().from(profiles).where(eq(profiles.userId, owner.user.id));
  expect(profile?.preferences).toMatchObject(preferences);
  const [row] = await api.db.insert(atsAccounts).values({
    userId: owner.user.id, tenantHost: "example.wd5.myworkdayjobs.com", atsType: "workday",
    email: "user@in.norinote.xyz", passwordCiphertext: "encrypted", iv: "iv", authTag: "tag",
  }).returning();
  const path = "/api/accounts";
  expect((await api.call("GET", path)).status).toBe(401);
  const list = await api.call("GET", path, { cookie });
  expect(list.json).toEqual([{ id: row!.id, tenantHost: row!.tenantHost, email: row!.email,
    atsType: "workday", companyName: null, createdAt: expect.any(String), status: "pending", lastUsedAt: null }]);
  expect((await api.call("GET", path, { cookie: other.cookie })).json).toEqual([]);
  const url = path + "/" + row!.id;
  expect((await api.call("DELETE", url, { cookie: other.cookie })).status).toBe(404);
  expect((await api.call("DELETE", url, { cookie })).status).toBe(204);
  expect((await api.call("GET", path, { cookie })).json).toEqual([]);
});
