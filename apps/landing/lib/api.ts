import type { Sending } from "./sending";
import { isDevPreview } from "./dev-preview";

/**
 * The `apps/api` calls the app makes (auth spec section 9, onboarding spec section 8). The browser talks to the API
 * directly, with its session cookie (httpOnly, set by the API), so the API's WEB_URL must be this app's origin.
 */
export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000").replace(/\/+$/, "");

export const OFFLINE = "Couldn't reach Nori. Check your connection and try again.";

/**
 * A request that never got an answer. Against a local API that is almost never the person's connection: the API is not
 * running, or it refuses this site because its WEB_URL is another address (CORS), so say which.
 */
export const UNREACHABLE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(API_URL)
  ? `Couldn't reach the API at ${API_URL}. Check that it's running and that its WEB_URL is this site's address.`
  : OFFLINE;

/** The API's `userView`. */
export type User = { id: string; email: string; name: string | null; emailVerifiedAt: string | null; createdAt: string };

/** The onboarding steps, in order (`ONBOARDING_STEPS` in apps/api). */
export type StepId = "resume" | "contact" | "authorization" | "screening" | "attestations" | "preferences";
export type Progress = StepId | "done";

/** The kinds of attestation a form asks for (`ATTESTATIONS` in packages/answers). */
export const ATTESTATIONS = ["privacy", "demographic_data", "retention", "accuracy", "background_check", "ai_policy", "recording", "arbitration", "contact", "terms"] as const;
export type Attestation = (typeof ATTESTATIONS)[number];

/** The parts of the API's `toProfile` that onboarding reads. */
export type Profile = {
  fullName: string | null;
  /** As forms get them: worked out from the full name unless the person set them. */
  firstName?: string | null;
  lastName?: string | null;
  email: string | null;
  phone: string | null;
  linkedin: string | null;
  website: string | null;
  github: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  address?: string | null;
  zip?: string | null;
  pronouns: string | null;
  workAuth: { authorizedUS?: boolean; needsSponsorship?: boolean; status?: string; visaType?: string };
  willingToRelocate: boolean | null;
  worksOnSite?: boolean | null;
  listsAllEmployers?: boolean | null;
  remotePreference: string | null;
  heardAbout: string | null;
  salaryExpectation: { amount: number; currency?: string; period?: string } | null;
  earliestStartDate: string | null;
  noticePeriodWeeks: number | null;
  yearsExperience?: number | null;
  seniority?: "intern" | "entry" | "mid" | "senior" | "staff" | "manager" | null;
  targetSeniorities?: NonNullable<Profile["seniority"]>[];
  eeo: Record<string, string>;
  securityClearance: string | null;
  over18: boolean | null;
  /** The person's answer per kind of form attestation; null is not answered (Nori asks). */
  attestations: Record<Attestation, boolean | null>;
  preferences: { titles?: string[]; locations?: string[]; remote?: "only" | "ok" | "no"; salaryMin?: number; excludeCompanies?: string[] };
  /** The personal-fact steps skipped in onboarding, still unanswered (empty once answered). */
  onboarding?: { step: Progress; completedAt: string | null; skipped: StepId[] };
  rawResumeText: string | null;
  location: string | null;
  /** The daily limit in force today: the person's own, or the default 25 when they set none (Never 0). */
  autoApplyDailyCap: number;
};

/** One node of the career graph (`buildGraphView` in apps/api). Skills carry `years`, `current` and `lastUsed`. */
export type ReviewPoint = { id: string; source: string; sourceRef: string | null; title: string; text: string; skills: string[]; sourceQuote: string | null; replaces: string | null; org: string | null; startDate: string | null; endDate: string | null };
export type GraphNode = {
  supports?: { id: string; source: string; revision: number; sourceRef: string | null; sourceQuote: string | null }[];
  periods?: NodePatch["periods"];
  id: string;
  type: string;
  label: string;
  props: { title?: string; org?: string; statement?: string; skills?: string[]; years?: number; current?: boolean; lastUsed?: string; group?: string };
  startDate: string | null;
  endDate: string | null;
  /** "your resume" or "a fact you added"; null for skills. */
  source?: string | null;
  sourceQuote?: string | null;
  /** Where a card came from: `label` is the resume line it quotes, the repo as owner/name, or the site's host. Null for skills. */
  origin?: { kind: "resume" | "user" | GraphSource["kind"]; ref: string | null; label: string | null } | null;
};
export type GraphEdge = { id: string; src: string; dst: string; type: string };
/** A source the person named for their graph (`GET /api/graph/sources`). LinkedIn links are kept, never read. */
export type GraphSource = { incomplete?: boolean; id: string; kind: "github" | "site" | "linkedin" | "linkedin_export" | "linkedin_api" | "portfolio_firecrawl" | "web_exa" | "orcid"; value: string; status: "pending" | "reading" | "done" | "failed"; error: string | null; factsAdded: number; lastReadAt: string | null; createdAt: string };
/** `PATCH /api/graph/nodes/:id`: any of these; null clears `org` or a date (`endDate: null` is "still doing it"). */
export type NodePatch = { periods?: { skill: string; startDate: string; endDate: string | null }[]; title?: string; org?: string | null; statement?: string; skills?: string[]; startDate?: string | null; endDate?: string | null };

/** What reading a resume returns (`IngestResult`). */
export type Ingest = {
  note: string | null;
  profilePatch: Partial<Pick<Profile, "fullName" | "email" | "phone" | "linkedin" | "github" | "website">> & { location?: string };
  nodes: GraphNode[];
};

export type Lane = { id: string; name: string; titles: string[]; locations: string[]; remote: boolean; minFit: number; enabled: boolean };

