"use client";

import { useDesk } from "@/lib/desk";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Look } from "../ui/Button";
import { buttonLook } from "../ui/Button";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Over";
import { useToast } from "../ui/Toast";

/** Where to get the extension; until it is in the Chrome store there is no address, and the steps say how to turn it on. */
const STORE = process.env.NEXT_PUBLIC_EXTENSION_URL;

/**
 * Hands an application to the Norinote extension in this Chrome (apps/extension), which listens for the person's own
 * click on `button[data-nori-fill]`. The extension people have installed depends on these names, so they stay as they are:
 *
 * - `data-nori-fill`: the application's id, or several joined by commas. It opens five; the next ones as those are sent.
 * - `data-nori-wait` with `nori-ready`: `before` runs first (it saves what they see), and the employer's page opens only
 *   when it said true.
 * - `data-nori-connected`: set by the extension on the click, before this page hears it. Without it nothing is listening.
 * - `nori-status`: what the extension says; `nori-news`: something changed, look again.
 *
 * Saving what they see can move the button to another box. The old one still hears the extension, so its words are not
 * lost, and `onMissing` lets the page itself say that the extension is not on.
 */
export function ChromeButton({ id, children, before, onNews, onSay, onMissing, look = "main", busy, disabled, className = "", label }: {
  id: string; label?: string; children: ReactNode; before?: () => Promise<boolean>; onNews?: () => void; onSay?: (message: string) => void; onMissing?: () => void; look?: Look; busy?: boolean; disabled?: boolean; className?: string;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [missing, setMissing] = useState(false);
  const heard = useRef({ onNews, onSay });
  useEffect(() => {
    heard.current = { onNews, onSay };
  });
  const [listen] = useState(() => ({
    status: (e: Event) => heard.current.onSay?.((e as CustomEvent<string>).detail),
    news: () => heard.current.onNews?.(),
  }));
  useEffect(() => {
    // Never taken off: the extension answers the button that was pressed, also when it has moved. They go with it.
    ref.current?.addEventListener("nori-status", listen.status);
    ref.current?.addEventListener("nori-news", listen.news);
  }, [listen]);
  async function press(button: HTMLButtonElement) {
    const connected = button.hasAttribute("data-nori-connected");
    if (before) {
      const ok = await before().catch(() => false);
      button.dispatchEvent(new CustomEvent("nori-ready", { detail: ok }));
      if (!ok) return;
    }
    if (!connected) (onMissing ?? (() => setMissing(true)))();
  }
  return (
    <>
      <button type="button" ref={ref} aria-label={label} data-nori-fill={id} data-nori-wait={before ? "" : undefined} disabled={disabled || busy} onClick={(e) => void press(e.currentTarget)} className={buttonLook(look, className)}>
        {children}
      </button>
      {missing && <NoExtension onClose={() => setMissing(false)} />}
    </>
  );
}

/** Brings the form Nori has open to the front. The extension listens for the click (`data-nori-tab`), marks the button, and says when the tab is in another Chrome. */
export function TabButton({ id, onSay, look = "main", label, className = "" }: { id: string; onSay: (message: string) => void; look?: Look; label?: string; className?: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = ref.current;
    const status = (e: Event) => onSay((e as CustomEvent<string>).detail);
    button?.addEventListener("nori-status", status);
    return () => button?.removeEventListener("nori-status", status);
  }, [onSay]);
  const [missing, setMissing] = useState(false);
  return (
    <>
      <button type="button" ref={ref} data-nori-tab={id} aria-label={label} onClick={(e) => setMissing(!e.currentTarget.hasAttribute("data-nori-connected"))} className={buttonLook(look, className)}>
        Open the form
      </button>
      {missing && <NoExtension onClose={() => setMissing(false)} />}
    </>
  );
}

/** Whether this browser can send: Chrome (or one built like it) on a computer. */
export type Place = "chrome" | "phone" | "other";
function placeNow(): Place {
  const ua = navigator.userAgent;
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "phone";
  return /Chrome\//.test(ua) ? "chrome" : "other";
}
export const usePlace = () => useSyncExternalStore(() => () => {}, placeNow, () => "chrome" as Place);

/** Copies, and says so. */
export function CopyButton({ text, label = "Copy", said = "Copied.", look = "outline", className }: { text: string; label?: string; said?: string; look?: Look; className?: string }) {
  const say = useToast();
  return (
    <Button
      look={look}
      className={className}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          say(said);
        } catch {
          say("Your browser did not let Nori copy. Select the text and copy it yourself.", { tone: "error" });
        }
      }}
    >
      {label}
    </Button>
  );
}

/** On a phone, or in a browser the extension does not work in: where to go instead. */
export function OtherPlace({ place }: { place: Exclude<Place, "chrome"> }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
      <p className="min-w-0 flex-1 basis-64 text-md text-ink">
        <strong className="font-semibold">{place === "phone" ? "You need a computer to send this." : "You need Chrome to send this."}</strong> Open this page in Chrome on your computer. It waits for you there.
      </p>
      <CopyButton text={location.href} label="Copy the link" said="Link copied." />
    </div>
  );
}

export function NoExtension({ onClose }: { onClose: () => void }) {
  const had = !!useDesk().sending.data?.lastSeenAt;
  if (!STORE && !had)
    return (
      <Dialog title="Nori needs its Chrome extension" onClose={onClose}>
        <p className="-mt-2 text-md text-ink-2">It is not in the Chrome Web Store yet. Your application is saved, and nothing was sent.</p>
        <p className="text-md text-ink-2">Until then you can send it by hand: open the job on their site, and copy the answers and the resume from Nori.</p>
        <Button look="main" onClick={onClose} className="self-start">
          Close
        </Button>
      </Dialog>
    );
  const steps = [
    STORE ? (
      <>
        <a href={STORE} target="_blank" rel="noopener noreferrer" className="link">
          Add Nori
        </a>{" "}
        to Chrome on your computer.
      </>
    ) : (
      <>
        Type <strong className="font-semibold select-all">chrome://extensions</strong> in Chrome&rsquo;s address bar and turn on <strong className="font-semibold">Nori</strong>.
      </>
    ),
    "Come back here and refresh this page.",
    "Press the button again. What Nori sends by itself goes on without that.",
  ];
  return (
    <Dialog title="Nori’s extension is not on" onClose={onClose}>
      <p className="-mt-2 text-md text-ink-2">It fills in the employer&rsquo;s form in your own Chrome. Your application is saved, and nothing was sent.</p>
      <ol className="flex flex-col gap-3">
        {steps.map((s, i) => (
          <li key={i} className="flex gap-3 text-md text-ink">
            <span aria-hidden="true" className="grid size-7 flex-none place-items-center rounded-full bg-soft-2 text-sm font-semibold">
              {i + 1}
            </span>
            <span className="min-w-0 pt-0.5">{s}</span>
          </li>
        ))}
      </ol>
      <p className="text-sm text-ink-2">You can also send it by hand: open the job on their site, and copy the answers and the resume from Nori.</p>
      <div className="flex flex-wrap gap-3">
        <Button look="main" onClick={() => location.reload()} className="max-tablet:flex-1">
          Refresh the page
        </Button>
        <Button onClick={onClose} className="max-tablet:flex-1">
          Close
        </Button>
      </div>
    </Dialog>
  );
}
