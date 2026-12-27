import type { Sending } from "./sending";

/**
 * Nori's Chrome extension, for the pages that ask people to add it (docs/one-click.md). Its address in the Chrome Web Store; empty
 * until it is listed there, and then no page asks for it.
 */
export const STORE = process.env.NEXT_PUBLIC_EXTENSION_URL || null;

/** "away": it was in touch once, and is not now. */
export const inChrome = (s: Pick<Sending, "connected" | "lastSeenAt">) => (s.connected ? "connected" : s.lastSeenAt ? "away" : "never");

/** How many steps onboarding shows. Adding the extension is the last one. */
export const STEP_COUNT = STORE ? 4 : 3;
/** Where onboarding goes after its last saved step. The extension is nothing to save: it is there or it is not. */
export const AFTER_STEPS = STORE ? "/onboarding/chrome" : "/onboarding/done";
