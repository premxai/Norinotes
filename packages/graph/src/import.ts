import { createHash } from "node:crypto";
import { and, careerPoints, eq, isNull, graphSources, type Db } from "@norinote/db";
import { toInsert } from "./store.js";
import type { DraftPoint } from "./heuristic.js";

export type ImportedFact = { draft: DraftPoint; ref: string; externalId?: string; confidence?: number };

type Identity = Pick<typeof careerPoints.$inferSelect, "kind" | "title" | "org" | "startDate" | "endDate" | "sourceQuote" | "text">;

export function importIdentity(source: string, ref: string, draft: Identity) {
  if (source === "github" && draft.kind === "project") {
    return "github:repo:" + ref.replace(/^https:\/\/github\.com\//i, "").toLowerCase();
  }
  const quote = draft.kind === "role" ? null : draft.sourceQuote ?? draft.text;
  return source + ":" + createHash("sha256")
    .update(JSON.stringify([ref, draft.kind, draft.title, draft.org, draft.startDate, draft.endDate, quote])).digest("hex");
}

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const fields = ["title", "org", "text", "skills", "startDate", "endDate"] as const;
type Point = typeof careerPoints.$inferSelect;

export function changes(current: Point, next: DraftPoint | Point) {
  return fields.filter((field) => !current.corrected.includes(field) && digest(current[field]) !== digest(next[field]));
}

export type Scan = { generation?: number; incomplete?: boolean; fingerprint?: string };

/** Serialize refresh, review and deletion. Missing items in a partial scan are not removals. */
export async function stageFacts(db: Db, sourceId: string, facts: ImportedFact[], now: Date, scan: Scan = {}) {
  return db.transaction(async (tx) => {
    const [src] = await tx.select().from(graphSources).where(eq(graphSources.id, sourceId)).for("update");
    if (!src || src.kind === "linkedin" || (scan.generation !== undefined && src.generation !== scan.generation)) {
      throw new Error("Source not available.");
    }
    const existing = await tx.select().from(careerPoints).where(and(eq(careerPoints.graphSourceId, src.id),
      eq(careerPoints.userId, src.userId), isNull(careerPoints.derivedFrom))).orderBy(careerPoints.id).for("update");
    const seen = new Set<string>();
    const observed = new Set<string>();
    const limit = src.kind.startsWith("linkedin") ? 40 : src.kind === "site" || src.kind === "portfolio_firecrawl" ? 8 : 200;
    let incomplete = Boolean(scan.incomplete || facts.length > limit);
    let added = 0;
    for (const fact of facts.slice(0, limit)) {
      const { ref, confidence } = fact;
      const clean = (s: string) => s.replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[email]");
      const draft = { ...fact.draft, text: clean(fact.draft.text), sourceQuote: fact.draft.sourceQuote && clean(fact.draft.sourceQuote) };
      // Never cut off a qualifier or a negation to fit a card.
      if (draft.text.length > 800 || (draft.sourceQuote?.length ?? 0) > 800) { incomplete = true; continue; }
      if (src.kind === "github") draft.startDate = draft.endDate = null;
      const identity = fact.externalId ?? importIdentity(src.kind, ref, draft);
      const key = fact.externalId ?? (draft.kind === "role" || draft.kind === "project"
        ? digest([ref, draft.kind, draft.title, draft.org, draft.startDate]) : identity);
      const version = digest([draft.title, draft.org, draft.text, draft.skills, draft.startDate, draft.endDate, draft.sourceQuote]);
      if (seen.has(key)) continue;
      seen.add(key);
      const legacy = importIdentity(src.kind, ref, draft);
      const same = existing.filter((p) => p.itemKey === key || (!p.itemKey &&
        (p.externalId === identity || p.externalId === legacy ||
          (!p.externalId && p.sourceRef === ref && importIdentity(src.kind, ref, p) === legacy))));
      // Partial scans retain absent items, but must supersede older suggestions for a term we did see.
      if (draft.kind === "role") {
        for (const p of existing) {
          if (!p.itemKey && p.reviewStatus === "pending_review" && p.kind === draft.kind &&
              p.sourceRef === ref && p.title === draft.title && p.org === draft.org && p.startDate === draft.startDate &&
              !same.includes(p)) same.push(p);
        }
      }
      // Prefer exact legacy identities. A changed archive may extend one previously approved term.
      if ((draft.kind === "role" || draft.kind === "project") && !same.some((p) => p.reviewStatus === "verified")) {
        const candidates = existing.filter((p) => !p.itemKey && p.reviewStatus === "verified" &&
          p.kind === draft.kind && p.sourceRef === ref &&
          (p.externalId === importIdentity(src.kind, ref, { ...draft, endDate: p.endDate, sourceQuote: p.sourceQuote, text: p.text }) ||
            (!p.externalId && p.title === draft.title && p.org === draft.org && p.startDate === draft.startDate)));
        if (candidates.length === 1) same.push(candidates[0]!);
      }
      for (const point of same) observed.add(point.id);
      const current = same.find((p) => p.reviewStatus === "verified");
      const pending = same.filter((p) => p.reviewStatus === "pending_review");
      const unchanged = pending.find((p) => p.sourceVersion === version);
      for (const prior of pending) {
        if (prior !== unchanged) await tx.delete(careerPoints).where(eq(careerPoints.id, prior.id));
      }
      if (unchanged) continue;
      if (current?.sourceVersion === version) {
        if (current.disputed.length) await tx.update(careerPoints).set({ disputed: [] }).where(eq(careerPoints.id, current.id));
        continue;
      }
      if (same.some((p) => p.reviewStatus === "rejected" && (p.sourceVersion === version || !p.sourceVersion))) continue;
      if (current) {
        const disputed = changes(current, draft);
        if (!disputed.length) {
          if (current.disputed.length) await tx.update(careerPoints).set({ disputed: [] })
            .where(eq(careerPoints.id, current.id));
          continue;
        }
        await tx.update(careerPoints).set({ disputed }).where(eq(careerPoints.id, current.id));
      }
      const inserted = await tx.insert(careerPoints).values({
        ...toInsert(src.userId, draft, src.kind), graphSourceId: src.id, sourceRef: ref,
        reviewStatus: "pending_review", confidence: confidence ?? 0.7, itemKey: key, sourceVersion: version,
        externalId: same.length ? key + ":" + version : identity, replaces: current?.id,
      }).onConflictDoNothing().returning({ id: careerPoints.id });
      added += inserted.length;
    }
    if (!incomplete) {
      for (const p of existing) {
        if (observed.has(p.id)) continue;
        if (p.reviewStatus === "verified" && !p.disputed.includes("removed")) {
          await tx.update(careerPoints).set({ disputed: ["removed"] }).where(eq(careerPoints.id, p.id));
        } else if (p.reviewStatus === "pending_review") {
          await tx.delete(careerPoints).where(eq(careerPoints.id, p.id));
        }
      }
    }
    const [row] = await tx.update(graphSources).set({ status: "done", error: null, factsAdded: added, lastReadAt: now,
      incomplete, fingerprint: scan.fingerprint ?? null }).where(eq(graphSources.id, src.id)).returning();
    return row!;
  });
}
