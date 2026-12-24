import { createHmac, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { seedApplication, seedJob } from "../apps/api/src/testkit.js";
import { atsAccounts, evidenceState, resumes, connect, migrate, queryRows, sql } from "@norinote/db";
import { createApp } from "../apps/api/src/app.js";
import { loadConfig } from "../apps/api/src/config.js";
import { RateLimiter } from "../apps/api/src/security.js";

// Emulate only the hosted gateway: remove the path prefix and translate the local secret key to service_role.
const secret = process.env.LOCAL_AUTH_SECRET!;
assert(secret && process.env.ALLOW_REAL_SUBMIT === "false");
const encode = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
const unsigned = encode({ alg: "HS256", typ: "JWT" }) + "." + encode({ role: "service_role", exp: Math.floor(Date.now()/1000) + 600 });
const admin = unsigned + "." + createHmac("sha256", secret).update(unsigned).digest("base64url");
const handle = await connect({ url: `postgres://postgres@127.0.0.1:${process.env.LOCAL_DB_PORT ?? 55432}/postgres` });
const { db } = handle;
const root = mkdtempSync(join(tmpdir(), "nori-auth-"));
let logoutDown = false;
const notices: { to: string; subject: string }[] = [];
const limiter = new RateLimiter();
try {
  await migrate(handle);
  const app = createApp({
    limiter, db, config: loadConfig({ NODE_ENV: "test", ARTIFACTS_DIR: root, SUPABASE_URL: `http://127.0.0.1:${process.env.LOCAL_AUTH_PORT ?? 59999}`, SUPABASE_PUBLISHABLE_KEY: "local", SUPABASE_SECRET_KEY: secret }),
    enqueue: async () => null, files: null, mailer: { send: async (m) => { notices.push(m); } },
    authFetch: async (url, opts) => {
      if (logoutDown && String(url).includes("/logout")) return new Response(null, { status: 503 });
      const headers = new Headers(opts?.headers);
      if (headers.get("apikey") === secret) headers.set("authorization", "Bearer " + admin);
      headers.delete("apikey");
      const res = await fetch(String(url).replace("/auth/v1", ""), { ...opts, headers });
      if (!res.ok) console.log("GoTrue status",res.status,res.headers.get("x-sb-error-code"));
      return res;
    },
  });
  const call = async (path: string, status: number, body?: object, cookie = "", method = body ? "POST" : "GET") => {
    const res = await app.request("/api/" + path, {
      method, headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body),
    });
    assert.equal(res.status, status, path + " got " + res.status);
    return { cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "), data: await res.json() as { signedIn: boolean; choosePassword?: boolean; resetToken: string; user: { id: string }; profile: { fullName: string }; settings: { dailyLimit: number }; ats_accounts: { id: string }[] } };
  };
  const token = async (email: string, type: "confirmation_token" | "recovery_token") => {
    const [row] = await queryRows<{ token: string }>(db, sql`select ${sql.identifier(type)} as token from auth.users where email=${email}`);
    assert(row?.token);
    return row.token;
  };
  const signup = async (email: string) => {
    const body = { email, password: randomUUID() };
    await call("auth/signup", 201, body);
    await call("auth/login", 403, body);
    await call("auth/login", 401, { email, password: randomUUID() });
    const code = await token(email, "confirmation_token");
    await call("auth/verify-email", 200, {token: code});
    await call("auth/verify-email", 400, {token: code});
    const { cookie, data } = await call("auth/login", 200, body);
    assert(cookie);
    return { cookie, id: data.user.id, body };
  };
  const a = await signup("first@example.test");
  const b = await signup("second@example.test");
  await call("profile", 200, { fullName: "Private A" }, a.cookie, "PUT");
  await call("nori/settings", 200, { dailyLimit: 17 }, a.cookie, "PUT");
  assert.equal((await call("me", 200, undefined, a.cookie)).data.profile.fullName, "Private A");
  assert.notEqual((await call("me", 200, undefined, b.cookie)).data.profile.fullName, "Private A");
  assert.notEqual((await call("nori/settings", 200, undefined, b.cookie)).data.settings.dailyLimit, 17);
  assert(!JSON.stringify((await call("auth/export", 200, undefined, b.cookie)).data).includes(a.id));
  // Career facts have their own delete trigger; the account must still go with them.
  for (const { cookie } of [a, b]) {
    await call("profile/resume", 200, { text: "EXPERIENCE\nOperations Engineer | Larkfield Post | Jan 2022 - Present\n- Cut sorting time 40% with Python." }, cookie);
  }
  const application = await seedApplication(db, a.id, (await seedJob(db)).job.id);
  const folder = join(root, "resumes", a.id);
  mkdirSync(folder, { recursive: true });
  const pdfPath = join(folder, "private.pdf");
  writeFileSync(pdfPath, "%PDF-synthetic");
  const [resume] = await db.insert(resumes).values({ applicationId: application.id, content: { name: "A" }, pdfPath, evidenceVersion: (await evidenceState(db, a.id)).version }).returning();
  const [vault] = await db.insert(atsAccounts).values({
    userId: a.id, tenantHost: "example.test", atsType: "workday", email: a.body.email,
    passwordCiphertext: "excluded-secret", iv: "iv", authTag: "tag",
  }).returning();
  for (const path of [`applications/${application.id}`, `resumes/${resume!.id}`, `resumes/${resume!.id}.pdf`, `artifacts/resumes/${a.id}/private.pdf`]) {
    for (const [cookie, expected] of [[a.cookie, 200], [b.cookie, 404]] as const) {
      const res = await app.request("/api/" + path, { headers: { cookie } });
      assert.equal(res.status, expected, path);
      await res.arrayBuffer();
    }
  }
  await call(`applications/${application.id}/cancel`, 404, {}, b.cookie);
  await call(`accounts/${vault!.id}`, 404, {}, b.cookie, "DELETE");
  assert.deepEqual((await call("accounts", 200, undefined, b.cookie)).data, []);
  const account = (await call("auth/export", 200, undefined, a.cookie)).data;
  assert.equal(account.ats_accounts[0]!.id, vault!.id);
  assert(!JSON.stringify(account).includes("excluded-secret"));
  const extra = await call("auth/login", 200, a.body);
  await call("auth/sessions/revoke-others", 200, {}, a.cookie);
  await call("auth/session", 401, undefined, extra.cookie);
  await call("auth/forgot-password", 200, { email: a.body.email });
  const stale = await token(a.body.email, "recovery_token");
  const replacement = randomUUID();
  await call("auth/change-password", 200, { current: a.body.password, next: replacement }, a.cookie);
  await call("auth/session", 200, undefined, a.cookie);
  await call("auth/reset-password", 400, { token: stale, password: randomUUID() });
  await call("auth/forgot-password", 200, { email: b.body.email });
  const recovery = await token(b.body.email, "recovery_token");
  // Supabase must end other sessions with the password change itself, even if Nori's own sign-out call fails.
  logoutDown = true;
  await call("auth/reset-password", 200, { token: recovery, password: randomUUID() });
  logoutDown = false;
  await call("auth/session", 401, undefined, b.cookie);
  await call("auth/account", 200, { confirm: a.body.email }, a.cookie, "DELETE");
  assert(!existsSync(pdfPath));
  await call("auth/session", 401, undefined, a.cookie);
  assert.deepEqual(await queryRows(db, sql`select user_id from profiles`), [{user_id:b.id}]);
  assert.deepEqual(await queryRows(db, sql`select distinct user_id from career_points`), [{user_id:b.id}]);
  const pending = { email: "pending@example.test", password: randomUUID() };
  await call("auth/signup", 201, pending);
  await call("auth/forgot-password", 200, { email: pending.email });
  const link = await token(pending.email, "recovery_token");
  const password = randomUUID();
  await call("auth/reset-password", 200, { token: link, password });
  await call("auth/reset-password", 400, { token: link, password: randomUUID() });
  await call("auth/login", 401, pending);
  await call("auth/login", 200, { email: pending.email, password });
  // The wait between emails is Nori's own, so a fresh limiter stands in for the minute passing.
  const soon = async (path: string, status: number, body: object, cookie = "") => { limiter.reset(); return call(path, status, body, cookie); };
  const until = async (what: string, ready: () => Promise<boolean> | boolean) => {
    for (let i = 0; i < 40; i++) { if (await ready()) return; await new Promise((r) => setTimeout(r, 100)); }
    assert.fail(what);
  };
  const disputed = async (email: string) => (await queryRows<{ yes: boolean }>(db, sql`select coalesce((raw_app_meta_data->>'signup_conflict')::boolean, false) as yes from auth.users where email=${email}`))[0]!.yes;

  // Only the browser that signed up is signed in by the link.
  const same = { email: "Same+Tag@Example.test", password: randomUUID() };
  const up = await soon("auth/signup", 201, same);
  const confirmed = await call("auth/verify-email", 200, { token: await token(same.email.toLowerCase(), "confirmation_token") }, up.cookie);
  assert.equal(confirmed.data.signedIn, true);
  await call("auth/session", 200, undefined, confirmed.cookie);
  const elsewhere = { email: "elsewhere@example.test", password: randomUUID() };
  await soon("auth/signup", 201, elsewhere, up.cookie);
  assert.equal((await call("auth/verify-email", 200, { token: await token(elsewhere.email, "confirmation_token") })).data.signedIn, false);

  // An existing account: the same answer, and its owner is told by email.
  await soon("auth/signup", 201, { ...same, password: randomUUID() });
  await until("existing-account email", () => notices.some((m) => m.to === same.email.toLowerCase() && m.subject === "You already have a Nori account"));
  await call("auth/login", 200, same);

  // A second sign-up with another password: neither password opens the account, only its inbox does.
  const early = { email: "disputed@example.test", password: randomUUID() };
  const late = { ...early, password: randomUUID() };
  await soon("auth/signup", 201, early);
  await new Promise((r) => setTimeout(r, 1100));
  const lateUp = await soon("auth/signup", 201, late);
  await until("dispute recorded", () => disputed(early.email));
  const dispute = await call("auth/verify-email", 200, { token: await token(early.email, "confirmation_token") }, lateUp.cookie);
  assert.equal(dispute.data.signedIn, false);
  assert.equal(dispute.data.choosePassword, true);
  await call("auth/login", 401, early);
  await call("auth/login", 401, late);
  const chosen = randomUUID();
  await call("auth/reset-password", 200, { token: dispute.data.resetToken, password: chosen });
  assert.equal(await disputed(early.email), false);
  await call("auth/login", 401, early);
  await call("auth/login", 200, { email: early.email, password: chosen });

  // The same password twice is one person trying again.
  const twice = { email: "twice@example.test", password: randomUUID() };
  await soon("auth/signup", 201, twice);
  await new Promise((r) => setTimeout(r, 1100));
  await soon("auth/signup", 201, twice);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(await disputed(twice.email), false);
  await call("auth/verify-email", 200, { token: await token(twice.email, "confirmation_token") });
  await call("auth/login", 200, twice);

  // An account without a password (as Google makes) can choose one by reset, once per link.
  await db.execute(sql`update auth.users set encrypted_password = '' where email=${twice.email}`);
  await call("auth/login", 401, twice);
  await soon("auth/forgot-password", 200, { email: twice.email });
  const add = await token(twice.email, "recovery_token");
  await call("auth/reset-password", 200, { token: add, password: chosen });
  await call("auth/reset-password", 400, { token: add, password: chosen });
  await call("auth/login", 200, { email: twice.email, password: chosen });
  console.log("Sign-up and confirmation edge cases passed");
  console.log("Two-user GoTrue lifecycle passed");
} finally {
  rmSync(root, { recursive: true, force: true });
  await handle.close();
}
