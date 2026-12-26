import type { Sending } from "@/lib/sending";

/*
 * The two questions about sending that any page may bring up, shown once by the shell (Consent.tsx): may Nori send for them, and how
 * to add the extension. The answer comes back to whoever asked.
 */
export type Asked = { kind: "consent" | "extension"; answer: (said: Sending | null) => void };
let asked: Asked | null = null;
const subs = new Set<() => void>();
const set = (next: Asked | null) => {
  asked = next;
  subs.forEach((fn) => fn());
};
export const dialogStore = { get: () => asked, subscribe: (fn: () => void) => (subs.add(fn), () => void subs.delete(fn)) };

/** Null: closed without an answer. */
export const showDialog = ({ kind }: Pick<Asked, "kind">) =>
  new Promise<Sending | null>((done) => {
    asked?.answer(null);
    set({ kind, answer: (said) => (set(null), done(said)) });
  });
