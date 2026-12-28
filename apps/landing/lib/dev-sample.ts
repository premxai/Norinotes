import type {
  Application, ApplicationRow, BankAnswer, FollowUpItem, GraphEdge, GraphNode, InboxMessage, InterviewStory, Job, JobListItem, JobPreview, Lane,
  NoriMessage, NoriSchedule, NoriSettings, Outcomes, OutcomeKind, Profile, ResumeContent, ResumeView, ReviewAnswer, Session, TelegramState, User, ReviewPoint } from "./api";

/*
 * The sample person and everything around them, for `?demo=…` (lib/dev-preview.ts). Everyone and every company here is
 * made up, and every address is on example.com: the repository is public.
 */

const now = Date.now();
const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();
const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();
/** Ids shaped like the real ones, so the extension accepts them. */
const id = (kind: number, n: number) => `0000000${kind}-0000-4000-8000-${String(n).padStart(12, "0")}`;

const HAS = [["Figma", "Bright Lane Clinics"], ["User research", "Northfield Travel"], ["Prototyping", "Bright Lane Clinics"], ["Design systems", "Northfield Travel"]].map(([requirement, label]) => ({ requirement: requirement!, label: label!, required: true }));
export const USER: User = { id: id(1, 1), email: "alex@example.com", name: "Alex Rivera", emailVerifiedAt: daysAgo(30), createdAt: daysAgo(31) };
export const NORI_ADDRESS = "nori-sample@in.norinote.xyz";

export const PROFILE: Profile = {
  fullName: "Alex Rivera", firstName: "Alex", lastName: "Rivera", email: "alex@example.com", phone: "(312) 555-0142",
  linkedin: "https://example.com/in/alex-rivera", website: "https://alex.example.com", github: null,
  city: "Chicago", state: "IL", country: "United States", address: null, zip: "60601", pronouns: null,
  workAuth: { authorizedUS: true, needsSponsorship: false, status: "citizen" },
  willingToRelocate: false, worksOnSite: true, listsAllEmployers: true, remotePreference: null, heardAbout: "Their careers page",
  salaryExpectation: { amount: 115_000, currency: "USD", period: "year" }, earliestStartDate: null, noticePeriodWeeks: 2, yearsExperience: 7, seniority: "senior",
  eeo: {}, securityClearance: "None", over18: true,
  attestations: { privacy: true, demographic_data: null, retention: true, accuracy: true, background_check: true, ai_policy: true, recording: null, arbitration: null, contact: true, terms: true },
  preferences: { titles: ["Product Designer", "UX Designer"], locations: ["Chicago, IL"], remote: "ok", salaryMin: 85_000, excludeCompanies: ["Gravel and Sons"] },
  onboarding: { step: "done", completedAt: daysAgo(30), skipped: [] },
  rawResumeText: "Alex Rivera", location: "Chicago, IL", autoApplyDailyCap: 20,
};

// ---- jobs ---------------------------------------------------------------------------------------------------------------

