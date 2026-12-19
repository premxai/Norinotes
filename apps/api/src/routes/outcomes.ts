import { Hono } from "hono";
import { z } from "zod";
import {
  OUTCOME_KINDS, addManualOutcome, annualizePay, buildCalibrationReport, buildPipelinePatterns, buildStoryBankFromGraph,
  computeFollowUpCadence, conversionSegments, detectCompanyRedFlags, ghostRepostCounts, listOutcomeLedger, listOutcomes,
  loadOutcomeHistory, ownedInboxMailSource, pooledConversionCounts, refreshOutcomeLearning, removeOutcome,
  removeOutcomesOfKind, resolveApplication, summarizeOutcomes, syncInboxOutcomes, syncMailSignals,
  type CompanySignalInput, type OutcomeLearning, type OutcomeRow, type PatternRow,
} from "@norinote/match";
import { careerPoints, verifiedFact, and, eq, inArray, jobs, profiles, sql, type Db } from "@norinote/db";
import { requireUser } from "../auth/session.js";
import { HttpError, intParam, iso, notFound, parseBody, uuidParam } from "../http.js";
import { PAY_SQL_PATTERN, parsePay } from "../listing-facts.js";
import type { AppEnv, Ctx } from "../types.js";
import { ownedApplication } from "./applications.js";

const DAY_MS = 86_400_000;
const Add = z.object({ kind: z.enum(OUTCOME_KINDS), at: z.iso.datetime({ offset: true }).optional() });

const toOutcome = (o: OutcomeRow) => ({ id: o.id, kind: o.kind, at: o.at.toISOString(), source: o.source, messageId: o.messageId });

/**
 * The mail pass on every read that needs it (docs/outcomes.md): the inbox's own sync of linked, trusted messages first,
 * then the owned-inbox MailSource, whose catch-up mapping runs through the same writer (`syncMailSignals`).
 */
async function syncAllMailOutcomes(db: Db, userId: string): Promise<void> {
  await syncInboxOutcomes(db, { userId });
  await syncMailSignals(db, userId, ownedInboxMailSource(db, userId));
}

/** The learned nudge in plain terms, for the summary. */
function learningView(m: OutcomeLearning) {
  return {
    active: m.active, resolved: m.resolved, positive: m.positive, needed: 10, computedAt: m.computedAt,
    nudges: m.nudges.map((n) => ({ dimension: n.dimension, value: n.value, positive: n.positive, resolved: n.resolved, delta: n.delta })),
  };
}

/**
 * Outcomes of one application, added or corrected by hand: `/api/applications/:id/outcomes`. Many replies arrive at the
 * user's own mailbox, so the owned inbox cannot see everything.
 */
export function applicationOutcomeRoutes(ctx: Ctx): Hono<AppEnv> {
  const r = new Hono<AppEnv>();
  const auth = requireUser(ctx);
  const { db } = ctx;

  async function view(app: Awaited<ReturnType<typeof ownedApplication>>) {
    const list = await listOutcomes(db, app.id);
    const submittedAt = app.submittedAt ?? (app.status === "submitted" ? app.updatedAt : null);
    const state = submittedAt ? resolveApplication({ submittedAt, outcomes: list }, ctx.now()).state : null;
    return { applicationId: app.id, submittedAt: iso(submittedAt), confirmedAt: iso(app.confirmedAt), state, outcomes: list.map(toOutcome) };
  }

  /** Learning reads outcomes: refresh it after a change (a failure must not undo the change). */
  async function relearn(userId: string): Promise<void> {
    try { await refreshOutcomeLearning(db, userId, ctx.now()); } catch (err) { ctx.log(`[api] outcome learning refresh failed: ${err instanceof Error ? err.message : String(err)}`); }
  }

  r.get("/:id/outcomes", auth, async (c) => {
    const user = c.get("user");
    const app = await ownedApplication(db, user.id, uuidParam(c));
    await syncAllMailOutcomes(db, user.id);
    return c.json(await view(await ownedApplication(db, user.id, app.id)));
  });

  r.post("/:id/outcomes", auth, async (c) => {
    const user = c.get("user");
    const app = await ownedApplication(db, user.id, uuidParam(c));
    const body = await parseBody(c, Add);
    if (app.status !== "submitted" && !app.submittedAt) throw new HttpError(409, "This application has not been submitted yet");
    const now = ctx.now();
    const at = body.at ? new Date(body.at) : now;
    if (at.getTime() > now.getTime() + DAY_MS) throw new HttpError(400, "Invalid request", "at: an outcome cannot be in the future");
    const res = await addManualOutcome(db, app.id, body.kind, at);
    if (res.created) await relearn(user.id);
    return c.json({ outcome: toOutcome(res.outcome), created: res.created, ...await view(app) }, res.created ? 201 : 200);
  });

  /** Remove one outcome (a wrong automatic one, or a mistake). Re-reading its message never brings it back. */
  r.delete("/:id/outcomes/:outcomeId", auth, async (c) => {
    const user = c.get("user");
    const app = await ownedApplication(db, user.id, uuidParam(c));
    const removed = await removeOutcome(db, app.id, uuidParam(c, "outcomeId"), ctx.now());
    if (!removed) throw notFound("Outcome not found");
    await relearn(user.id);
    return c.json({ ok: true, ...await view(app) });
  });

  /** `DELETE /:id/outcomes?kind=rejection`: remove every active outcome of that kind. */
  r.delete("/:id/outcomes", auth, async (c) => {
    const user = c.get("user");
    const app = await ownedApplication(db, user.id, uuidParam(c));
    const kind = z.enum(OUTCOME_KINDS).safeParse(c.req.query("kind"));
    if (!kind.success) throw new HttpError(400, "Invalid request", `kind: one of ${OUTCOME_KINDS.join(", ")}`);
    const removed = await removeOutcomesOfKind(db, app.id, kind.data, ctx.now());
    if (removed > 0) await relearn(user.id);
    return c.json({ ok: true, removed, ...await view(app) });
  });

  return r;
}

