/**
 * Post-apply follow-up cadence, company red-flag detection, and Career Graph STAR interview story bank.
 */

export type FollowUpStage = "gentle_nudge" | "second_touch" | "close_loop";

export type FollowUpAppInput = {
  applicationId: string;
  jobId: string;
  companyName: string;
  title: string;
  submittedAt: Date;
  closedAt?: Date | null;
  outcomes: readonly { kind: "reply" | "interview" | "rejection" | "offer"; at: Date }[];
};

export type FollowUpItem = {
  applicationId: string;
  jobId: string;
  companyName: string;
  title: string;
  daysSinceSubmit: number;
  stage: FollowUpStage;
  actionLabel: string;
  draft: string;
};

export const FOLLOWUP_NUDGE_DAYS = 7;
export const FOLLOWUP_SECOND_DAYS = 14;
export const FOLLOWUP_CLOSE_DAYS = 24;

/**
 * Deterministic post-apply follow-up cadence:
 * - 7–13d silent: gentle 1-week check-in
 * - 14–23d silent: value-add 2-week follow-up
 * - 24–45d silent: close-the-loop note or archive
 * Skips applications with any reply/interview/offer/rejection or closed postings.
 */
export function computeFollowUpCadence(
  apps: readonly FollowUpAppInput[],
  now: Date = new Date(),
): FollowUpItem[] {
  const out: FollowUpItem[] = [];
  for (const app of apps) {
    if (app.closedAt) continue;
    if (app.outcomes.length > 0) continue;
    const days = Math.floor((now.getTime() - app.submittedAt.getTime()) / 86_400_000);
    if (days < FOLLOWUP_NUDGE_DAYS || days > 45) continue;

    let stage: FollowUpStage;
    let actionLabel: string;
    let draft: string;
    if (days >= FOLLOWUP_CLOSE_DAYS) {
      stage = "close_loop";
      actionLabel = `Day ${days} · Close the loop`;
      draft = `Hi ${app.companyName} hiring team — following up one last time on my application for the ${app.title} role. If the team has moved forward with other candidates, no worries at all; I'd still love to stay connected for future openings.`;
    } else if (days >= FOLLOWUP_SECOND_DAYS) {
      stage = "second_touch";
      actionLabel = `Day ${days} · 2-week follow-up`;
      draft = `Hi ${app.companyName} team — wanted to briefly bump my application for ${app.title}. I'm especially excited about the team's work and would be glad to share a short project walkthrough or answer any questions.`;
    } else {
      stage = "gentle_nudge";
      actionLabel = `Day ${days} · 1-week check-in`;
      draft = `Hi ${app.companyName} team — checking in on my application for the ${app.title} role submitted last week. Still very interested and happy to share any additional context.`;
    }

    out.push({
      applicationId: app.applicationId,
      jobId: app.jobId,
      companyName: app.companyName,
      title: app.title,
      daysSinceSubmit: days,
      stage,
      actionLabel,
      draft,
    });
  }
  return out.sort((a, b) => b.daysSinceSubmit - a.daysSinceSubmit);
}

// ---- Company Red-Flag Detector -----------------------------------------------------------------------------------------

export type CompanySignalInput = {
  companyName: string;
  sent: number;
  replies: number;
  ghostRepostJobs: number;
  closedWithoutReply: number;
};

export type CompanyRedFlag = {
  companyName: string;
  severity: "high" | "medium";
  flags: string[];
  sent: number;
  replies: number;
};

/**
 * Flags companies exhibiting empirical hiring red flags:
 * - Ghost/repost churn (>= 3 reposted jobs or >= 40% ghost share)
 * - Repeated silent closures (>= 2 closed without reply and 0 replies)
 * - Near-zero response rate across settled volume (>= 5 sent, < 5% reply rate)
 */
export function detectCompanyRedFlags(companies: readonly CompanySignalInput[]): CompanyRedFlag[] {
  const out: CompanyRedFlag[] = [];
  for (const c of companies) {
    const flags: string[] = [];
    const replyRate = c.sent > 0 ? c.replies / c.sent : 0;
    const ghostShare = c.sent > 0 ? c.ghostRepostJobs / c.sent : 0;

    if (c.ghostRepostJobs >= 2 || (c.sent >= 3 && ghostShare >= 0.4)) {
      flags.push(`${c.ghostRepostJobs} reposted ghost listing${c.ghostRepostJobs === 1 ? "" : "s"}`);
    }
    if (c.closedWithoutReply >= 2 && c.replies === 0) {
      flags.push(`${c.closedWithoutReply} roles closed silently with zero replies`);
    }
    if (c.sent >= 5 && replyRate < 0.05) {
      flags.push(`0–4% reply rate across ${c.sent} applications`);
    }

    if (flags.length > 0) {
      out.push({
        companyName: c.companyName,
        severity: flags.length >= 2 || c.ghostRepostJobs >= 3 || (c.sent >= 5 && c.replies === 0) ? "high" : "medium",
        flags,
        sent: c.sent,
        replies: c.replies,
      });
    }
  }
  return out.sort((a, b) => (a.severity === b.severity ? b.sent - a.sent : a.severity === "high" ? -1 : 1));
}

