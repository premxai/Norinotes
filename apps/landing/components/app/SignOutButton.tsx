"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { isDevPreview, setDevPreview } from "@/lib/dev-preview";

export function SignOutButton({ className }: { className: string }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signOut() {
    setBusy(true);
    setFailed(false);
    if (isDevPreview()) {
      setDevPreview(false);
    } else {
      const result = await api.logout();
      if (!result.ok || !result.data?.ok) {
        setBusy(false);
        setFailed(true);
        return;
      }
    }
    // Leave the signed-in document and its in-memory state behind.
    window.location.replace("/");
  }

  return (
    <>
      <button type="button" disabled={busy} onClick={signOut} className={className}>
        {busy ? "Signing out…" : "Sign out"}
      </button>
      {failed && <p role="alert" className="p-2 text-[13px] text-danger">Couldn’t confirm sign-out. Please try again.</p>}
    </>
  );
}
