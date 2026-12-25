import type {
  AgentStatus,
  ApplicationDetail,
  ApplicationRow,
  BankAnswer,
  Batch,
  Flow,
  GraphEdge,
  GraphNode,
  GraphSource,
  InboxMessage,
  InboxSettings,
  JobListItem,
  JobPick,
  JobPreview,
  Lane,
  NeedsItem,
  NoriDecision,
  NoriMessage,
  NoriSchedule,
  NoriSettings,
  OutcomeSummary,
  Profile,
  ShortlistEntry,
  TelegramState,
  User,
} from "./api";

/**
 * Local development preview mode (`?demo=1` in dev ONLY).
 * Production builds always disable this completely and talk strictly to `apps/api`.
 */
const DEMO_KEY = "norinote-local-demo";

export function isDevPreview(): boolean {
  if (process.env.NODE_ENV !== "development" || typeof window === "undefined") return false;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get("demo") === "1") {
      sessionStorage.setItem(DEMO_KEY, "1");
      return true;
    }
    if (params.get("demo") === "0") {
      sessionStorage.removeItem(DEMO_KEY);
      return false;
    }
    return sessionStorage.getItem(DEMO_KEY) === "1";
  } catch {
    return false;
  }
}

export function setDevPreview(on: boolean) {
  if (process.env.NODE_ENV !== "development" || typeof window === "undefined") return;
  try {
    if (on) sessionStorage.setItem(DEMO_KEY, "1");
    else sessionStorage.removeItem(DEMO_KEY);
  } catch {
    // ignore
  }
}

// ---- Rich realistic preview dataset ---------------------------------------------------------------------------------

const now = Date.now();
const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();
const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();

export const DEMO_USER: User = {
  id: "u-demo",
  email: "elena.vance@gmail.com",
  name: "Elena Vance",
  emailVerifiedAt: daysAgo(14),
  createdAt: daysAgo(30),
};

export const DEMO_PROFILE: Profile = {
  fullName: "Elena Vance",
  firstName: "Elena",
  lastName: "Vance",
  email: "elena.vance@gmail.com",
  phone: "(415) 555-0194",
  linkedin: "https://linkedin.com/in/elenavance",
  website: "https://elenavance.dev",
  github: "elena-vance",
  city: "San Francisco",
  state: "CA",
  country: "United States",
  pronouns: "she/her",
  workAuth: { authorizedUS: true, needsSponsorship: false, status: "citizen" },
  willingToRelocate: false,
  remotePreference: "Remote or SF Hybrid",
  heardAbout: "Company careers page",
  salaryExpectation: { amount: 215000, currency: "USD", period: "year" },
  earliestStartDate: "2 weeks notice",
  noticePeriodWeeks: 2,
  yearsExperience: 6,
  seniority: "senior",
  eeo: {},
  securityClearance: null,
  over18: true,
  attestations: {
    privacy: true,
    demographic_data: null,
    retention: true,
    accuracy: true,
    background_check: true,
    ai_policy: true,
    recording: null,
    arbitration: null,
    contact: true,
    terms: true,
  },
  preferences: {
    titles: ["Senior Product Engineer", "Staff Frontend Engineer", "Senior Full-Stack Engineer"],
    locations: ["San Francisco, CA", "Remote (US)"],
    remote: "ok",
    salaryMin: 190000,
    excludeCompanies: ["Meta", "Oracle"],
  },
  onboarding: { step: "done", completedAt: daysAgo(14), skipped: [] },
  rawResumeText:
    "ELENA VANCE\nSenior Full-Stack & Product Engineer · San Francisco, CA\n\nEXPERIENCE\nNorthstar Payments — Senior Full-Stack Engineer (Feb 2023 – Present)\n• Led real-time checkout & merchant analytics platform serving 40k req/s in TypeScript, React, Next.js, and PostgreSQL.\n• Cut p95 dashboard interaction latency 48% (240ms to 38ms) by introducing client-side incremental sync.\n• Maintained 99.98% uptime across $180M annual GMV while cutting client bundle size 34%.\n\nHarbor Systems — Frontend Engineer (Jun 2020 – Jan 2023)\n• Owned shared accessible design system (42 primitives, WCAG AA) adopted across 12 web apps.\n• Shipped Playwright visual & E2E verification harness cutting production UI regressions by 70%.\n\nEDUCATION\nUniversity of Washington — B.S. Computer Science (2016 – 2020)",
  location: "San Francisco, CA",
  autoApplyDailyCap: 20,
};

export const DEMO_AGENT_STATUS: AgentStatus = { dailyCap: 20, usedToday: 6, liveSubmit: true };

