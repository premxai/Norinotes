"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { api } from "@/lib/api";
import { carried, checkEmail, checkNewPassword, failureText, noriReact, oauthErrorMessage } from "@/lib/auth-flow";
import { SwitchLink } from "./AuthFrame";
import { GoogleButton } from "./GoogleButton";
import { MAIL_WAIT_S, ResendLink } from "./ResendLink";
import { AuthHeading, Field, FormError, PasswordField, PlanChip, ResultPanel, StatusLine, SubmitButton, useDesktopAutofocus } from "./fields";
import { useAuthForm, useQueryParam, useSignedInRedirect } from "./useAuthForm";

/** /signup (auth spec sections 9 and 14): email and password, then "Check your email", which moves on once the link was opened. */
export function SignUpForm() {
  const form = useAuthForm();
  const [email, setEmail] = useState(carried.email);
  const [password, setPassword] = useState("");
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const pro = useQueryParam("plan") === "pro" || carried.plan === "pro";
  const oauthError = oauthErrorMessage(useQueryParam("oauth_error"));
  useDesktopAutofocus(emailRef);
  useSignedInRedirect();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (form.phase !== "idle") return;
    // From the fields themselves: a password manager can fill them before the page is listening.
    const to = (emailRef.current?.value ?? email).trim();
    const chosen = passwordRef.current?.value ?? password;
    setEmail(to);
    setPassword(chosen);
    if (!form.check([["email", checkEmail(to), emailRef], ["password", checkNewPassword(chosen), passwordRef]]) || !form.start()) return;
    const r = await api.signup(to, chosen);
    carried.email = to;
    if (!r.ok) {
      const soon = r.status === 429 && (r.retryAfter ?? 999) <= MAIL_WAIT_S;
      return form.fail(soon
        ? { text: `${failureText(r)} Check your inbox. Already confirmed?`, link: { href: "/signin", label: "Sign in" } }
        : { text: failureText(r) }, r.status);
    }
    if (pro) carried.plan = "pro";
    form.succeed();
    void noriReact({ event: "email-sent", say: "Check your inbox." });
  }

  if (form.phase === "done")
    return (
      <div className="flex flex-col gap-4">
        <ResultPanel
          title="Check your email"
          body={`We've sent a message to ${email.trim()}. If the address is new, open the link in it to confirm. If you already have an account, sign in.`}
          action={{ label: "Sign in", href: "/signin" }}
        />
        <div className="flex flex-col">
          <p className="text-small text-ink-2">No email after a minute? Look in your spam folder too.</p>
          <ResendLink email={email.trim()} label="Send it again" wait={MAIL_WAIT_S} />
        </div>
      </div>
    );

  return (
    <div className="flex flex-col gap-6 laptop:gap-8">
      <AuthHeading title="Create your account" lead="Then add your resume, and Nori builds your first shortlist." />
      {pro && <PlanChip />}
      {oauthError && !form.failure && <FormError>{oauthError}</FormError>}
      <GoogleButton mode="signup" />
      <form noValidate onSubmit={submit} className="flex flex-col gap-4 laptop:gap-5">
        <Field
          id="signup-email"
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          data-nori-watch="text"
          inputRef={emailRef}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            carried.email = e.target.value;
            form.edited("email");
          }}
          error={form.errors.email}
        />
        <PasswordField
          id="signup-password"
          label="Password"
          name="password"
          autoComplete="new-password"
          inputRef={passwordRef}
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            form.edited("password");
          }}
          error={form.errors.password}
          hint="At least 8 characters"
        />
        <div className="mt-1 flex flex-col gap-3">
          {form.failure && <FormError link={form.failure.link}>{form.failure.text}</FormError>}
          <SubmitButton busy={form.busy} label="Create account" busyLabel="Creating your account…" />
          <StatusLine text={form.busy ? "Creating your account…" : ""} />
        </div>
      </form>
      <div className="-mt-2 flex flex-col gap-1">
        <p className="text-small text-ink-2">
          By creating an account you agree to the{" "}
          <Link href="/terms" className="text-ink underline decoration-1 underline-offset-[3px]">
            Terms
          </Link>{" "}
          and{" "}
          <Link href="/privacy" className="text-ink underline decoration-1 underline-offset-[3px]">
            Privacy
          </Link>
          .
        </p>
        <SwitchLink className="text-center tablet:hidden" />
      </div>
    </div>
  );
}
