"use client";

import { useRouter } from "next/navigation";
import { AddNori } from "@/components/AddNori";
import { usePlace } from "@/components/app/send/ChromeSend";
import { buttonClass } from "@/components/Button";
import { api } from "@/lib/api";
import { DONE_PATH, STEPS, focusNext, useStepGuard } from "@/lib/onboarding";
import { usePolling } from "@/lib/use-polling";
import { StepFooter, StepLoading, StepShell } from "./controls";

/** The last step, once the extension is in the Chrome Web Store. Everything is saved by now, so leaving it out is fine: the Dashboard asks again. */
export function ChromeStep() {
  const s = useStepGuard(STEPS.length);
  const router = useRouter();
  const place = usePlace();
  const ready = s.status === "ready" && s.progress === "done";
  const sending = usePolling(ready ? "onboarding-chrome" : null, api.sending, 30_000);
  const connected = !!sending.data?.connected;
  const go = () => {
    focusNext();
    router.push(DONE_PATH);
  };
  return (
    <StepShell
      index={STEPS.length}
      title="Add Nori to Chrome"
      lead="With its extension, Nori fills in application forms in your own Chrome and can send them for you."
      footer={ready && <StepFooter back={STEPS[2].path} onContinue={go} label={connected ? "Continue" : "Do this later"} quiet={!connected && place === "chrome"} />}
    >
      {!ready || (!sending.data && !sending.error) ? (
        <StepLoading />
      ) : (
        <div className="flex flex-col items-start gap-4">
          <p role="status" className={connected ? "flex items-center gap-2 font-semibold text-ink" : "sr-only"}>
            {connected && (
              <svg width="22" height="22" viewBox="0 0 16 16" aria-hidden="true" className="flex-none text-accent">
                <path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
            {connected ? "Connected" : "Not connected yet"}
          </p>
          {connected ? (
            <p className="text-body text-ink-2">Keep a Nori tab open in Chrome while it sends.</p>
          ) : place === "chrome" ? (
            <>
              <p className="text-body text-ink-2">The Chrome Web Store opens in a new tab. Press “Add to Chrome” there, then come back here.</p>
              <div className="flex flex-wrap items-center gap-3 max-tablet:w-full">
                <AddNori check={sending.refresh} className={buttonClass("primary", "min-h-12 max-tablet:w-full")} againClassName={buttonClass("outline", "min-h-12 max-tablet:w-full")} />
              </div>
            </>
          ) : (
            <p className="text-body text-ink-2">
              <strong className="font-semibold text-ink">{place === "phone" ? "This one needs a computer." : "This one needs Chrome."}</strong> Open Nori in Chrome on your computer. Your Dashboard reminds you there.
            </p>
          )}
        </div>
      )}
    </StepShell>
  );
}