export const DEMO_JOBS: JobListItem[] = [
  {
    job: {
      id: "job-linear",
      companyName: "Linear",
      companyLogoUrl: null,
      title: "Senior Product Engineer",
      location: "San Francisco, CA",
      remote: true,
      atsType: "ashby",
      applyUrl: "https://jobs.ashbyhq.com/linear/senior-product-engineer",
      postedAt: hoursAgo(2),
      pay: { min: 195000, max: 235000, currency: "USD", period: "year" },
      employmentType: "full_time",
      workplace: "remote",
      descriptionText:
        "Join Linear's product engineering team to craft ultra-fast, keyboard-first workflows backed by our real-time sync engine. You will own features end-to-end across TypeScript, React, GraphQL, and Node.js with high visual craft and sub-50ms interaction budgets.",
    },
    match: {
      jobId: "job-linear",
      score: 0.94,
      widenedBy: null,
      computedAt: hoursAgo(1),
      explanation: {
        matched: [
          { requirement: "TypeScript & React", label: "6+ years shipping TypeScript/React apps", required: true },
          { requirement: "Client-side sync & latency", label: "Cut dashboard latency from 240ms to 38ms", required: true },
          { requirement: "Design systems craft", label: "Authored 42-primitive accessible design system", required: false },
        ],
        missing: [],
        reasons: ["Direct match on TypeScript, React & real-time sync engine", "Remote US aligns with your primary lane", "Strong design-systems craft background"],
      },
    },
    applicationStatus: null,
    saved: true,
    locations: 3,
    locationNames: ["San Francisco, CA", "New York, NY", "Remote (US)"],
  },
  {
    job: {
      id: "job-stripe",
      companyName: "Stripe",
      companyLogoUrl: null,
      title: "Staff Frontend Engineer, Checkout",
      location: "Remote (US)",
      remote: true,
      atsType: "greenhouse",
      applyUrl: "https://boards.greenhouse.io/stripe/jobs/staff-frontend",
      postedAt: hoursAgo(4),
      pay: { min: 225000, max: 270000, currency: "USD", period: "year" },
      employmentType: "full_time",
      workplace: "remote",
      descriptionText:
        "Stripe Checkout powers conversion for millions of internet businesses. As a Staff Frontend Engineer, you will lead architecture for high-throughput payment surfaces, optimize global LCP, and partner with API teams on fault-tolerant payment flows.",
    },
    match: {
      jobId: "job-stripe",
      score: 0.91,
      widenedBy: null,
      computedAt: hoursAgo(2),
      explanation: {
        matched: [
          { requirement: "Payments checkout experience", label: "Processed $180M GMV at 99.98% uptime", required: true },
          { requirement: "Web performance optimization", label: "Cut bundle size 34% and LCP by 1.1s", required: true },
        ],
        missing: [{ requirement: "Mobile WebView SDK experience", required: false }],
        reasons: ["Direct payments checkout & 99.98% uptime match", "Exact US Remote & comp alignment"],
      },
    },
    applicationStatus: null,
    saved: false,
    locations: 2,
    locationNames: ["Remote (US)", "Seattle, WA"],
  },
  {
    job: {
      id: "job-figma",
      companyName: "Figma",
      companyLogoUrl: null,
      title: "Software Engineer, Design Systems",
      location: "San Francisco, CA",
      remote: false,
      atsType: "lever",
      applyUrl: "https://jobs.lever.co/figma/design-systems",
      postedAt: hoursAgo(7),
      pay: { min: 190000, max: 230000, currency: "USD", period: "year" },
      employmentType: "full_time",
      workplace: "hybrid",
      descriptionText:
        "Build and evolve the component primitives, semantic tokens, and keyboard accessibility foundation powering Figma's core editor and Dev Mode.",
    },
    match: {
      jobId: "job-figma",
      score: 0.88,
      widenedBy: null,
      computedAt: hoursAgo(4),
      explanation: {
        matched: [
          { requirement: "Component library ownership", label: "Owned 42-primitive design system at Harbor Systems", required: true },
          { requirement: "Accessibility (WCAG AA)", label: "Zero critical a11y defects across 12 apps", required: true },
        ],
        missing: [],
        reasons: ["Owned multi-app accessible design system", "San Francisco hybrid matches lane"],
      },
    },
    applicationStatus: null,
    saved: false,
    locations: 1,
    locationNames: ["San Francisco, CA"],
  },
  {
    job: {
      id: "job-vercel",
      companyName: "Vercel",
      companyLogoUrl: null,
      title: "Senior Full-Stack Engineer, DX",
      location: "Remote (US)",
      remote: true,
      atsType: "greenhouse",
      applyUrl: "https://boards.greenhouse.io/vercel/jobs/dx-fullstack",
      postedAt: hoursAgo(11),
      pay: { min: 185000, max: 220000, currency: "USD", period: "year" },
      employmentType: "full_time",
      workplace: "remote",
      descriptionText:
        "Build the Vercel dashboard, real-time deployment log inspector, and developer workflow primitives in Next.js, React 19, and TypeScript.",
    },
    match: {
      jobId: "job-vercel",
      score: 0.86,
      widenedBy: null,
      computedAt: hoursAgo(5),
      explanation: {
        matched: [
          { requirement: "Next.js & TypeScript", label: "Production Next.js + Node.js at Northstar", required: true },
          { requirement: "Real-time log streaming", label: "Built 50k-row virtualized log viewer", required: false },
        ],
        missing: [{ requirement: "Rust / Turbopack internals", required: false }],
        reasons: ["Strong Next.js & developer telemetry UI experience", "100% Remote US"],
      },
    },
    applicationStatus: null,
    saved: true,
    locations: 1,
    locationNames: ["Remote (US)"],
  },
  {
    job: {
      id: "job-anthropic",
      companyName: "Anthropic",
      companyLogoUrl: null,
      title: "Product Engineer, Claude Web",
      location: "San Francisco, CA",
      remote: false,
      atsType: "greenhouse",
      applyUrl: "https://boards.greenhouse.io/anthropic/jobs/claude-web",
      postedAt: hoursAgo(15),
      pay: { min: 230000, max: 290000, currency: "USD", period: "year" },
      employmentType: "full_time",
      workplace: "hybrid",
      descriptionText:
        "Design and build resilient streaming chat, artifacts, and collaborative developer workflows for Claude on the web.",
    },
    match: {
      jobId: "job-anthropic",
      score: 0.85,
      widenedBy: null,
      computedAt: hoursAgo(6),
      explanation: {
        matched: [
          { requirement: "Streaming SSE UX", label: "Built incremental SSE sync store at 60fps", required: true },
          { requirement: "Product engineering", label: "Full-stack TypeScript/React ownership", required: true },
        ],
        missing: [],
        reasons: ["Streaming UX & state machine architecture match", "SF hybrid location"],
      },
    },
    applicationStatus: null,
    saved: false,
    locations: 2,
    locationNames: ["San Francisco, CA", "New York, NY"],
  },
  {
    job: {
      id: "job-datadog",
      companyName: "Datadog",
      companyLogoUrl: null,
      title: "Staff UI Engineer, Observability",
      location: "New York, NY",
      remote: false,
      atsType: "greenhouse",
      applyUrl: "https://boards.greenhouse.io/datadog/jobs/obs-ui",
      postedAt: hoursAgo(26),
      pay: { min: 210000, max: 255000, currency: "USD", period: "year" },
      employmentType: "full_time",
      workplace: "onsite",
      descriptionText:
        "Push the limits of browser performance rendering millions of time-series points, traces, and logs in real time.",
    },
    match: {
      jobId: "job-datadog",
      score: 0.79,
      widenedBy: "Location widened",
      computedAt: hoursAgo(10),
      explanation: {
        matched: [{ requirement: "High-density tables & charts", label: "50k-row virtualized log inspector at 60fps", required: true }],
        missing: [{ requirement: "On-site in NYC", required: true }],
        reasons: ["High-performance data visualization match", "Widened from SF/Remote lane"],
      },
    },
    applicationStatus: null,
    saved: false,
    locations: 2,
    locationNames: ["New York, NY", "Boston, MA"],
  },
  {
    job: {
      id: "job-ramp-fe",
      companyName: "Ramp",
      companyLogoUrl: null,
      title: "Senior Frontend Engineer, Spend Management",
      location: "Remote (US)",
      remote: true,
      atsType: "ashby",
      applyUrl: "https://jobs.ashbyhq.com/ramp/spend-fe",
      postedAt: hoursAgo(6),
      pay: { min: 190000, max: 230000, currency: "USD", period: "year" },
      employmentType: "full_time",
      workplace: "remote",
      descriptionText:
        "Own core financial workflows, instant approval tables, and real-time card controls used by 25,000+ finance teams every day.",
    },
    match: {
      jobId: "job-ramp-fe",
      score: 0.9,
      widenedBy: null,
      computedAt: hoursAgo(3),
      explanation: {
        matched: [
          { requirement: "Fintech checkout & ledger UI", label: "Built 40k req/s checkout & merchant analytics", required: true },
          { requirement: "TypeScript & React", label: "6+ years shipping production TypeScript/React", required: true },
        ],
        missing: [],
        reasons: ["Direct fintech & high-craft UI alignment", "100% Remote (US) matches primary lane"],
      },
    },
    applicationStatus: null,
    saved: false,
    locations: 2,
    locationNames: ["Remote (US)", "New York, NY"],
  },
  {
    job: {
      id: "job-raycast",
      companyName: "Raycast",
      companyLogoUrl: null,
      title: "Senior Full-Stack Engineer, Cloud & Teams",
      location: "Remote (US)",
      remote: true,
      atsType: "ashby",
      applyUrl: "https://jobs.ashbyhq.com/raycast/cloud-fullstack",
      postedAt: hoursAgo(9),
      pay: { min: 185000, max: 225000, currency: "USD", period: "year" },
      employmentType: "full_time",
      workplace: "remote",
      descriptionText:
        "Build collaborative team workspaces, sync infrastructure, and web administration surfaces for Raycast Teams.",
    },
    match: {
      jobId: "job-raycast",
      score: 0.89,
      widenedBy: null,
      computedAt: hoursAgo(4),
      explanation: {
        matched: [
          { requirement: "Client-side sync & speed", label: "Cut interaction latency from 240ms to 38ms", required: true },
          { requirement: "TypeScript & Node.js", label: "Full-stack TypeScript ownership at Northstar", required: true },
        ],
        missing: [],
        reasons: ["Strong developer-tool craft & low-latency sync match", "Remote US"],
      },
    },
    applicationStatus: null,
    saved: false,
    locations: 1,
    locationNames: ["Remote (US)"],
  },
  {
    job: {
      id: "job-supabase",
      companyName: "Supabase",
      companyLogoUrl: null,
      title: "Frontend Engineer, Studio Dashboard",
      location: "Remote (US)",
      remote: true,
      atsType: "ashby",
      applyUrl: "https://jobs.ashbyhq.com/supabase/studio-fe",
      postedAt: hoursAgo(12),
      pay: { min: 180000, max: 215000, currency: "USD", period: "year" },
      employmentType: "full_time",
      workplace: "remote",
      descriptionText:
        "Craft the Postgres table editor, SQL inspector, and real-time logs explorer inside Supabase Studio using Next.js and TypeScript.",
    },
    match: {
      jobId: "job-supabase",
      score: 0.87,
      widenedBy: null,
      computedAt: hoursAgo(5),
      explanation: {
        matched: [
          { requirement: "PostgreSQL & Next.js", label: "Production Postgres + Next.js platform experience", required: true },
          { requirement: "Virtualized data tables", label: "Built 50k-row virtualized table at 60fps", required: false },
        ],
        missing: [],
        reasons: ["Direct Postgres + Next.js + data-dense UI fit", "Fully remote US"],
      },
    },
    applicationStatus: null,
    saved: false,
    locations: 1,
    locationNames: ["Remote (US)"],
  },
  {
    job: {
      id: "job-posthog",
      companyName: "PostHog",
      companyLogoUrl: null,
      title: "Product Engineer, Analytics & Replay",
      location: "Remote (US)",
      remote: true,
      atsType: "ashby",
      applyUrl: "https://jobs.ashbyhq.com/posthog/product-eng",
      postedAt: hoursAgo(14),
      pay: { min: 185000, max: 230000, currency: "USD", period: "year" },
      employmentType: "full_time",
      workplace: "remote",
      descriptionText:
        "Ship end-to-end analytics visualizations, funnels, and session replay tools directly with customers in an autonomous engineering culture.",
    },
    match: {
      jobId: "job-posthog",
      score: 0.85,
      widenedBy: null,
      computedAt: hoursAgo(6),
      explanation: {
        matched: [
          { requirement: "Analytics dashboards", label: "Led merchant analytics & telemetry dashboards", required: true },
          { requirement: "TypeScript & React", label: "6+ years shipping React/TS products", required: true },
        ],
        missing: [],
        reasons: ["Analytics visualization & product ownership fit", "Remote US"],
      },
    },
    applicationStatus: null,
    saved: false,
    locations: 1,
    locationNames: ["Remote (US)"],
  },
  {
    job: {
      id: "job-plaid",
      companyName: "Plaid",
      companyLogoUrl: null,
      title: "Senior Software Engineer, Link Experience",
      location: "San Francisco, CA",
      remote: false,
      atsType: "lever",
      applyUrl: "https://jobs.lever.co/plaid/link-experience",
      postedAt: hoursAgo(18),
      pay: { min: 195000, max: 240000, currency: "USD", period: "year" },
      employmentType: "full_time",
      workplace: "hybrid",
      descriptionText:
        "Build and optimize Plaid Link's high-conversion bank authentication flows used across thousands of fintech applications.",
    },
    match: {
      jobId: "job-plaid",
      score: 0.84,
      widenedBy: null,
      computedAt: hoursAgo(8),
      explanation: {
        matched: [
          { requirement: "High-conversion fintech flows", label: "Processed $180M GMV checkout flows", required: true },
          { requirement: "Accessibility & performance", label: "WCAG AA + 34% bundle reduction", required: true },
        ],
        missing: [],
        reasons: ["Fintech conversion & SF hybrid match"],
      },
    },
    applicationStatus: null,
    saved: false,
    locations: 2,
    locationNames: ["San Francisco, CA", "New York, NY"],
  },
  {
    job: {
      id: "job-mercury",
      companyName: "Mercury",
      companyLogoUrl: null,
      title: "Senior Frontend Engineer, Treasury",
      location: "San Francisco, CA",
      remote: true,
      atsType: "greenhouse",
      applyUrl: "https://boards.greenhouse.io/mercury/jobs/treasury-fe",
      postedAt: hoursAgo(20),
      pay: { min: 190000, max: 225000, currency: "USD", period: "year" },
      employmentType: "full_time",
      workplace: "remote",
      descriptionText:
        "Craft serene, ultra-reliable banking and treasury interfaces for startups managing billions in cash.",
    },
    match: {
      jobId: "job-mercury",
      score: 0.83,
      widenedBy: null,
      computedAt: hoursAgo(9),
      explanation: {
        matched: [
          { requirement: "Design-first fintech UI", label: "42-primitive design system & payment dashboards", required: true },
        ],
        missing: [],
        reasons: ["Design-forward fintech & remote alignment"],
      },
    },
    applicationStatus: null,
    saved: false,
    locations: 2,
    locationNames: ["San Francisco, CA", "Remote (US)"],
  },
  {
    job: {
      id: "job-loom",
      companyName: "Atlassian (Loom)",
      companyLogoUrl: null,
      title: "Senior Full-Stack Engineer, Video Editor",
      location: "Remote (US)",
      remote: true,
      atsType: "lever",
      applyUrl: "https://jobs.lever.co/loom/video-editor",
      postedAt: hoursAgo(30),
      pay: { min: 175000, max: 210000, currency: "USD", period: "year" },
      employmentType: "full_time",
      workplace: "remote",
      descriptionText:
        "Build browser-based timeline editing, transcript sync, and instant sharing pipelines for millions of async video creators.",
    },
    match: {
      jobId: "job-loom",
      score: 0.77,
      widenedBy: null,
      computedAt: hoursAgo(12),
      explanation: {
        matched: [{ requirement: "React & TypeScript", label: "6+ years React/TS", required: true }],
        missing: [{ requirement: "WebCodecs / MediaSource APIs", required: false }],
        reasons: ["Strong React/TypeScript & remote US fit"],
      },
    },
    applicationStatus: null,
    saved: false,
    locations: 1,
    locationNames: ["Remote (US)"],
  },
  {
    job: {
      id: "job-airtable",
      companyName: "Airtable",
      companyLogoUrl: null,
      title: "Staff Frontend Engineer, Interface Designer",
      location: "San Francisco, CA",
      remote: false,
      atsType: "greenhouse",
      applyUrl: "https://boards.greenhouse.io/airtable/jobs/interface-designer",
      postedAt: hoursAgo(36),
      pay: { min: 215000, max: 260000, currency: "USD", period: "year" },
      employmentType: "full_time",
      workplace: "hybrid",
      descriptionText:
        "Lead rendering architecture for Airtable's drag-and-drop Interface Designer and live collaborative grid.",
    },
    match: {
      jobId: "job-airtable",
      score: 0.76,
      widenedBy: null,
      computedAt: hoursAgo(14),
      explanation: {
        matched: [{ requirement: "Complex interactive UI", label: "50k-row virtualized UI + design systems", required: true }],
        missing: [],
        reasons: ["Interactive app-builder & SF hybrid fit"],
      },
    },
    applicationStatus: null,
    saved: false,
    locations: 2,
    locationNames: ["San Francisco, CA", "New York, NY"],
  },
  {
    job: {
      id: "job-cloudflare",
      companyName: "Cloudflare",
      companyLogoUrl: null,
      title: "Systems UI Engineer, Workers Platform",
      location: "Austin, TX",
      remote: false,
      atsType: "greenhouse",
      applyUrl: "https://boards.greenhouse.io/cloudflare/jobs/workers-ui",
      postedAt: hoursAgo(42),
      pay: { min: 175000, max: 215000, currency: "USD", period: "year" },
      employmentType: "full_time",
      workplace: "hybrid",
      descriptionText:
        "Build developer analytics, edge deployment inspectors, and real-time trace tooling for Cloudflare Workers.",
    },
    match: {
      jobId: "job-cloudflare",
      score: 0.74,
      widenedBy: "Location widened",
      computedAt: hoursAgo(18),
      explanation: {
        matched: [{ requirement: "Developer telemetry dashboards", label: "Built real-time analytics dashboards", required: true }],
        missing: [{ requirement: "Austin hybrid", required: true }],
        reasons: ["Developer tooling UI match"],
      },
    },
    applicationStatus: null,
    saved: false,
    locations: 2,
    locationNames: ["Austin, TX", "San Francisco, CA"],
  },
];

/** The rest of the board in the demo: made-up employers outside the demo person's roles. */
const DEMO_BOARD: JobListItem[] = ([
  ["nurse", "Harborview Example Hospital", "Registered Nurse, Emergency Department", "Seattle, WA", "workday", 88000, 121000],
  ["accountant", "Fabrikam Books", "Senior Accountant", "Chicago, IL", "greenhouse", 82000, 104000],
  ["sales", "Northwind Freight", "Account Executive", "Austin, TX", "lever", null, null],
  ["ml", "Contoso Robotics", "Machine Learning Engineer", "Boston, MA", "ashby", 170000, 210000],
  ["teacher", "Example Learning", "Math Curriculum Designer", "Remote (US)", "workable", 70000, 90000],
] as const).map(([id, companyName, title, location, atsType, min, max], i) => ({
  job: {
    id: `job-board-${id}`, companyName, companyLogoUrl: null, title, location, remote: location.startsWith("Remote"), atsType,
    applyUrl: `https://example.com/jobs/${id}`, postedAt: hoursAgo(3 + i * 60), pay: min === null ? null : { min, max, currency: "USD", period: "year" },
    employmentType: "full_time", workplace: location.startsWith("Remote") ? "remote" : "onsite", descriptionText: `${companyName} is looking for a ${title}.`,
  },
  match: null, applicationStatus: null, saved: false,
}));

