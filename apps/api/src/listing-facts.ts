/**
 * Facts a job listing states about itself: the pay range, the kind of job, where the work happens. Read from the
 * listing's own words only; when the listing does not say, the answer is null. Nothing is estimated.
 */

import { parsePay, statedWorkplace } from "@norinote/shared";

// Lives in @norinote/shared, so the answers on a form read the same pay.
export { PAY_SQL_PATTERN, parsePay, type Pay } from "@norinote/shared";
export type EmploymentType = "full_time" | "part_time" | "contract" | "internship" | "temporary";
export type Workplace = "remote" | "hybrid" | "onsite";

/** The kind of job the title or listing names, or null. */
export function parseEmploymentType(title: string, text: string | null | undefined): EmploymentType | null {
  const t = `${title}\n${(text ?? "").slice(0, 4000)}`;
  if (/\bintern(ship)?\b/i.test(title)) return "internship";
  if (/\b(contract|contractor|freelance|1099|c2c)\b/i.test(title)) return "contract";
  if (/\bpart[\s-]?time\b/i.test(title)) return "part_time";
  if (/\b(temporary|temp)\b/i.test(title)) return "temporary";
  if (/\bfull[\s-]?time\b/i.test(t)) return "full_time";
  if (/\bpart[\s-]?time (role|position|job)\b/i.test(t)) return "part_time";
  if (/\b(contract|contractor) (role|position)\b/i.test(t)) return "contract";
  if (/\binternship\b/i.test(t)) return "internship";
  return null;
}

/** Where the work happens, as the listing says: remote, hybrid or on site. Null when it doesn't say. */
export function parseWorkplace(location: string | null, remote: boolean, text: string | null | undefined): Workplace | null {
  const stated = statedWorkplace(text);
  if (stated) return stated;
  const t = `${location ?? ""}\n${(text ?? "").slice(0, 4000)}`;
  if (/\bhybrid\b/i.test(t)) return "hybrid";
  if (remote || /\bremote\b/i.test(location ?? "")) return "remote";
  if (/\b(on[\s-]?site|in[\s-]office|in[\s-]person)\b/i.test(t)) return "onsite";
  return null;
}

/** All three for one job. `payText` is the pay stretch a list query found (lists carry only the start of the text). */
export function listingFacts(j: { title: string; location: string | null; remote: boolean; descriptionText: string | null }, payText?: string | null) {
  return {
    pay: parsePay(payText ?? j.descriptionText),
    employmentType: parseEmploymentType(j.title, j.descriptionText),
    workplace: parseWorkplace(j.location, j.remote, j.descriptionText),
  };
}
