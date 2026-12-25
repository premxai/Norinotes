"use client";

import { useState } from "react";
import { Field } from "@/components/auth/fields";
import { api, type Job } from "@/lib/api";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Over";

/** "Found a job somewhere else?": paste its link, and Nori reads it from the employer's own site. */
export function AddJob({ onAdded, onClose }: { onAdded: (job: Job) => void; onClose: () => void }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function add() {
    if (busy) return;
    const link = url.trim();
    if (!/^(https?:\/\/)?[^\s.]+\.[^\s]{2,}$/i.test(link)) return setError("Paste the whole link of the job, like https://company.com/jobs/123.");
    setBusy(true);
    setError(null);
    const r = await api.addJobUrl(/^https?:/i.test(link) ? link : `https://${link}`);
    setBusy(false);
    if (r.ok) onAdded(r.data.job);
    else setError([r.error, r.detail].filter(Boolean).join(" "));
  }
  return (
    <Dialog title="Found a job somewhere else?" onClose={onClose}>
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <Field id="job-link" label="Its link" type="url" inputMode="url" autoComplete="off" autoFocus value={url} onChange={(e) => setUrl(e.target.value)} error={error} hint="Use the page on the employer's own site. Nori adds it to your list." placeholder="https://" />
        <Button type="submit" look="main" busy={busy} busyText="Reading it…">
          Add the job
        </Button>
      </form>
    </Dialog>
  );
}
