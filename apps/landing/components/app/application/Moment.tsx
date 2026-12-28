"use client";

import { useRef, useState, type ReactNode } from "react";
import { api, type ApplicationDetail } from "@/lib/api";
import { extensionFills } from "@/lib/app-state";
import { safeHref } from "@/lib/safe-url";
import type { Stage } from "@/lib/stage";
import { moment } from "@/lib/words";
import { CopyButton, OtherPlace, type Place } from "../send/ChromeSend";
import { Button, ButtonLink } from "../ui/Button";
import { Card } from "../ui/Page";

/** What pressing a button here does; it says so itself when the server refuses. */
export type Act = (fn: () => Promise<{ ok: boolean; error?: string; detail?: string }>, said?: string) => Promise<boolean>;

export const Box = ({ title, foot, children }: { title: string; foot?: ReactNode; children: ReactNode }) => (
  <Card title={title} id="moment">
    <div className="flex flex-col gap-4 text-md text-ink">{children}</div>
    {foot}
  </Card>
);
const Row = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center gap-x-5 gap-y-3">{children}</div>;
const quoted = (s: string) => s.replace(/^The site did not accept the form:\s*/, "").trim();

/** Where the application is and what to do about it, above its answers and resume. Null while there is nothing to say. */
export function Moment({ detail, stage, act, place, foot }: { detail: ApplicationDetail; stage: Stage; act: Act; place: Place; /** The row with the main button, at the end of the box. */ foot?: ReactNode }) {
  const { application: a, job, emailedCode, events } = detail;
  const site = safeHref(job.applyUrl);
  const said = a.receipt?.needsUser?.reason ?? a.error;
  const sent = (label = "I sent it", look: "link" | "button" = "link") =>
    look === "button" ? (
      <Button onClick={() => act(() => api.markedSent(a.id), "Marked as sent.")}>{label}</Button>
    ) : (
      <Mark onClick={() => act(() => api.markedSent(a.id), "Marked as sent.")}>{label}</Mark>
    );
  const theirSite = (label = "Open their site") =>
    site && (
      <a href={site} target="_blank" rel="noopener noreferrer" className="link text-sm">
        {label}
      </a>
    );
  const again = (look: "main" | "outline" = "main", label = "Try again") => (
    <Button look={look} busyText="Starting…" onClick={() => act(() => api.retry(a.id))}>
      {label}
    </Button>
  );
  switch (stage.step) {
    case "working": {
      const line = events.filter((e) => e.level !== "debug" && e.message).at(-1)?.message;
      return (
        <Card>
          <div className="flex items-center gap-5">
          {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture, already sized */}
          <img src="/app/nori-papers.webp" alt="" width={96} height={96} className="h-20 w-auto flex-none max-[23rem]:hidden" />
          <div role="status" className="min-w-0">
            <h2 className="font-semibold text-card text-ink">{stage.line}</h2>
            <p className="text-md text-ink-2">Nori is choosing your best lines and filling in the answers. You can leave this page: it waits for you under Applications.</p>
            {line && <p className="mt-1 text-sm text-ink-2 [overflow-wrap:anywhere]">{line}</p>}
          </div>
          </div>
          {foot}
        </Card>
      );
    }
    case "send":
      return (
        <Box foot={foot} title="Open it in your Chrome">
          {place === "chrome" ? <Steps fills={extensionFills(job)} /> : <OtherPlace place={place} />}
          <Row>
            {theirSite("Do it by hand on their site")}
            {sent("I already sent it")}
          </Row>
        </Box>
      );
    case "code":
      if (emailedCode)
        return (
          <Box foot={foot} title="They emailed you a code">
            <Row>
              <strong className="rounded-row border border-line-strong bg-surface px-5 py-2 text-panel font-semibold tracking-[0.12em] text-ink tabular-nums select-all">{emailedCode}</strong>
              <CopyButton look="main" text={emailedCode} label="Copy the code" said="Copied. Paste it on their page." />
            </Row>
            <p>Type it on their page, in the tab Nori opened. Then press Submit there again.</p>
            <Row>{sent("It went through")}</Row>
          </Box>
        );
      if (a.status === "awaiting_code") return <TypeCode id={a.id} act={act} foot={foot} />;
      return (
        <Box foot={foot} title="The code did not come">
          <p>Nothing was sent. Try again, and they will email you a new one.</p>
          <Row>
            {again()}
            {theirSite()}
          </Row>
        </Box>
      );
    case "unsure": {
      const at = typeof a.receipt?.chromeClickedAt === "string" ? a.receipt.chromeClickedAt : null;
      const fresh = stage.action === "See it";
      if (emailedCode) return <Moment detail={detail} stage={{ ...stage, step: "code" }} act={act} place={place} foot={foot} />;
      return (
        <Box foot={foot} title={fresh ? "Waiting for their site to answer" : "Did it go through?"}>
          <p>
            {at ? `${a.receipt?.sentByNori === true ? "Nori" : "You"} pressed Submit ${moment(at).replace(/^./, (c) => c.toLowerCase())}, and Nori has not seen them say thank you.` : "Submit was pressed, and their page never answered."}{" "}
            {fresh ? "This can take a minute. If they email you a code, it shows up here." : "Look for a thank you email, or check their page. Nori will not send it twice."}
          </p>
          <Row>
            {sent("Yes, it was sent", "button")}
            {!fresh && <Button onClick={() => act(() => api.notSent(a.id), "Thanks. You can send it again now.")}>No, it was not</Button>}
            {theirSite()}
          </Row>
        </Box>
      );
    }
    case "refused":
      return (
        <Box foot={foot} title="Their site did not accept it">
          {said && (
            <p>
              It said: <q className="[overflow-wrap:anywhere]">{quoted(said)}</q>
            </p>
          )}
          <p className="text-ink-2">This can happen with a busy site. Send it from your own Chrome, where they can see it is you.</p>
          {place !== "chrome" && <OtherPlace place={place} />}
          <Row>
            {theirSite()}
            {sent("I already sent it")}
          </Row>
        </Box>
      );
    case "help":
      return (
        <Box foot={foot} title="Finish this one on their site">
          {said && <p className="[overflow-wrap:anywhere]">{said}</p>}
          <p className="text-ink-2">Your answers are below, ready to copy. When you are done, tell Nori, and it watches for their reply.</p>
          {place !== "chrome" && <OtherPlace place={place} />}
          <Row>
            {/refused to open/.test(a.error ?? "") && again("outline")}
            {theirSite()}
            {sent()}
          </Row>
        </Box>
      );
    case "failed":
      return (
        <Box foot={foot} title="This did not work">
          <p className="[overflow-wrap:anywhere]">
            {a.error ?? "Something went wrong."} Nothing was sent.
          </p>
          <Row>
            {again()}
            {theirSite()}
          </Row>
        </Box>
      );
    case "cancelled":
      return (
        <Box foot={foot} title="You cancelled this one">
          <p>Nothing was sent. You can start it again if you change your mind.</p>
          <Row>
            {again("main", "Start it again")}
            <ButtonLink href="/jobs">See other jobs</ButtonLink>
          </Row>
        </Box>
      );
    default:
      return null;
  }
}