/** The demo's Best Picks: the closest of its own roles, then one related role. No percentages: words, as on the live page. */
const DEMO_PICKS: Record<string, JobPick> = {
  "job-linear": { kind: "role", label: "strong", reasons: ["You have TypeScript, React and GraphQL", "Asks for 5 years, you have about 7 years", "Fits your place: San Francisco, CA"] },
  "job-stripe": { kind: "role", label: "strong", reasons: ["You have TypeScript and React", "Your level", "Remote"] },
  "job-raycast": { kind: "role", label: "strong", reasons: ["You have TypeScript, React and Node.js", "Your level", "Remote"] },
  "job-figma": { kind: "role", label: "good", reasons: ["You have Design Systems and React", "Fits your place: San Francisco, CA"] },
  "job-vercel": { kind: "role", label: "good", reasons: ["You have Next.js and React", "Remote"] },
  "job-datadog": { kind: "role", label: "good", reasons: ["You have React", "Your level", "Fits your place: New York, NY"] },
  "job-plaid": { kind: "related", label: "good", reasons: ["You have TypeScript and React", "Fits your place: San Francisco, CA"] },
};

export const DEMO_SHORTLIST: ShortlistEntry[] = DEMO_JOBS.slice(0, 5).map((item, i) => ({
  id: `sl-${i}`,
  jobId: item.job.id,
  fit: item.match?.score ?? 0.85,
  reasons: item.match?.explanation.reasons ?? [],
  status: "new",
  createdAt: item.job.postedAt ?? hoursAgo(2),
  widenedBy: item.match?.widenedBy ?? null,
  locationNames: item.locationNames ?? [],
  job: item.job,
}));

export const DEMO_JOB_PREVIEW: JobPreview = {
  available: true,
  ats: "Greenhouse",
  counts: { total: 18, ready: 17, ask: 1, skip: 0 },
  questions: [
    { key: "full_name", label: "Full name", type: "text", required: true, status: "ready", answer: "Elena Vance", source: "Profile" },
    { key: "email", label: "Email address", type: "email", required: true, status: "ready", answer: "elena.vance.qtfxrp@in.norinote.xyz", source: "Private Nori Inbox" },
    { key: "phone", label: "Phone", type: "tel", required: true, status: "ready", answer: "(415) 555-0194", source: "Profile" },
    { key: "work_auth", label: "Authorized to work in the United States?", type: "select", required: true, status: "ready", answer: "Yes", source: "Work Authorization" },
    { key: "sponsorship", label: "Will you require sponsorship?", type: "select", required: true, status: "ready", answer: "No", source: "Work Authorization" },
    { key: "salary", label: "Expected base salary range", type: "text", required: true, status: "ready", answer: "$200,000 - $245,000 USD", source: "Answer Bank" },
    { key: "why_company", label: "What excites you about this team?", type: "textarea", required: false, status: "ask", answer: null, source: null },
  ],
};

export const DEMO_APPLICATIONS: ApplicationRow[] = [
  {
    application: {
      id: "app-linear",
      jobId: "job-linear",
      status: "prepared",
      pendingQuestions: [],
      receipt: {},
      review: [
        { id: "field:name", text: "Full name", type: "text", options: [], required: true, value: "Elena Vance" },
        { id: "field:email", text: "Email", type: "text", options: [], required: true, value: "elena.vance.qtfxrp@in.norinote.xyz", locked: "email" },
        { id: "field:phone", text: "Phone", type: "text", options: [], required: false, value: "(415) 555-0194" },
        { id: "field:resume", text: "Resume/CV", type: "file", options: [], required: true, value: "@resume", locked: "file" },
        { id: "field:auth", text: "Are you legally authorized to work in the United States?", type: "select", options: ["Yes", "No"], required: true, value: "Yes" },
        { id: "field:sponsor", text: "Will you now or in the future require visa sponsorship?", type: "boolean", options: [], required: true, value: "No" },
        { id: "field:tools", text: "Which of these have you used at work?", type: "multiselect", options: ["TypeScript", "Go", "Rust", "Postgres"], required: true, value: "TypeScript; Postgres" },
        { id: "field:why", text: "Why do you want to work here?", type: "textarea", options: [], required: true, noriWrote: true, value: "The role asks for someone to own the sync layer of the web app. I cut p95 interaction latency from 240ms to 38ms with client-side incremental sync.\n\nLinear builds the tool my last two teams planned their work in, which is where that experience would go." },
        { id: "field:gender", text: "Gender", type: "select", options: ["Woman", "Man", "Decline to self-identify"], required: false, value: "", locked: "profile" },
        { id: "field:site", text: "Website", type: "text", options: [], required: false, value: "" },
        { id: "field:hear", text: "How did you hear about this job?", type: "text", options: [], required: false, value: "" },
      ],
      error: null,
      preparedAt: hoursAgo(0.1),
      approvedAt: null,
      submittedAt: null,
      createdAt: hoursAgo(0.2),
      updatedAt: hoursAgo(0.1),
    },
    job: {
      id: "job-linear", companyName: "Linear", title: "Senior Frontend Engineer", location: "Remote (US)", remote: true,
      atsType: "greenhouse", applyUrl: "https://boards.greenhouse.io/linear/jobs/frontend", postedAt: daysAgo(1),
    },
    resume: { id: "res-linear", pages: 1, createdAt: hoursAgo(0.1), changes: [] },
  },
  {
    application: {
      id: "app-stripe",
      jobId: "job-stripe-be",
      status: "submitted",
      pendingQuestions: [],
      receipt: { submitted: true },
      error: null,
      preparedAt: daysAgo(2),
      approvedAt: daysAgo(2),
      submittedAt: daysAgo(2),
      createdAt: daysAgo(2),
      updatedAt: hoursAgo(0.3),
    },
    job: {
      id: "job-stripe-be",
      companyName: "Stripe",
      title: "Senior Backend Engineer, Billing",
      location: "Remote (US)",
      remote: true,
      atsType: "greenhouse",
      applyUrl: "https://boards.greenhouse.io/stripe/jobs/billing",
      postedAt: daysAgo(4),
    },
    resume: {
      id: "res-stripe",
      pages: 1,
      gaps: [
        { requirement: "Experience with Ruby in production", mustHave: true },
        { requirement: "Background in tax or invoicing systems", mustHave: false },
      ],
      createdAt: daysAgo(2),
      changes: [
        {
          before: "Led the checkout & billing platform: 40k req/s, $180M annual GMV, 99.98% uptime",
          after: "Led 40k req/s checkout & billing platform processing $180M annual GMV at 99.98% uptime",
          reason: "Reordered, with the same facts",
        },
        {
          before: "Reduced p95 dashboard interaction latency from 240ms to 38ms with client-side incremental sync",
          after: "Cut p95 dashboard interaction latency from 240ms to 38ms with client-side incremental sync",
          reason: "A different opening verb, so two lines don't start the same way",
        },
        { before: "Organized the frontend reading group", after: "", reason: "Left off to keep the resume on one page: it says the least about this job" },
      ],
    },
  },
  {
    application: {
      id: "app-ramp",
      jobId: "job-ramp",
      status: "needs_user",
      pendingQuestions: [
        { id: "q-start", text: "What is your earliest start date and notice period?", type: "text", options: [], required: true },
      ],
      receipt: null,
      error: null,
      preparedAt: hoursAgo(1),
      approvedAt: hoursAgo(1),
      submittedAt: null,
      createdAt: hoursAgo(1),
      updatedAt: hoursAgo(0.7),
    },
    job: {
      id: "job-ramp",
      companyName: "Ramp",
      title: "Full-Stack Engineer, Core",
      location: "New York, NY / Remote",
      remote: true,
      atsType: "ashby",
      applyUrl: "https://jobs.ashbyhq.com/ramp/core",
      postedAt: daysAgo(1),
    },
    resume: {
      id: "res-ramp",
      pages: 1,
      createdAt: hoursAgo(1),
      changes: [
        {
          before: "Built real-time merchant ledger & payout visibility serving 40k req/s",
          after: "Architected real-time merchant ledger & payout visibility serving 40k req/s",
          reason: "A different opening verb, so two lines don't start the same way",
        },
      ],
    },
  },
  {
    application: {
      id: "app-notion",
      jobId: "job-notion",
      status: "ready_to_finish",
      pendingQuestions: [],
      receipt: { captchaHeld: true, needsUser: { kind: "captcha", reason: "The site showed a captcha." } },
      error: "The site shows a check for humans",
      preparedAt: hoursAgo(0.5),
      approvedAt: hoursAgo(0.4),
      submittedAt: null,
      createdAt: hoursAgo(0.5),
      updatedAt: hoursAgo(0.2),
    },
    job: {
      id: "job-notion",
      companyName: "Notion",
      title: "Product Engineer, Workspace",
      location: "San Francisco, CA",
      remote: false,
      atsType: "greenhouse",
      applyUrl: "https://boards.greenhouse.io/notion/jobs/workspace",
      postedAt: daysAgo(1),
    },
    resume: {
      id: "res-notion",
      pages: 1,
      createdAt: hoursAgo(0.5),
      changes: [
        {
          before: "Own an accessible design system of 42 primitives, adopted across 12 collaborative web apps",
          after: "Owned 42-primitive accessible design system adopted across 12 collaborative web apps",
          reason: "Past tense, because this job has ended",
        },
      ],
    },
  },
  {
    application: {
      id: "app-retool",
      jobId: "job-retool",
      status: "awaiting_code",
      pendingQuestions: [],
      receipt: null,
      error: null,
      preparedAt: hoursAgo(0.2),
      approvedAt: hoursAgo(0.15),
      submittedAt: null,
      createdAt: hoursAgo(0.2),
      updatedAt: hoursAgo(0.05),
      sendsOnItsOwn: true,
    },
    job: {
      id: "job-retool",
      companyName: "Retool",
      title: "Senior Software Engineer, App Builder",
      location: "San Francisco, CA",
      remote: false,
      atsType: "greenhouse",
      applyUrl: "https://boards.greenhouse.io/retool/jobs/app-builder",
      postedAt: daysAgo(2),
    },
    resume: { id: "res-retool", pages: 1, createdAt: hoursAgo(0.2), changes: [] },
  },
  {
    application: {
      id: "app-databricks",
      jobId: "job-databricks",
      status: "submitted",
      pendingQuestions: [],
      receipt: { submitted: true },
      error: null,
      preparedAt: daysAgo(3),
      approvedAt: daysAgo(3),
      submittedAt: daysAgo(3),
      createdAt: daysAgo(3),
      updatedAt: hoursAgo(3),
    },
    job: {
      id: "job-databricks",
      companyName: "Databricks",
      title: "Staff UI Engineer, Telemetry",
      location: "San Francisco, CA",
      remote: false,
      atsType: "greenhouse",
      applyUrl: "https://boards.greenhouse.io/databricks/jobs/ui",
      postedAt: daysAgo(5),
    },
    resume: {
      id: "res-databricks",
      pages: 1,
      createdAt: daysAgo(3),
      changes: [
        {
          before: "Optimized virtualized log inspector: 50k rows, 60fps scroll, incremental SSE sync",
          after: "Optimized 50k-row virtualized log inspector maintaining 60fps scroll with incremental SSE sync",
          reason: "Reordered, with the same facts",
        },
      ],
    },
  },
  {
    application: {
      id: "app-brex",
      jobId: "job-brex",
      status: "submitted",
      pendingQuestions: [],
      receipt: { submitted: true },
      error: null,
      preparedAt: daysAgo(5),
      approvedAt: daysAgo(5),
      submittedAt: daysAgo(5),
      createdAt: daysAgo(5),
      updatedAt: daysAgo(5),
    },
    job: {
      id: "job-brex",
      companyName: "Brex",
      title: "Senior Frontend Engineer",
      location: "Remote (US)",
      remote: true,
      atsType: "greenhouse",
      applyUrl: "https://boards.greenhouse.io/brex/jobs/fe",
      postedAt: daysAgo(6),
    },
    resume: { id: "res-brex", pages: 1, createdAt: daysAgo(5), changes: [] },
  },
];

