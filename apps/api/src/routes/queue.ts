import { Hono } from "hono";
import { autopilotOn, capDayStart, readNoriPaused, readNoriSettings, readSchedule } from "@norinote/apply";
import { and, applications, careerPoints, companies, desc, eq, freshJobSql, gte, inArray, isNull, jobs, or, profiles, shortlist, sql } from "@norinote/db";
import { calibrationReason, companyKey, isSkippedCompany, readCalibration, readSkipCompanies } from "@norinote/shared";
import { requireUser } from "../auth/session.js";
import { brandfetchLogo, companyLogoDomain, toMatch } from "../serialize.js";
import { JOBS } from "@norinote/queue";
import { enqueueSoft, type AppEnv, type Ctx } from "../types.js";

export function queueRoutes(ctx: Ctx): Hono<AppEnv> {
  const r = new Hono<AppEnv>();
  const { db } = ctx;
  const logo = brandfetchLogo(ctx.config.brandfetchClientId);

  r.get("/", requireUser(ctx), async (c) => {
    const userId = c.get("user").id;
    const now = ctx.now();
    // A local day can be longer than 24 hours. Use the same JS midnight as approval, even for invalid saved zones.
    const recent = new Date(now.getTime() - 48 * 3_600_000);
    const counts = db.select({
      firstRun: sql<boolean>`count(*) = 0
        and not exists (select 1 from ${shortlist} where ${shortlist.userId} = ${userId})
        and exists (select 1 from ${careerPoints} where ${careerPoints.userId} = ${userId})`.as("first_run"),
      submitted: sql<number>`count(*) filter (where ${applications.status} = 'submitted')::int`.as("submitted"),
      approvals: sql<string[] | null>`json_agg(${applications.approvedAt}) filter (where ${applications.approvedAt} >= ${recent.toISOString()}::timestamptz)`.as("approvals"),
    }).from(applications).where(eq(applications.userId, userId)).as("counts");

    const candidates = db.select({
      id: shortlist.id, jobId: shortlist.jobId, status: shortlist.status, createdAt: shortlist.createdAt,
      fit: shortlist.fit, fitMap: shortlist.fitMap, reasons: shortlist.reasons,
      lane: shortlist.lane, laneReason: shortlist.laneReason, flags: shortlist.flags,
      title: jobs.title, location: jobs.location, remote: jobs.remote, applyUrl: jobs.applyUrl,
      atsType: jobs.atsType, postedAt: jobs.postedAt, company: companies.name, domain: companyLogoDomain.as("logo"),
      applicationId: sql<string | null>`${applications.id}`.as("application_id"),
      appStatus: sql<typeof applications.$inferSelect.status | null>`${applications.status}`.as("app_status"),
      submittedAt: applications.submittedAt,
    }).from(shortlist)
      .innerJoin(jobs, eq(jobs.id, shortlist.jobId))
      .innerJoin(companies, eq(companies.id, jobs.companyId))
      .leftJoin(applications, and(eq(applications.userId, userId), eq(applications.jobId, shortlist.jobId)))
      .where(and(eq(shortlist.userId, userId), inArray(shortlist.lane, ["auto", "review"]), or(
        and(inArray(shortlist.status, ["new", "maybe"]), isNull(jobs.closedAt), eq(companies.blocked, false), freshJobSql(now)),
        and(eq(shortlist.status, "applied"), eq(shortlist.lane, "auto"), or(
          inArray(applications.status, ["queued", "preparing", "prepared", "applying", "awaiting_code"]),
          and(eq(applications.status, "submitted"), gte(applications.submittedAt, recent)),
        )),
      ))).as("candidate");

    // Anchor on the single aggregate row so even an empty shortlist returns the person's progress.
    const settings = db.select({ preferences: profiles.preferences, cap: profiles.dailyCap }).from(profiles)
      .where(eq(profiles.userId, userId)).as("settings");
    const rows = await db.select().from(counts).leftJoin(settings, sql`true`).leftJoin(candidates, sql`true`)
      .orderBy(desc(candidates.fit), desc(candidates.createdAt));
    const { counts: { submitted, approvals, firstRun }, settings: profile } = rows[0]!;
    if (firstRun) await enqueueSoft(ctx, JOBS.matchUser, { userId, reason: "manual" }, { dedupeKey: `first-shortlist:${userId}`, dedupeSeconds: 300 });
    const preferences = profile?.preferences;
    const calibration = readCalibration(preferences, submitted);
    const schedule = readSchedule(preferences);
    const paused = readNoriPaused(preferences);
    const start = capDayStart(now, schedule.timezone);
    const dailyCap = {
      used: (approvals ?? []).filter((at) => new Date(at) >= start).length,
      limit: readNoriSettings(preferences, profile?.cap).dailyLimit,
    };
    const skip = new Set(readSkipCompanies(preferences).map(companyKey));
    const entries = [];
    for (const { candidate: s } of rows) {
      if (!s || !s.id || (s.appStatus === "submitted" && (!s.submittedAt || s.submittedAt < start))) continue;
      const active = s.status === "applied";
      if (!active && isSkippedCompany(skip, s.company)) continue;
      const auto = s.lane === "auto" && s.status !== "maybe" && s.fit >= 0.8;
      const locked = auto && !active && !calibration.unlocked;
      const match = toMatch(s.jobId, s);
      entries.push({
        lane: auto && !locked ? "auto" : "review",
        id: s.id, jobId: s.jobId, status: s.status, fit: s.fit, createdAt: s.createdAt.toISOString(),
        laneReason: locked ? calibrationReason(calibration) : s.laneReason, flags: s.flags,
        reasons: match.explanation.reasons, widenedBy: match.widenedBy, locationNames: s.location ? [s.location] : [],
        matched: match.explanation.matched.map((m) => m.requirement), missing: match.explanation.missing.map((m) => m.requirement),
        application: s.applicationId ? { id: s.applicationId, status: s.appStatus } : null,
        job: { id: s.jobId, title: s.title, companyName: s.company, companyLogoUrl: logo(s.domain), location: s.location,
          remote: s.remote, applyUrl: s.applyUrl, atsType: s.atsType, postedAt: s.postedAt?.toISOString() ?? null },
      });
    }
    const laneA = entries.filter((e) => e.lane === "auto");
    const laneB = entries.filter((e) => e.lane === "review");
    return c.json({ calibration, dailyCap, autopilot: { enabled: autopilotOn(schedule), paused }, laneA, laneB });
  });
  return r;
}
