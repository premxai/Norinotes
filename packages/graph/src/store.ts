/**
 * How career points are stored.
 *
 * - `career_points.source` identifies the resume, user, or named provider. Only untouched resume points are replaced;
 *   user facts are never touched. Older rows kept the marker in `scope.source`, and rows from before any marker count as
 *   resume points when they carry a source quote; both forms are still read.
 * - `metrics.items` is the list of `{ value, unit, measures }` found in the point.
 * - Dates are `YYYY` or `YYYY-MM`; a missing end date on a dated point means it is current.
 */
import { and, careerPoints, evidenceRevisions, eq, inArray, isNull, users, sql, type Db } from "@norinote/db";
import { PointSource, type CareerPoint } from "@norinote/shared";
import { inlineProjectDescription, type DraftPoint } from "./heuristic.js";
import type { Metric } from "./text.js";
import { certificationIds, licenceNumber, licenceNumbers, stateOf } from "./certifications.js";
import { findSkills } from "./skills.js";
import { refreshEdges } from "./edges.js";

export type { PointSource };
type Row = typeof careerPoints.$inferSelect;

export function pointSource(p: { source?: string | null; scope: Record<string, unknown>; sourceQuote: string | null }): PointSource {
  // A user marker in either place wins, so a user fact is never mistaken for a resume point.
  if (p.source === "user" || p.scope.source === "user") return "user";
  const source = PointSource.safeParse(p.source);
  if (source.success) return source.data;
  if (p.scope.source === "resume") return "resume";
  return p.sourceQuote ? "resume" : "user";
}

export function metricsOf(p: { metrics: Record<string, unknown> }): Metric[] {
  const items = p.metrics.items;
  return Array.isArray(items) ? (items as Metric[]).filter((m) => m && typeof m.value === "number") : [];
}

export function toCareerPoint(r: Row): CareerPoint {
  return {
    id: r.id, revision: r.revision, claimId: r.claimId, periods: r.periods, kind: r.kind, title: r.title, org: r.org, startDate: r.startDate, endDate: r.endDate,
    text: r.text, skills: r.skills, scope: r.scope, metrics: r.metrics, sourceQuote: r.sourceQuote, source: r.source,
    sourceRef: r.sourceRef, reviewStatus: r.reviewStatus, confidence: r.confidence, externalId: r.externalId,
  };
}

export function toInsert(userId: string, d: DraftPoint, source: PointSource): typeof careerPoints.$inferInsert {
  return {
    userId, kind: d.kind, title: d.title, org: d.org, startDate: d.startDate, endDate: d.endDate, text: d.text,
    skills: d.skills, scope: d.scope, metrics: { items: d.metrics }, sourceQuote: d.sourceQuote, source,
  };
}

/**
 * SQL for "this row came from the resume", matching `pointSource`: the column says resume and no legacy `scope.source`
 * marker says user (so a user fact written the old way is never deleted by a resume upload).
 */
export const isResumeSourced = sql`(${careerPoints.source} = 'resume' and coalesce(${careerPoints.scope}->>'source', 'resume') <> 'user')`;

export const MAX_POINTS = 80;

const normalized = (s: string | null) => s?.toLowerCase().replace(/^[•*-]\s*/, "").replace(/\s+/g, " ").trim();

function compatibleDates(a: string | null, b: string | null) {
  return !a || !b || a === b || a.startsWith(b + "-") || b.startsWith(a + "-");
}

function refinedDate(saved: string | null, detailed: string | null) {
  return !detailed || !compatibleDates(saved, detailed) || saved?.startsWith(detailed + "-") ? saved : detailed;
}

