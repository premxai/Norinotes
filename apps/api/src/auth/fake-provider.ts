import { createHash, randomUUID } from "node:crypto";
import { connect, migrate, sql, type Db } from "@norinote/db";
import type { Mail } from "../mailer.js";

export async function authTestDb() {
  const t = await connect({ pgliteDir: ":memory:" });
  for (const stmt of [
    "CREATE ROLE anon", "CREATE ROLE authenticated",
    "CREATE SCHEMA auth", "CREATE TABLE auth.users (id uuid PRIMARY KEY)",
    `CREATE TABLE auth.sessions (id uuid PRIMARY KEY, user_id uuid REFERENCES auth.users ON DELETE CASCADE,
      user_agent text, not_after timestamptz, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())`,
    "CREATE SCHEMA storage", "CREATE TABLE storage.objects (bucket_id text, name text)",
    "ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY", "CREATE TABLE storage.buckets (id text, public boolean)",
  ]) await t.db.execute(sql.raw(stmt));
  await migrate(t);
  return t;
}

type Account = { id: string; email: string; password: string; name: string; verified: boolean };

// Test-only GoTrue boundary. Real policy migration, joins and cascades run on PGlite.
export function fakeProvider(db: Db, mails: Mail[]) {
  const users = new Map<string, Account>();
  const codes = new Map<string, { user: Account; type: string }>();
  const sessions = new Map<string, { user: Account; id: string; refresh: string }>();
  const error = () => new Response(null, { status: 400 });
  const mail = (user: Account, type: string) => {
    for (const [key, code] of codes) if (code.user === user && code.type === type) codes.delete(key);
    const token = randomUUID();
    codes.set(token, { user, type });
    mails.push({ to: user.email, subject: type === "signup" ? "Verify" : "Reset", text: `#token=${token}` });
  };
  const end = async (s: { id: string; refresh: string }) => {
    s.refresh = "";
    // Leave access JWTs valid until expiry, as a real revocation test.
    await db.execute(sql`DELETE FROM auth.sessions WHERE id=${s.id}`);
  };
  let challenge = "";
  let resendStatus = 200;
  let logoutStatus = 204;
  const authFetch: typeof fetch = async (url, opts) => {
    const path = String(url).split("/auth/v1")[1];
    const headers = new Headers(opts?.headers);
    const token = headers.get("authorization")?.slice(7) ?? "";
    const session = sessions.get(token);
    const body = JSON.parse(String(opts?.body ?? "{}"));
    const user = users.get(body.email);
    const issue = async (u: Account, id = randomUUID() as string) => {
      const jwt = "test." + Buffer.from(JSON.stringify({ sub: u.id, session_id: id })).toString("base64url") + "." + randomUUID();
      const refresh = randomUUID();
      sessions.set(jwt, { user: u, id, refresh });
      await db.execute(sql`INSERT INTO auth.sessions(id,user_id,user_agent) VALUES(${id},${u.id},${headers.get("user-agent")}) ON CONFLICT DO NOTHING`);
      return Response.json({ access_token: jwt, refresh_token: refresh });
    };
    if (path?.startsWith("/admin/users/") && opts?.method === "DELETE" && headers.get("apikey") === "test-secret") {
      const id = path.split("/").pop();
      await db.execute(sql`DELETE FROM auth.users WHERE id=${id}`);
      for (const [key, s] of sessions) if (s.user.id === id) sessions.delete(key);
      for (const u of users.values()) if (u.id === id) users.delete(u.email);
      return Response.json({});
    }
    if (headers.get("apikey") !== "test-public") return error();
    if (path === "/signup" || path === "/token?grant_type=pkce") {
      const google = path !== "/signup";
      if (google && (body.auth_code !== "abc" || createHash("sha256").update(body.code_verifier).digest("base64url") !== challenge)) return error();
      if (google) challenge = "";
      const account = { id: randomUUID(), email: google ? "google.user@example.com" : body.email,
        password: body.password, name: google ? "Grace Hopper" : body.data.name, verified: google };
      const prior = users.get(account.email);
      if (prior) {
        if (!google) return Response.json({});
        if (!prior.verified) {
          prior.password = randomUUID();
          prior.verified = true;
          prior.name = account.name;
        }
        return issue(prior);
      }
      users.set(account.email, account);
      await db.execute(sql`INSERT INTO auth.users VALUES(${account.id})`);
      if (google) return issue(account);
      mail(account, "signup");
      return Response.json({});
    }
    if (path === "/token?grant_type=password") {
      if (!user || user.password !== body.password) return error();
      return user.verified ? issue(user) : Response.json({ error_code: "email_not_confirmed" }, { status: 400 });
    }
    if (path === "/token?grant_type=refresh_token") {
      const prior = [...sessions.values()].find((s) => s.refresh === body.refresh_token);
      if (!prior) return error();
      prior.refresh = "";
      return issue(prior.user, prior.id);
    }
    if (path === "/recover" || path === "/resend") {
      if (path === "/resend" && resendStatus !== 200) return new Response(null, { status: resendStatus });
      if (user) mail(user, path === "/recover" ? "recovery" : "signup");
      return Response.json({});
    }
    if (path === "/verify") {
      const code = codes.get(body.token_hash);
      if (!code || code.type !== body.type) return error();
      codes.delete(body.token_hash);
      code.user.verified = true;
      return issue(code.user);
    }
    if (!session) return error();
    if (path === "/user") {
      const u = session.user;
      if (opts?.method === "PUT") {
        if (body.password === u.password) return error();
        u.password = body.password;
        for (const [key, code] of codes) if (code.user === u) codes.delete(key);
        // GoTrue ends the user's other sessions with the password change (scripts/auth-integration.mts checks this).
        for (const s of sessions.values()) if (s.user === u && s.id !== session.id) await end(s);
      }
      return Response.json({ id: u.id, email: u.email, email_confirmed_at: u.verified ? new Date().toISOString() : null, user_metadata: { name: u.name } });
    }
    if (path?.startsWith("/logout?scope=")) {
      if (logoutStatus !== 204) return new Response(null, { status: logoutStatus });
      const scope = path.split("=")[1];
      for (const s of sessions.values()) {
        if (s.user !== session.user || (scope === "local" && session.id !== s.id) || (scope === "others" && session.id === s.id)) continue;
        await end(s);
      }
      return new Response(null, { status: 204 });
    }
    return error();
  };
  return { authFetch, setResendStatus: (status: number) => { resendStatus = status; }, setLogoutStatus: (status: number) => { logoutStatus = status; }, authorize: (value: string) => { challenge = value; }, expire: (cookie: string) => {
    const token = decodeURIComponent(cookie.split("=")[1]!).split(":")[0]!;
    const s = sessions.get(token)!;
    sessions.delete(token);
    sessions.set(randomUUID(), s);
  } };
}
