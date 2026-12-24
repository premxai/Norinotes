"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { carried, checkEmail, waitText } from "@/lib/auth-flow";
import { Field } from "./fields";

/** The API lets each address have one account email about every minute. */
export const MAIL_WAIT_S = 65;

/**
 * "Send a new link" for an unconfirmed address, with the wait shown on the button. Without an `email` it asks for one.
 * The API answers the same for every address, so the wording never says whether an account exists.
 */
export function ResendLink({ email, label = "Send a new link", wait = 0 }: { email?: string; label?: string; wait?: number }) {
  const [typed, setTyped] = useState(carried.email);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [left, setLeft] = useState(wait);
  const until = useRef(0);
  const input = useRef<HTMLInputElement>(null);

  const hold = (seconds: number) => {
    until.current = Date.now() + seconds * 1000;
    setLeft(seconds);
  };
  useEffect(() => {
    if (left <= 0) return;
    if (!until.current) until.current = Date.now() + left * 1000;
    // From the clock, not by counting: a tab in the background ticks slowly.
    const t = window.setTimeout(() => setLeft(Math.max(0, Math.ceil((until.current - Date.now()) / 1000))), left > 90 ? 15_000 : 1000);
    return () => clearTimeout(t);
  }, [left]);

  async function send() {
    if (sending || left > 0) return;
    const to = (email ?? input.current?.value ?? typed).trim();
    const problem = checkEmail(to);
    setError(problem);
    if (problem) return input.current?.focus();
    carried.email = to;
    setSending(true);
    const r = await api.resendVerification(to);
    setSending(false);
    if (r.ok) {
      hold(MAIL_WAIT_S);
      return setNote(`If ${to} still needs confirming, a new link is on its way. Use the newest email.`);
    }
    if (r.status !== 429) return setNote(r.error);
    const seconds = r.retryAfter ?? MAIL_WAIT_S;
    hold(seconds);
    setNote(seconds > MAIL_WAIT_S
      ? `That's all the links we can send for now. Check your spam folder, or try again in ${waitText(seconds)}.`
      : "A link was sent a moment ago. Check your inbox and spam folder first.");
  }

  const waiting = left > 0;
  const text = sending ? "Sending…" : waiting ? `${label} in ${left > 90 ? waitText(left) : `${left}s`}` : label;
  const button = (
    <button
      type={email ? "button" : "submit"}
      // Not `disabled`: that would drop the keyboard's place when the wait starts.
      aria-disabled={sending || waiting || undefined}
      onClick={email ? () => void send() : undefined}
      className={`min-h-11 self-start text-left text-ui font-semibold text-ink ${waiting || sending ? "text-ink-2" : "underline decoration-1 underline-offset-[3px] hover:decoration-accent"}`}
    >
      {text}
    </button>
  );
  const status = <p role="status" className={note ? "text-small text-ink-2" : "sr-only"}>{note}</p>;

  if (email)
    return (
      <div className="flex flex-col">
        {button}
        {status}
      </div>
    );
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      className="flex flex-col gap-2"
    >
      <Field
        id="resend-email"
        label="Still not confirmed? Send a new link to"
        type="email"
        name="email"
        autoComplete="email"
        inputMode="email"
        autoCapitalize="none"
        spellCheck={false}
        data-nori-watch="text"
        inputRef={input}
        value={typed}
        onChange={(e) => {
          setTyped(e.target.value);
          setError(null);
        }}
        error={error}
      />
      {button}
      {status}
    </form>
  );
}
