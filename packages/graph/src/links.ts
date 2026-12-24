/** Which job or project each result belongs to, decided from the resume's own words, organisations and dates. */
import { and, type careerPoints, eq, evidenceRevisions, inArray, sql, type Db } from "@norinote/db";
import type { DraftPoint } from "./heuristic.js";

type Row = typeof careerPoints.$inferSelect;
export type LinkFields = Pick<DraftPoint, "kind" | "title" | "org" | "startDate" | "endDate" | "text">;
/** A point as it reads now and, when its owner corrected it, as the resume first stated it. */
export type Linkable = { id: string; source?: string | null; now: LinkFields; first?: LinkFields };

const plain = (s: string | null) => s?.toLowerCase().replace(/^\s*[•*-]\s*/, "").replace(/\s+/g, " ").replace(/[\s.;]+$/, "").trim() ?? "";
const near = (a: string | null, b: string | null) => !a || !b || a === b || a.startsWith(`${b}-`) || b.startsWith(`${a}-`);
const forms = (p: Linkable) => p.first ? [p.now, p.first] : [p.now];

function sameWork(work: LinkFields, result: LinkFields) {
  return !!result.org && [work.org, work.kind === "project" ? work.title : null].some((o) => plain(o) === plain(result.org))
    && near(work.startDate, result.startDate) && near(work.endDate, result.endDate);
}

/**
 * The parent of every result it can be sure about. The result's words inside one job's text decide; otherwise its
 * organisation and dates must fit exactly one job. Two equally good parents give no link rather than a guess.
 */
export function linkResults(points: readonly Linkable[]): Map<string, string> {
  const works = points.filter((p) => p.now.kind === "role" || p.now.kind === "project")
    .map((p) => ({ p, lines: new Set(forms(p).flatMap((f) => f.text.split("\n").map(plain))) }));
  const out = new Map<string, string>();
  for (const result of points) {
    if (result.now.kind !== "achievement") continue;
    const fits = (only: LinkFields[]) => (w: (typeof works)[number]) => forms(w.p).some((f) => only.some((r) => sameWork(f, r)));
    const one = (list: typeof works) => {
      if (list.length > 1) list = list.filter((w) => w.p.source === result.source);
      return list.length === 1 ? list[0]!.p.id : null;
    };
    const quoted = works.filter((w) => forms(result).some((f) => w.lines.has(plain(f.text))));
    // An owner who moved a result to another employer meant that employer.
    const moved = result.first && plain(result.first.org) !== plain(result.now.org) ? one(works.filter(fits([result.now]))) : null;
    const parent = moved ?? (quoted.length === 1 ? quoted[0]!.p.id : one((quoted.length ? quoted : works).filter(fits(forms(result)))));
    if (parent) out.set(result.id, parent);
  }
  return out;
}

/** What each corrected point said before its first correction. */
export async function originalClaims<T extends Row>(tx: Db, userId: string, kept: T[]): Promise<T[]> {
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