export function demoApplicationDetail(id: string): ApplicationDetail {
  const found = previewApps.find((r) => r.application.id === id) ?? DEMO_APPLICATIONS[0]!;
  return {
    application: found.application,
    job: found.job,
    resume: found.resume,
    events: [
      { id: "e1", ts: found.application.createdAt, level: "info", step: "created", message: `Queued ${found.job.title} at ${found.job.companyName}` },
      { id: "e2", ts: found.application.preparedAt ?? found.application.createdAt, level: "info", step: "status:prepared", message: "Tailored 1-page PDF from verified Career Graph using elena.vance.qtfxrp@in.norinote.xyz" },
      {
        id: "e3",
        ts: found.application.updatedAt,
        level: found.application.status === "needs_user" ? "warn" : "info",
        step: `status:${found.application.status}`,
        message:
          found.application.status === "submitted"
            ? "Submitted form & captured confirmation receipt"
            : found.application.status === "needs_user"
              ? "Paused for 1 custom employer question"
              : found.application.status === "ready_to_finish"
                ? "All fields filled — the site shows a check for humans, so you send it from your own Chrome"
                : found.application.status === "prepared" ? "Waiting for your approval" : "Waiting for security code at elena.vance.qtfxrp@in.norinote.xyz",
      },
    ],
  };
}

export const DEMO_ACTIVITY_90D = (() => {
  const pattern = [0, 2, 1, 3, 0, 1, 4, 2, 3, 0, 2, 5, 1, 2, 3, 0, 4, 2, 6, 3, 2, 1, 4, 5, 3, 2, 6, 4, 5, 6];
  const days: { date: string; sent: number }[] = [];
  for (let i = 89; i >= 0; i--) {
    const d = new Date(now - i * 86_400_000);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const base = pattern[(89 - i) % pattern.length] ?? 0;
    const isWeekend = d.getDay() === 0 || d.getDay() === 6;
    days.push({ date: `${yyyy}-${mm}-${dd}`, sent: isWeekend && i > 2 ? (base > 4 ? 1 : 0) : base });
  }
  return { days, total: days.reduce((s, d) => s + d.sent, 0), timezone: "America/Los_Angeles" };
})();

export const DEMO_FLOW: Flow = {
  since: daysAgo(30),
  total: 34,
  nodes: [
    { id: "started", label: "Started", count: 34, stage: 0 },
    { id: "sent", label: "Submitted", count: 28, stage: 1 },
    { id: "needs_you", label: "Needs you", count: 2, stage: 1 },
    { id: "in_progress", label: "Applying", count: 2, stage: 1 },
    { id: "cancelled", label: "Cancelled", count: 2, stage: 1 },
    { id: "interview", label: "Interview", count: 5, stage: 2 },
    { id: "replied", label: "Replied", count: 4, stage: 2 },
    { id: "waiting", label: "Waiting", count: 14, stage: 2 },
    { id: "rejected", label: "Declined", count: 5, stage: 2 },
    { id: "offer", label: "Offer", count: 1, stage: 3 },
    { id: "interviewing", label: "In rounds", count: 3, stage: 3 },
    { id: "rejected_after_interview", label: "After round", count: 1, stage: 3 },
  ],
  links: [
    { source: "started", target: "sent", value: 28 },
    { source: "started", target: "needs_you", value: 2 },
    { source: "started", target: "in_progress", value: 2 },
    { source: "started", target: "cancelled", value: 2 },
    { source: "sent", target: "interview", value: 5 },
    { source: "sent", target: "replied", value: 4 },
    { source: "sent", target: "waiting", value: 14 },
    { source: "sent", target: "rejected", value: 5 },
    { source: "interview", target: "offer", value: 1 },
    { source: "interview", target: "interviewing", value: 3 },
    { source: "interview", target: "rejected_after_interview", value: 1 },
  ],
};

export const DEMO_OUTCOME_SUMMARY: OutcomeSummary = {
  overall: {
    key: "overall",
    applications: 28,
    settled: 14,
    pending: 14,
    responses: 9,
    interviews: 5,
    rejections: 5,
    offers: 1,
    noResponse: 0,
    responseRate: 0.32,
    interviewRate: 0.18,
    rejectionRate: 0.18,
    medianDaysToFirstReply: 3.2,
    smallSample: false,
  },
  byFitBand: [
    { key: "90%+ fit", applications: 10, settled: 7, pending: 3, responses: 5, interviews: 3, rejections: 2, offers: 1, noResponse: 0, responseRate: 0.5, interviewRate: 0.3, rejectionRate: 0.2, medianDaysToFirstReply: 2.1, smallSample: false },
    { key: "85–89% fit", applications: 12, settled: 5, pending: 7, responses: 3, interviews: 2, rejections: 2, offers: 0, noResponse: 0, responseRate: 0.25, interviewRate: 0.17, rejectionRate: 0.17, medianDaysToFirstReply: 3.8, smallSample: false },
    { key: "80–84% fit", applications: 6, settled: 2, pending: 4, responses: 1, interviews: 0, rejections: 1, offers: 0, noResponse: 0, responseRate: 0.17, interviewRate: 0, rejectionRate: 0.17, medianDaysToFirstReply: 5.4, smallSample: true },
  ],
  bySystem: [
    { key: "Ashby", applications: 9, settled: 5, pending: 4, responses: 4, interviews: 2, rejections: 1, offers: 1, noResponse: 0, responseRate: 0.44, interviewRate: 0.22, rejectionRate: 0.11, medianDaysToFirstReply: 2.4, smallSample: false },
    { key: "Greenhouse", applications: 14, settled: 7, pending: 7, responses: 4, interviews: 2, rejections: 3, offers: 0, noResponse: 0, responseRate: 0.29, interviewRate: 0.14, rejectionRate: 0.21, medianDaysToFirstReply: 3.6, smallSample: false },
    { key: "Lever", applications: 5, settled: 2, pending: 3, responses: 1, interviews: 1, rejections: 1, offers: 0, noResponse: 0, responseRate: 0.2, interviewRate: 0.2, rejectionRate: 0.2, medianDaysToFirstReply: 4.0, smallSample: true },
  ],
  byRoleFamily: [
    { key: "Product Engineering", applications: 13, settled: 7, pending: 6, responses: 5, interviews: 3, rejections: 2, offers: 1, noResponse: 0, responseRate: 0.38, interviewRate: 0.23, rejectionRate: 0.15, medianDaysToFirstReply: 2.6, smallSample: false },
    { key: "Frontend / Design Systems", applications: 10, settled: 5, pending: 5, responses: 3, interviews: 2, rejections: 2, offers: 0, noResponse: 0, responseRate: 0.3, interviewRate: 0.2, rejectionRate: 0.2, medianDaysToFirstReply: 3.5, smallSample: false },
    { key: "Full-Stack Platform", applications: 5, settled: 2, pending: 3, responses: 1, interviews: 0, rejections: 1, offers: 0, noResponse: 0, responseRate: 0.2, interviewRate: 0, rejectionRate: 0.2, medianDaysToFirstReply: 4.8, smallSample: true },
  ],
  byResume: [],
  minSample: 5,
  noResponseDays: 21,
  learning: {
    active: true,
    resolved: 14,
    positive: 9,
    needed: 5,
    computedAt: hoursAgo(2),
    nudges: [
      { dimension: "Role family", value: "Product Engineering", positive: 5, resolved: 7, delta: 0.14 },
      { dimension: "Fit band", value: "90%+ fit", positive: 5, resolved: 7, delta: 0.18 },
    ],
  },
};

export const DEMO_GRAPH: { nodes: GraphNode[]; edges: GraphEdge[] } = {
  nodes: [
    {
      id: "n-role-1",
      type: "role",
      label: "Senior Full-Stack Engineer",
      props: {
        title: "Senior Full-Stack Engineer",
        org: "Northstar Payments",
        statement: "Led real-time checkout & merchant analytics platform serving 40k req/s in TypeScript, React, Next.js, and PostgreSQL.",
        skills: ["TypeScript", "React", "Next.js", "PostgreSQL", "Node.js"],
      },
      startDate: "2023-02",
      endDate: null,
      origin: { kind: "resume", ref: null, label: "Elena_Vance_Resume_2026.pdf" },
    },
    {
      id: "n-role-2",
      type: "role",
      label: "Frontend Engineer",
      props: {
        title: "Frontend Engineer",
        org: "Harbor Systems",
        statement: "Owned shared accessible design system (42 primitives, WCAG AA) adopted across 12 web apps.",
        skills: ["React", "TypeScript", "Design Systems", "Playwright"],
      },
      startDate: "2020-06",
      endDate: "2023-01",
      origin: { kind: "resume", ref: null, label: "Elena_Vance_Resume_2026.pdf" },
    },
    {
      id: "n-proj-1",
      type: "project",
      label: "Incremental SSE Sync Engine",
      props: {
        title: "Incremental SSE Sync Engine",
        org: "Northstar Payments",
        statement: "Designed client-side incremental sync state store supporting 50k-row virtualized tables at 60fps.",
        skills: ["TypeScript", "React", "Distributed Sync"],
      },
      startDate: "2024-04",
      endDate: "2024-11",
      origin: { kind: "github", ref: "elena-vance/sync-store", label: "elena-vance/sync-store" },
    },
    {
      id: "n-proj-2",
      type: "project",
      label: "Playwright Visual Harness",
      props: {
        title: "Playwright Visual Harness",
        org: "Harbor Systems",
        statement: "Built automated cross-browser visual & E2E verification harness cutting production UI regressions by 70%.",
        skills: ["Playwright", "TypeScript", "Node.js"],
      },
      startDate: "2022-01",
      endDate: "2022-09",
      origin: { kind: "resume", ref: null, label: "Elena_Vance_Resume_2026.pdf" },
    },
    {
      id: "n-res-1",
      type: "metric",
      label: "-48% p95 Dashboard Latency",
      props: {
        title: "-48% p95 Dashboard Latency",
        org: "Northstar Payments",
        statement: "Reduced p95 interaction latency from 240ms to 38ms across merchant analytics views.",
        skills: ["TypeScript", "Distributed Sync", "PostgreSQL"],
      },
      startDate: "2024-08",
      endDate: "2024-08",
      origin: { kind: "user", ref: null, label: null },
    },
    {
      id: "n-res-2",
      type: "metric",
      label: "$180M GMV at 99.98% Uptime",
      props: {
        title: "$180M GMV at 99.98% Uptime",
        org: "Northstar Payments",
        statement: "Maintained 99.98% peak checkout uptime while cutting client bundle size 34% and improving LCP by 1.1s.",
        skills: ["Next.js", "React", "PostgreSQL"],
      },
      startDate: "2024-12",
      endDate: "2024-12",
      origin: { kind: "resume", ref: null, label: "Elena_Vance_Resume_2026.pdf" },
    },
    {
      id: "n-edu-1",
      type: "education",
      label: "B.S. Computer Science",
      props: {
        title: "B.S. Computer Science",
        org: "University of Washington",
        statement: "Concentration in Distributed Systems and Human-Computer Interaction.",
        skills: ["Distributed Sync", "TypeScript"],
      },
      startDate: "2016-09",
      endDate: "2020-06",
      origin: { kind: "resume", ref: null, label: "Elena_Vance_Resume_2026.pdf" },
    },
    {
      id: "n-cert-1",
      type: "certification",
      label: "AWS Solutions Architect",
      props: {
        title: "AWS Solutions Architect",
        org: "Amazon Web Services",
        statement: "Cloud architecture, multi-region resilience, and serverless event-driven systems.",
        skills: ["PostgreSQL", "Node.js"],
      },
      startDate: "2023-06",
      endDate: null,
      origin: { kind: "site", ref: "https://elenavance.dev", label: "elenavance.dev" },
    },
    // Skills
    { id: "skill:typescript", type: "skill", label: "TypeScript", props: { title: "TypeScript", years: 6, current: true }, startDate: null, endDate: null },
    { id: "skill:react", type: "skill", label: "React", props: { title: "React", years: 6, current: true }, startDate: null, endDate: null },
    { id: "skill:nextjs", type: "skill", label: "Next.js", props: { title: "Next.js", years: 4, current: true }, startDate: null, endDate: null },
    { id: "skill:postgres", type: "skill", label: "PostgreSQL", props: { title: "PostgreSQL", years: 4, current: true }, startDate: null, endDate: null },
    { id: "skill:node", type: "skill", label: "Node.js", props: { title: "Node.js", years: 5, current: true }, startDate: null, endDate: null },
    { id: "skill:design-systems", type: "skill", label: "Design Systems", props: { title: "Design Systems", years: 4, current: true }, startDate: null, endDate: null },
    { id: "skill:sync", type: "skill", label: "Distributed Sync", props: { title: "Distributed Sync", years: 3, current: true }, startDate: null, endDate: null },
    { id: "skill:playwright", type: "skill", label: "Playwright", props: { title: "Playwright", years: 3, current: false, lastUsed: "2024" }, startDate: null, endDate: null },
  ],
  edges: [
    { id: "e1", src: "n-role-1", dst: "skill:typescript", type: "uses" },
    { id: "e2", src: "n-role-1", dst: "skill:react", type: "uses" },
    { id: "e3", src: "n-role-1", dst: "skill:nextjs", type: "uses" },
    { id: "e4", src: "n-role-1", dst: "skill:postgres", type: "uses" },
    { id: "e5", src: "n-role-1", dst: "skill:node", type: "uses" },
    { id: "e6", src: "n-role-2", dst: "skill:react", type: "uses" },
    { id: "e7", src: "n-role-2", dst: "skill:typescript", type: "uses" },
    { id: "e8", src: "n-role-2", dst: "skill:design-systems", type: "uses" },
    { id: "e9", src: "n-role-2", dst: "skill:playwright", type: "uses" },
    { id: "e10", src: "n-proj-1", dst: "skill:typescript", type: "uses" },
    { id: "e11", src: "n-proj-1", dst: "skill:react", type: "uses" },
    { id: "e12", src: "n-proj-1", dst: "skill:sync", type: "uses" },
    { id: "e13", src: "n-proj-2", dst: "skill:playwright", type: "uses" },
    { id: "e14", src: "n-proj-2", dst: "skill:node", type: "uses" },
    { id: "e15", src: "n-res-1", dst: "skill:sync", type: "proves" },
    { id: "e16", src: "n-res-1", dst: "skill:postgres", type: "proves" },
    { id: "e17", src: "n-res-2", dst: "skill:nextjs", type: "proves" },
    { id: "e18", src: "n-res-2", dst: "skill:postgres", type: "proves" },
    { id: "e19", src: "n-edu-1", dst: "skill:sync", type: "foundation" },
    { id: "e20", src: "n-cert-1", dst: "skill:postgres", type: "validates" },
    { id: "e21", src: "n-cert-1", dst: "skill:node", type: "validates" },
  ],
};

