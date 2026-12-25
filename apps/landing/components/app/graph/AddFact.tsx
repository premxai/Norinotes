"use client";

import { useState } from "react";
import { FormError } from "@/components/auth/fields";
import { api } from "@/lib/api";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Over";
import { TextArea, tooLong } from "../ui/TextArea";
import { useToast } from "../ui/Toast";

const MOST = 2000;

export function AddFact({ onClose, onAdded }: { onClose: () => void; onAdded: () => Promise<unknown> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const say = useToast();
  async function add() {
    const words = text.trim();
    if (words.length < 3) return setError("Write a few words about it.");
    if (tooLong(words, MOST)) return setError(null); // the box says it
    setBusy(true);
    setError(null);
    const r = await api.addFact(words);
    if (r.ok) {
      await onAdded();
      say(r.data.note ?? "Added. Nori can use it from now on.");
    } else setError(r.error);
    setBusy(false);
  }
  return (
    <Dialog title="Add something you did" onClose={onClose}>
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void add();
        }}
      >
        <TextArea
          id="fact"
          autoFocus
          label="What did you do?"
          most={MOST}
          value={text}
          placeholder="I ran weekly user interviews at my last job and turned them into a shorter sign-up."
          hint="One thing at a time. Say what you did and what came of it. Nori uses it as you write it."
          onChange={(e) => setText(e.target.value)}
        />
        {error && <FormError>{error}</FormError>}
        <div className="flex gap-3">
          <Button type="submit" look="main" busy={busy} busyText="Adding…">
            Add it
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}
