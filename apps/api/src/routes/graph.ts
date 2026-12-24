import { Hono } from "hono";
import { z } from "zod";
import { and, asc, evidenceRevisions, claimKey, careerPoints, verifiedFact, eq, graphSources, inArray, sql } from "@norinote/db";
import { isPrivateAddress } from "@norinote/ingest";
import { addFact, CareerPointPatchError, deleteCareerPoint, changes, getGraph, linkedinExport, patchValues, refreshEdges, stageFacts, summarizeSkills, updateCareerPoint } from "@norinote/graph";
import { BudgetExceededError } from "@norinote/ai";
import { GraphSourceKind } from "@norinote/shared";
import { JOBS } from "@norinote/queue";
import { requireUser } from "../auth/session.js";
import { buildGraphView, skillFromNodeId } from "../graph-view.js";
import { HttpError, notFound, parseBody, uuidParam } from "../http.js";
import { AI_NOTES } from "../resume-ingest.js";
import { enqueueSoft, limitUser, type AppEnv, type Ctx } from "../types.js";

const Fact = z.object({ text: z.string().trim().min(3, "Tell us a bit more").max(2000) });

const Month = z.string().trim().regex(/^\d{4}(-(0[1-9]|1[0-2]))?$/, "Use a year, or a year and month like 2024-05");
/** An edit to one card: only the fields sent change. `statement` is the card's text. */
const ExactMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const NodePatch = z.object({
  periods: z.array(z.object({ skill: z.string().max(60), startDate: ExactMonth, endDate: ExactMonth.nullable() })).max(50).optional(),
  title: z.string().trim().min(1, "A card needs a title").max(200).optional(),
  org: z.string().trim().max(200).nullable().optional(),
  statement: z.string().trim().max(2000).optional(),
  skills: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
  startDate: Month.nullable().optional(),
  endDate: Month.nullable().optional(),
}).strict().refine((p) => Object.keys(p).length > 0, "Nothing to change");

/** At most this many sources per person. */
export const MAX_GRAPH_SOURCES = 10;

const Source = z.object({
  kind: GraphSourceKind.exclude(["linkedin_export"]),
  consent: z.boolean().optional(),
  affiliation: z.string().trim().min(2).max(150).optional(),
  value: z.string().trim().min(1, "Add a username or a link").max(500),
});

/**
 * A source as stored: a GitHub username (a profile link is accepted and reduced to the name), a public http(s) page, or a
 * linkedin.com/in/ link (kept only: LinkedIn is never fetched). Throws HttpError 400/422 with what to fix.
 */