/** A job as the API sends it (`toJob`). `companyLogoUrl`: a Brandfetch CDN logo, or null (see CompanyLogo). */
export type Job = { id: string; companyName: string; companyLogoUrl?: string | null; title: string; location: string | null; remote: boolean | null; descriptionText?: string; applyUrl: string; postedAt: string | null; firstSeenAt?: string; closedAt?: string | null; atsType?: string; pay?: JobPay | null; employmentType?: EmploymentType | null; workplace?: Workplace | null };
/** What the listing states (null when it doesn't; never estimated). */
export type JobPay = { min: number | null; max: number | null; currency: "USD" | "EUR" | "GBP" | "CAD"; period: "year" | "month" | "hour" };
export type EmploymentType = "full_time" | "part_time" | "contract" | "internship" | "temporary";
export type Workplace = "remote" | "hybrid" | "onsite";
/** The employer, on GET /api/jobs/:id (size and about are null until collected). */
export type JobCompany = { name: string; website: string | null; logoUrl: string | null; size: string | null; about: string | null };
/** GET /api/jobs/:id/preview, the Jobs page's Review tab: the form's questions and what Nori would put in. */
export type PreviewQuestion = { key: string; label: string; type: string; required: boolean; status: "ready" | "ask" | "skip"; answer: string | null; source: string | null };
export type JobPreview =
  | { available: true; ats: string; questions: PreviewQuestion[]; counts: { total: number; ready: number; ask: number; skip: number } }
  | { available: false; ats: string | null; reason: string };

/** How the person's profile meets a job (`toMatch` in apps/api): requirements they cover and don't, and the reasons. */
export type Match = {
  jobId: string;
  score: number;
  explanation: { matched: { requirement: string; label: string; required: boolean }[]; missing: { requirement: string; required: boolean }[]; reasons: string[] };
  widenedBy: string | null;
  computedAt: string;
};
/** What a job asks for (`toRequirements`), on GET /api/jobs/:id; null until the job has been read. */
export type Requirements = {
  skills: { name: string; required: boolean }[];
  seniority: string | null;
  roleFamily: string | null;
  mustHaves: string[];
  niceToHaves: string[];
  disqualifiers: string[];
  summary?: string;
  responsibilities?: string[];
};
/** A row of GET /api/jobs: the job, the person's fit (null when it hasn't been scored for them) and their application. */
export type JobListItem = { job: Job; match: Match | null; applicationStatus: AppStatus | null; saved?: boolean; locations?: number; locationNames?: string[]; /** Nothing matched as typed: a near spelling. */ closeMatch?: boolean; pick?: JobPick };
/** Best Picks: why a job is on the list. `related`: close to the person's roles, not one of them. */
export type JobPick = { kind: "role" | "related"; label: "strong" | "good"; reasons: string[] };
/** `GET /api/jobs/picks-status`: how many picks, out of how many open jobs in the person's roles, and when. */
export type PicksStatus = { total: number; strong: number; related: number; checked: number; lookedAt: string | null; rolesFrom: RolesFrom; roles: string[] };
/** `GET /api/jobs/preferences`: what All Jobs opens on. No places: anywhere. */
export type SearchPreferences = { from: RolesFrom; roles: string[]; places: string[] };
export type RolesFrom = "chosen" | "resume" | "none";
/** `saved`: the person's saved jobs, newest saved first, whatever their age. `location`: the place contains it. */
export type JobsQuery = { view: "discover" | "best" | "new" | "saved"; sort?: "best" | "new"; q?: string; minScore?: number; maxAgeHours?: number; clearance?: "hide" | "show"; location?: string; remote?: boolean; onsite?: boolean; ats?: "greenhouse" | "ashby" | "lever" | "workable" | "rippling" | "workday"; lanes?: boolean; limit?: number; /** All Jobs: the person's own (`mine`), or a list. */ roles?: "mine" | string[]; places?: "mine" | string[] };

/** One row of today's shortlist (`GET /api/shortlist`). */
export type ShortlistEntry = {
  id: string;
  jobId: string;
  fit: number;
  reasons: string[];
  status: string;
  createdAt: string;
  widenedBy: string | null;
  locationNames: string[];
  job: Job;
};

export type QueueEntry = ShortlistEntry & {
  lane: "auto" | "review";
  laneReason: string | null;
  flags: { salaryState?: string; ghostRepost?: boolean; atsTier?: number };
  matched: string[];
  missing: string[];
  application: { id: string; status: AppStatus } | null;
};
export type QueueFeed = {
  calibration: { used: number; target: number; unlocked: boolean };
  dailyCap: { used: number; limit: number };
  autopilot: { enabled: boolean; paused: boolean };
  /** Applications waiting for the person to send them from their own Chrome, oldest first (Start opens them). */
  ready: { id: string; title: string; companyName: string }[];
  laneA: QueueEntry[];
  laneB: QueueEntry[];
};

export type AppStatus = "queued" | "preparing" | "prepared" | "applying" | "awaiting_code" | "submitted" | "needs_user" | "ready_to_finish" | "failed";
export type Question = { id: string; text: string; type: string; options: string[]; required: boolean };

/**
 * One question of the prepared form and the answer it will get (`review` on a prepared application). `locked`: not changed
 * here, because it is the address Nori reads, a self-identification choice from the profile, or a file.
 */
export type ReviewAnswer = Question & { value: string; noriWrote?: true; locked?: "email" | "profile" | "file" };

/** An application (`toApplication`). */
export type Application = {
  id: string;
  jobId: string;
  status: AppStatus;
  pendingQuestions: Question[];
  receipt: (Record<string, unknown> & {
    needsUser?: { kind: string; reason: string };
    sections?: { fields: { label: string; value: string }[] }[];
  }) | null;
  error: string | null;
  preparedAt: string | null;
  approvedAt: string | null;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** The Apply now batch it belongs to, if any (backend audit fix; absent until that backend is deployed). */
  batchId?: string | null;
  /** True when the worker sends it by itself once its spacing slot comes up: it doesn't wait for the person's OK. */
  /** Submit was pressed and nobody knows what became of it. Never say "nothing was sent" then: ask whether it was sent. */
  outcomeUnknown?: boolean;
  /** Submit was pressed and the person has not said it was not sent. Try again is 409 until they do. */
  pressed?: boolean;
  sendsOnItsOwn?: boolean;
  /** Every question and its answer, to check before sending. Only on one prepared application; null: the form could not be read yet. */
  review?: ReviewAnswer[] | null;
};