/** What happens after the button, in order: orange is what the extension leaves for the person. */
function Steps({ fills }: { fills: boolean }) {
  const steps = [
    fills ? "Press “Send from my Chrome”. Their form opens in a new tab, and Nori fills it in." : "Press “Send from my Chrome”. Their page opens in a new tab. Sign in if it asks, then press the Nori icon at the top of Chrome to fill in each page.",
    <>
      Answer anything with an <strong className="font-semibold underline decoration-[#d97706] decoration-2 underline-offset-4">orange outline</strong>. Nori left those for you.
    </>,
    fills ? "Read it once more, then press Submit there. Nori marks it as sent when their page says so." : "Press Submit there, then tell Nori you sent it.",
  ];
  return (
    <ol className="grid gap-4 desktop:grid-cols-3 desktop:gap-6">
      {steps.map((s, i) => (
        <li key={i} className="flex gap-3">
          <span aria-hidden="true" className="grid size-6 flex-none place-items-center rounded-full bg-accent-tint text-sm font-semibold text-accent">
            {i + 1}
          </span>
          <span className="min-w-0 pt-0.5 text-sm">{s}</span>
        </li>
      ))}
    </ol>
  );
}

function Mark({ onClick, children }: { onClick: () => Promise<unknown>; children: ReactNode }) {
  const busy = useRef(false);
  return (
    <button
      type="button"
      className="link text-sm"
      onClick={() => {
        if (busy.current) return;
        busy.current = true;
        void onClick().finally(() => void (busy.current = false));
      }}
    >
      {children}
    </button>
  );
}

const CODE = /^[A-Za-z0-9 -]{3,20}$/;
/** An application waiting on the employer's page for a code that went to the person's own email. */
function TypeCode({ id, act, foot }: { id: string; act: Act; foot?: ReactNode }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  if (done)
    return (
      <Box title="Got it">
        <p role="status">Nori is using your code now.</p>
      </Box>
    );
  return (
    <Box foot={foot} title="They emailed you a code">
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const code = value.trim();
          if (!CODE.test(code)) return setError("Type the code just as it is in the email.");
          setError(null);
          if (await act(() => api.code(id, code))) setDone(true);
        }}
      >
        <label htmlFor="code">Type it here. Their page waits about 8 minutes.</label>
        <div className="flex flex-wrap gap-3">
          <input id="code" autoFocus autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} maxLength={40} value={value} onChange={(e) => setValue(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? "code-error" : undefined} className="h-11 w-52 rounded-input border border-edge bg-surface px-4 text-md tracking-[0.08em] text-ink aria-invalid:border-danger" />
          <Button type="submit" look="main" className="min-h-11">
            Send the code
          </Button>
        </div>
        {error && (
          <p id="code-error" role="alert" className="text-sm font-medium text-danger">
            {error}
          </p>
        )}
      </form>
    </Box>
  );
}
