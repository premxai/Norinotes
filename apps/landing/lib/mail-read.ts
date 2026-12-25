"use client";

import { useSyncExternalStore } from "react";
import type { InboxKind, InboxMessage } from "./api";

/* Which messages were opened in this browser. The API does not keep this, so it lives in local storage. */

const KEY = "norinote-mail-read";
/** The older Inbox kept one time: everything before it was seen. */
const SEEN_AT = "norinote-inbox-seen-at";
const DAY = 86_400_000;
const none: ReadonlySet<string> = new Set();
let read: ReadonlySet<string> | null = null;
let seenAt = 0;
const subs = new Set<() => void>();

function load(): ReadonlySet<string> {
  if (read) return read;
  try {
    seenAt = Date.parse(localStorage.getItem(SEEN_AT) ?? "") || Number(localStorage.getItem(SEEN_AT)) || 0;
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    read = new Set(Array.isArray(kept) ? kept.filter((x): x is string => typeof x === "string") : []);
  } catch {
    read = new Set();
  }
  return read;
}
export function markRead(id: string) {
  if (load().has(id)) return;
  read = new Set([...load(), id].slice(-500));
  try {
    localStorage.setItem(KEY, JSON.stringify([...read]));
  } catch {
    // Storage blocked: remembered until the page is closed.
  }
  subs.forEach((fn) => fn());
}
export const useMailRead = () =>
  useSyncExternalStore((fn) => {
    subs.add(fn);
    return () => void subs.delete(fn);
  }, load, () => none);

/** A person wrote: the kinds worth a badge. */
export const FROM_PEOPLE: readonly InboxKind[] = ["interview", "offer", "recruiter_reply"];
/** Not opened yet. On a new browser old mail is not all "new": only the last two weeks can be unread. */
export const isUnread = (m: Pick<InboxMessage, "id" | "receivedAt" | "spam">, opened: ReadonlySet<string>, now = Date.now()) => {
  const at = Date.parse(m.receivedAt);
  return !m.spam && !opened.has(m.id) && at > seenAt && now - at < 14 * DAY;
};
