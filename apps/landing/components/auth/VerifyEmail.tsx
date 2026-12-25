"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { carried, noriReact, signedInHome } from "@/lib/auth-flow";
import { ResendLink } from "./ResendLink";
import { ResetForm } from "./ResetForm";
import { ResultPanel } from "./fields";
import { useLinkToken } from "./useAuthForm";

type Answer =
  | { kind: "in"; next: string }
  | { kind: "other"; next: string; email: string }
  | { kind: "ok" }
  | { kind: "choose"; token: string | null }
  | { kind: "already"; next: string }
  | { kind: "expired" }
  | { kind: "failed"; error: string };

/**
 * /verify-email#token=…: confirms the address as soon as the page opens. The browser that signed up is signed in and
 * goes on to onboarding; any other one is only told that the address is confirmed.
 */
export function VerifyEmail() {
  const router = useRouter();
  const token = useLinkToken();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!token) return;
    let live = true;
    void noriReact({ event: "loading" });
    void api.verify(token).then(async (r) => {
      if (!live) return;
      if (!r.ok && r.status !== 400) {
        setAnswer({ kind: "failed", error: r.error });
        void noriReact({ event: "auth-failed", say: r.status === 0 ? "I can't connect right now." : "Something went wrong." });
        return;
      }
      if (r.ok && r.data.choosePassword) {
        setAnswer({ kind: "choose", token: r.data.resetToken ?? null });
        return;
      }
      const session = await api.session();
      const next = session.ok ? await signedInHome() : null;
      if (!live) return;
      if (!r.ok) {
        // A second click on a link that already worked lands here.
        setAnswer(next ? { kind: "already", next } : { kind: "expired" });
        if (!next) void noriReact({ row: "deflated" }).then(() => noriReact({ row: "comfort" }));
        return;
      }
      const celebrated = noriReact({ row: "celebrate" });
      if (r.data.signedIn && next) {
        setAnswer({ kind: "in", next });
        await celebrated;
        if (live) router.replace(next);
      } else if (session.ok && next) setAnswer({ kind: "other", next, email: session.data.user.email });
      else {
        carried.notice = "Your email is confirmed. Sign in to carry on.";
        setAnswer({ kind: "ok" });
      }
    });
    return () => {
      live = false;
    };
  }, [token, attempt, router]);

  if (token === null || answer?.kind === "expired")
    return (
      <div className="flex flex-col gap-6">
        <ResultPanel
          title="This link doesn't work any more"
          body="It may already have been used, and then your email is confirmed. Try signing in first."
          action={{ label: "Sign in", href: "/signin" }}
        />
        <ResendLink />
      </div>
    );
  if (answer?.kind === "in") return <ResultPanel title="Email confirmed" body="You're signed in. Opening Nori…" action={{ label: "Continue", href: answer.next }} />;
  if (answer?.kind === "other")
    return (
      <ResultPanel
        title="Email confirmed"
        body={`This browser is still signed in as ${answer.email}. Sign out there first to use the address you just confirmed.`}
        action={{ label: "Continue", href: answer.next }}
      />
    );
  if (answer?.kind === "already") return <ResultPanel title="You're already signed in" body="This link has been used, so there's nothing left to do." action={{ label: "Continue", href: answer.next }} />;
  if (answer?.kind === "ok") return <ResultPanel title="Email confirmed" body="Now sign in with the password you chose." action={{ label: "Sign in", href: "/signin" }} />;
  if (answer?.kind === "choose") {
    const title = "Choose your password";
    const lead = "Your email is confirmed. This address was signed up more than once, with different passwords. To keep it yours, none of them work now.";
    return answer.token ? <ResetForm token={answer.token} title={title} lead={lead} />
      : <ResultPanel title={title} body={`${lead} We'll email you a link to choose one.`} action={{ label: "Choose a password", href: "/forgot-password" }} />;
  }
  if (answer?.kind === "failed")
    return (
      <ResultPanel
        title="Couldn't check the link"
        body={answer.error}
        action={{
          label: "Try again",
          onClick: () => {
            setAnswer(null);
            setAttempt((n) => n + 1);
          },
        }}
      />
    );

  // While checking: a quiet line; Nori sways.
  return (
    <div className="flex flex-col gap-3">
      <h1 className="font-serif text-auth text-ink">Confirming your email</h1>
      <p aria-live="polite" className="text-lead text-ink-2">
        One moment…
      </p>
    </div>
  );
}
