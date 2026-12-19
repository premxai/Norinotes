import { createHash } from "node:crypto";
import { and, careerPoints, eq, graphSources, type Db } from "@norinote/db";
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

/** Serialize against source deletion. Replace only unreviewed suggestions, never a user's decisions or edits. */
export async function stageFacts(db: Db, sourceId: string, facts: ImportedFact[], now: Date) {
  return db.transaction(async (tx) => {
    const [src] = await tx.select().from(graphSources).where(eq(graphSources.id, sourceId)).for("update");
    if (!src || src.kind === "linkedin") throw new Error("Source not available.");
    await tx.delete(careerPoints).where(and(eq(careerPoints.graphSourceId, src.id), eq(careerPoints.reviewStatus, "pending_review")));
    const values = facts.slice(0, 200).map(({ draft, ref, externalId, confidence }) => ({
      ...toInsert(src.userId, draft, src.kind), graphSourceId: src.id, sourceRef: ref,
      reviewStatus: "pending_review" as const, confidence: confidence ?? 0.7,
      externalId: externalId ?? importIdentity(src.kind, ref, draft),
    }));
    const added = values.length ? await tx.insert(careerPoints).values(values).onConflictDoNothing().returning({ id: careerPoints.id }) : [];
    const [row] = await tx.update(graphSources).set({ status: "done", error: null, factsAdded: added.length, lastReadAt: now })
      .where(eq(graphSources.id, src.id)).returning();
    return row!;
  });
}
