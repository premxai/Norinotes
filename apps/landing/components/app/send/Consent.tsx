"use client";

import { useState, useSyncExternalStore } from "react";
import { api } from "@/lib/api";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Over";
import { NoExtension } from "./ChromeSend";
import { dialogStore } from "./dialogs";

/** What `showDialog` asked for. In the shell, so that it stays while the page under it changes. */
export function SendingDialogs() {
  const asked = useSyncExternalStore(dialogStore.subscribe, dialogStore.get, () => null);
  if (!asked) return null;
  return asked.kind === "consent" ? <Consent answer={asked.answer} /> : <NoExtension onClose={() => asked.answer(null)} />;
}

/** Asked once, on the first Apply (docs/one-click.md). Settings changes it later. */
function Consent({ answer }: { answer: NonNullable<ReturnType<typeof dialogStore.get>>["answer"] }) {
  const [error, setError] = useState<string | null>(null);
  const choose = async (mode: "on" | "off") => {
    setError(null);
    const r = await api.saveSending({ mode });
    if (r.ok) answer(r.data);
    else setError([r.error, r.detail].filter(Boolean).join(". ").replace("..", "."));
  };
  return (
    <Dialog title="Let Nori send it for you?" onClose={() => answer(null)}>
      <p className="-mt-3 text-md text-ink-2">
        From now on, one press on Apply is enough. Nori makes your resume, answers the questions, fills in the form in your own Chrome and presses Submit.
      </p>
      <ul className="flex list-disc flex-col gap-1.5 pl-5 text-md text-ink">
        <li>You don&rsquo;t see it before it goes out. Afterwards you can read the resume and the answers.</li>
        <li>Nori asks you when something is missing.</li>
        <li>It needs Nori&rsquo;s extension, and Nori open in Chrome on your computer.</li>
        <li>It works on Greenhouse, Lever and Ashby. On other sites you press Submit.</li>
        <li>You can pause this or turn it off in Settings.</li>
      </ul>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button look="main" onClick={() => choose("on")} busyText="Starting…" className="max-tablet:flex-1">
          Yes, send for me
        </Button>
        <Button onClick={() => choose("off")} busyText="Saving…" className="max-tablet:flex-1">
          No, I press Submit
        </Button>
      </div>
    </Dialog>
  );
}
