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

type Account = { id: string; email: string; password: string; name: string; verified: boolean; signup?: string; conflict?: unknown };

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
  // What Google remembers about one approved sign-in, and the answers tests can force.
  let google: URLSearchParams | null = null;
  let googleStatus = 200;
  let idTokenStatus = 200;
  const sent: { exchange?: URLSearchParams; grant?: Record<string, string> } = {};
  let resendStatus = 200;
  let logoutStatus = 204;
  let adminStatus = 200;
  let signupStatus = 200;
  const authFetch: typeof fetch = async (url, opts) => {
    if (String(url) === "https://oauth2.googleapis.com/token") {
      const form = sent.exchange = new URLSearchParams(String(opts?.body));
      if (googleStatus !== 200) return new Response("private google detail", { status: googleStatus });
      const proof = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
      if (!google || form.get("grant_type") !== "authorization_code" || form.get("code") !== "abc" || form.get("client_secret") !== "google-secret"
        || form.get("client_id") !== google.get("client_id") || form.get("redirect_uri") !== google.get("redirect_uri") || proof !== google.get("code_challenge")) return error();
      const nonce = google.get("nonce");
      google = null;
      return Response.json({ id_token: JSON.stringify({ nonce, at: "google-access" }), access_token: "google-access" });
    }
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
    if (path?.startsWith("/admin/") && headers.get("apikey") === "test-secret") {
      if (adminStatus !== 200) return new Response(null, { status: adminStatus });
      if (path === "/admin/generate_link") {
        const token = randomUUID();
        codes.set(token, { user: user!, type: body.type });
        return Response.json({ hashed_token: token });
      }
      const target = [...users.values()].find((u) => u.id === path.split("/").pop());
      if (!target) return new Response(null, { status: 404 });
      target.conflict = body.app_metadata.signup_conflict ?? undefined;
      return Response.json({});
    }
    if (headers.get("apikey") !== "test-public") return error();
    if (path === "/signup" || path === "/token?grant_type=id_token") {
      const viaGoogle = path !== "/signup";
      if (!viaGoogle && signupStatus !== 200) return new Response(null, { status: signupStatus });
      if (viaGoogle) {
        sent.grant = body;
        if (idTokenStatus !== 200) return new Response("private supabase detail", { status: idTokenStatus });
        // Like GoTrue: the token carries the hex SHA-256 of the raw nonce, and at_hash needs the matching access token.
        const claims = JSON.parse(body.id_token);
        if (body.provider !== "google" || claims.at !== body.access_token || claims.nonce !== createHash("sha256").update(body.nonce ?? "").digest("hex")) return error();
      }
      const account = { id: randomUUID(), email: viaGoogle ? "google.user@example.com" : body.email,
        password: body.password, name: viaGoogle ? "Grace Hopper" : body.data.name, verified: viaGoogle, signup: body.data?.signup };
      const prior = users.get(account.email);
      if (prior) {
        // Like GoTrue: a confirmed address gets a made-up user; an unconfirmed one keeps its first password and data.
        if (!viaGoogle && prior.verified) return Response.json({ id: randomUUID(), identities: [], user_metadata: body.data });
        if (!viaGoogle) {
          mail(prior, "signup");
          return Response.json({ id: prior.id, identities: [{}], user_metadata: { signup: prior.signup } });
        }
        if (!prior.verified) {
          prior.password = randomUUID();
          prior.verified = true;
          prior.name = account.name;
        }
        return issue(prior);
      }
      users.set(account.email, account);
      await db.execute(sql`INSERT INTO auth.users VALUES(${account.id})`);
      if (viaGoogle) return issue(account);
      mail(account, "signup");
      return Response.json({ id: account.id, identities: [{}], user_metadata: { signup: account.signup } });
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
      if (user && !(path === "/resend" && user.verified)) mail(user, path === "/recover" ? "recovery" : "signup");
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
      return Response.json({ id: u.id, email: u.email, email_confirmed_at: u.verified ? new Date().toISOString() : null, user_metadata: { name: u.name, signup: u.signup }, app_metadata: { signup_conflict: u.conflict } });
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
  return { authFetch, conflict: (email: string) => !!users.get(email)?.conflict, setSignupStatus: (status: number) => { signupStatus = status; }, setAdminStatus: (status: number) => { adminStatus = status; }, setResendStatus: (status: number) => { resendStatus = status; }, setLogoutStatus: (status: number) => { logoutStatus = status; }, sent, setGoogleStatus: (status: number) => { googleStatus = status; }, setIdTokenStatus: (status: number) => { idTokenStatus = status; }, authorize: (location: string) => { google = new URL(location).searchParams; }, expire: (cookie: string) => {
    const token = decodeURIComponent(cookie.split("=")[1]!).split(":")[0]!;
    const s = sessions.get(token)!;
    sessions.delete(token);
    sessions.set(randomUUID(), s);
  } };
}
