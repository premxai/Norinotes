"use client";

import { SignOutButton } from "../SignOutButton";
import { useEffect, useState } from "react";
import { Field, PasswordField } from "@/components/auth/fields";
import { api, type Session, type User } from "@/lib/api";
import { checkNewPassword, checkPassword, noriReact } from "@/lib/auth-flow";
import { shortDate } from "@/lib/app-state";
import { setTheme, useTheme, type Theme } from "@/lib/theme";
import { CARD, DANGER_FILL, H2, HINT, LINEAR_BTN, LINEAR_OUTLINE, Status, TEXT_BUTTON } from "./YouTabs";

/* /you/account: email, password, devices, theme, delete and sign out (4c spec section 6). */

export function Account() {
  const [loadError, setLoadError] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  // Every section is drawn from the first render, in boxes that keep their size as the data arrives, so nothing moves
  // (4c spec section 11). Drawn only once the data was in, the password form counted as a 0.38 shift on phones.
  useEffect(() => {
    void api.session().then((r) => r.ok ? setUser(r.data.user) : setLoadError(r.error));
  }, []);
  return (
    <>
      {loadError ? <LoadError message={loadError} /> : <Email user={user} />}
      <Password />
      <Devices />
      <ThemeChoice />
      {user && <DeleteAccount email={user.email} onDeleted={() => window.location.replace("/")} />}
      <SignOutButton className={`${LINEAR_OUTLINE} self-start`} />
    </>
  );
}

function LoadError({ message }: { message: string }) {
  return (
    <div role="alert" className="text-[13px] text-danger">
      {message} <button type="button" className={TEXT_BUTTON} onClick={() => window.location.reload()}>Reload settings</button>
    </div>
  );
}

function Email({ user }: { user: User | null }) {
  const [sent, setSent] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  const confirmed = !!user?.emailVerifiedAt;
  return (
    <section aria-labelledby="email-h" className={CARD}>
      <h2 id="email-h" className={H2}>
        Email
      </h2>
      <div className="flex min-h-7 flex-wrap items-center gap-2.5">
        <p className="text-[14px] font-semibold break-all text-ink">{user?.email ?? " "}</p>
        {user && <span className={`inline-flex h-6 items-center rounded-full px-2.5 text-[12px] font-medium ${confirmed ? "bg-success-tint text-success" : "bg-warning-tint text-warning"}`}>{confirmed ? "Confirmed" : "Not confirmed yet"}</span>}
      </div>
      {user && !confirmed && (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={async () => {
              const r = await api.resendVerification();
              setSent(r.ok ? { text: "Sent. Check your inbox.", tone: "ok" } : { text: r.error, tone: "error" });
            }}
            className={LINEAR_OUTLINE}
          >
            Send the link again
          </button>
          {sent && <Status tone={sent.tone}>{sent.text}</Status>}
        </div>
      )}
      <p className={HINT}>Changing your email isn&rsquo;t available yet.</p>
    </section>
  );
}

function Password() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [errors, setErrors] = useState<{ current?: string | null; next?: string | null }>({});
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  async function change() {
    if (busy) return;
    const e = { current: checkPassword(current), next: checkNewPassword(next) };
    setErrors(e);
    setSaid(null);
    if (e.current || e.next) return document.getElementById(e.current ? "pw-current" : "pw-new")?.focus();
    setBusy(true);
    const r = await api.changePassword(current, next);
    setBusy(false);
    if (!r.ok) {
      if (r.status === 403) return setErrors({ current: r.error });
      return setSaid({ text: r.error, tone: "error" });
    }
    setCurrent("");
    setNext("");
    setSaid({ text: "Changed. You’re signed out everywhere else.", tone: "ok" });
    dispatchEvent(new Event("norinote:sessions"));
    void noriReact({ row: "nod", say: "Password changed." });
  }
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), void change())} aria-labelledby="pw-h" className={CARD}>
      <h2 id="pw-h" className={H2}>
        Password
      </h2>
      <div className="grid grid-cols-1 gap-4 tablet:grid-cols-2">
        <PasswordField id="pw-current" label="Current password" autoComplete="current-password" value={current} error={errors.current} onChange={(e) => (setCurrent(e.target.value), setErrors((x) => ({ ...x, current: null })))} />
        <PasswordField id="pw-new" label="New password" autoComplete="new-password" value={next} hint="Use at least 8 characters" error={errors.next} onChange={(e) => (setNext(e.target.value), setErrors((x) => ({ ...x, next: null })))} />
      </div>
      <p className={HINT}>Changing it signs you out everywhere else.</p>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" aria-disabled={busy || undefined} className={LINEAR_BTN}>
          {busy ? "Changing…" : "Change password"}
        </button>
        {said && <Status tone={said.tone}>{said.text}</Status>}
      </div>
    </form>
  );
}