export const DEMO_GRAPH_SOURCES: GraphSource[] = [
  { id: "src-1", kind: "github", value: "elena-vance", status: "done", error: null, factsAdded: 4, lastReadAt: daysAgo(2), createdAt: daysAgo(14) },
  { id: "src-2", kind: "site", value: "https://elenavance.dev", status: "done", error: null, factsAdded: 2, lastReadAt: daysAgo(2), createdAt: daysAgo(14) },
  { id: "src-3", kind: "linkedin", value: "https://www.linkedin.com/in/elenavance", status: "done", error: null, factsAdded: 0, lastReadAt: null, createdAt: daysAgo(14) },
];

export const DEMO_INBOX_ADDRESS = {
  address: "elena.vance.qtfxrp@in.norinote.xyz",
  configured: true,
  settings: { useInboxEmail: true, forwardTo: "elena.vance@gmail.com", forwardEnabled: true, retentionDays: 90 } as InboxSettings,
  replyDomains: ["stripe.com", "greenhouse.io", "ashbyhq.com", "databricks.com", "brex.com"],
};

export const DEMO_INBOX_MESSAGES: InboxMessage[] = [
  {
    id: "msg-1",
    applicationId: "app-stripe",
    application: { id: "app-stripe", status: "submitted", jobTitle: "Senior Backend Engineer, Billing", companyName: "Stripe" },
    fromAddress: "maya.lin@stripe.com",
    fromName: "Maya Lin",
    subject: "Interview invitation — Senior Backend Engineer, Billing",
    bodyText:
      "Hi Elena,\n\nThanks for applying to Stripe! The hiring manager loved your background scaling high-throughput checkout systems and cutting p95 dashboard latency.\n\nWould you have 30 minutes on Thursday or Friday afternoon PT for an introductory call?\n\nBest,\nMaya Lin\nTechnical Recruiting, Stripe",
    receivedAt: hoursAgo(0.3),
    kind: "interview",
    code: null,
    verificationLink: null,
    links: [],
    attachments: [],
    spam: false,
    usedAt: null,
  },
  {
    id: "msg-2",
    applicationId: "app-notion",
    application: { id: "app-notion", status: "ready_to_finish", jobTitle: "Product Engineer, Workspace", companyName: "Notion" },
    fromAddress: "no-reply@greenhouse.io",
    fromName: "Notion Recruiting",
    subject: "Security code for your application to Notion",
    bodyText: "Copy and paste this security code into your application to verify your email address: 482910.\n\nThis message was handled automatically by Nori and not forwarded to your personal inbox.",
    receivedAt: hoursAgo(0.4),
    kind: "verification_code",
    code: "482910",
    verificationLink: null,
    links: [],
    attachments: [],
    spam: false,
    usedAt: hoursAgo(0.38),
  },
  {
    id: "msg-3",
    applicationId: "app-databricks",
    application: { id: "app-databricks", status: "submitted", jobTitle: "Staff UI Engineer, Telemetry", companyName: "Databricks" },
    fromAddress: "dcho@databricks.com",
    fromName: "Devon Cho",
    subject: "Re: Staff UI Engineer, Telemetry — quick availability check",
    bodyText: "Hi Elena — I'm on the engineering recruiting team at Databricks. Your virtualized log viewer experience is a strong fit for our Observability UI group. Could you share two 20-minute windows next Tuesday?",
    receivedAt: hoursAgo(3),
    kind: "recruiter_reply",
    code: null,
    verificationLink: null,
    links: [],
    attachments: [],
    spam: false,
    usedAt: null,
  },
  {
    id: "msg-4",
    applicationId: "app-brex",
    application: { id: "app-brex", status: "submitted", jobTitle: "Senior Frontend Engineer", companyName: "Brex" },
    fromAddress: "no-reply@brex.com",
    fromName: "Brex Careers",
    subject: "We received your application for Senior Frontend Engineer",
    bodyText: "Thank you for applying to Brex! Our team has received your application and will be in touch if there is a fit.",
    receivedAt: daysAgo(1),
    kind: "confirmation",
    code: null,
    verificationLink: null,
    links: [],
    attachments: [],
    spam: false,
    usedAt: null,
  },
];

export const DEMO_ANSWERS: BankAnswer[] = [
  { id: "ba-1", questionText: "What is your expected base salary range?", answer: "$200,000 – $245,000 USD base depending on total compensation and scope.", source: "user", lastUsedAt: hoursAgo(2) },
  { id: "ba-2", questionText: "Are you legally authorized to work in the United States?", answer: "Yes, US Citizen — no sponsorship required now or in the future.", source: "user", lastUsedAt: hoursAgo(0.5) },
  { id: "ba-3", questionText: "How did you hear about this role?", answer: "Company careers page", source: "default", lastUsedAt: hoursAgo(1) },
  { id: "ba-4", questionText: "Are you willing to relocate?", answer: "Open to San Francisco Bay Area hybrid or Remote (US).", source: "user", lastUsedAt: daysAgo(2) },
];

export const DEMO_LANES: Lane[] = [
  {
    id: "lane-1",
    name: "Senior Product & Full-Stack",
    titles: ["Senior Product Engineer", "Senior Full-Stack Engineer", "Staff Frontend Engineer"],
    locations: ["San Francisco, CA", "Remote (US)"],
    remote: true,
    minFit: 0.82,
    enabled: true,
  },
  {
    id: "lane-2",
    name: "Frontend & Design Systems",
    titles: ["Software Engineer, Design Systems", "Staff UI Engineer"],
    locations: ["San Francisco, CA", "New York, NY"],
    remote: true,
    minFit: 0.8,
    enabled: true,
  },
];

export const DEMO_NORI_SETTINGS: NoriSettings = {
  spacingMinutes: 5,
  minFit: 0.82,
  aggressiveness: "balanced",
  skipCompanies: ["Meta", "Oracle"],
  dailyLimit: 20,
  paused: false,
};

export const DEMO_NORI_SCHEDULE: NoriSchedule = {
  enabled: true,
  days: ["mon", "tue", "wed", "thu", "fri"],
  time: "09:00",
  timezone: "America/Los_Angeles",
  paused: false,
  lastRunOn: "2026-12-04",
  nextRunOn: "2026-12-07",
};

export const DEMO_BATCH: Batch = {
  id: "batch-15",
  status: "running",
  createdAt: hoursAgo(0.6),
  finishedAt: null,
  lastStartedAt: hoursAgo(0.08),
  counts: { total: 6, sent: 4, working: 1, preparing: 0, ready: 1, needsYou: 0, cancelled: 0, failed: 0 },
  waitingFor: "spacing",
  nextAt: new Date(now + 4 * 60_000).toISOString(),
};

export const DEMO_NEEDS_YOU: NeedsItem[] = [
  {
    applicationId: "app-ramp",
    jobId: "job-ramp",
    title: "Full-Stack Engineer, Core",
    company: "Ramp",
    applyUrl: "https://jobs.ashbyhq.com/ramp/core",
    status: "needs_user",
    needs: "questions",
    reason: "1 custom employer question needs your answer",
    questions: 1,
    batchId: null,
    updatedAt: hoursAgo(0.7),
  },
  {
    applicationId: "app-notion",
    jobId: "job-notion",
    title: "Product Engineer, Workspace",
    company: "Notion",
    applyUrl: "https://boards.greenhouse.io/notion/jobs/workspace",
    status: "ready_to_finish",
    needs: "chrome",
    reason: "The site shows a check for humans. Send it from your own Chrome.",
    questions: 0,
    batchId: null,
    updatedAt: hoursAgo(0.2),
  },
];

export const DEMO_NORI_CHAT: NoriMessage[] = [
  {
    id: "nm-1",
    role: "nori",
    text: "Morning Elena. Batch #15 has sent 4 of 6 recommended roles (5 min spacing). Stripe sent an interview invite to your Private Inbox and I forwarded it to elena.vance@gmail.com.",
    actions: [],
    createdAt: hoursAgo(0.4),
  },
  {
    id: "nm-2",
    role: "user",
    text: "Keep daily cap at 20 and skip Meta and Oracle.",
    actions: [],
    createdAt: hoursAgo(0.35),
  },
  {
    id: "nm-3",
    role: "nori",
    text: "Done — set daily cap to 20 and added Meta and Oracle to your skipped companies list.",
    actions: [{ kind: "settings", summary: "Daily cap 20 · Skip Meta, Oracle", undoId: "undo-1" }],
    createdAt: hoursAgo(0.34),
  },
];

export const DEMO_NORI_DECISIONS: NoriDecision[] = [
  {
    jobId: "job-linear",
    title: "Senior Product Engineer",
    company: "Linear",
    group: "strong",
    action: "ask",
    reasons: ["94% fit · Remote US · Direct TypeScript/sync match"],
    fit: 0.94,
  },
  {
    jobId: "job-figma",
    title: "Software Engineer, Design Systems",
    company: "Figma",
    group: "worth_a_shot",
    action: "ask",
    reasons: ["88% fit · SF Hybrid · Design system ownership"],
    fit: 0.88,
  },
];

export const DEMO_TELEGRAM: TelegramState = {
  configured: true,
  botUsername: "Nori_Note_bot",
  linked: true,
  linkedAt: daysAgo(10),
  settings: {
    dailyTime: "09:00",
    timezone: "America/Los_Angeles",
    count: 5,
    summaryTime: "18:00",
    quietHours: { enabled: true, start: "22:00", end: "08:00" },
    events: { digest: true, questions: true, submitted: true, needsUser: true, inbox: true, summary: true, strongFit: true },
  },
};