function sameEvidence(p: Row, d: DraftPoint) {
  if (p.kind !== d.kind) return false;
  const sameTitle = normalized(p.title) === normalized(d.title);
  const sameOwner = normalized(p.org) === normalized(d.org) && p.startDate === d.startDate;
  const sameQuote = !!p.sourceQuote && normalized(p.sourceQuote) === normalized(d.sourceQuote);
  if (p.kind === "skill") {
    const skills = new Set(p.skills.map(normalized));
    const detailed = new Set(d.skills.map(normalized));
    const sameSkills = skills.size > 0 && skills.size === detailed.size && [...skills].every((s) => detailed.has(s));
    const generic = [p.title, d.title].some((s) => normalized(s) === "skills");
    return sameQuote || (sameSkills && (sameTitle || generic)) || (sameTitle && normalized(p.text) === normalized(d.text));
  }
  if (p.kind === "achievement") {
    if (p.org && d.org && normalized(p.org) !== normalized(d.org)) return false;
    if (!sameQuote && (normalized(p.org) !== normalized(d.org) || normalized(p.text) !== normalized(d.text))) return false;
    return compatibleDates(p.startDate, d.startDate) && compatibleDates(p.endDate, d.endDate);
  }
  if (p.kind === "certification") {
    const state = (c: DraftPoint | Row) => stateOf(c.title) ?? stateOf(c.sourceQuote ?? "");
    if (state(p) !== state(d)) return false;
    const number = (c: DraftPoint | Row) => licenceNumber(c.text) ?? licenceNumber(c.sourceQuote ?? "") ?? licenceNumber(c.title);
    if (number(p) !== number(d)) return false;
    if (p.org && d.org && normalized(p.org) !== normalized(d.org)) return false;
    if (!compatibleDates(p.startDate, d.startDate)) return false;
    const ids = certificationIds(p.title);
    return sameTitle || (ids.length === 1 && certificationIds(d.title).includes(ids[0]!));
  }
  // The parser joins a two-line header; a model may quote one of its lines, or the header with its bullets.
  const saved = normalized(p.sourceQuote), detailed = normalized(d.sourceQuote);
  const sharedHeader = !!saved && !!detailed && (saved.includes(detailed) || detailed.includes(saved));
  return sameQuote || (sameTitle && (sameOwner || (sharedHeader && compatibleDates(p.startDate, d.startDate))));
}

// Confirm model skills against this point's quote and its own local bullets, never another role or skills list.
function groundedSkills(d: DraftPoint, localText = "") {
  if (d.kind === "certification" || d.kind === "skill") return d.skills;
  const context = [d.sourceQuote, localText].join("\n").replace(/\bR\s*&\s*D\b/gi, "");
  const stated = new Set(findSkills(context, { list: true }));
  return d.skills.filter((skill) => stated.has(skill));
}

function mergeResumeDrafts(saved: Row[], detailed: DraftPoint[]) {
  const targets = new Map<DraftPoint, Row>();
  const extra = detailed.filter((d) => {
    if (d.kind === "certification" && d.sourceQuote && !licenceNumber(d.text) && !licenceNumber(d.title)) {
      // A whole-line read cannot safely replace one of several numbered entries.
      const numbers = licenceNumbers(d.sourceQuote);
      if (numbers.size > 1) {
        const ids = certificationIds(d.title);
        return !saved.some((p) => p.kind === "certification" && normalized(p.sourceQuote) === normalized(d.sourceQuote)
          && numbers.has(licenceNumber(p.text) ?? "") && (normalized(p.title) === normalized(d.title)
            || certificationIds(p.title).some((id) => ids.includes(id))));
      }
    }
    if (d.kind !== "achievement" && d.kind !== "skill") return true;
    const matches = saved.filter((p) => sameEvidence(p, d));
    if (!matches.length) return true;
    let candidates = matches;
    const fields = d.kind === "skill" ? ["sourceQuote", "title"] as const : ["org", "startDate", "endDate"] as const;
    for (const field of fields) {
      if (!d[field]) continue;
      const exact = candidates.filter((p) => normalized(p[field]) === normalized(d[field]));
      if (exact.length) candidates = exact;
    }
    // Keep ambiguous originals rather than adding an unassignable copy.
    if (candidates.length !== 1) return false;
    targets.set(d, candidates[0]!);
    return true;
  });
  const replaced: string[] = [];
  const merged = saved.flatMap((p) => {
    const index = extra.findIndex((d) => targets.has(d) ? targets.get(d) === p : sameEvidence(p, d));
    if (index < 0) return [];
    replaced.push(p.id);
    const d = extra.splice(index, 1)[0]!;
    const work = p.kind === "role" || p.kind === "project";
    const quotedEmployer = d.org && normalized(p.sourceQuote)?.includes(normalized(d.org)!);
    return { ...d, org: work && quotedEmployer ? d.org : p.org ?? d.org, sourceQuote: p.sourceQuote ?? d.sourceQuote,
      text: work && p.text && (p.text !== p.sourceQuote || inlineProjectDescription(p)) ? p.text : d.text,
      startDate: refinedDate(p.startDate, d.startDate), endDate: refinedDate(p.endDate, d.endDate),
      skills: [...new Set([...p.skills, ...groundedSkills(d, p.text)])] };
  });
  const added = extra.slice(0, Math.max(0, MAX_POINTS - saved.length)).map((d) => ({ ...d, skills: groundedSkills(d) }));
  return { replaced, drafts: [...merged, ...added] };
}

