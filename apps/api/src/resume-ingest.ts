import { AiUnavailableError, BudgetExceededError } from "@norinote/ai";
import { and, careerPoints, verifiedFact, eq, profiles, resumeOriginals, sql } from "@norinote/db";
import { RESUME_READ_BASIC, readResume, replaceResumePoints, getGraph, type Contact } from "@norinote/graph";
import { JOBS } from "@norinote/queue";
import { saveOriginal, removeOriginal, type Original } from "./resume-originals.js";
import { buildGraphView } from "./graph-view.js";
import { HttpError } from "./http.js";
import { enqueueSoft, type Ctx } from "./types.js";

export type IngestResult = {
  nodesCreated: number;
  edgesCreated: number;
  usedLLM: boolean;
  /** Explains when the detailed reading is still pending. */
  note: string | null;
  profilePatch: Partial<{ fullName: string; email: string; phone: string; linkedin: string; github: string; location: string; website: string }>;
  nodes: ReturnType<typeof buildGraphView>["nodes"];
};

/** Status messages for saved facts and resumes. */
export const AI_NOTES = {
  basicParsing: "Read with basic parsing; detailed reading will run when the AI service is available.",
  pending: "Saved. Nori will read the details in the background.",
  fact: "Saved as you wrote it; detailed reading will run when the AI service is available.",
} as const;

/** Contact details found in the resume that the profile does not have yet. */
function missingContact(current: Record<string, string>, found: Contact) {
  const fields = { name: found.fullName, email: found.email, phone: found.phone, linkedin: found.linkedin, github: found.github, website: found.website, city: found.city, state: found.state, country: found.country };
  return Object.fromEntries(Object.entries(fields).filter((e): e is [string, string] => !!e[1] && !current[e[0]]));
}

/**
 * Resume text to career points: saves the graph, keeps the text, fills contact details the profile lacks, and
 * queues a shortlist rebuild. Returns what the onboarding wizard shows ("found 12 things"). A failing AI service never fails
 * this: the points are read with the basic parser, saved without embeddings, and `note` says so.
 */
export async function ingestResume(ctx: Ctx, userId: string, text: string, contact: Contact, original?: Original): Promise<IngestResult> {
  const { db } = ctx;
  let built;
  try {
    built = await readResume(db, userId, text, { localFirst: true });
  } catch (err) {
    if (err instanceof BudgetExceededError) throw new HttpError(429, "Today's AI allowance is used up. Try again tomorrow.");
    // readResume already falls back; this is the last line of defence against a provider error escaping it.
    if (err instanceof AiUnavailableError) throw new HttpError(503, "The AI service is unavailable right now. Try again in a few minutes.");
    throw err;
  }
  if (built.drafts.length === 0) {
    throw new HttpError(422, "We could not find any experience in that resume. Check that it has your roles and dates, or paste the text instead.");
  }

  const saved = original ? await saveOriginal(ctx, userId, original) : null;
  const points = await db.transaction(async (tx) => {
    await tx.insert(profiles).values({ userId }).onConflictDoNothing();
    const [profile] = await tx.select().from(profiles).where(eq(profiles.userId, userId)).for("update");
    if (!profile) throw new Error("Missing profile");
    const version = profile.resumeUploadCount + 1;
    if (saved) {
      // Drizzle errors can include the bound encryption key. Never log the query.
      await tx.insert(resumeOriginals).values({ ...saved, version }).catch(() => {
        throw new HttpError(503, "Could not save the original resume. Please try again.");
      });
    }
    const stored = profile.contact as Record<string, string>;
    const fill = missingContact(stored, contact);
    const { [RESUME_READ_BASIC]: _basic, ...preferences } = profile.preferences;
    await tx.update(profiles).set({
      ...(original ? { resumeUploadCount: version } : {}),
      resumeText: text.slice(0, 200_000),
      contact: { ...stored, ...fill },
      preferences: built.pending ? { ...preferences, [RESUME_READ_BASIC]: true } : preferences,
      ...(!profile.location && contact.location ? { location: contact.location } : {}),
      updatedAt: ctx.now(),
    }).where(eq(profiles.userId, userId));
    return replaceResumePoints(tx, userId, built.drafts, { sourceRef: original ? `Resume v${version}` : null });
  }).catch(async (error: unknown) => {
    if (saved) await removeOriginal(ctx, saved).catch(() => ctx.log("[api] could not clean up failed resume upload"));
    throw error;
  });

  const graph = await getGraph(db, userId, ctx.now());
  const view = buildGraphView(graph.points, graph.skills, graph.partOf);
  const newIds = new Set(points.map((p) => p.id));
  const newSkills = new Set(points.flatMap((p) => p.skills.map((s) => s.toLowerCase())));
  const nodes = view.nodes.filter((n) => newIds.has(n.id) || (n.type === "skill" && newSkills.has(n.label.toLowerCase())));
  const patch: IngestResult["profilePatch"] = {};
  for (const [k, v] of Object.entries({
    fullName: contact.fullName, email: contact.email, phone: contact.phone, linkedin: contact.linkedin, github: contact.github, location: contact.location, website: contact.website,
  })) if (v) (patch as Record<string, string>)[k] = v;
  await enqueueSoft(ctx, JOBS.matchUser, { userId, reason: "profile", refineResume: built.pending });
  return {
    nodesCreated: nodes.length,
    edgesCreated: view.edges.filter((e) => newIds.has(e.src)).length,
    usedLLM: built.source === "model",
    note: built.aiUnavailable ? AI_NOTES.basicParsing : built.pending ? AI_NOTES.pending : null,
    profilePatch: patch,
    nodes,
  };
}

/** True when the user has at least one career point. */
export async function hasCareerPoints(ctx: Ctx, userId: string): Promise<boolean> {
  const [row] = await ctx.db.select({ n: sql<number>`count(*)::int` }).from(careerPoints).where(and(verifiedFact, eq(careerPoints.userId, userId)));
  return (row?.n ?? 0) > 0;
}