/** Stateful in-memory handler for local `?demo=1` preview so mutations (approve, skip, edit, add fact, chat) feel real. */
let previewProfile: Profile = structuredClone(DEMO_PROFILE);
let previewLanes: Lane[] = structuredClone(DEMO_LANES);
let previewSettings: NoriSettings = structuredClone(DEMO_NORI_SETTINGS);
let previewAnswers: BankAnswer[] = structuredClone(DEMO_ANSWERS);
let previewGraph = structuredClone(DEMO_GRAPH);
let previewSources: GraphSource[] = structuredClone(DEMO_GRAPH_SOURCES);
let previewInboxSettings: InboxSettings = structuredClone(DEMO_INBOX_ADDRESS.settings);
let previewChat: NoriMessage[] = structuredClone(DEMO_NORI_CHAT);
let previewJobs: JobListItem[] = structuredClone([...DEMO_JOBS, ...DEMO_BOARD]);
/** Good enough for the demo: every word of a role is in the title, and the place's city is in the location. */
const demoFits = (job: JobListItem["job"], roles: string[], places: string[]) => {
  const title = job.title.toLowerCase();
  const plain = (role: string) => role.toLowerCase().replace(/\b(?:senior|staff|junior)\b|,/g, " ").split(/\s+/).filter(Boolean);
  return (!roles.length || roles.some((role) => plain(role).every((word) => title.includes(word))))
    && (!places.length || places.some((place) => /^remote/i.test(place) ? job.remote : (job.location ?? "").toLowerCase().includes(place.toLowerCase().split(",")[0]!)));
};
const demoPreferences = () => {
  const lanes = previewLanes.filter((lane) => lane.enabled);
  const named = [...new Set(lanes.flatMap((lane) => lane.locations))].filter((place) => !/^remote/i.test(place));
  return {
    from: lanes.length ? "chosen" : "none", roles: [...new Set(lanes.flatMap((lane) => lane.titles))],
    places: lanes.some((lane) => !lane.locations.length) ? [] : [...named, ...(lanes.some((lane) => lane.remote) ? ["Remote"] : [])],
  };
};
const removedMatches = new Set<string>();
let previewApps: ApplicationRow[] = structuredClone(DEMO_APPLICATIONS);
let previewBatch: Batch = structuredClone(DEMO_BATCH);