type Seed = {
  company: string; title: string; place: string; age: number; pay?: [number, number | null]; reasons: string[]; kind?: "role" | "related"; label?: "strong" | "good";
  workplace?: Job["workplace"]; type?: Job["employmentType"]; ats?: string; saved?: boolean; missing?: string[]; names?: string[];
};
const SEEDS: Seed[] = [
  { company: "Larkfield Studio", title: "Senior Product Designer", place: "Chicago, IL | Remote (US)", age: 5, pay: [118_000, 142_000], reasons: ["You have user research and prototyping", "Your level", "Fits your place: Chicago"], label: "strong", workplace: "hybrid", saved: true, missing: ["motion design"], names: ["Chicago, IL", "Remote (US)"] },
  { company: "Marlow Health", title: "Product Designer", place: "Remote (US)", age: 50, pay: [105_000, 125_000], reasons: ["Like your work as Product Designer", "You have design systems"], label: "strong", workplace: "remote" },
  { company: "Alder Transit", title: "UX Designer", place: "Chicago, IL", age: 74, pay: [88_000, null], reasons: ["You have design systems and accessibility", "Fits your place: Chicago"], label: "strong", workplace: "onsite" },
  { company: "Pinebrook Travel", title: "Product Designer, Mobile", place: "Chicago, IL", age: 76, reasons: ["You have Figma and prototyping"], workplace: "hybrid", ats: "lever" },
  { company: "Vale Housing Trust", title: "Service Designer", place: "Remote (US)", age: 98, pay: [92_000, 104_000], reasons: ["Close to your roles"], kind: "related", workplace: "remote", saved: true },
  { company: "Kestrel Books", title: "UX Designer", place: "Chicago, IL", age: 122, reasons: ["Fits your place: Chicago"], ats: "ashby" },
  { company: "Rowan Energy", title: "Product Designer", place: "Remote (US)", age: 124, pay: [98_000, 120_000], reasons: ["You have user research and Figma"], workplace: "remote" },
  { company: "Dovetail City Services", title: "UX Designer, Forms", place: "Chicago, IL", age: 146, pay: [84_000, 96_000], reasons: ["You have accessibility"], type: "contract" },
  { company: "Thistle Museum", title: "Senior UX Designer", place: "Chicago, IL", age: 147, reasons: ["Your level"], ats: "workable" },
  { company: "Glasshouse Garden Supply", title: "Product Designer, Checkout", place: "Chicago, IL", age: 150, pay: [101_000, 119_000], reasons: ["Like your work on checkout"], ats: "lever" },
  { company: "Wren and Daughters Furniture Workshop of Lower Michigan Avenue", title: "Senior Product Designer, Customer Experience, Showrooms and Home Delivery (Hybrid)", place: "Chicago, IL | Evanston, IL | Oak Park, IL | Naperville, IL | Remote (US)", age: 155, pay: [121_000, 139_000], reasons: ["You have service blueprints, journey maps, prototyping and research with people who are new to a product"], workplace: "hybrid", names: ["Chicago, IL", "Evanston, IL", "Oak Park, IL", "Naperville, IL", "Remote (US)"] },
  { company: "Bluebell Parcel", title: "Interaction Designer", place: "Remote (US)", age: 158, pay: [46, 58], reasons: ["Close to your roles"], kind: "related", type: "contract", workplace: "remote" },
  { company: "Fable Pharmacy", title: "Product Designer", place: "Remote (US)", age: 160, pay: [108_000, 128_000], reasons: ["You have research with patients"], workplace: "remote" },
  { company: "Orchard Credit Union", title: "UX Designer", place: "Chicago, IL", age: 163, pay: [90_000, 102_000], reasons: ["You have design systems"], ats: "workday" },
  { company: "Saffron Kitchen Tools", title: "Product Designer", place: "New York, NY", age: 190, pay: [112_000, 130_000], reasons: [] },
  { company: "Harrow Rail", title: "UX Researcher", place: "Chicago, IL", age: 214, reasons: [] },
  { company: "Moss and Fern", title: "Visual Designer", place: "Remote (US)", age: 260, pay: [82_000, 95_000], reasons: [], workplace: "remote" },
  { company: "Lantern Schools", title: "Design Lead", place: "Chicago, IL", age: 300, pay: [130_000, 150_000], reasons: [] },
];
const ABOUT = (s: Seed) =>
  `${s.company} makes booking tools for small clinics. You will lead design for the patient side: talking to patients, testing early ideas, and working with two engineers to ship them. You will also look after the parts every team shares, and help one junior designer grow.\n\nWhat you will do\n- Talk to patients every week and turn what you hear into clear problems\n- Sketch, prototype and test, then stay with it until it ships\n- Keep the shared parts simple and easy to use\n\nWhat we look for\n- You have designed products people use every day\n- You can show how research changed what you made\n- You write clearly`;

