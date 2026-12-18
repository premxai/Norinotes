"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { api, type TelegramState } from "@/lib/api";

type Props = {
  botUsername: string | null;
  buttonStyle: string;
  onConnected: (state: TelegramState) => void;
};

export function TelegramPairing({ botUsername, buttonStyle, onConnected }: Props) {
  const [link, setLink] = useState<{ qr: string; code: string; until: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const linking = useRef(false);
  const connected = useEffectEvent(onConnected);

  useEffect(() => {
    if (!link) return;
    let active = true;
    let checking = false;
    const check = async () => {
      if (Date.now() >= link.until) {
        setLink(null);
        setError("This QR code expired. Connect again for a new one.");
        return;
      }
      if (document.hidden || checking) return;
      checking = true;
      const r = await api.telegram();
      checking = false;
      if (active && r.ok && r.data.linked) connected(r.data);
    };
    const timer = window.setInterval(check, 2500);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [link]);

  async function connect() {
    if (linking.current) return;
    linking.current = true;
    setBusy(true);
    setError(null);
    setLink(null);
    try {
      const r = await api.linkTelegram(Intl.DateTimeFormat().resolvedOptions().timeZone);
      if (!r.ok) return setError(r.error);
      const until = Date.parse(r.data.expiresAt);
      if (!r.data.link || !Number.isFinite(until)) return setError("Telegram pairing is unavailable right now.");
      // Encode the single-use URL locally, never via a third-party QR service.
      const QRCode = await import("qrcode");
      const payload = process.env.NEXT_PUBLIC_SYNTHETIC_PREVIEW === "1" ? `Demo only: ${r.data.code}` : r.data.link;
      const qr = await QRCode.toDataURL(payload, { width: 208, margin: 4 });
      setLink({ qr, code: r.data.code, until });
    } catch {
      setError("Could not create the QR code. Please try again.");
    } finally {
      linking.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="mt-1 flex flex-col items-start gap-3 text-small text-ink-2">
      {link ? (
        <div className="flex w-full flex-wrap items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={link.qr} alt="QR code to connect Telegram" width={208} height={208} className="max-w-full rounded-[10px] border border-line" />
          <div className="flex min-w-0 flex-[1_1_180px] flex-col gap-2">
            {process.env.NEXT_PUBLIC_SYNTHETIC_PREVIEW === "1" ? <p>Demo QR only. No Telegram connection or messages.</p> : <>
            <p role="status" className="font-semibold text-ink">Scan with your phone, then tap Start in @{botUsername}.</p>
            <p>Keep this code private. It works once for 15 minutes. This page updates automatically.</p>
            <details>
              <summary className="cursor-pointer font-semibold text-ink">Using this phone?</summary>
              <p>Copy this command and send it in a private chat with @{botUsername}:</p>
              <code className="select-all break-all text-ink">/start {link.code}</code>
            </details>
            </>}
            <div className="flex flex-wrap gap-4 font-semibold text-ink underline underline-offset-4">
              <button type="button" onClick={connect}>New QR code</button>
              <button type="button" onClick={() => setLink(null)}>Hide code</button>
            </div>
          </div>
        </div>
      ) : botUsername ? (
        <>
          <p>Get your daily shortlist and answer employer questions in Telegram.</p>
          <button type="button" onClick={connect} disabled={busy} className={buttonStyle}>
            {busy ? "Creating QR code…" : "Connect Telegram"}
          </button>
        </>
      ) : <p>Telegram pairing is unavailable right now.</p>}
      {error && <p role="alert" className="text-danger">{error}</p>}
    </div>
  );
}
