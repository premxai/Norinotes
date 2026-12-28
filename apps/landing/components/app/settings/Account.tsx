"use client";

import { useState } from "react";
import { Field, PasswordField } from "@/components/auth/fields";
import { API_URL, api, type Session } from "@/lib/api";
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
import { Note, Skeleton } from "../ui/States";
import { useToast } from "../ui/Toast";
import { Row, Rows, SaveRow, useSave } from "./parts";

/* /settings: email, password, devices, light or dark, a copy of everything, deleting the account. */

type Said = { tone: "ok" | "error"; text: string } | null;

export function Account() {
  return (
    <>
      <SignIn />
      <Look />
      <Yours />
    </>
  );
}

function SignIn() {
  const { me } = useDesk();
  const list = usePolling("sessions", api.sessions, 600_000);
  const [open, setOpen] = useState<"password" | "devices" | null>(null);
  const [note, setNote] = useState<Said>(null);
  const user = me.data?.user;
  const devices = list.data;
  const others = devices?.filter((d) => !d.current) ?? [];
  return (
    <Card title="Sign in" id="sign-in">
      <Rows>
        {user ? (
          <Row label="Email" hint={`${user.email}${user.emailVerifiedAt ? "" : ". Not confirmed yet"}`}>
            {!user.emailVerifiedAt && (
              <Button
                busyText="Sending…"
                onClick={async () => {
                  const r = await api.resendVerification(user.email ?? undefined);
                  setNote(r.ok ? { tone: "ok", text: "Sent. Look in your email." } : { tone: "error", text: r.error });
                }}
              >
                Send the link again
              </Button>
            )}
          </Row>
        ) : me.error ? (
          <Row label="Nori could not load your email" hint={me.error}>
            <Button onClick={me.refresh}>Try again</Button>
          </Row>
        ) : (
          <Skeleton className="my-3 h-8 w-64 max-w-full" />
        )}
        <Row label="Password" hint="Changing it signs you out everywhere else">
          <Button aria-haspopup="dialog" aria-label="Change your password" onClick={() => setOpen("password")}>
            Change
          </Button>
        </Row>
        {devices ? (
          <Row label={`Signed in on ${count(devices.length, "device")}`} hint={others.length ? `This one, and ${others.length === 1 ? others[0]!.device : `${others.length} more`}` : "Only this one"}>
            <Button aria-haspopup="dialog" aria-label="See your devices" onClick={() => setOpen("devices")}>
              See {devices.length === 1 ? "it" : "them"}
            </Button>
          </Row>
        ) : list.error ? (
          <Row label="Nori could not load your devices" hint={list.error}>
            <Button onClick={list.refresh}>Try again</Button>
          </Row>
        ) : (
          <Skeleton className="my-3 h-8 w-full" />
        )}
      </Rows>
      {note && <div className="pt-2"><Note tone={note.tone}>{note.text}</Note></div>}
      {open === "password" && <Password onClose={() => setOpen(null)} onChanged={() => void list.refresh()} />}
      {open === "devices" && devices && <Devices list={devices} refresh={list.refresh} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function Password({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [now, setNow] = useState("");
  const [next, setNext] = useState("");
  const [errors, setErrors] = useState<{ now?: string | null; next?: string | null }>({});
  const s = useSave();
  const say = useToast();
  return (
    <Dialog title="Change your password" onClose={onClose}>
      <form
        noValidate
        className="flex flex-col gap-4.5"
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
              onChanged();
              onClose();
              say("Changed. You are signed out everywhere else.");
            },
          );
        }}
      >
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
        <SaveRow s={s.note?.tone === "error" && errors.now ? { ...s, note: null } : s} label="Change password" />
      </form>
    </Dialog>
  );
}

function Devices({ list, refresh, onClose }: { list: Session[]; refresh: () => Promise<unknown>; onClose: () => void }) {
  const [note, setNote] = useState<Said>(null);
  return (
    <Dialog title="Where you are signed in" onClose={onClose}>
      <ul className="-my-2 divide-y divide-line">
        {list.map((d) => (
          <li key={d.id} className="flex items-center justify-between gap-4 py-2.5">
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <p className="text-md font-medium text-ink">{d.device}</p>
              <p className="text-sm text-ink-2">Signed in {day(d.createdAt)}</p>
            </div>
            {d.current && <Chip>This one</Chip>}
          </li>
        ))}
      </ul>
      {note && <Note tone={note.tone}>{note.text}</Note>}
      {list.length > 1 && (
        <Button
          className="self-start"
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
    </Dialog>
  );
}

function Look() {
  const theme = useTheme();
  return (
    <Card title="Light or dark" id="look">
      <Segmented<Theme>
        label="Light or dark"
        options={[
          { id: "light", label: "Light" },
          { id: "dark", label: "Dark" },
          { id: "system", label: "Same as my device" },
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
      <Rows>
        <Row label="Sign out of Nori" hint="On this device">
          <SignOutButton className={buttonLook("outline")} />
        </Row>
        <Row label="Get a copy of your data">
          <a href={`${API_URL}/api/auth/export`} className={buttonLook("outline")}>
            Download
          </a>
        </Row>
        {email && (
          <Row label="Delete your account" hint="You cannot undo this">
            <Button aria-haspopup="dialog" aria-label="Delete your account" className="text-danger!" onClick={() => setLeaving(true)}>
              Delete
            </Button>
          </Row>
        )}
      </Rows>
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