/** Made-up logos: a square one, a wide one, a white one on nothing, and one whose picture is gone. The rest have none. */
const svg = (size: string, inside: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" ${size}>${inside}</svg>`)}`;
const LOGOS: Record<string, string> = {
  "Larkfield Studio": svg('viewBox="0 0 64 64" width="64" height="64"', '<rect width="64" height="64" rx="14" fill="#7a3ff2"/><path d="M20 14v36h26" fill="none" stroke="#fff" stroke-width="8"/>'),
  "Marlow Health": svg('viewBox="0 0 200 48" width="200" height="48"', '<circle cx="24" cy="24" r="20" fill="#0a7d8c"/><rect x="56" y="14" width="140" height="20" rx="10" fill="#0a7d8c"/>'),
  "Alder Transit": svg('viewBox="0 0 64 64" width="64" height="64"', '<path d="M32 6 58 56H6Z" fill="#fff"/>'),
  "Pinebrook Travel": "/app/sample-logo-that-is-gone.png",
  "Copperline Bank": svg('viewBox="0 0 64 64" width="64" height="64"', '<circle cx="32" cy="32" r="28" fill="#b4541a"/><circle cx="32" cy="32" r="12" fill="#fff"/>'),
};

const toJob = (s: Seed, n: number): Job => {
  const ats = s.ats ?? "greenhouse";
  return {
    id: id(2, n + 1), companyName: s.company, companyLogoUrl: LOGOS[s.company] ?? null, title: s.title, location: s.place, remote: /remote/i.test(s.place), atsType: ats,
    applyUrl: `https://jobs.example.com/${ats}/${n + 1}`, postedAt: hoursAgo(s.age), firstSeenAt: hoursAgo(s.age), closedAt: null,
    pay: s.pay ? { min: s.pay[0], max: s.pay[1], currency: "USD", period: s.pay[0] < 500 ? "hour" : "year" } : null,
    employmentType: s.type ?? "full_time", workplace: s.workplace ?? null, descriptionText: ABOUT(s),
  };
};
const toItem = (s: Seed, n: number): JobListItem => {
  const job = toJob(s, n);
  return {
    job, applicationStatus: null, saved: !!s.saved, locations: s.names?.length ?? 1, locationNames: s.names ?? [s.place],
    match: {
      jobId: job.id, score: 0.8, widenedBy: null, computedAt: hoursAgo(1),
      explanation: { matched: HAS.filter((_, i) => (n + i * 2) % 5 > 1 - Number(i === 0)), missing: (s.missing ?? []).map((requirement) => ({ requirement, required: false })), reasons: s.reasons },
    },
    ...(s.reasons.length ? { pick: { kind: s.kind ?? "role", label: s.label ?? "good", reasons: s.reasons } } : {}),
  };
};
export const jobs = (many: boolean): JobListItem[] => {
  const base = SEEDS.map(toItem);
  if (!many) return base;
  const towns = ["Ash", "Birch", "Cedar", "Dell", "Elder", "Fern", "Glen", "Hazel", "Iris", "Juniper"];
  const kinds = ["Clinic", "Books", "Transit", "Foods", "Bank", "Studio", "Museum", "Schools"];
  return [...base, ...Array.from({ length: 540 }, (_, i) => {
    const s = SEEDS[i % 9]!;
    return toItem({ ...s, saved: false, company: `${towns[i % 10]} ${kinds[(i * 3) % 8]}`, age: 170 + i, reasons: i < 36 ? s.reasons : [] }, 100 + i);
  })];
};

export const FORM: JobPreview = {
  available: true, ats: "Greenhouse", counts: { total: 16, ready: 14, ask: 2, skip: 0 },
  questions: [
    { key: "name", label: "Full name", type: "text", required: true, status: "ready", answer: "Alex Rivera", source: "Your details" },
    { key: "email", label: "Email", type: "email", required: true, status: "ready", answer: NORI_ADDRESS, source: "Your Nori address" },
    { key: "phone", label: "Phone", type: "tel", required: true, status: "ready", answer: "(312) 555-0142", source: "Your details" },
    { key: "resume", label: "Resume", type: "file", required: true, status: "ready", answer: "Your resume for this job", source: null },
    { key: "auth", label: "Can you legally work in the United States?", type: "select", required: true, status: "ready", answer: "Yes", source: "Your details" },
    { key: "sponsor", label: "Will you need a visa sponsor?", type: "select", required: true, status: "ready", answer: "No", source: "Your details" },
    { key: "pay", label: "What yearly pay are you looking for?", type: "text", required: false, status: "ready", answer: "115,000", source: "Your details" },
    { key: "why", label: "Why do you want to work here?", type: "textarea", required: true, status: "ready", answer: null, source: "Nori writes this when you apply" },
    { key: "team", label: "Tell us about a time you changed your mind after talking to people", type: "textarea", required: true, status: "ask", answer: null, source: null },
    { key: "days", label: "Which two days would you be in the office?", type: "text", required: true, status: "ask", answer: null, source: null },
    { key: "gender", label: "Gender", type: "select", required: false, status: "skip", answer: null, source: null },
  ],
};

// ---- the resume -------------------------------------------------------------------------------------------------------------

export const RESUME: ResumeContent = {
  name: "Alex Rivera", contact: { email: NORI_ADDRESS, phone: "(312) 555-0142", location: "Chicago, IL", website: "alex.example.com" },
  summary: "Product designer with seven years on tools people use every day. I start with research and stay until it ships.",
  experience: [
    { title: "Senior Product Designer", company: "Northfield Travel", location: "Chicago, IL", start: "2022-03", end: null, bullets: [
      { id: "b1", text: "Cut support calls by 30% with a clearer trip page" },
      { id: "b2", text: "Built the first design system, used by four teams" },
      { id: "b3", text: "Run a research session with travellers every two weeks" }] },
    { title: "Product Designer", company: "Bright Lane Clinics", location: "Chicago, IL", start: "2019-01", end: "2022-02", bullets: [
      { id: "b4", text: "Tested early ideas with 40 patients, then built prototypes in Figma" },
      { id: "b5", text: "Made the booking form work with a keyboard and a screen reader" }] },
  ],
  education: [{ school: "Lakeshore College of Art", degree: "BA", field: "Graphic Design", start: "2014", end: "2018" }],
  skills: [{ group: "Design", items: ["Figma", "Prototyping", "Design systems", "Accessibility"] }, { group: "Research", items: ["User research", "Usability testing", "Journey maps"] }],
  projects: [{ name: "Neighbourhood repair map", bullets: [{ id: "b6", text: "Designed a map that helps neighbours find someone who can mend things" }] }],
  certifications: [],
};
const CHANGES: ResumeView["changes"] = [
  { before: "", after: RESUME.summary!, reason: "Written from your own facts, around what the job asks for" },
  { before: "Created design system from scratch, adopted by 4 teams", after: "Built the first design system, used by four teams", reason: "They ask for design systems", bulletId: "b2" },
  { before: "Usability tests with 40 patients and Figma prototypes", after: "Tested early ideas with 40 patients, then built prototypes in Figma", reason: "They ask for user research", bulletId: "b4" },
  { before: "Trip page redesign, support calls down 30%", after: "Cut support calls by 30% with a clearer trip page", reason: "Shows the result first", bulletId: "b1" },
  { before: "Your 2018 poster project", after: "", reason: "Left off to keep the resume on one page: it says the least about this job" },
];
const resume = (n: number, h: number): ResumeView => ({ id: id(4, n), pages: 1, createdAt: hoursAgo(h), content: RESUME, changes: CHANGES, gaps: [{ requirement: "motion design", mustHave: false }] });

export const REVIEW: ReviewAnswer[] = [
  { id: "f:why", text: "Why do you want to work here?", type: "textarea", options: [], required: true, noriWrote: true, value: "Your team tests ideas with real shoppers before building. That is how I like to work, and how I cut support calls by 30% at Northfield Travel." },
  { id: "f:auth", text: "Can you legally work in the United States?", type: "select", options: ["Yes", "No"], required: true, value: "Yes" },
  { id: "f:sponsor", text: "Will you need a visa sponsor?", type: "select", options: ["Yes", "No"], required: true, value: "No" },
  { id: "f:tools", text: "Which of these have you used at work?", type: "multiselect", options: ["Figma", "Sketch", "Framer", "Paper prototypes"], required: true, value: "Figma; Paper prototypes" },
  { id: "f:pay", text: "What yearly pay are you looking for?", type: "text", options: [], required: false, value: "115,000" },
  { id: "f:start", text: "When can you start?", type: "text", options: [], required: true, value: "Two weeks after an offer" },
  { id: "f:hear", text: "How did you hear about this job?", type: "text", options: [], required: false, value: "Their careers page" },
  { id: "f:name", text: "Full name", type: "text", options: [], required: true, value: "Alex Rivera" },
  { id: "f:email", text: "Email", type: "text", options: [], required: true, value: NORI_ADDRESS, locked: "email" },
  { id: "f:phone", text: "Phone", type: "text", options: [], required: true, value: "(312) 555-0142" },
  { id: "f:resume", text: "Resume", type: "file", options: [], required: true, value: "@resume", locked: "file" },
  { id: "f:gender", text: "Gender", type: "select", options: ["Woman", "Man", "Prefer not to say"], required: false, value: "", locked: "profile" },
  { id: "f:site", text: "Website", type: "text", options: [], required: false, value: "" },
];

// ---- applications ---------------------------------------------------------------------------------------------------------------

export type SampleApplication = ApplicationRow & { outcome?: { kind: OutcomeKind; days: number }[]; silent?: boolean; code?: string };
const own = { needsUser: { kind: "own_chrome", reason: "This one is sent from your own Chrome." }, sections: [{ fields: REVIEW.filter((r) => r.value && r.locked !== "file").map((r) => ({ label: r.text, value: r.value })) }] };
let made = 0;
function application(company: string, title: string, place: string, status: Application["status"], hours: number, more: Partial<Application> = {}, extra: Partial<SampleApplication> & { ats?: string } = {}): SampleApplication {
  const n = ++made;
  const { ats = "greenhouse", ...rest } = extra;
  const sent = status === "submitted" ? hoursAgo(hours) : null;
  return {
    application: {
      id: id(3, n), jobId: id(2, 1000 + n), status, pendingQuestions: [], receipt: null, error: null,
      preparedAt: status === "queued" || status === "preparing" ? null : hoursAgo(hours + 0.5), approvedAt: sent, submittedAt: sent,
      createdAt: hoursAgo(hours + 1), updatedAt: hoursAgo(hours), sendsOnItsOwn: false, ...more,
    },
    job: { id: id(2, 1000 + n), companyName: company, companyLogoUrl: LOGOS[company] ?? null, title, location: place, remote: /remote/i.test(place), atsType: ats, applyUrl: `https://jobs.example.com/${ats}/a${n}`, postedAt: hoursAgo(hours + 40), firstSeenAt: hoursAgo(hours + 40), closedAt: null, pay: null, employmentType: "full_time", workplace: null, descriptionText: ABOUT(SEEDS[n % SEEDS.length]!) },
    resume: status === "queued" || status === "preparing" ? null : resume(n, hours + 0.5),
    ...rest,
  };
}

export function applications(kind: string): SampleApplication[] {
  made = 0;
  if (kind === "new") return [];
  const list: SampleApplication[] = [
    application("Fernhill Health", "Product Designer", "Remote (US)", "needs_user", 2, {
      receipt: { needsUser: { kind: "questions", reason: "The form asks 2 required questions Nori has no answer for." } },
      pendingQuestions: [
        { id: "q1", text: "Which two days would you be in the office?", type: "text", options: [], required: true },
        { id: "q2", text: "Have you designed for a health product before?", type: "select", options: ["Yes", "No"], required: true },
      ],
    }),
    application("Harbor and Pine", "UX Designer", "Chicago, IL", "prepared", 3),
    application("Quill and Company", "UX Designer", "Remote (US)", "preparing", 0.1),
    application("Penrose Theatre", "Product Designer", "Chicago, IL", "ready_to_finish", 5, { receipt: own, approvedAt: hoursAgo(5) }),
    application("Birch and Wren", "Senior UX Designer", "Remote (US)", "submitted", 6),
    application("Tidewell", "Product Designer", "Chicago, IL", "submitted", 72),
    application("Juno Rail", "UX Designer", "Chicago, IL", "submitted", 140),
    application("Northgate Museum", "Product Designer", "Chicago, IL", "submitted", 24 * 12),
    application("Copperline Bank", "Product Designer", "Chicago, IL", "submitted", 24 * 6, {}, { outcome: [{ kind: "interview", days: 0.1 }] }),
    application("Oakline Clinic", "UX Designer", "Remote (US)", "submitted", 24 * 15, {}, { outcome: [{ kind: "reply", days: 9 }, { kind: "interview", days: 4 }] }),
    application("Juniper Public Library", "UX Designer", "Chicago, IL", "submitted", 24 * 17, {}, { outcome: [{ kind: "rejection", days: 8 }] }),
    application("Elm Street Labs", "Product Designer", "Remote (US)", "submitted", 24 * 20, {}, { outcome: [{ kind: "rejection", days: 12 }] }),
    application("Saltmarsh Foods", "Product Designer", "Chicago, IL", "submitted", 24 * 36, {}, { silent: true }),
    ...["Clover Insurance", "Beacon Street Dental", "Rook and Sons", "Meadowlark Radio", "Tin Roof Cafe Group", "Willow Bend Homes", "Fallow Farm Shop"].map((c, i) =>
      application(c, i % 2 ? "UX Designer" : "Product Designer", i % 3 ? "Chicago, IL" : "Remote (US)", "submitted", 24 * (4 + i * 3.4), {}, i > 5 ? { silent: true } : {})),
  ];
  if (kind === "states") {
    list.unshift(
      application("Greyfriars Council", "Service Designer", "Chicago, IL", "ready_to_finish", 6, { receipt: own, approvedAt: hoursAgo(6) }, { ats: "lever" }),
      application("Stonebridge Hospital", "UX Designer, Patient Services", "Chicago, IL", "ready_to_finish", 7, { receipt: own, approvedAt: hoursAgo(7) }, { ats: "workday" }),
      application("Bramble Insurance", "Product Designer", "Remote (US)", "ready_to_finish", 9, { receipt: { ...own, chromeClickedAt: hoursAgo(8.5) }, approvedAt: hoursAgo(9) }),
      application("Cobalt Ferry", "Product Designer", "Chicago, IL", "ready_to_finish", 0.3, { receipt: { ...own, chromeClickedAt: hoursAgo(0.05) }, approvedAt: hoursAgo(1) }, { code: "482913" }),
      application("Wexley Foods", "UX Designer", "Remote (US)", "needs_user", 10, { receipt: { ...own, submitClicked: true, needsUser: { kind: "blocked", reason: "The site did not accept the form: we could not verify your browser. Please try again later." } } }),
      application("Ironleaf Tools", "Product Designer", "Chicago, IL", "needs_user", 20, { receipt: { ...own, submitClicked: true, needsUser: { kind: "other", reason: "Nori pressed Submit, but the page never said whether it went through." } } }),
      application("Pepper Lane Games", "UX Designer", "Remote (US)", "failed", 26, { error: "The job page did not open. It may have been taken down." }),
      application("Maple Row", "UX Designer", "Chicago, IL", "failed", 30, { error: "Cancelled by you" }),
      application("Sable and Stone", "Lead Product Designer", "Chicago, IL", "submitted", 24 * 22, {}, { outcome: [{ kind: "reply", days: 16 }, { kind: "interview", days: 12 }, { kind: "offer", days: 1 }] }),
      application("Tansy Labs", "Product Designer", "Remote (US)", "queued", 0.05),
      application("Hollis Post", "Product Designer", "Remote (US)", "submitted", 24 * 8, {}, { outcome: [{ kind: "reply", days: 1 }] }),
    );
  }
  if (kind === "many") {
    list.push(...Array.from({ length: 320 }, (_, i) =>
      application(`${["Ash", "Birch", "Cedar", "Dell"][i % 4]} ${["Clinic", "Books", "Transit"][i % 3]} ${i + 1}`, i % 2 ? "UX Designer" : "Product Designer", "Chicago, IL", "submitted", 24 * (2 + i / 4), {},
        i % 5 === 0 ? { outcome: [{ kind: "rejection", days: 1 }] } : i % 17 === 0 ? { outcome: [{ kind: "interview", days: 1 }] } : i > 120 ? { silent: true } : {})));
  }
  return list;
}

export function outcomesOf(row: SampleApplication): Outcomes {
  const { id: applicationId, submittedAt } = row.application;
  const outcomes = (row.outcome ?? []).map((o, i) => ({ id: `${applicationId}-o${i}`, kind: o.kind, at: daysAgo(o.days), source: i ? "email" : "email", messageId: null }));
  const last = outcomes.at(-1)?.kind;
  return { applicationId, submittedAt, confirmedAt: submittedAt, state: !submittedAt ? null : last ?? (row.silent ? "no_response" : "pending"), outcomes };
}

export function events(row: SampleApplication) {
  const a = row.application;
  return [
    { id: "e1", ts: a.createdAt, level: "info", step: "created", message: "You asked Nori to get this ready." },
    ...(a.preparedAt ? [{ id: "e2", ts: a.preparedAt, level: "info", step: "status:prepared", message: "Your resume and answers were ready to check." }] : []),
    ...(a.submittedAt ? [{ id: "e3", ts: a.submittedAt, level: "info", step: "status:submitted", message: "You sent it from your Chrome. Their site said thank you." }] : []),
  ];
}

// ---- the inbox ---------------------------------------------------------------------------------------------------------------------

export function inbox(list: SampleApplication[]): InboxMessage[] {
  if (!list.length) return [];
  const about = (company: string) => {
    const row = list.find((r) => r.job.companyName === company);
    return row ? { applicationId: row.application.id, application: { id: row.application.id, status: row.application.status, jobTitle: row.job.title, companyName: company } } : { applicationId: null, application: null };
  };
  const base = { code: null, verificationLink: null, links: [], attachments: [], spam: false, usedAt: null };
  let n = 0;
  const mail = (company: string, m: Pick<InboxMessage, "fromAddress" | "fromName" | "subject" | "bodyText" | "receivedAt" | "kind"> & Partial<InboxMessage>): InboxMessage => ({ ...base, id: id(5, ++n), ...about(company), ...m });
  return [
    mail("Copperline Bank", { fromAddress: "sam.okoro@copperline.example.com", fromName: "Sam Okoro", subject: "Can we meet next week?", receivedAt: hoursAgo(3), kind: "interview", links: ["https://cal.example.com/copperline"], bodyText: "Hi Alex,\n\nThank you for applying. We liked how you used research to change the trip page, and would love to talk.\n\nCould you do 30 minutes on Tuesday or Wednesday afternoon? You can also pick a time here: https://cal.example.com/copperline\n\nBest,\nSam" }),
    ...(list.some((r) => r.code) ? [mail("Cobalt Ferry", { fromAddress: "no-reply@cobaltferry.example.com", fromName: "Cobalt Ferry", subject: "Your code is 482913", receivedAt: hoursAgo(0.05), kind: "verification_code", code: "482913", bodyText: "Type this code to finish your application: 482913\n\nIt works for 15 minutes." })] : []),
    mail("Birch and Wren", { fromAddress: "jobs@birchandwren.example.com", fromName: "Birch and Wren", subject: "We got your application", receivedAt: hoursAgo(5.9), kind: "confirmation", bodyText: "Hi Alex,\n\nThank you for applying to be our Senior UX Designer. We read every application and will write back within two weeks." }),
    mail("Oakline Clinic", { fromAddress: "dana@oakline.example.com", fromName: "Dana Whitlock", subject: "Your second interview", receivedAt: daysAgo(4), kind: "interview", attachments: [{ filename: "Who you will meet.pdf", contentType: "application/pdf", size: 84_000 }], bodyText: "Hi Alex,\n\nWe enjoyed talking to you. The next step is an hour with two designers. I have attached who you will meet.\n\nDana" }),
    mail("Juniper Public Library", { fromAddress: "people@juniperlibrary.example.com", fromName: "Juniper Public Library", subject: "About your application", receivedAt: daysAgo(8), kind: "rejection", bodyText: "Dear Alex,\n\nThank you for your time. We have chosen someone else for this role, and wish you the best with your search." }),
    mail("Penrose Theatre", { fromAddress: "no-reply@accounts.example.com", fromName: null, subject: "Confirm your email", receivedAt: daysAgo(9), kind: "verification_code", verificationLink: "https://accounts.example.com/confirm", usedAt: daysAgo(8.9), bodyText: "Press the link to confirm your email address." }),
    mail("", { fromAddress: "hello@newsletter.example.com", fromName: "Design Weekly", subject: "Ten chairs we love", receivedAt: daysAgo(11), kind: "other", spam: true, bodyText: "This week: chairs." }),
  ].filter((m) => m.application !== null || m.kind === "other");
}

// ---- the career graph -----------------------------------------------------------------------------------------------------------------

const point = (n: number, type: string, title: string, org: string | null, statement: string, skills: string[], startDate: string | null, endDate: string | null): GraphNode => ({
  id: id(6, n), type, label: title, props: { title, ...(org ? { org } : {}), statement, skills }, startDate, endDate, source: "your resume", sourceQuote: statement, origin: { kind: "resume", ref: null, label: statement },
});
const POINTS: GraphNode[] = [
  point(1, "role", "Senior Product Designer", "Northfield Travel", "Lead design for the trip page and the shared design system.", ["Figma", "Design systems", "User research"], "2022-03", null),
  point(2, "role", "Product Designer", "Bright Lane Clinics", "Designed booking for patients and front desks.", ["Prototyping", "Accessibility", "Usability testing"], "2019-01", "2022-02"),
  point(3, "metric", "Support calls down 30%", "Northfield Travel", "Cut support calls by 30% with a clearer trip page.", ["User research", "Prototyping"], "2023-05", "2023-05"),
  point(4, "metric", "Design system used by four teams", "Northfield Travel", "Built the first design system, used by four teams.", ["Design systems", "Figma"], "2023-11", "2023-11"),
  point(5, "project", "Neighbourhood repair map", null, "Designed a map that helps neighbours find someone who can mend things.", ["Journey maps", "Figma"], "2021-06", "2021-09"),
  point(6, "education", "BA Graphic Design", "Lakeshore College of Art", "Graphic design, with a year of printmaking.", ["Figma"], "2014-09", "2018-06"),
  point(7, "certification", "Accessible forms course", "Open Web School", "Forms that work with a keyboard and a screen reader.", ["Accessibility"], "2020-02", null),
];
const SKILLS: [string, number, boolean][] = [["Figma", 7, true], ["Design systems", 4, true], ["User research", 6, true], ["Prototyping", 7, true], ["Accessibility", 5, true], ["Usability testing", 5, false], ["Journey maps", 3, false]];
const skillId = (s: string) => `skill:${s.toLowerCase().replace(/\s+/g, "-")}`;
const smallGraph = (): { nodes: GraphNode[]; edges: GraphEdge[] } => ({
  nodes: [...structuredClone(POINTS), ...SKILLS.map(([s, years, current]): GraphNode => ({ id: skillId(s), type: "skill", label: s, props: { title: s, years, current, ...(current ? {} : { lastUsed: "2022" }) }, startDate: null, endDate: null, origin: null }))],
  edges: POINTS.flatMap((p, i) => (p.props.skills ?? []).map((s, k): GraphEdge => ({ id: `e${i}-${k}`, src: p.id, dst: skillId(s), type: "uses" }))),
});
/** `many`: a long career, about 150 points, to see how the graph and the list hold up. */
export function graph(many = false): ReturnType<typeof smallGraph> {
  const g = smallGraph();
  if (!many) return g;
  const kinds = ["role", "project", "project", "metric", "education", "certification"];
  const add = Array.from({ length: 84 }, (_, i): GraphNode => ({ ...structuredClone(POINTS[i % POINTS.length]!), id: `more-${i}`, type: kinds[i % kinds.length]!, label: `Sample work ${i + 1}`, props: { title: i === 7 ? "A very long title for a project that went on for years and had many people, places and names in it" : `Sample work ${i + 1}`, org: `Sample company ${(i % 9) + 1}`, statement: `Did a piece of sample work, number ${i + 1}.` } }));
  const skills = Array.from({ length: 55 }, (_, i): GraphNode => ({ ...g.nodes.find((n) => n.type === "skill")!, id: `more-skill-${i}`, label: `Skill ${i + 1}`, props: { title: `Skill ${i + 1}`, years: (i % 9) + 1 } }));
  const edges = add.flatMap((n, i) => [0, 1, 2].map((k): GraphEdge => ({ id: `more-${i}-${k}`, src: n.id, dst: skills[(i * 7 + k * 13) % skills.length]!.id, type: "uses" })));
  return { nodes: [...g.nodes, ...add, ...skills], edges: [...g.edges, ...edges] };
}
export const TO_REVIEW: ReviewPoint[] = ["Ran a workshop on accessible forms", "Led hiring for two designers", "Redrew the sign-up", "Wrote the design guide"].map((title, i) => ({ id: `review-${i}`, source: "resume", sourceRef: null, title, text: `${title} at Northfield Travel.`, skills: i ? [] : ["Accessibility"], sourceQuote: i === 1 ? "Hired and led two designers in my last year." : null, replaces: i === 2 ? "old" : null, org: "Northfield Travel", startDate: "2023-02", endDate: null }));

// ---- the rest -----------------------------------------------------------------------------------------------------------------------------

export const LANES: Lane[] = [{ id: id(7, 1), name: "Design", titles: ["Product Designer", "UX Designer"], locations: ["Chicago, IL"], remote: true, minFit: 0.6, enabled: true }];
export const SETTINGS: NoriSettings = { spacingMinutes: 5, minFit: 0.6, aggressiveness: "balanced", skipCompanies: ["Gravel and Sons"], dailyLimit: 20, paused: false };
const evening = new Date(); evening.setHours(18, 0, 0, 0);
export const SCHEDULE: NoriSchedule = { enabled: true, days: ["mon", "tue", "wed", "thu", "fri"], time: "18:00", timezone: "America/Chicago", paused: false, lastRunOn: null, nextRunOn: `${evening.getFullYear()}-${String(evening.getMonth() + 1).padStart(2, "0")}-${String(evening.getDate()).padStart(2, "0")}` };
export const ANSWERS: BankAnswer[] = [
  { id: id(8, 1), questionText: "What yearly pay are you looking for?", answer: "115,000", source: "user", lastUsedAt: hoursAgo(3) },
  { id: id(8, 2), questionText: "When can you start?", answer: "Two weeks after an offer", source: "user", lastUsedAt: hoursAgo(3) },
  { id: id(8, 3), questionText: "How did you hear about this job?", answer: "Their careers page", source: "default", lastUsedAt: daysAgo(1) },
  { id: id(8, 4), questionText: "Tell us about something you are proud of", answer: "I sat with travellers who kept calling support about the same page. We changed the page, and calls went down 30%.", source: "model", lastUsedAt: null },
];
export const CHAT: NoriMessage[] = [
  { id: id(9, 1), role: "user", text: "Skip Gravel and Sons, please.", actions: [], createdAt: daysAgo(1) },
  { id: id(9, 2), role: "nori", text: "Done. I will leave out their jobs from now on.", actions: [{ kind: "settings", summary: "Skip Gravel and Sons", undoId: "undo-1" }], createdAt: daysAgo(1) },
];
export const TELEGRAM: TelegramState = {
  configured: true, botUsername: "nori_sample_bot", linked: false, linkedAt: null,
  settings: { dailyTime: "09:00", timezone: "America/Chicago", count: 5, summaryTime: "18:00", quietHours: { enabled: true, start: "22:00", end: "08:00" }, events: { digest: true, questions: true, submitted: true, needsUser: true, inbox: true, summary: false, strongFit: true } },
};
export const SESSIONS: Session[] = [
  { id: id(1, 7), current: true, device: "Chrome on Windows", createdAt: daysAgo(2), expiresAt: null },
  { id: id(1, 8), current: false, device: "Safari on iPhone", createdAt: daysAgo(12), expiresAt: null },
];
export const followUps = (list: SampleApplication[]): FollowUpItem[] =>
  list.filter((r) => r.application.submittedAt && !r.outcome && !r.silent && now - Date.parse(r.application.submittedAt) > 10 * 86_400_000).slice(0, 12).map((r) => {
    const days = Math.round((now - Date.parse(r.application.submittedAt!)) / 86_400_000);
    return {
      applicationId: r.application.id, jobId: r.job.id, companyName: r.job.companyName, title: r.job.title, daysSinceSubmit: days, stage: "gentle_nudge" as const, actionLabel: "Write a follow-up",
      draft: `Hi,\n\nI applied for the ${r.job.title} role ${days} days ago and I am still very interested. If it helps, I can share more of my work or answer any questions.\n\nThank you,\nAlex`,
    };
  });
export const STORIES: InterviewStory[] = [
  { id: "s1", careerPointId: POINTS[2]!.id, title: "Support calls down 30%", company: "Northfield Travel", competencies: ["Listening to customers"], situation: "Travellers kept calling about the same page.", action: "I sat with them, found the two lines they could not find, and moved them to the top.", result: "Support calls went down 30%.", skills: ["User research"], metrics: ["30%"] },
];

/** The made-up resume as a one-page PDF, written by hand. */
export const PDF = (() => {
  const lines: [size: number, bold: boolean, text: string, gap?: number][] = [
    [22, true, "Alex Rivera"], [10, false, "Chicago, IL  |  (312) 555-0142  |  alex@example.com", 16],
    [13, true, "Experience", 30], [11, true, "Senior Product Designer, Northfield Travel", 20], [10, false, "Mar 2022 to now"], [10, false, "- Lead design for the trip page and the shared design system."], [10, false, "- Cut support calls by 30% with a clearer trip page."],
    [11, true, "Product Designer, Bright Lane Clinics", 22], [10, false, "Jan 2019 to Feb 2022"], [10, false, "- Designed booking for patients and front desks."],
    [13, true, "Education", 30], [10, false, "BA Graphic Design, Lakeshore College of Art, 2018", 18],
    [13, true, "Skills", 30], [10, false, "Figma, user research, prototyping, design systems, accessibility", 18],
  ];
  let y = 740;
  const text = lines.map(([size, bold, words, gap = 15]) => `BT /${bold ? "B" : "R"} ${size} Tf 56 ${(y -= gap)} Td (${words.replace(/[()]/g, "\\$&")}) Tj ET`).join("\n");
  const font = (name: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} >>`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 6 0 R /Resources << /Font << /R 4 0 R /B 5 0 R >> >> >>", font("Helvetica"), font("Helvetica-Bold"), `<< /Length ${text.length} >>\nstream\n${text}\nendstream`];
  let file = "%PDF-1.4\n";
  const at = objects.map((o, i) => {
    const start = file.length;
    file += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return start;
  });
  const table = file.length;
  return `${file}xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${at.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF`;
})();