export function handleDevPreview<T>(path: string, method = "GET", body?: unknown): { ok: true; status: number; data: T } | { ok: false; status: number; error: string } {
  const clean = path.split("?")[0] ?? path;
  const qs = new URLSearchParams(path.includes("?") ? path.slice(path.indexOf("?") + 1) : "");
  const ok = (data: unknown) => ({ ok: true as const, status: 200, data: data as T });

  if (clean === "/auth/session") {
    const p = typeof window !== "undefined" ? window.location.pathname : "";
    if (/^\/(signup|signin|forgot-password|reset-password|verify-email)(\/|$)/.test(p)) {
      return { ok: false, status: 401, error: "Sign in required" };
    }
    return ok({ user: DEMO_USER });
  }
  if (clean === "/auth/providers") return ok({ google: true });
  if (clean === "/auth/signup" || clean === "/auth/login") return ok({ user: DEMO_USER });
  if (clean === "/auth/resend-verification" || clean === "/auth/forgot-password" || clean === "/auth/reset-password" || clean === "/auth/verify-email") {
    return ok({ ok: true });
  }
  if (clean === "/onboarding" && method === "PUT") {
    const payload = (body as { data?: Partial<Profile> })?.data ?? {};
    previewProfile = { ...previewProfile, ...payload };
    return ok({ step: "done", profile: previewProfile, skipped: [] });
  }
  if (clean === "/onboarding") return ok({ step: "done", profile: previewProfile, skipped: [] });
  if (clean === "/me") return ok({ user: DEMO_USER, profile: previewProfile });
  if (clean === "/agent/status") return ok({ dailyCap: previewSettings.dailyLimit, usedToday: 6, liveSubmit: true });

  if (clean === "/profile" && method === "PUT") {
    previewProfile = { ...previewProfile, ...(body as Partial<Profile>) };
    return ok(previewProfile);
  }
  if (clean === "/profile/answers" && method === "GET") return ok(previewAnswers);
  if (clean.startsWith("/profile/answers/") && method === "PATCH") {
    const id = decodeURIComponent(clean.split("/").pop() ?? "");
    const ans = (body as { answer?: string })?.answer ?? "";
    previewAnswers = previewAnswers.map((a) => (a.id === id ? { ...a, answer: ans } : a));
    return ok(previewAnswers.find((a) => a.id === id) ?? previewAnswers[0]);
  }
  if (clean.startsWith("/profile/answers/") && method === "DELETE") {
    const id = decodeURIComponent(clean.split("/").pop() ?? "");
    previewAnswers = previewAnswers.filter((a) => a.id !== id);
    return ok({ ok: true });
  }
  if (clean === "/profile/originals") return ok([]);
  if (clean === "/profile/resume" || clean === "/profile/resume-file") {
    return ok({ note: null, profilePatch: {}, nodes: previewGraph.nodes });
  }

  if (clean === "/lanes" && method === "GET") return ok(previewLanes);
  if (clean === "/lanes" && method === "PUT") {
    const incoming = (body as (Omit<Lane, "id"> & { id: string | null })[]) ?? [];
    previewLanes = incoming.map((l, i) => ({ ...l, id: l.id ?? `lane-${Date.now()}-${i}` }));
    return ok(previewLanes);
  }

  if (clean === "/queue") {
    const entries = DEMO_SHORTLIST.map((entry, i) => ({
      ...entry, flags: {}, matched: DEMO_JOBS[i]?.match?.explanation.matched.map((m) => m.requirement) ?? [],
      missing: [], application: null, lane: i === 0 ? "auto" : "review",
      laneReason: i === 0 ? null : i === 1 ? "Unlisted salary" : "Stretch",
    })).filter((e) => !removedMatches.has(e.jobId));
    return ok({
      calibration: { used: 6, target: 5, unlocked: true },
      autopilot: { enabled: true, paused: previewSettings.paused },
      dailyCap: { used: 6, limit: previewSettings.dailyLimit },
      ready: [{ id: "app-notion", title: "Product Engineer, Workspace", companyName: "Notion" }],
      laneA: entries.filter((e) => e.lane === "auto"), laneB: entries.filter((e) => e.lane === "review"),
    });
  }
  if (clean === "/shortlist") return ok(DEMO_SHORTLIST);
  if (clean === "/shortlist/maybe") {
    const maybe = DEMO_JOBS.slice(5).map((j, i) => ({
      id: `sl-m-${i}`,
      jobId: j.job.id,
      fit: j.match?.score ?? 0.79,
      reasons: j.match?.explanation.reasons ?? [],
      status: "maybe",
      createdAt: j.job.postedAt ?? hoursAgo(12),
      widenedBy: j.match?.widenedBy ?? "Location widened",
      locationNames: j.locationNames ?? [],
      job: j.job,
    }));
    return ok(maybe);
  }
  if (clean === "/shortlist/meta") return ok({ total: DEMO_SHORTLIST.length, widened: [], lanesMatched: DEMO_SHORTLIST.length, poolUsed: false });
  if (clean.startsWith("/shortlist/") && clean.endsWith("/dismiss")) {
    removedMatches.add(clean.split("/")[2]!);
    return ok({ ok: true, reason: null, addedToSkipList: false });
  }

  if (clean === "/jobs") {
    const q = (qs.get("q") ?? "").toLowerCase();
    const view = qs.get("view") ?? "best";
    const remote = qs.get("remote") === "true";
    const loc = (qs.get("location") ?? "").toLowerCase();
    let list = [...previewJobs];
    if (view === "discover") {
      const order = Object.keys(DEMO_PICKS);
      list = list.filter((x) => DEMO_PICKS[x.job.id] && !removedMatches.has(x.job.id)).map((x) => ({ ...x, pick: DEMO_PICKS[x.job.id] }))
        .sort((a, b) => order.indexOf(a.job.id) - order.indexOf(b.job.id));
    }
    if (view === "new") {
      const mine = demoPreferences();
      const chosen = (key: "roles" | "places") => (qs.get(key) === "mine" ? mine[key] : (qs.get(key) ?? "").split("|").filter(Boolean));
      list = list.filter((x) => demoFits(x.job, chosen("roles"), chosen("places")));
    }
    if (view === "best") list = list.filter((x) => (x.match?.score ?? 0) >= 0.82);
    if (view === "saved") list = list.filter((x) => x.saved);
    if (remote) list = list.filter((x) => x.job.remote);
    if (loc) list = list.filter((x) => (x.job.location ?? "").toLowerCase().includes(loc));
    if (q) list = list.filter((x) => `${x.job.companyName} ${x.job.title} ${x.job.location ?? ""}`.toLowerCase().includes(q));
    return ok(list);
  }
  if (clean === "/jobs/preferences") return ok(demoPreferences());
  if (clean === "/jobs/picks-status") {
    const picks = Object.entries(DEMO_PICKS).filter(([id]) => !removedMatches.has(id)).map(([, pick]) => pick);
    return ok({
      total: picks.length, strong: picks.filter((p) => p.label === "strong").length, related: picks.filter((p) => p.kind === "related").length,
      checked: 214, lookedAt: new Date().toISOString(), rolesFrom: demoPreferences().from, roles: demoPreferences().roles,
    });
  }
  if (clean === "/jobs/summary") return ok({ open: 21840, newToday: 412, fitsLanes: 18, hasLanes: true });
  if (clean === "/jobs/locations") {
    return ok({
      locations: [
        { name: "Remote (US)", count: 8420 },
        { name: "San Francisco, CA", count: 4310 },
        { name: "New York, NY", count: 3890 },
        { name: "Seattle, WA", count: 1620 },
        { name: "Austin, TX", count: 1140 },
      ],
    });
  }
  if (clean.startsWith("/jobs/") && clean.endsWith("/preview")) return ok(DEMO_JOB_PREVIEW);
  if (clean.startsWith("/jobs/") && clean.endsWith("/description")) return ok({ state: "unavailable" });
  if (clean.startsWith("/jobs/") && clean.endsWith("/save")) {
    const id = decodeURIComponent(clean.split("/")[2] ?? "");
    const on = method !== "DELETE";
    previewJobs = previewJobs.map((j) => (j.job.id === id ? { ...j, saved: on } : j));
    return ok({ saved: on });
  }
  if (clean.startsWith("/jobs/")) {
    const id = decodeURIComponent(clean.split("/")[2] ?? "");
    const item = previewJobs.find((j) => j.job.id === id) ?? previewJobs[0]!;
    return ok({
      job: {
        ...item.job,
        saved: item.saved,
        company: { name: item.job.companyName, website: `https://${item.job.companyName.toLowerCase()}.com`, logoUrl: null, size: "250–1,000 employees", about: `${item.job.companyName} builds modern developer and product software.` },
        requirements: {
          skills: [
            { name: "TypeScript", required: true },
            { name: "React", required: true },
            { name: "System Architecture", required: true },
            { name: "Design Systems", required: false },
          ],
          seniority: "Senior / Staff",
          roleFamily: "Product Engineering",
          mustHaves: ["5+ years shipping production TypeScript & React", "Strong product intuition and performance discipline"],
          niceToHaves: ["Experience with real-time sync or high-throughput web apps"],
          disqualifiers: [],
          summary: item.job.descriptionText,
        },
      },
      match: item.match,
    });
  }

  if (clean === "/applications" && method === "GET") return ok(previewApps);
  if (clean === "/applications" && method === "POST") {
    const jobId = (body as { jobId?: string })?.jobId ?? "job-linear";
    const found = previewJobs.find((j) => j.job.id === jobId) ?? previewJobs[0]!;
    const newApp: ApplicationRow = {
      application: {
        id: `app-${Date.now()}`,
        jobId: found.job.id,
        status: "applying",
        pendingQuestions: [],
        receipt: null,
        error: null,
        preparedAt: new Date().toISOString(),
        approvedAt: new Date().toISOString(),
        submittedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      job: found.job,
      resume: { id: `res-${Date.now()}`, pages: 1, createdAt: new Date().toISOString(), changes: [] },
    };
    removedMatches.add(jobId);
    if (!(body as { send?: boolean })?.send) {
      newApp.application.status = "prepared";
      newApp.application.approvedAt = null;
    }
    previewApps = [newApp, ...previewApps];
    return ok(newApp.application);
  }
  if (clean === "/applications/activity") return ok(DEMO_ACTIVITY_90D);
  if (clean === "/applications/flow") return ok(DEMO_FLOW);
  if (clean.startsWith("/applications/") && clean.endsWith("/outcomes")) {
    const id = decodeURIComponent(clean.split("/")[2] ?? "");
    const state = id === "app-stripe" ? "interview" : id === "app-databricks" ? "reply" : "pending";
    return ok({ applicationId: id, submittedAt: daysAgo(2), confirmedAt: daysAgo(2), state, outcomes: [] });
  }
  if (clean.startsWith("/applications/") && clean.endsWith("/answer")) {
    const id = decodeURIComponent(clean.split("/")[2] ?? "");
    previewApps = previewApps.map((r) => (r.application.id === id ? { ...r, application: { ...r.application, status: "applying", pendingQuestions: [] } } : r));
    return ok({ ok: true, status: "applying" });
  }
  if (clean.startsWith("/applications/") && (clean.endsWith("/approve") || clean.endsWith("/retry") || clean.endsWith("/cancel") || clean.endsWith("/code") || clean.endsWith("/marked-sent"))) {
    return ok({ ok: true, status: "submitted" });
  }
  if (clean.startsWith("/applications/")) {
    const id = decodeURIComponent(clean.split("/")[2] ?? "");
    return ok(demoApplicationDetail(id));
  }

  if (clean === "/outcomes/summary") return ok(DEMO_OUTCOME_SUMMARY);

  if (clean === "/inbox/address") return ok({ ...DEMO_INBOX_ADDRESS, settings: previewInboxSettings });
  if (clean === "/inbox/settings" && method === "PUT") {
    previewInboxSettings = { ...previewInboxSettings, ...(body as Partial<InboxSettings>) };
    return ok({ settings: previewInboxSettings });
  }
  if (clean === "/inbox") return ok(DEMO_INBOX_MESSAGES);
  if (clean.startsWith("/inbox/")) {
    const id = decodeURIComponent(clean.split("/")[2] ?? "");
    return ok(DEMO_INBOX_MESSAGES.find((m) => m.id === id) ?? DEMO_INBOX_MESSAGES[0]);
  }

  if (clean === "/graph" && method === "GET") return ok(previewGraph);
  if (clean === "/graph/review" && method === "GET") return ok({ points: [] });
  if (clean === "/graph/facts" && method === "POST") {
    const text = (body as { text?: string })?.text ?? "";
    const id = `n-fact-${Date.now()}`;
    previewGraph = {
      nodes: [
        ...previewGraph.nodes,
        {
          id,
          type: "metric",
          label: text.slice(0, 48),
          props: { title: text.slice(0, 48), org: "Added by you", statement: text, skills: ["TypeScript"] },
          startDate: "2026-12",
          endDate: null,
          origin: { kind: "user", ref: null, label: null },
        },
      ],
      edges: [...previewGraph.edges, { id: `e-${Date.now()}`, src: id, dst: "skill:typescript", type: "proves" }],
    };
    return ok({ nodesCreated: 1, note: null });
  }
  if (clean.startsWith("/graph/nodes/") && method === "PATCH") {
    const id = decodeURIComponent(clean.split("/").pop() ?? "");
    const patch = (body as Record<string, unknown>) ?? {};
    previewGraph = {
      ...previewGraph,
      nodes: previewGraph.nodes.map((n) =>
        n.id === id
          ? {
              ...n,
              label: typeof patch.title === "string" ? patch.title : n.label,
              props: {
                ...n.props,
                ...(typeof patch.title === "string" ? { title: patch.title } : {}),
                ...(patch.org !== undefined ? { org: patch.org as string | undefined } : {}),
                ...(typeof patch.statement === "string" ? { statement: patch.statement } : {}),
              },
            }
          : n
      ),
    };
    return ok({ node: previewGraph.nodes.find((n) => n.id === id) });
  }
  if (clean.startsWith("/graph/nodes/") && method === "DELETE") {
    const id = decodeURIComponent(clean.split("/").pop() ?? "");
    previewGraph = {
      nodes: previewGraph.nodes.filter((n) => n.id !== id),
      edges: previewGraph.edges.filter((e) => e.src !== id && e.dst !== id),
    };
    return ok({ ok: true });
  }
  if (clean === "/graph/sources" && method === "GET") return ok({ sources: previewSources });
  if (clean === "/graph/sources" && method === "POST") {
    const { kind, value } = (body as { kind: GraphSource["kind"]; value: string }) ?? { kind: "site", value: "" };
    const src: GraphSource = { id: `src-${Date.now()}`, kind, value, status: "done", error: null, factsAdded: 1, lastReadAt: new Date().toISOString(), createdAt: new Date().toISOString() };
    previewSources = [...previewSources, src];
    return ok({ source: src });
  }
  if (clean.startsWith("/graph/sources/") && method === "DELETE") {
    const id = decodeURIComponent(clean.split("/").pop() ?? "");
    previewSources = previewSources.filter((s) => s.id !== id);
    return ok({ ok: true, factsRemoved: 0 });
  }

  if (clean === "/nori/settings" && method === "GET") return ok({ settings: previewSettings });
  if (clean === "/nori/settings" && method === "PUT") {
    previewSettings = { ...previewSettings, ...(body as Partial<NoriSettings>) };
    return ok({ settings: previewSettings });
  }
  if (clean === "/nori/schedule") return ok({ schedule: DEMO_NORI_SCHEDULE });
  if (clean === "/nori/batches" && method === "GET") return ok({ batches: [previewBatch] });
  if (clean === "/nori/batches" && method === "POST") {
    previewBatch = { ...previewBatch, status: "running" };
    return ok({ batch: previewBatch, added: 5, skipped: [] });
  }
  if (clean.startsWith("/nori/batches/") && clean.endsWith("/stop")) {
    previewBatch = { ...previewBatch, status: "stopped" };
    return ok({ ok: true });
  }
  if (clean === "/nori/needs-you") return ok({ items: DEMO_NEEDS_YOU });
  if (clean === "/nori/decisions") return ok({ aggressiveness: previewSettings.aggressiveness, weekUsed: 18, weekLeft: 42, decisions: DEMO_NORI_DECISIONS });
  if (clean === "/nori/chat" && method === "GET") return ok({ messages: previewChat });
  if (clean === "/nori/chat" && method === "POST") {
    const msgText = (body as { message?: string })?.message ?? "";
    const userMsg: NoriMessage = { id: `u-${Date.now()}`, role: "user", text: msgText, actions: [], createdAt: new Date().toISOString() };
    let replyText = `Understood — updated your preferences for "${msgText}".`;
    if (/pause/i.test(msgText)) {
      previewSettings = { ...previewSettings, paused: true };
      replyText = "Paused autopilot immediately. Nothing will send until you say resume.";
    } else if (/resume|start/i.test(msgText)) {
      previewSettings = { ...previewSettings, paused: false };
      replyText = "Resumed autopilot. Next batch continues in 5 minutes.";
    } else if (/limit|cap/i.test(msgText)) {
      const n = Number(msgText.match(/\d+/)?.[0] ?? 25);
      previewSettings = { ...previewSettings, dailyLimit: Math.min(100, Math.max(1, n)) };
      replyText = `Updated your daily limit to ${previewSettings.dailyLimit} applications per day.`;
    }
    const noriMsg: NoriMessage = {
      id: `n-${Date.now() + 1}`,
      role: "nori",
      text: replyText,
      actions: [{ kind: "rule", summary: replyText, undoId: `undo-${Date.now()}` }],
      createdAt: new Date().toISOString(),
    };
    previewChat = [...previewChat, userMsg, noriMsg];
    return ok({ message: userMsg, reply: noriMsg });
  }
  if (clean.startsWith("/nori/chat/undo/")) return ok({ ok: true, summary: "Undid last change" });

  if (clean === "/channels/telegram/link" && method === "POST") {
    return ok({
      code: "DEMO-8421",
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      botUsername: "Nori_Note_bot",
      link: "https://t.me/Nori_Note_bot?start=DEMO-8421",
    });
  }
  if (clean === "/channels/telegram") return ok(DEMO_TELEGRAM);
  if (clean === "/ops/overview") {
    const days = Math.min(30, Math.max(7, Number(new URL(path, "http://local").searchParams.get("days") ?? 14)));
    const modelTemplates = [
      { model: "gpt-4.1", usdWeight: 0.435, tokWeight: 0.185, promptRatio: 0.72, cacheRatio: 0.34, callsPer100k: 32 },
      { model: "gpt-4.1-mini", usdWeight: 0.399, tokWeight: 0.627, promptRatio: 0.79, cacheRatio: 0.41, callsPer100k: 75 },
      { model: "user-sessions (tailor/chat/graph)", usdWeight: 0.147, tokWeight: 0.051, promptRatio: 0.68, cacheRatio: 0.12, callsPer100k: 238 },
      { model: "text-embedding-3-small", usdWeight: 0.019, tokWeight: 0.137, promptRatio: 1.0, cacheRatio: 0.0, callsPer100k: 645 },
    ];
    const dailySeries = [] as Array<{ date: string; submitted: number; failed: number; needsUser: number; signups: number; tokens: number; usd: number }>;
    const dailyBreakdown = [] as Array<{
      date: string;
      calls: number;
      promptTokens: number;
      completionTokens: number;
      cachedTokens: number;
      tokens: number;
      usd: number;
      models: Array<{ model: string; calls: number; promptTokens: number; completionTokens: number; cachedTokens: number; tokens: number; usd: number }>;
    }>;

    for (let idx = 0; idx < days; idx++) {
      const i = days - 1 - idx;
      const d = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
      const wave = Math.sin((idx + 2) * 0.65);
      const submitted = Math.max(18, Math.round(58 + wave * 22 + (idx % 4) * 5));
      const failed = Math.max(2, Math.round(7 - wave * 2 + (idx % 3)));
      const needsUser = Math.max(4, Math.round(13 + Math.cos(idx * 0.5) * 4));
      const signups = Math.max(6, Math.round(24 + wave * 9 + (idx % 5) * 2));
      const dayTokensBase = Math.round(1_320_000 + wave * 340_000 + (idx % 4) * 115_000);
      const dayUsdBase = Number((dayTokensBase * 0.00000148).toFixed(4));

      const models = modelTemplates.map((tpl, mIdx) => {
        const jitter = 1 + Math.sin(idx * 0.9 + mIdx * 1.4) * 0.12;
        const tokens = Math.max(12_000, Math.round(dayTokensBase * tpl.tokWeight * jitter));
        const promptTokens = Math.round(tokens * tpl.promptRatio);
        const completionTokens = Math.max(0, tokens - promptTokens);
        const cachedTokens = Math.round(promptTokens * tpl.cacheRatio);
        const calls = Math.max(12, Math.round((tokens / 100_000) * tpl.callsPer100k));
        const usd = Number((dayUsdBase * tpl.usdWeight * jitter).toFixed(4));
        return { model: tpl.model, calls, promptTokens, completionTokens, cachedTokens, tokens, usd };
      }).sort((a, b) => b.usd - a.usd);

      const totalTokens = models.reduce((s, m) => s + m.tokens, 0);
      const totalPrompt = models.reduce((s, m) => s + m.promptTokens, 0);
      const totalCompletion = models.reduce((s, m) => s + m.completionTokens, 0);
      const totalCached = models.reduce((s, m) => s + m.cachedTokens, 0);
      const totalCalls = models.reduce((s, m) => s + m.calls, 0);
      const totalUsd = Number(models.reduce((s, m) => s + m.usd, 0).toFixed(4));

      dailySeries.push({ date: d, submitted, failed, needsUser, signups, tokens: totalTokens, usd: totalUsd });
      dailyBreakdown.push({
        date: d,
        calls: totalCalls,
        promptTokens: totalPrompt,
        completionTokens: totalCompletion,
        cachedTokens: totalCached,
        tokens: totalTokens,
        usd: totalUsd,
        models,
      });
    }

    const last7 = dailyBreakdown.slice(-7);
    const byModelMap = new Map<string, { model: string; calls: number; promptTokens: number; completionTokens: number; cachedTokens: number; tokens: number; usd: number }>();
    for (const day of last7) {
      for (const m of day.models) {
        const cur = byModelMap.get(m.model) ?? { model: m.model, calls: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0, tokens: 0, usd: 0 };
        cur.calls += m.calls;
        cur.promptTokens += m.promptTokens;
        cur.completionTokens += m.completionTokens;
        cur.cachedTokens += m.cachedTokens;
        cur.tokens += m.tokens;
        cur.usd = Number((cur.usd + m.usd).toFixed(4));
        byModelMap.set(m.model, cur);
      }
    }
    const byModel = [...byModelMap.values()].sort((a, b) => b.usd - a.usd);
    const tokens7d = byModel.reduce((s, m) => s + m.tokens, 0);
    const promptTokens7d = byModel.reduce((s, m) => s + m.promptTokens, 0);
    const completionTokens7d = byModel.reduce((s, m) => s + m.completionTokens, 0);
    const cachedTokens7d = byModel.reduce((s, m) => s + m.cachedTokens, 0);
    const calls7d = byModel.reduce((s, m) => s + m.calls, 0);
    const usd7d = Number(byModel.reduce((s, m) => s + m.usd, 0).toFixed(4));
    const lastDay = dailyBreakdown[dailyBreakdown.length - 1] ?? {
      date: new Date().toISOString().slice(0, 10),
      calls: 0,
      promptTokens: 0,
      completionTokens: 0,
      cachedTokens: 0,
      tokens: 0,
      usd: 0,
      models: [],
    };

    return ok({
      generatedAt: new Date().toISOString(),
      windowDays: days,
      services: [
        { id: "postgres", name: "PostgreSQL + pgvector", category: "core", status: "operational", latencyMs: 11, detail: "11ms ping · 21,840 open US jobs" },
        { id: "openai", name: "OpenAI Models", category: "ai", status: "operational", latencyMs: 420, detail: `$${lastDay.usd.toFixed(2)} today · 184 specs/1h (0% fallback)` },
        { id: "playwright", name: "Playwright Apply Pool", category: "core", status: "operational", latencyMs: null, detail: "9 active · 89% 7d fill rate" },
        { id: "resend", name: "Resend Email", category: "messaging", status: "operational", latencyMs: 95, detail: "Auth & reply forwarding active" },
        { id: "inbound", name: "Cloudflare Inbound", category: "messaging", status: "operational", latencyMs: 38, detail: "146 msgs / 24h · 0 HMAC drops" },
        { id: "telegram", name: "Telegram Bot", category: "messaging", status: "operational", latencyMs: 118, detail: "@Nori_Note_bot · 412 linked" },
        { id: "s3", name: "S3 Artifact Storage", category: "storage", status: "operational", latencyMs: 64, detail: "PDFs & receipts synced" },
        { id: "brandfetch", name: "Brandfetch Logos", category: "data", status: "operational", latencyMs: 52, detail: "CDN enabled · 94% cache hit" },
      ],
      users: { total: 1248, verified: 1049, verifiedPct: 84, onboarded: 912, new24h: 42, new7d: 268, active7d: 584, telegramLinked: 412 },
      onboarding: {
        steps: [
          { step: "resume", label: "1. Resume Upload", reached: 1248, currentHere: 142, pctOfTotal: 100 },
          { step: "contact", label: "2. Contact Info", reached: 1106, currentHere: 58, pctOfTotal: 89 },
          { step: "authorization", label: "3. Work Auth", reached: 1048, currentHere: 64, pctOfTotal: 84 },
          { step: "screening", label: "4. Screening", reached: 984, currentHere: 31, pctOfTotal: 79 },
          { step: "attestations", label: "5. Attestations", reached: 953, currentHere: 19, pctOfTotal: 76 },
          { step: "preferences", label: "6. Job Preferences", reached: 934, currentHere: 22, pctOfTotal: 75 },
          { step: "done", label: "Completed", reached: 912, currentHere: 912, pctOfTotal: 73 },
        ],
      },
      outcomes: {
        submittedTotal: 7180,
        confirmedTotal: 6390,
        confirmationRatePct: 89.0,
        replies: 614,
        interviews: 248,
        rejections: 1120,
        offers: 29,
        interviewRatePer100: 3.45,
        inboxByKind7d: [
          { kind: "confirmation", count: 492 },
          { kind: "code", count: 218 },
          { kind: "rejection", count: 146 },
          { kind: "reply", count: 84 },
          { kind: "interview", count: 31 },
          { kind: "spam", count: 19 },
        ],
      },
      engagement: {
        shortlistReviewed7d: 3420,
        shortlistApplied7d: 2190,
        shortlistSkipped7d: 1230,
        applyRatePct: 64.0,
        topSkipReasons: [
          { reason: "wrong_level", count: 348 },
          { reason: "location", count: 294 },
          { reason: "wrong_role", count: 242 },
          { reason: "company", count: 186 },
          { reason: "pay", count: 160 },
        ],
        bookmarks7d: 612,
        chatMessages7d: 1480,
        chatUndos7d: 34,
        chatUndoRatePct: 2.8,
        tailoredResumes7d: 1940,
        graphSources: { done: 784, failed: 29, pending: 6 },
      },
      applications: {
        total: 8420,
        last24h: 314,
        fillSuccessRate7d: 89,
        statusCounts: { submitted: 7180, needs_user: 194, ready_to_finish: 68, awaiting_code: 19, applying: 9, preparing: 14, queued: 27, failed: 909 },
        byAts: [
          { ats: "greenhouse", total: 980, submitted: 882, failed: 54, needsUser: 44, successRate: 94 },
          { ats: "ashby", total: 640, submitted: 556, failed: 48, needsUser: 36, successRate: 92 },
          { ats: "lever", total: 410, submitted: 334, failed: 52, needsUser: 24, successRate: 87 },
          { ats: "workday", total: 195, submitted: 108, failed: 46, needsUser: 41, successRate: 70 },
        ],
      },
      applyHealth: {
        p50DurationSec: 21,
        p95DurationSec: 64,
        stuckCount: 2,
        activeLocks: 7,
        stuckRuns: [
          { id: "stk-1", status: "awaiting_code", atsType: "greenhouse", companyName: "Airbnb", jobTitle: "Staff Frontend Engineer", stuckMinutes: 24 },
          { id: "stk-2", status: "applying", atsType: "workday", companyName: "Salesforce", jobTitle: "Lead UI Engineer", stuckMinutes: 19 },
        ],
        pauseReasons7d: [
          { reason: "hcaptcha", count: 52 },
          { reason: "2fa_code_timeout", count: 38 },
          { reason: "custom_question", count: 34 },
          { reason: "workday_login", count: 29 },
          { reason: "turnstile", count: 14 },
        ],
      },
      inventory: {
        openUsJobs: 21840,
        newJobs24h: 1412,
        activeCompanies: 1842,
        failingCompanies: 19,
        missingDescPct7d: 1.8,
        specsTotal1h: 184,
        specsRuleBased1h: 2,
        inboundMessages24h: 146,
        lastInboundAt: hoursAgo(0.1),
        topFailingBoards: [
          { name: "Palantir", atsType: "lever", errorStreak: 7, lastError: "HTTP 429 rate limited on board poll" },
          { name: "Snowflake", atsType: "workday", errorStreak: 5, lastError: "Tenant JSON endpoint returned 503" },
          { name: "Anduril", atsType: "greenhouse", errorStreak: 4, lastError: "Connection reset during job list pagination" },
          { name: "Scale AI", atsType: "ashby", errorStreak: 3, lastError: "GraphQL timeout after 15000ms" },
        ],
      },
      missedJobs: {
        ranAt: hoursAgo(30), error: null, fileUpdatedAt: hoursAgo(41), days: 7, jobs: 262000, foundPct: 18.4, supportedPct: 57.2,
        reasons: [
          { label: "Job system not supported", jobs: 176000 },
          { label: "The job system refuses us", jobs: 24100 },
          { label: "Company not known", jobs: 9800 },
          { label: "Board not read for 2 days", jobs: 3900 },
        ],
        systems: [
          { system: "workday", jobs: 65300, sampled: 200, foundPct: 41, mainReason: "The job system refuses us" },
          { system: "phenom", jobs: 32300, sampled: 0, foundPct: null, mainReason: "Job system not supported" },
          { system: "greenhouse", jobs: 9000, sampled: 200, foundPct: 88, mainReason: "Company not known" },
        ],
        companies: [{ name: "Example Health", system: "workday", reason: "The job system refuses us" }],
      },
      telegramOutbox: {
        sent7d: 2840,
        pending: 12,
        failed7d: 6,
        skipped7d: 94,
        deliveryRatePct: 99.8,
        recentFailures: [
          { id: "tg-1", kind: "digest", error: "403 Forbidden: bot was blocked by the user", attempts: 3, createdAt: hoursAgo(1.4) },
          { id: "tg-2", kind: "strong_fit", error: "429 Too Many Requests: retry after 8", attempts: 2, createdAt: hoursAgo(5.8) },
        ],
      },
      ai: {
        configured: true,
        tokens24h: lastDay.tokens,
        tokens7d,
        promptTokens7d,
        completionTokens7d,
        cachedTokens7d,
        cacheHitRatePct: promptTokens7d > 0 ? Number(((cachedTokens7d / promptTokens7d) * 100).toFixed(1)) : 0,
        calls7d,
        usd24h: lastDay.usd,
        usd7d,
        projectedMonthlyUsd: Number(((usd7d / 7) * 30).toFixed(2)),
        costPerSubmittedApp: Number((usd7d / 1880).toFixed(4)),
        byModel,
        dailyBreakdown,
      },
      dailySeries,
      recentErrors: [
        { id: "err-1", atsType: "workday", companyName: "Datadog", jobTitle: "Staff UI Engineer", error: "Employer bot-check wall before tenant wizard — parked for user finish", updatedAt: hoursAgo(0.3) },
        { id: "err-2", atsType: "greenhouse", companyName: "Stripe", jobTitle: "Staff Frontend Engineer", error: "Verification code did not arrive within 180s timeout window", updatedAt: hoursAgo(1.1) },
        { id: "err-3", atsType: "ashby", companyName: "Ramp", jobTitle: "Senior Product Engineer", error: "Custom radio question required manual selection (saved to Needs You)", updatedAt: hoursAgo(2.4) },
        { id: "err-4", atsType: "lever", companyName: "Figma", jobTitle: "Software Engineer, Design Systems", error: "hCaptcha challenge presented on submit click", updatedAt: hoursAgo(3.8) },
        { id: "err-5", atsType: "workday", companyName: "Cloudflare", jobTitle: "Systems UI Engineer", error: "Account creation required by Workday tenant", updatedAt: hoursAgo(5.2) },
      ],
      apiTelemetry: {
        uptimeSec: 412_800,
        requests1h: 4_820,
        status2xx: 4_692,
        status4xx: 118,
        status429: 14,
        status5xx: 10,
        errorRate5xxPct: 0.21,
        p50Ms: 28,
        p95Ms: 142,
        p99Ms: 318,
        topRoutes: [
          { route: "GET /api/jobs", requests: 1420, errors5xx: 0, rate429: 2, p50Ms: 34, p95Ms: 148 },
          { route: "GET /api/shortlist", requests: 940, errors5xx: 0, rate429: 0, p50Ms: 26, p95Ms: 92 },
          { route: "GET /api/applications", requests: 780, errors5xx: 1, rate429: 0, p50Ms: 21, p95Ms: 74 },
          { route: "POST /api/nori/chat", requests: 410, errors5xx: 4, rate429: 6, p50Ms: 118, p95Ms: 410 },
          { route: "POST /api/applications", requests: 340, errors5xx: 2, rate429: 4, p50Ms: 42, p95Ms: 186 },
          { route: "POST /api/inbound/email", requests: 190, errors5xx: 0, rate429: 0, p50Ms: 19, p95Ms: 65 },
          { route: "POST /api/auth/login", requests: 165, errors5xx: 0, rate429: 2, p50Ms: 64, p95Ms: 130 },
        ],
      },
      workerFreshness: [
        { id: "scraper", label: "Job Board Scraper", lastAt: hoursAgo(0.15), staleAfterMin: 180, status: "fresh" },
        { id: "specs", label: "Spec Extractor (understand.job)", lastAt: hoursAgo(0.08), staleAfterMin: 180, status: "fresh" },
        { id: "apply", label: "Playwright Apply Runner", lastAt: hoursAgo(0.04), staleAfterMin: 60, status: "fresh" },
        { id: "telegram", label: "Telegram Outbox Sender", lastAt: hoursAgo(0.22), staleAfterMin: 180, status: "fresh" },
        { id: "inbound", label: "Inbound Mail Classifier", lastAt: hoursAgo(0.1), staleAfterMin: 360, status: "fresh" },
      ],
      security: {
        production: true,
        trustProxy: true,
        allowRealSubmit: true,
        opsTokenConfigured: true,
        inboundSecretConfigured: true,
        resendConfigured: true,
        telegramConfigured: true,
        s3Configured: true,
      },
    });
  }
  if (clean === "/auth/sessions") {
    return ok([
      { id: "ses-1", current: true, device: "Chrome on Windows · San Francisco, US", createdAt: daysAgo(3), expiresAt: daysAgo(-27) },
      { id: "ses-2", current: false, device: "Safari on iPhone · San Francisco, US", createdAt: daysAgo(8), expiresAt: daysAgo(-22) },
    ]);
  }

  return ok({});
}