export type RunEvent = { id: string; ts: string; level: string; step: string; message: string };
/** The tailored resume's text (`toResume` content); bullets keep the ids that `changes` point at. */
export type ResumeContent = {
  name: string;
  contact: Record<string, unknown>;
  summary?: string;
  experience: { title: string; company: string; location: string | null; start: string | null; end: string | null; bullets: { id: string; text: string }[] }[];
  education: { school: string; degree: string | null; field: string | null; start: string | null; end: string | null }[];
  skills: { group: string; items: string[] }[];
  projects: { name: string; bullets: { id: string; text: string }[] }[];
  certifications?: string[];
};
/** `id` (for GET /resumes/:id.pdf) and `content` come with every stored resume; older callers read only `changes`. */
export type ResumeView = { id?: string; content?: ResumeContent; changes: { before: string; after: string; reason: string; bulletId?: string }[]; pages?: number; createdAt?: string;
  /** What the job asks for that the person's facts don't show; absent on resumes made before Nori checked this properly. */
  gaps?: { requirement: string; mustHave: boolean }[];
  /** The AI service was down, so every line is the person's own wording. */
  aiUnavailable?: boolean;
};
export type ApplicationDetail = {
  application: Application; job: Job; resume: ResumeView | null; events: RunEvent[];
  /** The code the employer emailed after the person pressed Submit in their Chrome, for them to type there. */
  emailedCode?: string;
};
export type AgentStatus = { dailyCap: number; usedToday: number; liveSubmit: boolean };

// Part 4b: outcomes, the numbers and the inbox (4b spec sections 3 to 5).
export type OutcomeKind = "reply" | "interview" | "rejection" | "offer";
export type OutcomeState = "pending" | OutcomeKind | "no_response";
export type Outcome = { id: string; kind: OutcomeKind; at: string; source: string; messageId: string | null };
/** `GET /api/applications/:id/outcomes`; `state` is null until it's submitted. */
export type Outcomes = { applicationId: string; submittedAt: string | null; confirmedAt: string | null; state: OutcomeState | null; outcomes: Outcome[] };
export type OutcomeStats = {
  key: string;
  applications: number;
  settled: number;
  pending: number;
  responses: number;
  interviews: number;
  rejections: number;
  offers: number;
  noResponse: number;
  /** Null when fewer than 5 are settled. */
  responseRate: number | null;
  interviewRate: number | null;
  rejectionRate: number | null;
  /** Null when fewer than 5 got a reply. */
  medianDaysToFirstReply: number | null;
  smallSample: boolean;
};
export type OutcomeLearning = {
  active: boolean;
  resolved: number;
  positive: number;
  needed: number;
  computedAt: string;
  nudges: { dimension: string; value: string; positive: number; resolved: number; delta: number }[];
};
export type CalibrationBand = {
  id: "85+" | "75-84" | "65-74" | "<65";
  label: string;
  min: number;
  max: number;
  sent: number;
  replies: number;
  interviews: number;
  offers: number;
  replyRate: number | null;
  interviewRate: number | null;
};

export type CalibrationReport = {
  totalScored: number;
  minSample: number;
  bands: CalibrationBand[];
  liftPoints: number | null;
  verdict: "predictive" | "flat" | "inverted" | "insufficient";
  summary: string;
};

export type AtsAdvanceRow = {
  ats: string;
  sent: number;
  replies: number;
  interviews: number;
  rejections: number;
  ghosted: number;
  replyRate: number | null;
  advanceRate: number | null;
  rejectionRate: number | null;
};

export type RejectionPattern = {
  dimension: "role_family" | "seniority" | "ats" | "fit_band";
  label: string;
  rejections: number;
  sent: number;
  rejectionRate: number;
};

export type PipelinePatternsReport = {
  totalSent: number;
  byAts: AtsAdvanceRow[];
  rejectionPatterns: RejectionPattern[];
  ghostExposure: {
    totalSent: number;
    repostedGhost: number;
    silentlyClosed: number;
    wastedTotal: number;
    wastedPct: number | null;
  };
  salaryGap: {
    targetAnnualUsd: number | null;
    totalJobs: number;
    disclosed: number;
    undisclosed: number;
    disclosedPct: number | null;
    belowTarget: number;
    inRange: number;
    aboveTarget: number;
    medianMidpoint: number | null;
    gapPct: number | null;
  };
};

export type SalaryBenchmark = {
  currency: "USD";
  totalJobs: number;
  sampleSize: number;
  disclosingPct: number;
  p25: number | null;
  median: number | null;
  p75: number | null;
  p90: number | null;
};

export type ClosedRoleItem = {
  id: string;
  companyId: string;
  companyName: string;
  atsType: string;
  title: string;
  location: string | null;
  applyUrl: string;
  firstSeenAt: string;
  closedAt: string;
  repostCount: number;
  isGhost: boolean;
};

export type ClosedRolesFeed = {
  since: string;
  count: number;
  roles: ClosedRoleItem[];
};

export type FollowUpItem = {
  applicationId: string;
  jobId: string;
  companyName: string;
  title: string;
  daysSinceSubmit: number;
  stage: "gentle_nudge" | "second_touch" | "close_loop";
  actionLabel: string;
  draft: string;
};

export type CompanyRedFlag = {
  companyName: string;
  severity: "high" | "medium";
  flags: string[];
  sent: number;
  replies: number;
};

export type FollowUpsResponse = {
  followUps: FollowUpItem[];
  redFlags: CompanyRedFlag[];
};

export type InterviewStory = {
  id: string;
  careerPointId: string;
  title: string;
  company: string | null;
  competencies: string[];
  situation: string;
  action: string;
  result: string;
  skills: string[];
  metrics: string[];
};

export type StoriesResponse = {
  stories: InterviewStory[];
};

export type OutcomeSummary = {
  overall: OutcomeStats;
  bySystem: OutcomeStats[];
  byRoleFamily: OutcomeStats[];
  byFitBand: OutcomeStats[];
  byResume: OutcomeStats[];
  minSample: number;
  noResponseDays: number;
  learning: OutcomeLearning | null;
};
/** A row of the applications list (`GET /api/applications`). */
export type ApplicationRow = { application: Application; job: Job; resume: ResumeView | null; saved?: boolean; match?: Match | null };

