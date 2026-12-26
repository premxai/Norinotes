/** What the page answers to the person's own press of Submit. */
import { UNSURE_RE } from "../../../packages/apply/src/dom.js";
import type { SendPage } from "./send.js";

/** How long the page may be silent before the board says that nobody knows. With a code to wait for, the mail gets its time. */
export const SILENT_MS = 60_000, CODE_MS = 600_000;

/** `said`: the refusal that was there before the press. `report`: for the board; does nothing for a tab outside the sending line. */
export function followPress(page: Pick<SendPage, "refusal" | "askedForCode" | "note" | "confirmed"> & { confirmation(): string | null },
  said: string | null, report: (result: "refused" | "unsure", message: string) => void): () => void {
  let told = false, noted = false, no = said;
  // A code box that was there already belongs to this press. One that comes up now holds the form.
  const at = Date.now(), entered = page.askedForCode();
  const watch = setInterval(() => {
    const now = page.refusal();
    if (!told && Date.now() - at > (page.askedForCode() && !entered ? CODE_MS : SILENT_MS)) {
      told = true;
      report("unsure", "You pressed Submit, and the page did not say whether your application arrived. Check your email, then tell Nori whether it was sent.");
    }
    if (now && now !== no) {
      report(UNSURE_RE.test(now) ? "unsure" : "refused", now);
      page.note(UNSURE_RE.test(now) ? `The site could not say whether it took your application: “${now}”. Check your email before you send it again.`
        : `The site did not take your application: “${now}”. It is not marked as sent.`);
    }
    no = now;
    if (!noted && page.askedForCode()) {
      noted = true;
      page.note("The employer emailed you a code. If the form has your Nori address, the code shows on this application's page in Nori. Type it here, then press Submit again.");
    }
    const text = page.confirmation();
    if (!text) return;
    clearInterval(watch);
    void page.confirmed(text);
  }, 500);
  return () => clearInterval(watch);
}
