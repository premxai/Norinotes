"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { carried, checkEmail, checkPassword, failureText, noriReact, oauthErrorMessage, safeNext, signedInHome } from "@/lib/auth-flow";
import { SwitchLink } from "./AuthFrame";
import { GoogleButton } from "./GoogleButton";
import { ResendLink } from "./ResendLink";
import { AuthHeading, Field, FormError, PasswordField, StatusLine, SubmitButton, useDesktopAutofocus } from "./fields";
import { useAuthForm, useGoogle, useQueryParam, useSignedInRedirect } from "./useAuthForm";

const LINK = "font-semibold text-ink underline decoration-1 underline-offset-[3px]";

/** One answer for "no account" and "wrong password": saying which would tell a stranger who uses Nori. */
function NoMatch({ google }: { google: boolean }) {
  return (
    <>
      That email and password don&apos;t match. Check both, <Link href="/forgot-password" className={LINK}>reset your password</Link>, or{" "}
      <Link href="/signup" className={LINK}>create an account</Link>.
      {google && " If you joined with Google, use Continue with Google above."}
    </>
  );
}

/** /signin (auth spec sections 9 and 14): then the dashboard, or onboarding if it isn't finished. */
export function SignInForm() {
  const router = useRouter();
  const form = useAuthForm();
  const [email, setEmail] = useState(carried.email);
  const [password, setPassword] = useState("");
  const [home, setHome] = useState<string | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const nextParam = safeNext(useQueryParam("next"));
  const oauthError = oauthErrorMessage(useQueryParam("oauth_error"));
  const google = useGoogle();
  const [notice] = useState(() => carried.notice);
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);
  useDesktopAutofocus(emailRef);
  useSignedInRedirect();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (form.phase !== "idle") return;
    // From the fields themselves: a password manager can fill them before the page is listening.
    const to = (emailRef.current?.value ?? email).trim();
    const typed = passwordRef.current?.value ?? password;
    setEmail(to);
    setPassword(typed);
    if (!form.check([["email", checkEmail(to), emailRef], ["password", checkPassword(typed), passwordRef]]) || !form.start()) return;
    setUnconfirmed(null);
    const r = await api.login(to, typed);
    carried.email = to;
    if (!r.ok) {
      if (r.code === "email_not_confirmed") setUnconfirmed(to);
      return form.fail({ text: r.status === 401 ? <NoMatch google={google} /> : failureText(r) }, r.status);
    }
    // The password was right, so a missing session means the browser refused the cookie.
    if ((await api.session()).status === 401)
      return form.fail({ text: "Your browser blocked the cookie that keeps you signed in. Allow cookies for Nori, then sign in again." }, 403);
    carried.notice = "";
    const reacted = noriReact({ event: "signed-in", say: "Welcome back!" });
    const next = await signedInHome(safeNext(new URLSearchParams(location.search).get("next")));
    setHome(next);
    form.succeed();
    await reacted;
    // Not push: Back should not return to a sign-in form.
    router.replace(next);
  }

  return (
    <div className="flex flex-col gap-6 laptop:gap-8">
      <AuthHeading title="Welcome back" lead="Sign in to see today's shortlist." />
      {notice && !form.failure && (
        <p role="status" className="rounded-row bg-tint px-3.5 py-3 text-[0.9375rem] leading-[1.45] text-ink">
          {notice}
        </p>
      )}
      {oauthError && !form.failure && <FormError>{oauthError}</FormError>}
      <GoogleButton mode="signin" next={nextParam} />
      <form noValidate onSubmit={submit} className="flex flex-col gap-4 laptop:gap-5">
        <Field
          id="signin-email"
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
          id="signin-password"
          label="Password"
          name="password"
          autoComplete="current-password"
          inputRef={passwordRef}
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            form.edited("password");
          }}
          error={form.errors.password}
          aside={
            <Link href="/forgot-password" className="py-1 text-small font-medium text-ink underline decoration-1 underline-offset-[3px] hover:decoration-accent">
              Forgot password?
            </Link>
          }
        />
        <div className="mt-1 flex flex-col gap-3">
          {form.failure && <FormError link={form.failure.link}>{form.failure.text}</FormError>}
          {form.failure && unconfirmed && <ResendLink key={unconfirmed} email={unconfirmed} />}
          <SubmitButton busy={form.busy} label="Sign in" busyLabel="Signing in…" />
          <StatusLine done={form.phase === "done"} text={form.busy ? "Signing in…" : form.phase === "done" ? `Signed in. Opening ${home === "/onboarding" ? "onboarding" : home === "/queue" || home === "/dashboard" ? "your dashboard" : "your page"}…` : ""} />
        </div>
      </form>
      <SwitchLink className="-mt-2 text-center tablet:hidden" />
    </div>
  );
}