export type InboxKind = "verification_code" | "confirmation" | "recruiter_reply" | "interview" | "rejection" | "offer" | "other";
export type InboxMessage = {
  id: string;
  applicationId: string | null;
  application: { id: string; status: string; jobTitle: string; companyName: string } | null;
  fromAddress: string;
  fromName: string | null;
  subject: string;
  bodyText: string;
  receivedAt: string;
  kind: InboxKind;
  code: string | null;
  verificationLink: string | null;
  links: string[];
  attachments: { filename: string; contentType: string; size: number }[];
  spam: boolean;
  /** When an application run took this message's code or link; null when Nori never used it. */
  usedAt: string | null;
  forwardedAt?: string | null;
  /** It should have gone to the person's own email and did not. */
  forwardFailed?: boolean;
};
export type InboxSettings = { useInboxEmail?: boolean; forwardTo: string | null; forwardEnabled: boolean; retentionDays: number | null };

// Part 4c: the answers Nori remembered, Telegram and the account (4c spec sections 5 and 6).
export type BankAnswer = { id: string; questionText: string; answer: string; source: "user" | "default" | "model"; lastUsedAt: string | null };
export type TelegramEvents = { digest: boolean; questions: boolean; submitted: boolean; needsUser: boolean; inbox: boolean; summary: boolean; strongFit: boolean };
export type TelegramSettings = { dailyTime: string; timezone: string; count: number; summaryTime: string; quietHours: { enabled: boolean; start: string; end: string }; events: TelegramEvents };
export type TelegramState = { configured: boolean; botUsername: string | null; linked: boolean; linkedAt: string | null; settings: TelegramSettings };
export type Session = { id: string; current: boolean; device: string; createdAt: string; expiresAt: string | null };

/**
 * Where applications went (GET /api/applications/flow): nodes in columns by `stage` (0 started; 1 sent, needs_you,
 * in_progress, cancelled, failed; 2 from sent: interview, replied, rejected, waiting, silent; 3 from interview: offer,
 * rejected_after_interview, interviewing) and the links between them. Each application takes one path; zeros are left out.
 */
export type FlowNode = { id: string; label: string; count: number; stage: 0 | 1 | 2 | 3 };
export type Flow = { since: string | null; total: number; nodes: FlowNode[]; links: { source: string; target: string; value: number }[] };

/** "Apply for me" (api-contract.md, Nori page): settings, batches the person approves at once, and what needs them. */
/** POST /api/companies: the board Nori found (or already had). `reading` is false while its job system is switched off. */
export type AddedCompany = {
  status: "added" | "exists";
  company: { id: string; name: string; system: string; systemName: string; reading: boolean };
  openJobs?: number | null;
};
export type Aggressiveness = "cautious" | "balanced" | "wide";
/** `paused`: the one pause, everything Nori does on its own (PUT the same field to set it). */
export type NoriSettings = { spacingMinutes: number; minFit: number; aggressiveness: Aggressiveness; skipCompanies: string[]; dailyLimit: number; paused: boolean };
/** GET /api/nori/decisions: what Nori would do with each new match. `ask` is the person's call (Apply or Skip). */
export type NoriDecision = { jobId: string; title: string; company: string; group: "strong" | "worth_a_shot" | "stretch" | null; action: "send" | "later" | "ask" | "skip"; reasons: string[]; fit: number };
/** Why a person skips a job, in the order they see them: SKIP_REASON_LABELS in @norinote/shared (api.test.ts keeps them the same). */
export const SKIP_REASON_LABELS = {
  not_my_kind: "Not my kind of role",
  too_senior: "Too senior",
  too_junior: "Too junior",
  wrong_location: "Wrong location",
  company: "Company I don't want",
  missing_skills: "Missing skills",
  other: "Other",
} as const;
export type SkipReason = keyof typeof SKIP_REASON_LABELS;
export type BatchCounts = { total: number; sent: number; working: number; preparing: number; ready: number; needsYou: number; cancelled: number; failed: number };
export type Batch = { id: string; status: "running" | "stopped" | "done"; createdAt: string; finishedAt: string | null; lastStartedAt: string | null; counts: BatchCounts; waitingFor: "spacing" | "daily_limit" | "preparing" | "you" | "paused" | null; nextAt: string | null };
export type Needs = "questions" | "code" | "captcha" | "account" | "offsite" | "unsupported" | "chrome" | "other";
export type BatchApplication = { id: string; jobId: string; title: string; company: string; status: AppStatus; error: string | null; submittedAt: string | null; needs?: Needs };
export type BatchSkip = { jobId: string; reason: "not_found" | "skipped_company" | "same_company" | "already_applied" | "duplicate_recent" | string };
/** `questions` is how many; the questions themselves come with the application (GET /applications/:id). */
export type NeedsItem = { status: AppStatus; applicationId: string; jobId: string; title: string; company: string; applyUrl: string; needs: Needs; reason: string | null; questions: number; batchId: string | null; updatedAt: string };
/** Nori chat and schedule (api-contract.md): every change Nori made is listed, with an undoId when it can be undone. */
export type NoriAction = { kind: string; summary: string; undoId: string | null };
export type NoriMessage = { id: string; role: "user" | "nori"; text: string; actions: NoriAction[]; createdAt: string };
export type NoriSchedule = { enabled: boolean; days: string[]; time: string; timezone: string; paused: boolean; lastRunOn: string | null; nextRunOn: string | null };

