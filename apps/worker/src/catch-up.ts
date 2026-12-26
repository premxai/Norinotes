/**
 * AI catch-up: what was done without the AI service is done again once it works. Jobs read with the heuristic spec get
 * the model's reading (and a new embedding; the match batch then scores them again), resumes read with the basic parser
 * get the detailed reading, inbox mail the fallback sorted as `other` is read again, and failed site or GitHub reads
 * are tried again a day later. Each part is bounded per run; nothing runs while the service is in a cooldown or off.
 * The first run per database in a process also repairs what the old no-key fake wrote (see repair-ai-stub.ts) first.
 */
import { AiUnavailableError, BudgetExceededError, aiAvailability } from "@norinote/ai";
import { BATCH_CANCELLED } from "@norinote/apply";
import { and, inArray, applications, evidenceRebuilds, careerPointEmbeddings, careerPoints, verifiedFact, eq, graphSources, gt, isNotNull, isNull, lt, ne, profiles, sql, users, type Db } from "@norinote/db";
import { RESUME_READ_BASIC, readResume, replaceResumePoints, embedCareerPoints } from "@norinote/graph";
import { reclassifyFallbackMessages, smallModel } from "@norinote/inbox";
import { heuristicOnlyJobs } from "@norinote/match";
import { JOBS, type QueueAdapter } from "@norinote/queue";
import { repairAiStubRows } from "./repair-ai-stub.js";

export type CatchUpDeps = {
  db: Db;
  queue: QueueAdapter;
  now: () => Date;
  engineAts: readonly string[];
  /** Queues understand.job for these jobs (deduplicated); returns how many were queued. */
  enqueueUnderstand: (jobIds: readonly string[]) => Promise<number>;
};

/** Resumes read again per run (one model call each, charged to the person). */
const RESUMES_PER_RUN = 5;
/** Users with unembedded career points caught up per run. */
const EMBED_USERS_PER_RUN = 10;
/** Grace period before catch-up embeds a point, so it does not race an in-flight resume upload or fact save. */
const EMBED_GRACE_MS = 5 * 60_000;
/** Failed graph sources queued again per run. */
const SOURCES_PER_RUN = 20;
const DAY_MS = 86_400_000;
/** Databases whose fake-model rows this process has already repaired. */
const repaired = new WeakSet<Db>();
/** A failed source is tried again once a day while it is younger than this: at most three automatic tries. */
const SOURCE_RETRY_DAYS = 4;

export async function catchUp(deps: CatchUpDeps): Promise<Record<string, string | number | boolean>> {
  // Retry committed graph changes even if the original enqueue failed or AI is offline.
  const pending = await deps.db.select().from(evidenceRebuilds)
    .where(lt(evidenceRebuilds.requestedAt, new Date(deps.now().getTime() - EMBED_GRACE_MS)))
    .orderBy(evidenceRebuilds.requestedAt).limit(50);
  for (const { userId, version } of pending) {
    await deps.queue.enqueue(JOBS.matchUser, { userId, reason: "graph" });
    await deps.db.delete(evidenceRebuilds).where(and(eq(evidenceRebuilds.userId, userId), eq(evidenceRebuilds.version, version)));
  }
  if (!aiAvailability().available) return { skipped: "ai unavailable" };
  const { db, queue } = deps;
  const now = deps.now();

  let stub: Record<string, number> = {};
  if (!repaired.has(db)) {
    const r = await repairAiStubRows(db, now);
    repaired.add(db);
    stub = Object.fromEntries(Object.entries(r).filter(([, n]) => n > 0).map(([k, n]) => [`stub${k[0]!.toUpperCase()}${k.slice(1)}`, n]));
  }

  const heuristic = await heuristicOnlyJobs(db, { now, engineAts: deps.engineAts });
  const jobsQueued = await deps.enqueueUnderstand(heuristic);
  const resumes = await rereadBasicResumes(deps);
  const embedded = await embedMissingPoints(deps);
  const inbox = await reclassifyFallbackMessages(db, { model: smallModel, now });

  const sources = await db.select({ id: graphSources.id }).from(graphSources).where(and(
    eq(graphSources.status, "failed"), ne(graphSources.kind, "linkedin"),
    lt(graphSources.lastReadAt, new Date(now.getTime() - DAY_MS)), gt(graphSources.createdAt, new Date(now.getTime() - SOURCE_RETRY_DAYS * DAY_MS)),
  )).limit(SOURCES_PER_RUN);
  let sourcesQueued = 0;
  for (const s of sources) {
    if (await queue.enqueue(JOBS.graphReadSource, { sourceId: s.id }, { dedupeKey: s.id, dedupeSeconds: 3600 })) sourcesQueued++;
  }

  return { ...stub, heuristicJobs: heuristic.length, jobsQueued, resumes, pointsEmbedded: embedded.points, embedUsers: embedded.users, inboxReread: inbox.reread, inboxOutcomes: inbox.outcomes, sourcesQueued };
}

// Atomically move the existing retry marker forward while a read runs. A crashed worker leaves it retryable.
const retryAt = sql`${profiles.preferences} ->> ${RESUME_READ_BASIC}::text`;
// Mirror the evidence trigger (0032, 0038). Defer without charging for a read while an application depends on this graph.
const cancelled = sql<boolean>`${applications.status} = 'failed' AND ${applications.error} IS NOT DISTINCT FROM ${BATCH_CANCELLED}`;
const protectedApplication = sql`${applications.submittedAt} IS NULL AND ${applications.status} <> 'submitted' AND NOT (${cancelled})
  AND ${applications.receipt}->>'submitClicked' IS DISTINCT FROM 'true' AND ${applications.receipt}->>'chromeClickedAt' IS NULL
  AND (${applications.resumeId} IS NOT NULL OR ${applications.status} IN ('preparing', 'prepared') OR ${applications.answers} <> '{}'::jsonb)`;