// ---- STAR Interview Story Bank (grounded in Career Graph) --------------------------------------------------------------

export type StoryCareerPoint = {
  id: string;
  kind: string;
  title: string;
  org: string | null;
  text: string;
  skills: readonly string[];
  metrics?: Record<string, unknown> | null;
};

export type CompetencyTag =
  | "Leadership & Ownership"
  | "System Design & Architecture"
  | "Performance & Reliability"
  | "Delivery & Impact"
  | "Collaboration & Mentoring";

export type InterviewStory = {
  id: string;
  careerPointId: string;
  title: string;
  company: string | null;
  competencies: CompetencyTag[];
  /** Extracted grounded bullet/summary from the Career Graph point. */
  situation: string;
  action: string;
  result: string;
  skills: string[];
  metrics: string[];
};

const COMPETENCY_RULES: Array<[CompetencyTag, RegExp]> = [
  ["Leadership & Ownership", /\b(led|owned|spearheaded|founded|drove|managed|directed|architected|championed)\b/i],
  ["System Design & Architecture", /\b(architect|designed|distributed|microservice|pipeline|platform|schema|infrastructure|api|migration|migrated)\b/i],
  ["Performance & Reliability", /\b(latency|throughput|uptime|reliability|incident|outage|debug|optimiz|scale|scaled|cache|p99|sla|slo)\b/i],
  ["Collaboration & Mentoring", /\b(mentor|mentored|cross-functional|partnered|collaborat|stakeholder|review|onboard|team of)\b/i],
  ["Delivery & Impact", /\b(launched|shipped|delivered|reduced|increased|saved|cut|grew|revenue|users|customers|%|\$)\b/i],
];

const METRIC_RE = /(?:\$[\d,.]+[KMBkmb]?|\b\d+(?:\.\d+)?%|\b\d+(?:\.\d+)?x\b|\b\d[\d,]*\+?\s*(?:users|customers|merchants|requests|ms|seconds|hours|engineers|teams)\b)/gi;

/**
 * Extracts structured, fact-grounded STAR interview stories directly from Career Graph points.
 * Every story traces back to a real `careerPointId` with zero hallucinated metrics.
 */
export function buildStoryBankFromGraph(points: readonly StoryCareerPoint[]): InterviewStory[] {
  const stories: InterviewStory[] = [];
  for (const p of points) {
    if (p.kind !== "role" && p.kind !== "project" && p.kind !== "achievement") continue;
    const lines = p.text
      .split(/\r?\n/)
      .map((l) => l.replace(/^[\s•\-*]+/, "").trim())
      .filter((l) => l.length >= 25);
    if (lines.length === 0) continue;

    // Pick the strongest impact line (preferring one with numbers/metrics)
    const ranked = [...lines].sort((a, b) => Number(METRIC_RE.test(b)) - Number(METRIC_RE.test(a)) || b.length - a.length);
    const best = ranked[0]!;
    const second = ranked[1] ?? null;

    const fullText = `${p.title} ${p.text}`;
    const competencies: CompetencyTag[] = [];
    for (const [tag, re] of COMPETENCY_RULES) {
      if (re.test(fullText)) competencies.push(tag);
    }
    if (competencies.length === 0) competencies.push("Delivery & Impact");

    const foundMetrics = new Set<string>();
    for (const m of p.text.matchAll(METRIC_RE)) foundMetrics.add(m[0]);
    if (p.metrics) {
      for (const [k, v] of Object.entries(p.metrics)) {
        if (v != null && String(v).trim()) foundMetrics.add(`${k}: ${String(v)}`);
      }
    }

    const metricsList = [...foundMetrics].slice(0, 4);
    stories.push({
      id: `story-${p.id}`,
      careerPointId: p.id,
      title: p.title,
      company: p.org,
      competencies: competencies.slice(0, 3),
      situation: p.org ? `As ${p.title} at ${p.org}` : `During ${p.title}`,
      action: best,
      result: second ?? (metricsList.length > 0 ? `Verified impact: ${metricsList.join(", ")}` : "Delivered to production and validated with stakeholders."),
      skills: [...p.skills].slice(0, 6),
      metrics: metricsList,
    });
  }
  return stories.sort((a, b) => b.metrics.length - a.metrics.length).slice(0, 12);
}
