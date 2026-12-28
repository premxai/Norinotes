"use client";

import { useEffect, useState } from "react";
import { Field, PasswordField } from "@/components/auth/fields";
import { API_URL, api } from "@/lib/api";
import { checkNewPassword, checkPassword } from "@/lib/auth-flow";
import { useDesk } from "@/lib/desk";
import { setTheme, useTheme, type Theme } from "@/lib/theme";
import { usePolling } from "@/lib/use-polling";
import { count, day } from "@/lib/words";
import { SignOutButton } from "../SignOutButton";
import { Chip, Segmented } from "../ui/Bits";
import { Button, buttonLook } from "../ui/Button";
import { Dialog } from "../ui/Over";
import { Card } from "../ui/Page";
import { ErrorState, Loading, Note, Skeleton } from "../ui/States";
import { SaveRow, useSave } from "./parts";

/* /settings: email, password, devices, light or dark, a copy of everything, deleting the account. */

export function Account() {
  return (
    <>
      <Email />
      <Password />
      <Devices />
      <Look />
      <Yours />
    </>
  );
}

function Email() {
  const { me } = useDesk();
  const user = me.data?.user;
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const confirmed = !!user?.emailVerifiedAt;
  return (
    <Card title="Email" id="email">
      {!user ? (
        me.error ? <ErrorState what="your email" error={me.error} retry={me.refresh} /> : <Skeleton className="h-7 w-64 max-w-full" />
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="text-md font-semibold text-ink [overflow-wrap:anywhere]">{user.email}</p>
          <Chip tone={confirmed ? "green" : "plain"}>{confirmed ? "Confirmed" : "Not confirmed yet"}</Chip>
        </div>
      )}
      {user && !confirmed && (
        <div className="flex flex-wrap items-center gap-4 pt-4">
          <Button
            busyText="Sending…"
            onClick={async () => {
              const r = await api.resendVerification(user.email ?? undefined);
              setNote(r.ok ? { tone: "ok", text: "Sent. Look in your email." } : { tone: "error", text: r.error });
            }}
          >
            Send the link again
          </Button>
          {note && <Note tone={note.tone}>{note.text}</Note>}
        </div>
      )}
      <p className="pt-3 text-sm text-ink-2">You sign in with this. It cannot be changed yet.</p>
    </Card>
  );
}

function Password() {
  const [now, setNow] = useState("");
  const [next, setNext] = useState("");
  const [errors, setErrors] = useState<{ now?: string | null; next?: string | null }>({});
  const s = useSave();
  return (
    <Card title="Password" id="password">
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (s.busy) return;
          const wrong = { now: checkPassword(now), next: checkNewPassword(next) };
          setErrors(wrong);
          if (wrong.now || wrong.next) return document.getElementById(wrong.now ? "pw-now" : "pw-next")?.focus();
          void s.save(
            async () => {
              const r = await api.changePassword(now, next);
              if (!r.ok && r.status === 403) setErrors({ now: r.error });
              return r;
            },
            () => {
              setNow("");
              setNext("");
              dispatchEvent(new Event("norinote:sessions"));
            },
            "Changed. You are signed out everywhere else.",
          );
        }}
      >
        <div className="grid grid-cols-1 gap-5 tablet:grid-cols-2">
          <PasswordField
            id="pw-now"
            label="Password you have now"
            autoComplete="current-password"
            value={now}
            error={errors.now}
            onChange={(e) => {
              setNow(e.target.value);
              setErrors((x) => ({ ...x, now: null }));
              s.clear();
            }}
          />
          <PasswordField
            id="pw-next"
            label="New password"
            autoComplete="new-password"
            hint="At least 8 characters"
            value={next}
            error={errors.next}
            onChange={(e) => {
              setNext(e.target.value);
              setErrors((x) => ({ ...x, next: null }));
              s.clear();
            }}
          />
        </div>
        <SaveRow s={s.note?.tone === "error" && errors.now ? { ...s, note: null } : s} label="Change password" />
      </form>
    </Card>
  );
}

