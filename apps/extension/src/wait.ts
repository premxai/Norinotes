import type { Ask } from "./types.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each question has its own answer
export const ask = (msg: Ask): Promise<any> => chrome.runtime.sendMessage(msg).catch(() => null);

/**
 * Chrome runs the timers of a tab nobody looks at once a second, and after five minutes once a minute. The extension's own worker is not
 * slowed down, so there the wait is asked of it.
 */
export async function wait(ms: number): Promise<void> {
  if (document.hidden && await ask({ sleep: ms })) return;
  await new Promise(resolve => setTimeout(resolve, ms));
}

export async function until(done: () => boolean, ms: number) {
  for (const end = Date.now() + ms; !done() && Date.now() < end;) await wait(150);
  return done();
}