const pendingResume = sql`(${retryAt} = 'true' OR CASE WHEN ${retryAt} ~ '^[0-9]{13}$'
  THEN (${retryAt})::bigint <= extract(epoch from now()) * 1000 ELSE false END)
  AND NOT EXISTS (SELECT 1 FROM ${applications} WHERE ${applications.userId} = ${profiles.userId} AND ${protectedApplication})`;

export async function refineResume(db: Db, userId: string): Promise<boolean> {
  if (!aiAvailability().available) return false;
  const deadline = String(Date.now() + 10 * 60_000);
  const [upload] = await db.update(profiles)
    .set({ preferences: sql`jsonb_set(${profiles.preferences}, ${`{${RESUME_READ_BASIC}}`}::text[], to_jsonb(${deadline}::text))` })
    .where(and(eq(profiles.userId, userId), isNotNull(profiles.resumeText), pendingResume))
    .returning({ text: profiles.resumeText });
  if (!upload?.text) return false;
  const text = upload.text;
  let built;
  try {
    built = await readResume(db, userId, text, { refine: true });
  } catch (err) {
    if (err instanceof BudgetExceededError) return false;
    throw err;
  }
  if (built.aiUnavailable) return false;
  return db.transaction(async (tx) => {
    const current = and(eq(profiles.userId, userId), eq(profiles.resumeText, text), sql`${retryAt} = ${deadline}`);
    const [claim] = await tx.select({ id: profiles.userId }).from(profiles).where(current).for("update");
    if (!claim) return false;
    const [owner] = await tx.select({ corrected: users.resumeCorrected }).from(users).where(eq(users.id, userId)).for("update");
    // Lock queued rows too: preparation must not start between the check and the evidence trigger.
    const locked = await tx.select({ id: applications.id, cancelled }).from(applications)
      .where(and(eq(applications.userId, userId), isNull(applications.submittedAt))).orderBy(applications.id).for("update");
    // An application may have started during inference. Leave the retry marker in place.
    const [active] = await tx.select({ id: applications.id }).from(applications)
      .where(and(eq(applications.userId, userId), protectedApplication)).limit(1);
    if (active) return false;
    await tx.update(profiles).set({ preferences: sql`${profiles.preferences} - ${RESUME_READ_BASIC}::text` }).where(current);
    if (!owner || owner.corrected || !built.drafts.length) return false;
    if (built.source === "heuristic") {
      const [existing] = await tx.select({ id: careerPoints.id }).from(careerPoints)
        .where(and(eq(careerPoints.userId, userId), eq(careerPoints.source, "resume"))).limit(1);
      if (existing) return false;
    }
    await replaceResumePoints(tx, userId, built.drafts, { refine: true });
    // The evidence trigger clears stale materials but also overwrites the cancellation label.
    const ids = locked.filter((a) => a.cancelled).map((a) => a.id);
    if (ids.length) await tx.update(applications).set({ error: BATCH_CANCELLED })
      .where(and(inArray(applications.id, ids), ne(applications.error, BATCH_CANCELLED)));
    return true;
  });
}

/** Retry pending reads missed by the immediate match job. */
async function rereadBasicResumes(deps: CatchUpDeps): Promise<number> {
  const { db, queue } = deps;
  const rows = await db.select({ userId: profiles.userId }).from(profiles)
    .where(and(pendingResume, isNotNull(profiles.resumeText))).limit(RESUMES_PER_RUN);
  let done = 0;
  for (const { userId } of rows) {
    if (!aiAvailability().available) break;
    if (!await refineResume(db, userId)) continue;
    await queue.enqueue(JOBS.matchUser, { userId, reason: "profile" });
    done++;
  }
  return done;
}

/** Career points saved while the embedding service was down get embedded once AI is back, and the user's shortlist is rebuilt. */
async function embedMissingPoints(deps: CatchUpDeps): Promise<{ users: number; points: number }> {
  const { db, queue } = deps;
  const cutoff = new Date(deps.now().getTime() - EMBED_GRACE_MS);
  const rows = await db
    .selectDistinct({ userId: careerPoints.userId })
    .from(careerPoints)
    .leftJoin(careerPointEmbeddings, eq(careerPointEmbeddings.careerPointId, careerPoints.id))
    .where(and(verifiedFact, isNull(careerPointEmbeddings.careerPointId), lt(careerPoints.createdAt, cutoff)))
    .limit(EMBED_USERS_PER_RUN);
  let users = 0;
  let points = 0;
  for (const r of rows) {
    if (!aiAvailability().available) break;
    try {
      const res = await embedCareerPoints(db, r.userId);
      if (res.embedded > 0) {
        points += res.embedded;
        users++;
        await queue.enqueue(JOBS.matchUser, { userId: r.userId, reason: "profile" }, { dedupeKey: `embed-catchup:${r.userId}`, dedupeSeconds: 3600 });
      }
    } catch (err) {
      if (err instanceof BudgetExceededError) continue;
      if (err instanceof AiUnavailableError) break;
      throw err;
    }
  }
  return { users, points };
}