function Devices() {
  const list = usePolling("sessions", api.sessions, 600_000);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const { refresh } = list;
  useEffect(() => {
    const load = () => void refresh();
    addEventListener("norinote:sessions", load);
    return () => removeEventListener("norinote:sessions", load);
  }, [refresh]);
  return (
    <Card title="Where you are signed in" id="devices">
      {!list.data ? (
        list.error ? (
          <ErrorState what="this list" error={list.error} retry={refresh} />
        ) : (
          <>
            <Loading what="your devices" />
            <Skeleton className="h-14 w-full" />
          </>
        )
      ) : (
        <ul className="-mt-2 divide-y divide-line">
          {list.data.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-4 py-3">
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <p className="text-md text-ink">{d.device}</p>
                <p className="text-sm text-ink-2">Signed in {day(d.createdAt)}</p>
              </div>
              {d.current && <Chip>This one</Chip>}
            </li>
          ))}
        </ul>
      )}
      {((list.data?.length ?? 0) > 1 || note) && (
        <div className="flex flex-wrap items-center gap-4 pt-3">
          {(list.data?.length ?? 0) > 1 && (
            <Button
              busyText="Signing out…"
              onClick={async () => {
                const r = await api.endOtherSessions();
                if (r.ok) await refresh();
                setNote(r.ok ? { tone: "ok", text: `Signed out of ${count(r.data.revoked, "other device")}.` } : { tone: "error", text: r.error });
              }}
            >
              Sign out everywhere else
            </Button>
          )}
          {note && <Note tone={note.tone}>{note.text}</Note>}
        </div>
      )}
    </Card>
  );
}

function Look() {
  const theme = useTheme();
  return (
    <Card title="Light or dark" id="look">
      <Segmented<Theme>
        label="Light or dark"
        options={[
          { id: "system", label: "As my device" },
          { id: "light", label: "Light" },
          { id: "dark", label: "Dark" },
        ]}
        value={theme}
        onChange={setTheme}
        className="tablet:w-fit"
      />
    </Card>
  );
}

function Yours() {
  const { me } = useDesk();
  const [leaving, setLeaving] = useState(false);
  const email = me.data?.user.email;
  return (
    <Card title="Your account" id="account">
      <div className="flex flex-wrap gap-3">
        <SignOutButton className={buttonLook("outline")} />
        <a href={`${API_URL}/api/auth/export`} className={buttonLook("outline")}>
          Download my data
        </a>
        {email && (
          <Button look="plain" onClick={() => setLeaving(true)}>
            Delete my account
          </Button>
        )}
      </div>
      {leaving && email && <Leave email={email} onClose={() => setLeaving(false)} />}
    </Card>
  );
}

function Leave({ email, onClose }: { email: string; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog title="Delete your account?" onClose={onClose}>
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          if (typed.trim().toLowerCase() !== email.toLowerCase()) return setError("That is not the email of this account.");
          setBusy(true);
          const r = await api.deleteAccount(typed.trim());
          if (r.ok) return location.replace("/");
          setBusy(false);
          setError(r.error);
        }}
      >
        <p className="text-md text-ink-2">Everything goes: your Career Graph, your resumes, your applications and your mail here. Nobody can bring it back.</p>
        <Field
          id="leave"
          autoFocus
          label={<span className="[overflow-wrap:anywhere]">Type {email} to delete it</span>}
          autoComplete="off"
          value={typed}
          error={error}
          onChange={(e) => {
            setTyped(e.target.value);
            setError(null);
          }}
        />
        <div className="flex flex-wrap gap-3">
          <Button type="submit" look="danger" busy={busy} busyText="Deleting…">
            Delete everything
          </Button>
          <Button onClick={onClose}>Keep my account</Button>
        </div>
      </form>
    </Dialog>
  );
}