export type OpsServiceStatus = "operational" | "degraded" | "down" | "off";
export type OpsService = {
  id: string;
  name: string;
  category: "core" | "ai" | "messaging" | "storage" | "data";
  status: OpsServiceStatus;
  latencyMs: number | null;
  detail: string;
};
export type OpsOverview = {
  generatedAt: string;
  windowDays: number;
  services: OpsService[];
  users: { total: number; verified: number; verifiedPct: number; onboarded: number; new24h: number; new7d: number; active7d: number; telegramLinked: number };
  onboarding: {
    steps: Array<{ step: string; label: string; reached: number; currentHere: number; pctOfTotal: number }>;
  };
  outcomes: {
    submittedTotal: number;
    confirmedTotal: number;
    confirmationRatePct: number;
    replies: number;
    interviews: number;
    rejections: number;
    offers: number;
    interviewRatePer100: number;
    inboxByKind7d: Array<{ kind: string; count: number }>;
  };
  engagement: {
    shortlistReviewed7d: number;
    shortlistApplied7d: number;
    shortlistSkipped7d: number;
    applyRatePct: number;
    topSkipReasons: Array<{ reason: string; count: number }>;
    bookmarks7d: number;
    chatMessages7d: number;
    chatUndos7d: number;
    chatUndoRatePct: number;
    tailoredResumes7d: number;
    graphSources: { done: number; failed: number; pending: number };
  };
  applications: {
    total: number;
    last24h: number;
    fillSuccessRate7d: number | null;
    statusCounts: Record<string, number>;
    byAts: Array<{ ats: string; total: number; submitted: number; failed: number; needsUser: number; successRate: number | null }>;
  };
  applyHealth: {
    p50DurationSec: number | null;
    p95DurationSec: number | null;
    stuckCount: number;
    activeLocks: number;
    stuckRuns: Array<{ id: string; status: string; atsType: string; companyName: string; jobTitle: string; stuckMinutes: number }>;
    pauseReasons7d: Array<{ reason: string; count: number }>;
  };
  inventory: {
    openUsJobs: number;
    newJobs24h: number;
    activeCompanies: number;
    failingCompanies: number;
    missingDescPct7d: number;
    specsTotal1h: number;
    specsRuleBased1h: number;
    inboundMessages24h: number;
    lastInboundAt: string | null;
    topFailingBoards: Array<{ name: string; atsType: string; errorStreak: number; lastError: string }>;
  };
  /** The weekly missed-jobs check: how many recent US jobs of a public file Nori has, and why it lacks the rest. */
  missedJobs: {
    ranAt: string | null;
    error: string | null;
    fileUpdatedAt: string | null;
    days: number;
    jobs: number;
    foundPct: number;
    supportedPct: number | null;
    reasons: Array<{ label: string; jobs: number }>;
    systems: Array<{ system: string; jobs: number; sampled: number; foundPct: number | null; mainReason: string | null }>;
    companies: Array<{ name: string; system: string; reason: string }>;
  } | null;
  telegramOutbox: {
    sent7d: number;
    pending: number;
    failed7d: number;
    skipped7d: number;
    deliveryRatePct: number | null;
    recentFailures: Array<{ id: string; kind: string; error: string; attempts: number; createdAt: string }>;
  };
  ai: {
    configured: boolean;
    tokens24h: number;
    tokens7d: number;
    promptTokens7d: number;
    completionTokens7d: number;
    cachedTokens7d: number;
    cacheHitRatePct: number;
    calls7d: number;
    usd24h: number;
    usd7d: number;
    projectedMonthlyUsd: number;
    costPerSubmittedApp: number | null;
    byModel: Array<{
      model: string;
      calls: number;
      promptTokens: number;
      completionTokens: number;
      cachedTokens: number;
      tokens: number;
      usd: number;
    }>;
    dailyBreakdown: Array<{
      date: string;
      calls: number;
      promptTokens: number;
      completionTokens: number;
      cachedTokens: number;
      tokens: number;
      usd: number;
      models: Array<{
        model: string;
        calls: number;
        promptTokens: number;
        completionTokens: number;
        cachedTokens: number;
        tokens: number;
        usd: number;
      }>;
    }>;
  };
  dailySeries: Array<{ date: string; submitted: number; failed: number; needsUser: number; signups: number; tokens: number; usd: number }>;
  recentErrors: Array<{ id: string; atsType: string; companyName: string; jobTitle: string; error: string; updatedAt: string }>;
  apiTelemetry: {
    uptimeSec: number;
    requests1h: number;
    status2xx: number;
    status4xx: number;
    status429: number;
    status5xx: number;
    errorRate5xxPct: number;
    p50Ms: number;
    p95Ms: number;
    p99Ms: number;
    topRoutes: Array<{ route: string; requests: number; errors5xx: number; rate429: number; p50Ms: number; p95Ms: number }>;
  };
  workerFreshness: Array<{ id: string; label: string; lastAt: string | null; staleAfterMin: number; status: "fresh" | "stale" | "idle" }>;
  security: { production: boolean; trustProxy: boolean; allowRealSubmit: boolean; opsTokenConfigured: boolean; inboundSecretConfigured: boolean; resendConfigured: boolean; telegramConfigured: boolean; s3Configured: boolean };
};

/** A failure carries the API's words (`error`) and, for some, more of them (`detail`: the daily limit's 429 names the limit). */
export type Result<T> = { ok: true; status: number; data: T } | { ok: false; status: number; error: string; detail?: string; code?: string; retryAfter?: number };

async function call<T>(path: string, { method, json, form, headers }: { method?: string; json?: unknown; form?: FormData; headers?: Record<string, string> } = {}): Promise<Result<T>> {
  // The sample data is a file of its own, and production builds leave this branch and that file out.
  if (process.env.NODE_ENV === "development" && isDevPreview()) {
    const { handleDevPreview } = await import("./dev-handler");
    return handleDevPreview<T>(path, method ?? (json === undefined && !form ? "GET" : "POST"), json);
  }
  let res: Response;
  try {
    const reqHeaders: Record<string, string> = { ...(headers ?? {}) };
    if (json !== undefined) reqHeaders["content-type"] = "application/json";
    res = await fetch(`${API_URL}/api${path}`, {
      method: method ?? (json === undefined && !form ? "GET" : "POST"),
      credentials: "include",
      headers: Object.keys(reqHeaders).length > 0 ? reqHeaders : undefined,
      body: form ?? (json === undefined ? undefined : JSON.stringify(json)),
    });
  } catch {
    return { ok: false, status: 0, error: UNREACHABLE };
  }
  const body: unknown = await res.json().catch(() => null);
  if (res.ok) return { ok: true, status: res.status, data: body as T };
  // The API's errors are `{ error, detail? }` and written for people; anything else (a proxy's HTML page) isn't.
  const error = body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : OFFLINE;
  const detail = body && typeof body === "object" && "detail" in body && typeof body.detail === "string" ? body.detail : undefined;
  const code = body && typeof body === "object" && "code" in body && typeof body.code === "string" ? body.code : undefined;
  const retryAfter = body && typeof body === "object" && "retryAfter" in body && typeof body.retryAfter === "number" ? body.retryAfter : undefined;
  return { ok: false, status: res.status, error, ...(detail ? { detail } : {}), ...(code ? { code } : {}), ...(retryAfter ? { retryAfter } : {}) };
}

