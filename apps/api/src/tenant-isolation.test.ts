import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { applications, atsAccounts, eq, queryRows, resumes, sql, users } from "@norinote/db";
import { cookieOf, makeApi, seedApplication, seedJob, type Api } from "./testkit.js";

let api: Api;
beforeAll(async () => { api = await makeApi(); });
afterAll(() => api.close());

it("keeps account, contact, settings, application, vault, export and deletion owner-scoped", async () => {
  const a = await api.signup("a@example.test");
  const b = await api.signup("b@example.test");
  const app = await seedApplication(api.db, a.user.id, (await seedJob(api.db)).job.id);
  const [resume] = await api.db.insert(resumes).values({
    applicationId: app.id, content: { name: "Private A" },
    pdfPath: path.join(api.artifactsDir, "resumes", a.user.id, "private.pdf"),
  }).returning();
  const [vault] = await api.db.insert(atsAccounts).values({
    userId: a.user.id, tenantHost: "example.test", atsType: "workday", email: a.user.email,
    passwordCiphertext: "never-export", iv: "iv", authTag: "auth",
  }).returning();
  const cookie = b.cookie;
  const mine = { cookie: a.cookie };
  const contact = { email: "contact@example.test", noticePeriodWeeks: 4 };
  expect((await api.call("PUT", "/api/profile", { ...mine, body: contact })).status).toBe(200);
  expect((await api.call("PUT", "/api/nori/settings", { ...mine, body: { dailyLimit: 43 } })).status).toBe(200);
  expect((await api.call("PUT", "/api/nori/settings", { cookie, body: { userId: a.user.id, dailyLimit: 1 } })).status).toBe(400);
  await api.call("PUT", "/api/profile", { cookie, body: { userId: a.user.id, fullName: "Not A" } });
  expect((await api.call("GET", "/api/me", mine)).json).toMatchObject({ user: { email: a.user.email }, profile: contact });
  expect((await api.call("GET", "/api/me", { cookie })).json.profile.email).toBe(b.user.email);
  expect((await api.call("GET", "/api/nori/settings", mine)).json.settings.dailyLimit).toBe(43);
  expect((await api.call("GET", "/api/nori/settings", { cookie })).json.settings.dailyLimit).not.toBe(43);
  for (const url of [`applications/${app.id}`, `resumes/${resume!.id}`, `resumes/${resume!.id}.pdf`, `artifacts/resumes/${a.user.id}/private.pdf`]) {
    expect((await api.call("GET", "/api/" + url, { cookie })).status).toBe(404);
    expect((await api.call("PUT", "/api/" + url, { cookie, body: {} })).status).toBe(404);
  }
  expect((await api.call("POST", `/api/applications/${app.id}/cancel`, { cookie })).status).toBe(404);
  expect((await api.call("DELETE", `/api/accounts/${vault!.id}`, { cookie })).status).toBe(404);
  expect((await api.call("DELETE", "/api/auth/account", { cookie, body: { confirm: a.user.email } })).status).toBe(400);
  const own = await api.call("GET", "/api/auth/export", mine);
  expect(own.status).toBe(200);
  expect(own.json).toMatchObject({ applications: [{ id: app.id }], resumes: [{ id: resume!.id }], ats_accounts: [{ id: vault!.id }] });
  expect(JSON.stringify(own.json)).not.toMatch(/never-export|password_hash|access_token|refresh_token/);
  const other = await api.call("GET", "/api/auth/export?userId=" + a.user.id, { cookie });
  expect(other.json).toMatchObject({ applications: [], resumes: [], ats_accounts: [] });
  expect(JSON.stringify(other.json)).not.toContain(a.user.id);
  expect((await api.call("DELETE", "/api/auth/account", { ...mine, body: { confirm: a.user.email } })).status).toBe(200);
  expect(await api.db.select().from(applications).where(eq(applications.id, app.id))).toHaveLength(0);
  expect(await api.db.select().from(resumes)).toHaveLength(0);
  expect(await api.db.select().from(atsAccounts)).toHaveLength(0);
  expect((await api.call("GET", "/api/auth/session", { cookie })).json.user.id).toBe(b.user.id);
});

it("does not claim a pre-existing account by matching email", async () => {
  const body = { email: "legacy@example.test", password: "a-test-password" };
  await api.db.insert(users).values({ email: body.email });
  await api.call("POST", "/api/auth/signup", { body });
  const token = api.mails.at(-1)!.text.split("=")[1];
  await api.call("POST", "/api/auth/verify-email", { body: { token } });
  const login = await api.call("POST", "/api/auth/login", { body });
  expect(login.status).toBe(403);
  expect(cookieOf(login.headers)).toBeNull();
});

it("rotates expired access tokens, excludes expired devices and denies replay", async () => {
  const a = await api.signup("rotate@example.test");
  api.provider.expire(a.cookie);
  const rotated = await api.call("GET", "/api/auth/session", { cookie: a.cookie });
  const cookie = cookieOf(rotated.headers)!;
  expect(cookie).toBeTruthy();
  expect(cookie).not.toBe(a.cookie);
  expect((await api.call("GET", "/api/auth/session", { cookie: a.cookie })).status).toBe(401);
  const other = await api.call("POST", "/api/auth/login", { body: { email: a.user.email, password: a.password } });
  const list = await api.call("GET", "/api/auth/sessions", { cookie });
  const id = list.json.find((s: { current: boolean }) => !s.current).id;
  await api.db.execute(sql`UPDATE auth.sessions SET not_after=now() WHERE id=${id}`);
  expect((await api.call("GET", "/api/auth/sessions", { cookie })).json).toMatchObject([{ current: true }]);
  expect((await api.call("GET", "/api/auth/session", { cookie: cookieOf(other.headers)! })).status).toBe(401);
});

it("denies browser roles even if permissive policies and grants are added later", async () => {
  const { db } = api;
  expect(await queryRows(db, sql`SELECT tablename FROM pg_tables WHERE schemaname='public' AND NOT rowsecurity`)).toEqual([]);
  await db.execute(sql`INSERT INTO storage.objects VALUES ('artifacts', 'private.pdf')`);
  await db.execute(sql`GRANT USAGE ON SCHEMA storage TO anon, authenticated`);
  for (const table of ["users", "profiles", "applications", "resumes", "ats_accounts", "storage.objects"]) {
    const t = sql.raw(table);
    await db.execute(sql`CREATE POLICY accidental ON ${t} USING (true) WITH CHECK (true)`);
    await db.execute(sql`GRANT ALL ON ${t} TO anon, authenticated`);
    for (const role of ["anon", "authenticated"]) {
      await db.execute(sql`SET ROLE ${sql.raw(role)}`);
      try {
        expect(await queryRows(db, sql`SELECT * FROM ${t}`)).toEqual([]);
        expect(await queryRows(db, sql`DELETE FROM ${t} RETURNING *`)).toEqual([]);
        if (table === "storage.objects") await expect(db.execute(sql`INSERT INTO storage.objects VALUES ('artifacts', 'bad')`)).rejects.toThrow();
        if (table === "users") expect(await queryRows(db, sql`UPDATE users SET email='bad' RETURNING *`)).toEqual([]);
      } finally {
        await db.execute(sql`RESET ROLE`);
      }
    }
  }
});
