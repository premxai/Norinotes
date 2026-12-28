"use client";

import { useRouter } from "next/navigation";
import { AddNori } from "@/components/AddNori";
import { usePlace } from "@/components/app/send/ChromeSend";
import { CheckIcon } from "@/components/app/Icons";
import { buttonLook } from "@/components/app/ui/Button";
import { api } from "@/lib/api";
import { DONE_PATH, STEPS, focusNext, useStepGuard } from "@/lib/onboarding";
import { usePolling } from "@/lib/use-polling";
import { StepFooter, StepLoading, StepShell } from "./controls";

const WHAT = [
  ["It fills in the form", "With your answers and your resume"],
  ["It asks you what it does not know", "And remembers your answer"],
  ["You can take it out any time", "From Chrome’s own menu"],
];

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
  const lead = connected
    ? "It fills in your applications while Chrome is open."
    : place === "chrome"
      ? "Then Nori can fill in application forms for you, in your own browser."
      : "Do this on a computer, in Chrome. Sign in there and Nori shows you the button.";
  return (
    <StepShell
      index={STEPS.length}
      title={connected ? "Nori is in your Chrome" : "Add Nori to Chrome"}
      lead={<span role="status">{lead}</span>}
      footer={
        ready && (
          <StepFooter
            back={STEPS[2].path}
            onContinue={go}
            extra={
              !connected && place === "chrome" && (
                <button type="button" className="link min-h-9 text-md" onClick={go}>
                  Do this later
                </button>
              )
            }
            main={!connected && place === "chrome" ? <AddNori check={sending.refresh} label="Add to Chrome" className={buttonLook("main", "px-5 laptop:min-h-11")} againClassName={buttonLook("outline", "laptop:min-h-11")} /> : undefined}
          />
        )
      }
    >
      {!ready || (!sending.data && !sending.error) ? (
        <StepLoading />
      ) : (
        <ul className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5">
          {WHAT.map(([what, how]) => (
            <li key={what} className="flex gap-3">
              <CheckIcon size={18} className="mt-px flex-none text-grass" />
              <div>
                <p className="text-md font-medium text-ink">{what}</p>
                <p className="text-sm text-ink-2">{how}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </StepShell>
  );
}
