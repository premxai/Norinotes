import { describe, expect, it } from "vitest";
import { buildStoryBankFromGraph, computeFollowUpCadence, detectCompanyRedFlags } from "./followups.js";

const NOW = new Date("2026-12-13T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

describe("computeFollowUpCadence", () => {
  it("schedules 7d, 14d, and 24d follow-ups and skips replied or closed applications", () => {
    const items = computeFollowUpCadence(
      [
        { applicationId: "a1", jobId: "j1", companyName: "Acme", title: "Backend Engineer", submittedAt: daysAgo(3), outcomes: [] },
        { applicationId: "a2", jobId: "j2", companyName: "Stripe", title: "Staff Engineer", submittedAt: daysAgo(8), outcomes: [] },
        { applicationId: "a3", jobId: "j3", companyName: "Figma", title: "Platform Engineer", submittedAt: daysAgo(16), outcomes: [] },
        { applicationId: "a4", jobId: "j4", companyName: "Linear", title: "Product Engineer", submittedAt: daysAgo(26), outcomes: [] },
        { applicationId: "a5", jobId: "j5", companyName: "RepliedCo", title: "SRE", submittedAt: daysAgo(10), outcomes: [{ kind: "reply", at: daysAgo(2) }] },
        { applicationId: "a6", jobId: "j6", companyName: "ClosedCo", title: "SWE", submittedAt: daysAgo(12), closedAt: daysAgo(1), outcomes: [] },
      ],
      NOW,
    );

    expect(items.map((i) => [i.companyName, i.stage])).toEqual([
      ["Linear", "close_loop"],
      ["Figma", "second_touch"],
      ["Stripe", "gentle_nudge"],
    ]);
    expect(items[0]!.draft).toContain("Linear");
  });
});

describe("detectCompanyRedFlags", () => {
  it("flags high ghost churn, silent closures, and near-zero reply rates", () => {
    const flags = detectCompanyRedFlags([
      { companyName: "GhostCorp", sent: 6, replies: 0, ghostRepostJobs: 3, closedWithoutReply: 2 },
      { companyName: "HealthyCo", sent: 4, replies: 2, ghostRepostJobs: 0, closedWithoutReply: 0 },
    ]);
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ companyName: "GhostCorp", severity: "high" });
    expect(flags[0]!.flags.length).toBeGreaterThanOrEqual(2);
  });
});

describe("buildStoryBankFromGraph", () => {
  it("builds fact-grounded STAR stories tagged by competency from Career Graph points", () => {
    const stories = buildStoryBankFromGraph([
      {
        id: "cp1",
        kind: "role",
        title: "Senior Backend Engineer",
        org: "Fjord",
        text: "Architected a distributed ingest pipeline cutting p99 latency by 45% across 2M daily requests.\nMentored 3 engineers through production incident reviews.",
        skills: ["TypeScript", "PostgreSQL", "Kubernetes"],
      },
      {
        id: "cp2",
        kind: "education",
        title: "B.S. Computer Science",
        org: "State Univ",
        text: "Graduated with honors in distributed systems.",
        skills: [],
      },
    ]);
    expect(stories).toHaveLength(1);
    expect(stories[0]!.careerPointId).toBe("cp1");
    expect(stories[0]!.competencies).toContain("System Design & Architecture");
    expect(stories[0]!.metrics).toContain("45%");
  });
});
