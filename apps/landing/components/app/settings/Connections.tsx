"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, type InboxSettings, type TelegramState } from "@/lib/api";
import { CARD, H2, HINT, LINEAR_BTN, LINEAR_INPUT, LINEAR_OUTLINE, Status } from "../you/YouTabs";
import { Telegram } from "../you/NoriSettings";

/* /settings/connections: Private Nori Inbox (zero Gmail access) and Telegram for questions and updates. */

type InboxAddressState = { address: string | null; configured: boolean; settings: InboxSettings; replyDomains: string[] };

export function Connections() {
  const [inbox, setInbox] = useState<InboxAddressState | string | null>(null);
  const [telegram, setTelegram] = useState<TelegramState | string | null>(null);
  useEffect(() => {
    void Promise.all([api.inboxAddress(), api.telegram()]).then(([i, t]) => {
      setInbox(i.ok ? i.data : i.error);
      setTelegram(t.ok ? t.data : t.error);
    });
  }, []);
  if (inbox === null || telegram === null) return <div aria-hidden="true" className="h-[420px] animate-pulse rounded-[10px] border border-line bg-surface" />;
  return (
    <>
      <PrivateInbox initial={inbox} />
      <Telegram initial={telegram} />
    </>
  );
}

function PrivateInbox({ initial }: { initial: InboxAddressState | string }) {
  const data = typeof initial === "string" ? null : initial;
  const error = typeof initial === "string" ? initial : null;
  const [useInboxEmail, setUseInboxEmail] = useState(data?.settings.useInboxEmail !== false);
  const [forwardEnabled, setForwardEnabled] = useState(data?.settings.forwardEnabled ?? true);
  const [forwardTo, setForwardTo] = useState(data?.settings.forwardTo ?? "");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; tone: "ok" | "error" } | null>(null);

  async function copyAddress(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable; address is selectable on screen.
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (forwardEnabled && !forwardTo.trim()) {
      setMsg({ text: "Add the personal email address to forward employer replies to.", tone: "error" });
      return;
    }
    setBusy(true);
    setMsg(null);
    const r = await api.inboxSettings({
      useInboxEmail,
      forwardEnabled,
      forwardTo: forwardTo.trim() || null,
    });
    setBusy(false);
    if (!r.ok) return setMsg({ text: r.error, tone: "error" });
    setUseInboxEmail(r.data.settings.useInboxEmail !== false);
    setForwardEnabled(r.data.settings.forwardEnabled);
    setForwardTo(r.data.settings.forwardTo ?? "");
    setMsg({ text: "Inbox settings saved.", tone: "ok" });
  }

  return (
    <section aria-labelledby="private-inbox-h" className={CARD}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="private-inbox-h" className={H2}>
          Private Nori Inbox
        </h2>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-info-tint px-2.5 py-0.5 font-mono text-[12px] font-medium text-info">
          Zero Gmail access
        </span>
      </div>
      {error && !data ? (
        <p className={HINT}>{error}</p>
      ) : !data?.configured || !data.address ? (
        <p className="text-[13px] text-ink-2">Private inbox isn&rsquo;t configured on this server yet.</p>
      ) : (
        <>
          <p className="max-w-[64ch] text-[13px] leading-[1.5] text-ink-2">
            Norinote never asks for access to your personal Gmail or email account. Instead, you get a dedicated private
            address for job applications: verification codes are read automatically so Nori finishes applying, and
            recruiter replies are tracked and forwarded straight to your personal email.
          </p>
          <div className="flex flex-wrap items-center gap-2.5 rounded-[8px] border border-line bg-bg px-3.5 py-2.5">
            <span className="min-w-0 flex-1 font-mono text-[13px] font-medium break-all text-ink">{data.address}</span>
            <button
              type="button"
              onClick={() => void copyAddress(data.address!)}
              className={LINEAR_OUTLINE}
            >
              {copied ? "Copied" : "Copy"}
            </button>
            <Link href="/inbox" className="text-[13px] font-medium text-info no-underline hover:underline">
              Open Inbox
            </Link>
          </div>
          <form noValidate onSubmit={(e) => void save(e)} className="flex flex-col gap-3.5 pt-1">
            <label className="flex min-h-11 cursor-pointer items-start gap-3 text-ink">
              <input
                type="checkbox"
                checked={useInboxEmail}
                onChange={(e) => {
                  const next = e.target.checked;
                  setUseInboxEmail(next);
                  if (!next) setForwardEnabled(false);
                  else if (forwardTo.trim()) setForwardEnabled(true);
                }}
                className="mt-1 size-5 flex-none accent-accent"
              />
              <span className="flex flex-col gap-0.5">
                <span className="font-semibold">Use my private Nori inbox on applications (Recommended)</span>
                <span className="text-small text-ink-2">
                  Auto-enters verification codes and tracks employer replies automatically without connecting Gmail.
                </span>
              </span>
            </label>
            <label className="flex min-h-11 cursor-pointer items-start gap-3 text-ink">
              <input
                type="checkbox"
                checked={forwardEnabled}
                onChange={(e) => setForwardEnabled(e.target.checked)}
                className="mt-1 size-5 flex-none accent-accent"
              />
              <span className="flex flex-col gap-0.5">
                <span className="font-semibold">Forward employer replies to my personal email</span>
                <span className="text-small text-ink-2">
                  Interviews, offers, and recruiter messages go straight to your inbox with Reply-To preserved (codes and spam are never forwarded).
                </span>
              </span>
            </label>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="conn-forward-to" className="font-semibold text-ink">
                Forward replies to
              </label>
              <input
                id="conn-forward-to"
                type="email"
                autoComplete="email"
                value={forwardTo}
                onChange={(e) => setForwardTo(e.target.value)}
                placeholder="you@example.com"
                className={`${LINEAR_INPUT} max-w-[360px]`}
              />
            </div>
            <div className="flex items-center gap-3">
              <button type="submit" aria-disabled={busy || undefined} className={LINEAR_BTN}>
                {busy ? "Saving…" : "Save inbox settings"}
              </button>
            </div>
          </form>
        </>
      )}
      {msg && <Status tone={msg.tone}>{msg.text}</Status>}
    </section>
  );
}