function Devices() {
  const [loadError, setLoadError] = useState<string | null>(null);
  const [list, setList] = useState<Session[] | null>(null);
  const [said, setSaid] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  useEffect(() => {
    const load = () => void api.sessions().then((r) => {
      setLoadError(r.ok ? null : r.error);
      setList(r.ok ? r.data : null);
    });
    load();
    addEventListener("norinote:sessions", load);
    return () => removeEventListener("norinote:sessions", load);
  }, []);
  const others = list?.filter((s) => !s.current) ?? [];
  return (
    <section aria-labelledby="devices-h" className={`${CARD} gap-0`}>
      <h2 id="devices-h" className={`${H2} mb-1`}>
        Where you&rsquo;re signed in
      </h2>
      {loadError ? <LoadError message={loadError} /> : !list ? (
        <div aria-hidden="true" className="h-[60px]" />
      ) : (
        <ul>
          {list.map((s) => (
            <li key={s.id} className="flex min-h-[54px] items-center gap-3 border-b border-line py-2.5 last:border-b-0">
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium text-ink">{s.device}</span>
                <span className={`block ${HINT}`}>Signed in {shortDate(s.createdAt)}</span>
              </span>
              {s.current ? (
                <span className="inline-flex h-6 items-center rounded-full bg-tint px-2.5 text-[12px] font-medium text-ink-2">This device</span>
              ) : (
                <button
                  type="button"
                  aria-label={`Sign out of ${s.device}`}
                  onClick={async () => {
                    const r = await api.endSession(s.id);
                    if (!r.ok) return setSaid({ text: r.error, tone: "error" });
                    setList((l) => l?.filter((x) => x.id !== s.id) ?? null);
                    setSaid({ text: `Signed out of ${s.device}.`, tone: "ok" });
                  }}
                  className={TEXT_BUTTON}
                >
                  Sign out
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-3 pt-3.5 empty:hidden">
        {others.length > 0 && (
          <button
            type="button"
            onClick={async () => {
              const r = await api.endOtherSessions();
              if (!r.ok) return setSaid({ text: r.error, tone: "error" });
              setList((l) => l?.filter((x) => x.current) ?? null);
              setSaid({ text: `Signed out of ${r.data.revoked} other ${r.data.revoked === 1 ? "device" : "devices"}.`, tone: "ok" });
            }}
            className={LINEAR_OUTLINE}
          >
            Sign out everywhere else
          </button>
        )}
        {said && <Status tone={said.tone}>{said.text}</Status>}
      </div>
    </section>
  );
}

function ThemeChoice() {
  const theme = useTheme();
  return (
    <fieldset className={`${CARD} m-0`}>
      <legend className={`${H2} float-left w-full`}>Theme</legend>
      <div className="clear-both inline-flex self-start rounded-[8px] border border-line bg-bg p-0.5">
        {(["system", "light", "dark"] as Theme[]).map((t) => (
          <label
            key={t}
            className={`flex h-8 cursor-pointer items-center gap-2 rounded-[6px] px-3 text-[13px] font-medium transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ink ${theme === t ? "bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.06)]" : "text-ink-2 hover:text-ink"}`}
          >
            <input type="radio" name="you-theme" checked={theme === t} onChange={() => setTheme(t)} className="sr-only" />
            {t === "system" ? "System" : t === "light" ? "Light" : "Dark"}
          </label>
        ))}
      </div>
      <p className={HINT}>The same switch as the sidebar footer. System follows your device.</p>
    </fieldset>
  );
}

function DeleteAccount({ email, onDeleted }: { email: string | null; onDeleted: () => void }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = !!email && typed.trim().toLowerCase() === email.toLowerCase();
  async function remove() {
    if (!ready || busy) return;
    setBusy(true);
    const r = await api.deleteAccount(typed.trim());
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onDeleted();
  }
  return (
    <details className="group rounded-[10px] border border-danger/40 bg-surface">
      <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between px-5 text-[14px] font-semibold text-danger [&::-webkit-details-marker]:hidden">
        Delete your account
        <span aria-hidden="true" className="text-[16px]">
          <span className="group-open:hidden">+</span>
          <span className="hidden group-open:inline">−</span>
        </span>
      </summary>
      <div className="flex flex-col gap-3.5 border-t border-line px-5 pt-4 pb-5">
        <p className="text-[13px] leading-[1.5] text-ink-2">Everything goes: your graph, applications, inbox and resumes. This can&rsquo;t be undone.</p>
        <Field id="delete-confirm" label={`Type ${email ?? "your email"} to confirm`} autoComplete="off" value={typed} error={error} onChange={(e) => (setTyped(e.target.value), setError(null))} />
        <button type="button" onClick={() => void remove()} aria-disabled={!ready || busy || undefined} className={`${DANGER_FILL} self-start aria-disabled:opacity-45`}>
          {busy ? "Deleting…" : "Delete my account"}
        </button>
      </div>
    </details>
  );
}