export function normalizeSource(kind: z.infer<typeof Source>["kind"], raw: string, affiliation?: string): string {
  const value = raw.trim();
  if (kind === "orcid") {
    const id = value.replace(/^https?:\/\/orcid\.org\//i, "");
    if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(id)) throw new HttpError(400, "Enter your ORCID iD");
    return id;
  }
  if (kind === "web_exa") {
    if (!affiliation || value.length < 3 || /["\r\n]/.test(value + affiliation)) throw new HttpError(400, "Provide your name and company or domain");
    return `"${value}" "${affiliation}"`;
  }
  if (kind === "github") {
    const name = value.replace(/^@/, "").replace(/^https?:\/\/(www\.)?github\.com\//i, "").replace(/\/.*$/, "");
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(name)) throw new HttpError(400, "That is not a GitHub username");
    return name;
  }
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`); } catch { throw new HttpError(400, "That is not a valid link"); }
  if (kind === "linkedin" || kind === "linkedin_api") {
    if (!/(^|\.)linkedin\.com$/i.test(u.hostname) || !/^\/in\/[^/]+/i.test(u.pathname)) throw new HttpError(400, "Paste your LinkedIn profile link (linkedin.com/in/...)");
    return `https://www.linkedin.com${u.pathname.replace(/\/+$/, "")}`;
  }
  if (/(^|\.)(linkedin\.com|github\.com)$/i.test(u.hostname)) throw new HttpError(400, "Add that as a LinkedIn or GitHub source instead");
  // The link's shape only; every address is checked again when the page is read (safeFetch in the worker).
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (u.username || u.password || !/^https?:$/.test(u.protocol) || !host.includes(".") || /(^localhost$|\.(localhost|local|internal|lan|home|corp)$)/.test(host) || isPrivateAddress(host)) {
    throw new HttpError(422, "That address is not a public website");
  }
  u.hash = "";
  return u.toString();
}

const Review = z.object({
  decisions: z.array(z.discriminatedUnion("action", [
    z.object({ id: z.uuid(), action: z.literal("approve") }).strict(),
    z.object({ id: z.uuid(), action: z.literal("reject") }).strict(),
    z.object({ id: z.uuid(), action: z.literal("edit"), patch: NodePatch }).strict(),
  ])).min(1).max(100),
});

const sourceView = (s: typeof graphSources.$inferSelect) => ({
  id: s.id, kind: s.kind, value: s.value, status: s.status, error: s.error, factsAdded: s.factsAdded, incomplete: s.incomplete,
  lastReadAt: s.lastReadAt ? s.lastReadAt.toISOString() : null, createdAt: s.createdAt.toISOString(),
});

export function graphRoutes(ctx: Ctx): Hono<AppEnv> {
  const r = new Hono<AppEnv>();
  const auth = requireUser(ctx);
  const { db } = ctx;

  r.get("/", auth, async (c) => {
    const g = await getGraph(db, c.get("user").id, ctx.now());
    return c.json(buildGraphView(g.points, g.skills, g.partOf));
  });

  const pending = (userId: string) => and(eq(careerPoints.userId, userId), eq(careerPoints.reviewStatus, "pending_review"));
  r.get("/nodes/:id/history", auth, async (c) => {
    const revisions = await db.select().from(evidenceRevisions).where(and(
      eq(evidenceRevisions.userId, c.get("user").id), eq(evidenceRevisions.pointId, uuidParam(c)),
    )).orderBy(asc(evidenceRevisions.revision));
    return c.json({ revisions: revisions.map(({ revision, actor, decision, recordedAt, snapshot }) =>
      ({ revision, actor, decision, recordedAt, text: snapshot.text })) });
  });

  r.get("/review", auth, async (c) => {
    const points = await db.select().from(careerPoints).where(pending(c.get("user").id)).orderBy(asc(careerPoints.createdAt));
    return c.json({ points });
  });

  r.post("/review", auth, async (c) => {
    const userId = c.get("user").id;
    limitUser(ctx, "graph-review", userId, 120, 3_600_000, "Too many reviews. Try again later.");
    const { decisions } = await parseBody(c, Review);
    const verified = await db.transaction(async (tx) => {
      const rows = await tx.select().from(careerPoints)
        .where(and(pending(userId), inArray(careerPoints.id, decisions.map((d) => d.id))))
        .orderBy(asc(careerPoints.id)).for("update");
      if (rows.length !== decisions.length) throw new HttpError(409, "Refresh the pending facts and try again");
      const approved = [];
      for (const decision of decisions) {
        const point = rows.find((row) => row.id === decision.id)!;
        if (decision.action === "reject") {
          await tx.update(careerPoints).set({ reviewStatus: "rejected", sourceRef: null, text: "", title: "Rejected",
            sourceQuote: null, skills: [], scope: {}, metrics: {}, org: null, startDate: null, endDate: null,
          }).where(eq(careerPoints.id, point.id));
          continue;
        }
        const [target] = point.replaces ? await tx.select().from(careerPoints).where(and(verifiedFact,
          eq(careerPoints.userId, userId), eq(careerPoints.graphSourceId, point.graphSourceId!),
          eq(careerPoints.id, point.replaces))).for("update") : [point];
        if (!target) throw new HttpError(409, "The original fact has changed");
        const { statement, ...rest } = decision.action === "edit" ? decision.patch : {};
        const edit = { ...rest, ...(statement !== undefined ? { text: statement } : {}) };
        const delta = point.replaces ? Object.fromEntries(changes(target, point).map((k) => [k, point[k]])) : {};
        let patch;
        try {
          patch = patchValues(target, { ...delta, ...edit });
        } catch (err) {
          if (err instanceof CareerPointPatchError) throw new HttpError(400, err.message);
          throw err;
        }
        const next = { ...target, ...patch };
        const supports = await tx.select().from(careerPoints).where(and(verifiedFact, eq(careerPoints.userId, userId),
          eq(careerPoints.kind, point.kind), eq(careerPoints.title, next.title)));
        const equivalent = supports.find((p) => p.id !== target.id && !p.disputed.length && claimKey(p) === claimKey(next));
        if (point.replaces) await tx.delete(careerPoints).where(eq(careerPoints.id, point.id));
        const [saved] = await tx.update(careerPoints).set({
          ...patch, disputed: [], corrected: [...new Set([...target.corrected, ...Object.keys(edit)])],
          claimId: equivalent?.claimId ?? equivalent?.id ?? target.claimId, sourceQuote: point.sourceQuote,
          itemKey: point.itemKey, sourceVersion: point.sourceVersion, reviewStatus: "verified",
        }).where(and(eq(careerPoints.userId, userId), eq(careerPoints.id, target.id))).returning();
        if (saved?.reviewStatus !== "verified") continue;
        approved.push(saved);
      }
      await refreshEdges(tx, approved, ctx.now());
      return approved.length;
    });
    if (verified) await enqueueSoft(ctx, JOBS.matchUser, { userId, reason: "graph" });
    return c.json({ verified, rejected: decisions.length - verified });
  });

  r.post("/linkedin-export", auth, async (c) => {
    const userId = c.get("user").id;
    limitUser(ctx, "graph-export", userId, 10, 3_600_000, "Too many uploads. Try again later.");
    const form = await c.req.parseBody().catch(() => null);
    const file = form?.file;
    if (!file || typeof file === "string") throw new HttpError(400, "Upload a LinkedIn PDF or ZIP in the file field");
    if (file.size > ctx.config.maxResumeBytes) throw new HttpError(413, "Export too large");
    const facts = await linkedinExport(new Uint8Array(await file.arrayBuffer())).catch(() => null);
    if (!facts?.length) throw new HttpError(422, "No readable LinkedIn career data in this PDF or ZIP");
    const source = await db.transaction(async (tx) => {
      const sources = await tx.select().from(graphSources).where(eq(graphSources.userId, userId));
      let row = sources.find((s) => s.kind === "linkedin_export");
      if (!row) {
        if (sources.length >= MAX_GRAPH_SOURCES) throw new HttpError(409, "Remove a source to add another");
        [row] = await tx.insert(graphSources).values({ userId, kind: "linkedin_export", value: "LinkedIn export" }).returning();
      }
      return stageFacts(tx, row!.id, facts, ctx.now());
    });
    return c.json({ source: sourceView(source) });
  });

  r.post("/facts", auth, async (c) => {
    const user = c.get("user");
    const factCap = user.emailVerifiedAt ? 60 : 10;
    limitUser(ctx, "fact", user.id, factCap, 3_600_000, user.emailVerifiedAt ? "Too many facts added. Try again later." : "Confirm your email to add more facts to your Career Graph.");
    const body = await parseBody(c, Fact);
    let added;
    try {
      added = await addFact(db, user.id, body.text);
    } catch (err) {
      if (err instanceof BudgetExceededError) throw new HttpError(429, "Today's AI allowance is used up. Try again tomorrow.");
      throw err;
    }
    await enqueueSoft(ctx, JOBS.matchUser, { userId: user.id, reason: "graph" });
    const { points } = added;
    const skills = new Set(points.flatMap((p) => p.skills.map((s) => s.toLowerCase())));
    return c.json({
      nodesCreated: points.filter((p) => p.kind !== "skill").length + skills.size,
      note: added.aiUnavailable ? AI_NOTES.fact : null,
    });
  });

  /** Edit a card in place (not a skill: skills change through the cards that name them). Re-runs matching. */
  r.patch("/nodes/:id", auth, async (c) => {
    const user = c.get("user");
    const id = c.req.param("id");
    if (skillFromNodeId(id)) throw new HttpError(422, "A skill changes through the cards that name it");
    limitUser(ctx, "graph-edit", user.id, 120, 3_600_000, "Too many edits. Try again later.");
    const { statement, ...rest } = await parseBody(c, NodePatch);
    let point;
    try {
      point = await updateCareerPoint(db, user.id, id, { ...rest, ...(statement !== undefined ? { text: statement } : {}) });
    } catch (err) {
      if (err instanceof CareerPointPatchError) throw new HttpError(400, err.message);
      throw err;
    }
    if (!point) throw notFound("That fact was not found");
    await enqueueSoft(ctx, JOBS.matchUser, { userId: user.id, reason: "graph" });
    const node = buildGraphView([point], summarizeSkills([point], ctx.now())).nodes.find((n) => n.id === point.id) ?? null;
    return c.json({ node });
  });

  r.delete("/nodes/:id", auth, async (c) => {
    const user = c.get("user");
    const id = c.req.param("id");
    const skill = skillFromNodeId(id);
    let removed: boolean;
    if (skill) {
      // A skill node is not stored on its own: retracting it takes the skill off every point that names it.
      const touched = await db.transaction(async (tx) => {
        const rows = await tx.update(careerPoints)
          .set({ skills: sql`array(select s from unnest(${careerPoints.skills}) as s where lower(s) <> ${skill})` })
          .where(and(verifiedFact, eq(careerPoints.userId, user.id), sql`exists (select 1 from unnest(${careerPoints.skills}) as s where lower(s) = ${skill})`))
          .returning();
        await refreshEdges(tx, rows, ctx.now());
        return rows;
      });
      removed = touched.length > 0;
    } else removed = await deleteCareerPoint(db, user.id, id);
    if (!removed) throw notFound("That fact was not found");
    await enqueueSoft(ctx, JOBS.matchUser, { userId: user.id, reason: "graph" });
    return c.json({ ok: true });
  });

  // ---- sources the person names: their GitHub, their own site, their LinkedIn link (kept, never read) ----------------

  const listSources = (userId: string) => db.select().from(graphSources).where(eq(graphSources.userId, userId)).orderBy(asc(graphSources.createdAt));

  r.get("/sources", auth, async (c) => c.json({ sources: (await listSources(c.get("user").id)).map(sourceView) }));

  r.post("/sources", auth, async (c) => {
    const user = c.get("user");
    limitUser(ctx, "graph-source", user.id, 30, 3_600_000, "Too many sources added. Try again later.");
    const body = await parseBody(c, Source);
    if (["linkedin_api", "portfolio_firecrawl", "web_exa"].includes(body.kind) && !body.consent) {
      throw new HttpError(400, "Consent is required for this provider");
    }
    const value = normalizeSource(body.kind, body.value, body.affiliation);
    const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(graphSources).where(eq(graphSources.userId, user.id));
    const [existing] = await db.select().from(graphSources).where(and(eq(graphSources.userId, user.id), eq(graphSources.kind, body.kind), eq(graphSources.value, value))).limit(1);
    if (existing) return c.json({ source: sourceView(existing) });
    if ((n?.n ?? 0) >= MAX_GRAPH_SOURCES) throw new HttpError(409, `Up to ${MAX_GRAPH_SOURCES} sources`, "Remove one to add another.");
    const [row] = await db.insert(graphSources).values({ userId: user.id, kind: body.kind, value, status: body.kind === "linkedin" ? "done" : "pending", createdAt: ctx.now() }).returning();
    if (body.kind !== "linkedin") await enqueueSoft(ctx, JOBS.graphReadSource, { sourceId: row!.id });
    return c.json({ source: sourceView(row!) }, 201);
  });

  r.post("/sources/:id/refresh", auth, async (c) => {
    const user = c.get("user");
    limitUser(ctx, "graph-source-refresh", user.id, 20, 3_600_000, "Too many refreshes. Try again later.");
    const [row] = await db.select().from(graphSources).where(and(eq(graphSources.id, uuidParam(c)), eq(graphSources.userId, user.id))).limit(1);
    if (!row) throw notFound("Source not found");
    if (row.kind === "linkedin" || row.kind === "linkedin_export") return c.json({ source: sourceView(row) });
    const [updated] = await db.update(graphSources).set({ status: "pending", error: null, generation: sql`${graphSources.generation} + 1` }).where(eq(graphSources.id, row.id)).returning();
    await enqueueSoft(ctx, JOBS.graphReadSource, { sourceId: row.id }, { dedupeKey: `graph-source:${row.id}`, dedupeSeconds: 30 });
    return c.json({ source: sourceView(updated!) });
  });

  /** Removes the source and every fact read from it; matching runs again without them. */
  r.delete("/sources/:id", auth, async (c) => {
    const user = c.get("user");
    const id = uuidParam(c);
    const removed = await db.transaction(async (tx) => {
      const [source] = await tx.select().from(graphSources).where(and(eq(graphSources.id, id), eq(graphSources.userId, user.id))).for("update");
      if (!source) return null;
      const facts = await tx.delete(careerPoints).where(and(eq(careerPoints.userId, user.id), eq(careerPoints.graphSourceId, id), sql`${careerPoints.derivedFrom} is null`)).returning({ id: careerPoints.id });
      const gone = await tx.delete(graphSources).where(and(eq(graphSources.id, id), eq(graphSources.userId, user.id))).returning({ id: graphSources.id });
      return gone.length ? facts.length : null;
    });
    if (removed === null) throw notFound("Source not found");
    if (removed > 0) await enqueueSoft(ctx, JOBS.matchUser, { userId: user.id, reason: "graph" });
    return c.json({ ok: true, factsRemoved: removed });
  });

  return r;
}