// Match a fresh extraction against the first revision too: the owner may have corrected
// the very employer, dates or title we use to identify a claim.
async function originalClaims(tx: Db, userId: string, kept: Row[]) {
  if (!kept.length) return [];
  const field = (key: string) => sql<string | null>`${evidenceRevisions.snapshot} ->> ${key}::text`;
  const originals = await tx.select({
    id: evidenceRevisions.pointId, title: field("title"), org: field("org"), text: field("text"),
    startDate: field("start_date"), endDate: field("end_date"),
  }).from(evidenceRevisions).where(and(eq(evidenceRevisions.userId, userId),
    eq(evidenceRevisions.revision, 1), inArray(evidenceRevisions.pointId, kept.map((p) => p.id))));
  const byId = new Map(kept.map((p) => [p.id, p]));
  return originals.flatMap((row) => row.title && row.text !== null
    ? [{ ...byId.get(row.id)!, ...row, title: row.title, text: row.text }] : []);
}

/** Preserve corrected rows in place, including their revision history, provenance and skill edges. */
export async function replaceResumePoints(db: Db, userId: string, drafts: DraftPoint[], options: { refine?: boolean; sourceRef?: string | null } = {}): Promise<CareerPoint[]> {
  return db.transaction(async (tx) => {
    const sourced = and(eq(careerPoints.userId, userId), isResumeSourced);
    const prior = await tx.select().from(careerPoints).where(and(sourced, isNull(careerPoints.derivedFrom)))
      .orderBy(careerPoints.id).for("update");
    // Removing a skill through its graph node also increments revision, without setting corrected.
    const kept = prior.filter((p) => p.revision > 1 || p.corrected.length);
    const saved = prior.filter((p) => p.revision === 1 && !p.corrected.length);
    const originals = await originalClaims(tx, userId, kept);
    const matched = new Set<string>();
    drafts = drafts.filter((d) => {
      const existing = originals.find((p) => sameEvidence(p, d)) ?? kept.find((p) => sameEvidence(p, d));
      if (!existing) return true;
      matched.add(existing.id);
      return false;
    });
    const retained = kept.filter((p) => matched.has(p.id)).map(toCareerPoint);
    // Refinement adds detail to the upload its facts came from.
    const sourceRef = options.refine ? saved[0]?.sourceRef ?? null : options.sourceRef ?? null;
    if (options.refine) {
      // A detailed read may omit entire sections. Keep the original evidence for unmatched lines.
      const merged = mergeResumeDrafts(saved, drafts);
      drafts = merged.drafts;
      if (merged.replaced.length) await tx.delete(careerPoints).where(and(sourced, inArray(careerPoints.id, merged.replaced)));
    } else if (saved.length) {
      await tx.delete(careerPoints).where(and(sourced, inArray(careerPoints.id, saved.map((p) => p.id))));
    }
    await tx.update(users).set({ resumeCorrected: false }).where(eq(users.id, userId));
    if (!drafts.length) return retained;
    const rows = await tx.insert(careerPoints).values(drafts.map((d) => ({ ...toInsert(userId, d, "resume"), sourceRef }))).returning();
    await refreshEdges(tx, rows);
    return [...retained, ...rows.map(toCareerPoint)];
  });
}

export async function insertUserPoints(db: Db, userId: string, drafts: DraftPoint[]): Promise<CareerPoint[]> {
  if (!drafts.length) return [];
  return db.transaction(async (tx) => {
    const rows = await tx.insert(careerPoints).values(drafts.map((d) => toInsert(userId, d, "user"))).returning();
    await refreshEdges(tx, rows);
    return rows.map(toCareerPoint);
  });
}
