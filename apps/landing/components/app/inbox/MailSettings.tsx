"use client";

import { useState } from "react";
import { Field, FormError } from "@/components/auth/fields";
import { SelectField } from "@/components/onboarding/controls";
import { api, type InboxSettings } from "@/lib/api";
import { CopyButton } from "../send/ChromeSend";
import { Switch } from "../ui/Bits";
import { Button } from "../ui/Button";
import { SidePanel } from "../ui/Over";
import { useToast } from "../ui/Toast";

const KEEP = [
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "365", label: "A year" },
];

export function MailSettings({ initial, address, domains, onClose, onSaved }: { initial: InboxSettings; address: string | null; domains: string[]; onClose: () => void; onSaved: () => void }) {
  const [use, setUse] = useState(initial.useInboxEmail !== false);
  const [forward, setForward] = useState(initial.forwardEnabled);
  const [to, setTo] = useState(initial.forwardTo ?? "");
  const [keep, setKeep] = useState(String(initial.retentionDays ?? 90));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const say = useToast();
  async function save() {
    setError(null);
    if (forward && !to.trim()) return setError("Add the email address to send them to.");
    setBusy(true);
    const r = await api.inboxSettings({ useInboxEmail: use, forwardEnabled: forward, forwardTo: to.trim() || null, retentionDays: Number(keep) });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onSaved();
    say("Saved.");
    onClose();
  }
  const filter = domains.length ? `from:(${domains.join(" OR ")})` : null;
  return (
    <SidePanel
      label="Mail settings"
      onClose={onClose}
      bar={<h2 className="font-semibold text-card text-ink">Mail settings</h2>}
      foot={
        <Button type="submit" form="mail-settings" look="main" busy={busy} busyText="Saving…" className="w-full tablet:w-auto">
          Save
        </Button>
      }
    >
      <form
        id="mail-settings"
        noValidate
        className="flex flex-col gap-7"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {address && (
          <div>
            <p className="text-md font-medium text-ink">Your Nori address</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-3">
              <p className="min-w-0 text-md text-ink-2 [overflow-wrap:anywhere]">{address}</p>
              <CopyButton text={address} said="Address copied." />
            </div>
          </div>
        )}
        <Switch
          on={use}
          onChange={(v) => {
            setUse(v);
            if (!v) setForward(false);
          }}
          label="Use my Nori address on applications"
          hint="Nori can then find the codes employers send and see their replies. It never looks at your own mail."
        />
        <Switch on={forward} onChange={setForward} label="Send replies to my own email too" hint="Replies only. Codes and spam stay here." />
        {forward && <Field id="forward-to" type="email" label="My email" autoComplete="email" value={to} onChange={(e) => setTo(e.target.value)} />}
        <SelectField id="keep-for" label="Keep mail for" value={keep} onChange={setKeep} options={KEEP} />
        {error && <FormError>{error}</FormError>}
      </form>
      {!use && address && (
        <section className="mt-8 flex flex-col gap-4 border-t border-line pt-6">
          <h3 className="text-md font-semibold text-ink">Show Nori the replies you get in Gmail</h3>
          <p className="text-md text-ink-2">Employers will write to your own email. You can have Gmail pass on only their mail, so Nori sees the replies.</p>
          <ol className="flex list-decimal flex-col gap-4 pl-5 text-md text-ink">
            <li>
              In Gmail, open Settings, then <strong className="font-semibold">Forwarding and POP/IMAP</strong>. Add your Nori address there. Gmail sends a code, and it shows up in this inbox.
              <div className="mt-2">
                <CopyButton text={address} label="Copy my Nori address" />
              </div>
            </li>
            <li>
              {filter ? (
                <>
                  Make a new filter. Paste this into <strong className="font-semibold">Has the words</strong>, then choose to forward to your Nori address.
                  <code className="mt-2 block max-h-32 overflow-y-auto rounded-input bg-soft px-3 py-2 font-sans text-sm [overflow-wrap:anywhere]">{filter}</code>
                  <div className="mt-2">
                    <CopyButton text={filter} label="Copy the filter" />
                  </div>
                </>
              ) : (
                "Apply to a few jobs first. Then Nori can list their addresses here for a filter."
              )}
            </li>
          </ol>
        </section>
      )}
    </SidePanel>
  );
}
