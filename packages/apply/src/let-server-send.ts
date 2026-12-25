import { ATS_TYPES } from "@norinote/shared";
import { SERVER_SENDS } from "./person-sends.js";

/** Used by tests only: the send code stays, and is tested, while the switch is off. Nori sends for every job system. */
export function letServerSend(): void {
  for (const system of ATS_TYPES) SERVER_SENDS.add(system);
}
