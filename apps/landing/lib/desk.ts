"use client";

import { createContext, useContext } from "react";
import type { ApplicationRow, InboxMessage, Outcomes, Profile, User } from "./api";
import type { Sending } from "./sending";
import type { usePolling } from "./use-polling";

/** What every dashboard page shares, fetched once by the shell (components/app/AppShell.tsx). */
export type Desk = {
  me: ReturnType<typeof usePolling<{ user: User; profile: Profile }>>;
  /** The full list on the pages that show it; null elsewhere, where only the badge needs a count. */
  applications: ReturnType<typeof usePolling<ApplicationRow[]>>;
  /** What Nori is sending by itself, and whether it may. */
  sending: ReturnType<typeof usePolling<Sending>>;
  outcomes: Map<string, Outcomes>;
  /** Every sent application's outcome has arrived. */
  outcomesLoaded: boolean;
  inbox: ReturnType<typeof usePolling<InboxMessage[]>>;
  unreadMail: InboxMessage[];
  unverified: boolean;
};
export const DeskContext = createContext<Desk | null>(null);
export function useDesk(): Desk {
  const desk = useContext(DeskContext);
  if (!desk) throw new Error("useDesk outside AppShell");
  return desk;
}
