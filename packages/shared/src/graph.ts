import { z } from "zod";

/** `certification`: a licence, professional certification or clinical card; `startDate` is issued, `endDate` is expiry. */
export const CAREER_POINT_KINDS = ["role", "project", "achievement", "education", "skill", "certification"] as const;
export const CareerPointKind = z.enum(CAREER_POINT_KINDS);
export type CareerPointKind = z.infer<typeof CareerPointKind>;

export const GraphSourceKind = z.enum(["github", "site", "linkedin", "linkedin_export", "linkedin_api", "portfolio_firecrawl", "web_exa", "orcid"]);
export type GraphSourceKind = z.infer<typeof GraphSourceKind>;
export const PointSource = GraphSourceKind.or(z.enum(["resume", "user"]));
export type PointSource = z.infer<typeof PointSource>;
export const ReviewStatus = z.enum(["verified", "pending_review", "rejected"]);
export type ReviewStatus = z.infer<typeof ReviewStatus>;

/** One fact in a user's career graph. `startDate` and `endDate` are `YYYY` or `YYYY-MM`; a missing end means current. */
export const CareerPoint = z.object({
  id: z.string(),
  revision: z.number().optional(),
  claimId: z.string().nullable().optional(),
  periods: z.array(z.object({ skill: z.string(), startDate: z.string(), endDate: z.string().nullable() })).optional(),
  supports: z.array(z.object({
    id: z.string(), revision: z.number(), source: PointSource, sourceRef: z.string().nullable(),
    sourceVersion: z.string().nullable(), sourceQuote: z.string().nullable(),
  })).optional(),
  kind: CareerPointKind,
  title: z.string(),
  org: z.string().nullable(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  text: z.string(),
  skills: z.array(z.string()),
  /** How big it was: team size, users, budget, ownership. */
  scope: z.record(z.string(), z.unknown()),
  /** Numbers that prove impact. */
  metrics: z.record(z.string(), z.unknown()),
  /** The exact words in the resume this point came from, so nothing is invented. */
  sourceQuote: z.string().nullable(),
  source: PointSource.default("resume"),
  reviewStatus: ReviewStatus.optional(),
  confidence: z.number().min(0).max(1).optional(),
  externalId: z.string().nullable().optional(),
  sourceRef: z.string().nullable().optional(),
});
/** The input type, so `source` may be left out when building one by hand (it defaults to `resume` when parsed). */
export type CareerPoint = z.input<typeof CareerPoint>;

/** A lane is one kind of job the user wants. A job fits when its title matches and (its location matches or, if `remote`, it is remote). */
export const Lane = z.object({
  id: z.string(),
  name: z.string(),
  titles: z.array(z.string()),
  locations: z.array(z.string()),
  remote: z.boolean(),
  minFit: z.number().min(0).max(1),
  enabled: z.boolean(),
});
export type Lane = z.infer<typeof Lane>;

export type SkillPeriod = { startDate: string; endDate: string | null; precision: "month"; basis: "explicit" | "confirmed" };

const dateRange = /\b(\d{4}-(?:0[1-9]|1[0-2]))\s*(?:to|through|[-–—])\s*(\d{4}-(?:0[1-9]|1[0-2])|present|ongoing)\b/i;
const calendarRange = /\b([a-z]{3})[a-z]*\s*[-–—]\s*([a-z]{3})[a-z]*\s+(\d{4})\b/i;
function month(year: string, name: string) {
  const i = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ").indexOf(name.toLowerCase());
  return i < 0 ? null : year + "-" + String(i + 1).padStart(2, "0");
}

/** A role or repository lifespan alone is not a skill interval. Null end here means explicitly ongoing. */
export function skillPeriod(p: CareerPoint, skill: string): SkillPeriod | null {
  if (p.kind === "certification") return null;
  const confirmed = p.periods?.find((x) => x.skill.toLowerCase() === skill.toLowerCase());
  if (confirmed) return { startDate: confirmed.startDate, endDate: confirmed.endDate, precision: "month", basis: "confirmed" };
  if (p.source === "github") return null;
  for (const line of p.text.split(/[\n;.!?]/)) {
    const value = line.toLowerCase();
    if (!value.includes(skill.toLowerCase()) || /\b(no|not|never|without|planned|considered|learning)\b/.test(value)) continue;
    const range = line.match(dateRange);
    const names = line.match(calendarRange);
    const startDate = range?.[1] ?? (names && month(names[3]!, names[1]!));
    const endDate = range ? (/^\d/.test(range[2]!) ? range[2]! : null) : names && month(names[3]!, names[2]!);
    if (!startDate || (!range && !endDate) || (endDate && endDate < startDate)) continue;
    return { startDate, endDate, precision: "month", basis: "explicit" };
  }
  return null;
}