/** `/api/outcomes/summary`: the signed-in user's own rates, with small samples shown as counts only. */
export function outcomeRoutes(ctx: Ctx): Hono<AppEnv> {
  const r = new Hono<AppEnv>();
  const auth = requireUser(ctx);
  const { db } = ctx;

  r.get("/summary", auth, async (c) => {
    const userId = c.get("user").id;
    const now = ctx.now();
    await syncAllMailOutcomes(db, userId);
    const summary = summarizeOutcomes(await loadOutcomeHistory(db, { userId }), now);
    let learning: ReturnType<typeof learningView> | null = null;
    try { learning = learningView(await refreshOutcomeLearning(db, userId, now)); } catch { learning = null; }
    return c.json({ ...summary, learning });
  });

  /** The person-visible ledger: person actions and pipeline events (`outcome_events`) plus mail-derived outcomes, newest first. */
  r.get("/events", auth, async (c) => {
    const limit = intParam(c.req.query("limit"), 50, 1, 200);
    return c.json(await listOutcomeLedger(db, c.get("user").id, { limit }));
  });

  /** Conversion segments with a time window: `days` 7/30/90/365, or 0 for all time (default 90). Rates over settled
   * applications, with beta-binomial posteriors (the cross-user pool only ever sets a prior - see docs/outcomes.md). */
  r.get("/conversion", auth, async (c) => {
    const days = intParam(c.req.query("days"), 90, 0, 365);
    const userId = c.get("user").id;
    const now = ctx.now();
    await syncAllMailOutcomes(db, userId);
    const pooled = await pooledConversionCounts(db, { now, days });
    return c.json(await conversionSegments(db, userId, { now, days, pooled }));
  });

  /** Empirical fit-score calibration report: do higher fit scores actually predict higher reply & interview rates? */
  r.get("/calibration", auth, async (c) => {
    const userId = c.get("user").id;
    await syncAllMailOutcomes(db, userId);
    const history = await loadOutcomeHistory(db, { userId });
    return c.json(buildCalibrationReport(history));
  });

  /** Pipeline signals: ATS advance rates, rejection patterns, ghost/repost exposure, and salary gap vs target. */
  r.get("/patterns", auth, async (c) => {
    const userId = c.get("user").id;
    await syncAllMailOutcomes(db, userId);
    const history = await loadOutcomeHistory(db, { userId });
    const jobIds = [...new Set(history.map((h) => h.jobId))];

    const [profileRow] = await db
      .select({ salaryExpectation: profiles.salaryExpectation })
      .from(profiles)
      .where(eq(profiles.userId, userId))
      .limit(1);

    const rawSal = profileRow?.salaryExpectation as { amount?: unknown; currency?: unknown; period?: unknown } | undefined;
    const targetPay =
      rawSal && typeof rawSal.amount === "number"
        ? annualizePay({
            min: rawSal.amount,
            max: rawSal.amount,
            currency: typeof rawSal.currency === "string" ? rawSal.currency : "USD",
            period: rawSal.period === "hour" || rawSal.period === "month" ? rawSal.period : "year",
          })
        : null;

    const metaMap = new Map<string, { closedAt: Date | null; payText: string | null }>();
    if (jobIds.length > 0) {
      const metaRows = await db
        .select({
          id: jobs.id,
          closedAt: jobs.closedAt,
          payText: sql<string | null>`substring(${jobs.descriptionText} from ${PAY_SQL_PATTERN})`,
        })
        .from(jobs)
        .where(inArray(jobs.id, jobIds));
      for (const m of metaRows) metaMap.set(m.id, { closedAt: m.closedAt, payText: m.payText });
    }
    const ghostMap = await ghostRepostCounts(db, jobIds);

    const patternRows: PatternRow[] = history.map((h) => {
      const meta = metaMap.get(h.jobId);
      const parsed = parsePay(meta?.payText ?? null);
      const ann = parsed ? annualizePay(parsed) : null;
      return {
        system: h.system,
        roleFamily: h.roleFamily,
        seniority: h.seniority,
        fit: h.fit,
        outcomes: h.outcomes,
        ghostReposts: ghostMap.get(h.jobId) ?? 0,
        closedAt: meta?.closedAt ?? null,
        payMin: ann?.min ?? null,
        payMax: ann?.max ?? null,
      };
    });

    return c.json(buildPipelinePatterns(patternRows, targetPay?.midpoint ?? null));
  });

  /** Post-apply follow-up cadence (7d / 14d / 24d silent) + empirical company red-flag detector. */
  r.get("/followups", auth, async (c) => {
    const userId = c.get("user").id;
    const now = ctx.now();
    await syncAllMailOutcomes(db, userId);
    const history = await loadOutcomeHistory(db, { userId });
    const jobIds = [...new Set(history.map((h) => h.jobId))];

    const closedMap = new Map<string, Date | null>();
    if (jobIds.length > 0) {
      const rows = await db.select({ id: jobs.id, closedAt: jobs.closedAt }).from(jobs).where(inArray(jobs.id, jobIds));
      for (const row of rows) closedMap.set(row.id, row.closedAt);
    }
    const ghostMap = await ghostRepostCounts(db, jobIds);

    const followUps = computeFollowUpCadence(
      history.map((h) => ({
        applicationId: h.applicationId,
        jobId: h.jobId,
        companyName: h.companyName,
        title: h.title,
        submittedAt: h.submittedAt,
        closedAt: closedMap.get(h.jobId) ?? null,
        outcomes: h.outcomes,
      })),
      now,
    );

    const byCompany = new Map<string, CompanySignalInput>();
    for (const h of history) {
      const cur = byCompany.get(h.companyName) ?? {
        companyName: h.companyName,
        sent: 0,
        replies: 0,
        ghostRepostJobs: 0,
        closedWithoutReply: 0,
      };
      cur.sent++;
      const hasReply = h.outcomes.some((o) => o.kind === "reply" || o.kind === "interview" || o.kind === "offer");
      if (hasReply) cur.replies++;
      if ((ghostMap.get(h.jobId) ?? 0) >= 3) cur.ghostRepostJobs++;
      if (!hasReply && h.outcomes.length === 0 && closedMap.get(h.jobId) != null) cur.closedWithoutReply++;
      byCompany.set(h.companyName, cur);
    }

    return c.json({
      followUps,
      redFlags: detectCompanyRedFlags([...byCompany.values()]),
    });
  });

  /** Fact-grounded STAR interview story bank extracted from the signed-in user's Career Graph. */
  r.get("/stories", auth, async (c) => {
    const userId = c.get("user").id;
    const pts = await db
      .select({
        id: careerPoints.id,
        kind: careerPoints.kind,
        title: careerPoints.title,
        org: careerPoints.org,
        text: careerPoints.text,
        skills: careerPoints.skills,
        metrics: careerPoints.metrics,
      })
      .from(careerPoints)
      .where(and(verifiedFact, eq(careerPoints.userId, userId)));
    return c.json({ stories: buildStoryBankFromGraph(pts) });
  });

  return r;
}