export const api = {
  session: () => call<{ user: User }>("/auth/session"),
  authProviders: () => call<{ google: boolean }>("/auth/providers"),
  googleAuthUrl: (next?: string | null) => {
    const u = new URL(`${API_URL}/api/auth/google/start`);
    if (next) u.searchParams.set("next", next);
    return u.toString();
  },
  signup: (email: string, password: string) => call<{ ok: true }>("/auth/signup", { json: { email, password } }),
  login: (email: string, password: string) => call<{ user: User }>("/auth/login", { json: { email, password } }),
  forgot: (email: string) => call<{ ok: true }>("/auth/forgot-password", { json: { email } }),
  reset: (token: string, password: string) => call<{ ok: true }>("/auth/reset-password", { json: { token, password } }),
  verify: (token: string) => call<{ ok: true; signedIn: boolean; choosePassword?: boolean; resetToken?: string | null }>("/auth/verify-email", { json: { token } }),
  /** The onboarding step ("resume" … "done"), or null when signed out or unreachable. */
  onboardingStep: async () => {
    const r = await call<{ step: Progress }>("/onboarding");
    return r.ok ? r.data.step : null;
  },
  onboarding: () => call<{ step: Progress; profile: Profile; skipped: StepId[] }>("/onboarding"),
  saveStep: (step: StepId, data: Record<string, unknown>, skip = false) => call<{ step: Progress; profile: Profile; skipped: StepId[] }>("/onboarding", { method: "PUT", json: { step, data, skip } }),
  originals: () => call<{ id: string; version: number; filename: string; byteSize: number; createdAt: string }[]>("/profile/originals"),
  /** The file itself when it is a PDF, else null. The API sends every original as a plain download, so its first bytes say what it is. */
  originalPdf: async (id: string): Promise<Blob | null> => {
    if (process.env.NODE_ENV === "development" && isDevPreview()) return new Blob([(await import("./dev-sample")).PDF], { type: "application/pdf" });
    try {
      const res = await fetch(`${API_URL}/api/profile/originals/${encodeURIComponent(id)}`, { credentials: "include", cache: "no-store" });
      if (!res.ok) return null;
      const bytes = await res.arrayBuffer();
      return new TextDecoder("latin1").decode(bytes.slice(0, 5)) === "%PDF-" ? new Blob([bytes], { type: "application/pdf" }) : null;
    } catch {
      return null;
    }
  },
  deleteOriginal: (id: string) => call<{ ok: true }>(`/profile/originals/${encodeURIComponent(id)}`, { method: "DELETE" }),
  resumeFile: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return call<Ingest>("/profile/resume-file", { form });
  },
  resumeText: (text: string) => call<Ingest>("/profile/resume", { json: { text } }),
  graph: () => call<{ nodes: GraphNode[]; edges: GraphEdge[] }>("/graph"),
  lanes: () => call<Lane[]>("/lanes"),
  inboxAddress: () => call<{ address: string | null; configured: boolean; settings: InboxSettings; replyDomains: string[] }>("/inbox/address"),
  queue: () => call<QueueFeed>("/queue"),
  addJobUrl: (url: string) => call<{ job: Job }>("/jobs/url", { json: { url } }),
  applyAndSend: (jobId: string) => call<Application>("/applications", { json: { jobId, send: true } }),
  shortlist: () => call<ShortlistEntry[]>("/shortlist"),
  shortlistMaybe: () => call<ShortlistEntry[]>("/shortlist/maybe"),
  // The dashboard (4a spec sections 7 and 8).
  me: () => call<{ user: User; profile: Profile }>("/me"),
  logout: () => call<{ ok: true }>("/auth/logout", { json: {} }),
  resendVerification: (email?: string) => call<{ ok: true }>("/auth/resend-verification", { json: { email } }),
  shortlistMeta: () => call<{ total: number; widened: string[]; lanesMatched: number; poolUsed: boolean }>("/shortlist/meta"),
  /** Skip a job; a reason may also be added to a job already skipped. `addedToSkipList`: the company went on the skip list. */
  dismiss: (jobId: string, reason?: SkipReason) => call<{ ok: true; reason: SkipReason | null; addedToSkipList: boolean }>(`/shortlist/${encodeURIComponent(jobId)}/dismiss`, { json: reason ? { reason } : {} }),
  // The server wraps the job ({ job, match }); only the job is read here.
  job: (id: string) => call<{ job: Job }>(`/jobs/${encodeURIComponent(id)}`),
  // The Jobs page: open jobs from the last 7 days (all of them, or those that fit the person's searches), one job with
  // what it asks for and the person's fit, and the counts.
  jobs: ({ view, sort, q, minScore, maxAgeHours, clearance, location, remote, onsite, ats, lanes, limit, roles, places }: JobsQuery) => {
    const p = new URLSearchParams({ view, lanes: String(lanes ?? view === "best"), limit: String(limit ?? 100) });
    if (sort) p.set("sort", sort);
    if (q) p.set("q", q);
    if (minScore !== undefined && minScore > 0) p.set("minScore", String(minScore));
    if (maxAgeHours) p.set("maxAgeHours", String(maxAgeHours));
    if (clearance) p.set("clearance", clearance);
    if (location) p.set("location", location);
    if (remote) p.set("remote", "true");
    if (onsite) p.set("onsite", "true");
    if (ats) p.set("ats", ats);
    if (roles?.length) p.set("roles", roles === "mine" ? roles : roles.join("|"));
    if (places?.length) p.set("places", places === "mine" ? places : places.join("|"));
    return call<JobListItem[]>(`/jobs?${p}`);
  },
  jobDetail: (id: string) => call<{ job: Job & { requirements?: Requirements | null; saved?: boolean; company?: JobCompany }; match: Match | null }>(`/jobs/${encodeURIComponent(id)}`),
  /** Reads the text of a job stored without it. `gone`: no longer posted. `unavailable`: could not be read. */
  jobDescription: (id: string) => call<{ state: "ready" | "gone" | "unavailable"; descriptionText?: string }>(`/jobs/${encodeURIComponent(id)}/description`, { json: {} }),
  jobPreview: (id: string) => call<JobPreview>(`/jobs/${encodeURIComponent(id)}/preview`),
  jobsSummary: () => call<{ open: number; newToday: number; fitsLanes: number; hasLanes: boolean }>("/jobs/summary"),
  jobPreferences: () => call<SearchPreferences>("/jobs/preferences"),
  picksStatus: () => call<PicksStatus>("/jobs/picks-status"),
  /** The 30 most common places of open jobs, for the location filter. */
  jobLocations: () => call<{ locations: { name: string; count: number }[] }>("/jobs/locations"),
  /** Save (bookmark) a job for the Saved tab, or take it off. */
  saveJob: (id: string, on: boolean) => call<{ saved: boolean }>(`/jobs/${encodeURIComponent(id)}/save`, on ? { json: {} } : { method: "DELETE" }),
  applications: () => call<ApplicationRow[]>("/applications"),
  sending: () => call<Sending>("/sending"),
  /** `resume`: go on with a job site Nori had stopped sending to. */
  saveSending: (change: { mode: Sending["mode"] } | { resume: string }) => call<Sending>("/sending", { method: "PUT", json: change }),
  /** Off the board without a word that it was sent: one the site refused. */
  clearSending: (id: string) => call<Sending>(`/sending/${encodeURIComponent(id)}/clear`, { json: {} }),
  startSending: (applicationIds: string[]) => call<Sending>("/sending/start", { json: { applicationIds } }),
  applicationActivity: () => call<Pick<Application, "id" | "status" | "sendsOnItsOwn" | "receipt">[]>("/applications?view=activity"),
  application: (id: string) => call<ApplicationDetail>(`/applications/${encodeURIComponent(id)}`),
  apply: (jobId: string) => call<Application>("/applications", { json: { jobId } }),
  approve: (id: string, answers?: Record<string, string>) => call<{ ok: true; status: AppStatus }>(`/applications/${encodeURIComponent(id)}/approve`, { json: answers ? { answers } : {} }),
  answer: (id: string, answers: Record<string, string>) => call<{ ok: true; status: AppStatus }>(`/applications/${encodeURIComponent(id)}/answer`, { json: { answers } }),
  retry: (id: string) => call<Application>(`/applications/${encodeURIComponent(id)}/retry`, { json: {} }),
  /**
   * The latest frame of the employer's page while Nori works on it (GET /applications/:id/live), or null (404: no live
   * view; offline; anything else). Fetched rather than pointed at, because the CSP allows images only from this site:
   * the caller shows the blob through an object URL.
   */
  liveFrame: async (id: string): Promise<Blob | null> => {
    if (isDevPreview()) return null;
    try {
      const res = await fetch(`${API_URL}/api/applications/${encodeURIComponent(id)}/live`, { credentials: "include", cache: "no-store" });
      if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith("image/")) return null;
      return await res.blob();
    } catch {
      return null;
    }
  },
  /** Drops an application before Nori is on the employer's page: it becomes failed, "Cancelled by you". 409 once it's there or sent. */
  cancel: (id: string) => call<{ ok: true; status: AppStatus }>(`/applications/${encodeURIComponent(id)}/cancel`, { json: {} }),
  /** The person says a parked application did reach the employer (a click Nori could not confirm, or finished by hand). */
  markedSent: (id: string) => call<{ ok: true; status: AppStatus }>(`/applications/${encodeURIComponent(id)}/marked-sent`, { json: {} }),
  /** Has the worker tailor this application's resume on demand (queue `prepare.resume`). 409 while a run holds it. */
  requestResume: (id: string) => call<{ ok: true; tailored: boolean }>(`/applications/${encodeURIComponent(id)}/resume`, { json: {} }),
  /** The person says it did not: the submit mark is cleared, so Try again and Cancel are allowed. */
  notSent: (id: string) => call<{ ok: true; status: AppStatus }>(`/applications/${encodeURIComponent(id)}/not-sent`, { json: {} }),
  /** The code an employer emailed the person, typed while the run waits for it (status awaiting_code). 409: not waiting any more. */
  code: (id: string, code: string) => call<{ ok: true }>(`/applications/${encodeURIComponent(id)}/code`, { json: { code } }),
  agentStatus: () => call<AgentStatus>("/agent/status"),
  // Part 4b.
  outcomes: (id: string) => call<Outcomes>(`/applications/${encodeURIComponent(id)}/outcomes`),
  addOutcome: (id: string, kind: OutcomeKind) => call<Outcomes & { outcome: Outcome; created: boolean }>(`/applications/${encodeURIComponent(id)}/outcomes`, { json: { kind } }),
  removeOutcome: (id: string, outcomeId: string) => call<Outcomes & { ok: true }>(`/applications/${encodeURIComponent(id)}/outcomes/${encodeURIComponent(outcomeId)}`, { method: "DELETE" }),
  summary: () => call<OutcomeSummary>("/outcomes/summary"),
  calibration: () => call<CalibrationReport>("/outcomes/calibration"),
  patterns: () => call<PipelinePatternsReport>("/outcomes/patterns"),
  followups: () => call<FollowUpsResponse>("/outcomes/followups"),
  stories: () => call<StoriesResponse>("/outcomes/stories"),
  salaryBenchmarks: (q?: string) => call<SalaryBenchmark>(`/jobs/salary-benchmarks${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  closedJobs: (since?: string, limit = 50) =>
    call<ClosedRolesFeed>(`/jobs/closed?limit=${limit}${since ? `&since=${encodeURIComponent(since)}` : ""}`),
  flow: (days: 7 | 30 | 90 | null) => call<Flow>(`/applications/flow${days ? `?days=${days}` : ""}`),
  /** Overview's graph: applications sent per local day in `tz`, every day listed oldest first (0 when none). */
  activity: (days: number, tz: string) =>
    call<{ days: { date: string; sent: number }[]; total: number; timezone: string }>(`/applications/activity?days=${days}&tz=${encodeURIComponent(tz)}`),
  inbox: () => call<InboxMessage[]>("/inbox?limit=200"),
  message: (id: string) => call<InboxMessage>(`/inbox/${encodeURIComponent(id)}`),
  inboxSettings: (settings: Partial<InboxSettings>) => call<{ settings: InboxSettings }>("/inbox/settings", { method: "PUT", json: settings }),
  // Part 4c.
  addFact: (text: string) => call<{ nodesCreated: number; note: string | null }>("/graph/facts", { json: { text } }),
  editNode: (id: string, patch: NodePatch) => call<{ node: GraphNode }>(`/graph/nodes/${encodeURIComponent(id)}`, { method: "PATCH", json: patch }),
  removeNode: (id: string) => call<{ ok: true }>(`/graph/nodes/${encodeURIComponent(id)}`, { method: "DELETE" }),
  uploadLinkedIn: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return call<{ source: GraphSource }>("/graph/linkedin-export", { form });
  },
  pointHistory: (id: string) => call<{ revisions: { revision: number; actor: string; recordedAt: string; text: string; decision: string }[] }>(`/graph/nodes/${encodeURIComponent(id)}/history`),
  reviewPoints: () => call<{ points: ReviewPoint[] }>("/graph/review"),
  decidePoint: (id: string, action: "approve" | "reject" | "edit", patch?: NodePatch) =>
    call<{ verified: number }>("/graph/review", { json: { decisions: [{ id, action, patch }] } }),
  graphSources: () => call<{ sources: GraphSource[] }>("/graph/sources"),
  addGraphSource: (kind: GraphSource["kind"], value: string) => call<{ source: GraphSource }>("/graph/sources", { json: { kind, value } }),
  refreshGraphSource: (id: string) => call<{ source: GraphSource }>(`/graph/sources/${encodeURIComponent(id)}/refresh`, { json: {} }),
  removeGraphSource: (id: string) => call<{ ok: true; factsRemoved: number }>(`/graph/sources/${encodeURIComponent(id)}`, { method: "DELETE" }),
  saveLanes: (lanes: (Omit<Lane, "id" | "minFit"> & { id: string | null; minFit?: number })[]) => call<Lane[]>("/lanes", { method: "PUT", json: lanes }),
  saveProfile: (patch: Record<string, unknown>) => call<Profile>("/profile", { method: "PUT", json: patch }),
  answers: () => call<BankAnswer[]>("/profile/answers"),
  editAnswer: (id: string, answer: string) => call<BankAnswer>(`/profile/answers/${encodeURIComponent(id)}`, { method: "PATCH", json: { answer } }),
  removeAnswer: (id: string) => call<{ ok: true }>(`/profile/answers/${encodeURIComponent(id)}`, { method: "DELETE" }),
  telegram: () => call<TelegramState>("/channels/telegram"),
  noriSettings: () => call<{ settings: NoriSettings }>("/nori/settings"),
  /** Ask Nori to find a company's public job board (by name or careers link) and add it for everyone. 404: none found. */
  addCompany: (query: string) => call<AddedCompany>("/companies", { json: { query } }),
  saveNoriSettings: (patch: Partial<NoriSettings>) => call<{ settings: NoriSettings }>("/nori/settings", { method: "PUT", json: patch }),
  batches: () => call<{ batches: Batch[] }>("/nori/batches"),
  batch: (id: string) => call<{ batch: Batch; applications: BatchApplication[] }>(`/nori/batches/${encodeURIComponent(id)}`),
  startBatch: (jobIds: string[]) => call<{ batch: Batch; added: number; skipped: BatchSkip[] }>("/nori/batches", { json: { jobIds } }),
  stopBatch: (id: string) => call<{ ok: true }>(`/nori/batches/${encodeURIComponent(id)}/stop`, { json: {} }),
  needsYou: () => call<{ items: NeedsItem[] }>("/nori/needs-you"),
  noriDecisions: () => call<{ aggressiveness: Aggressiveness; weekUsed: number; weekLeft: number; decisions: NoriDecision[] }>("/nori/decisions"),
  noriChat: (before?: string) => call<{ messages: NoriMessage[] }>(`/nori/chat${before ? `?before=${encodeURIComponent(before)}` : ""}`),
  sendNori: (message: string) => call<{ message: NoriMessage; reply: NoriMessage }>("/nori/chat", { json: { message } }),
  undoNori: (undoId: string) => call<{ ok: boolean; summary: string }>(`/nori/chat/undo/${encodeURIComponent(undoId)}`, { json: {} }),
  noriSchedule: () => call<{ schedule: NoriSchedule }>("/nori/schedule"),
  /** Turning it on needs a confirmed email. */
  saveNoriSchedule: (patch: Partial<Pick<NoriSchedule, "enabled" | "days" | "time" | "timezone">>) => call<{ schedule: NoriSchedule }>("/nori/schedule", { method: "PUT", json: patch }),
  /** Recommended: matches in the person's roles at or above the threshold (GET /jobs?view=best&minScore=). */
  recommended: (minScore: number) => call<JobListItem[]>(`/jobs?view=best&lanes=true&limit=200&minScore=${minScore}`),
  saveTelegram: (settings: Partial<TelegramSettings>) => call<TelegramState>("/channels/telegram", { method: "PUT", json: settings }),
  linkTelegram: (timezone: string) => call<{ code: string; expiresAt: string; botUsername: string | null; link: string | null }>("/channels/telegram/link", { json: { timezone } }),
  unlinkTelegram: () => call<{ ok: true; linked: false }>("/channels/telegram", { method: "DELETE" }),
  changePassword: (current: string, next: string) => call<{ ok: true }>("/auth/change-password", { json: { current, next } }),
  sessions: () => call<Session[]>("/auth/sessions"),
  endOtherSessions: () => call<{ revoked: number }>("/auth/sessions/revoke-others", { json: {} }),
  deleteAccount: (confirm: string) => call<{ ok: true }>("/auth/account", { method: "DELETE", json: { confirm } }),
  opsOverview: (days: 7 | 14 | 30 = 14, opsToken?: string) =>
    call<OpsOverview>(`/ops/overview?days=${days}`, opsToken ? { headers: { "x-ops-token": opsToken } } : {}),
};
