import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Browser } from "playwright";
import { z } from "zod";
import { embed } from "@norinote/ai";
import { listedSkills } from "@norinote/graph";
import {
  and, approvedEvidence, evidenceState, applications, careerPointEmbeddings, careerPoints, verifiedFact, companies, desc, eq, inboxAddresses, jobSpecs, jobs, profiles, resumes, shortlist, users, type Db,
} from "@norinote/db";
import { CareerPoint, FitMapEntry, JobSpec, type CareerPoint as CareerPointT } from "@norinote/shared";
import { artifactsRoot, fileStoreFromEnv, storageKey, type FileStore } from "@norinote/shared/files";
import { aliasGroupOf } from "./aliases.js";
import { atsChecks } from "./ats.js";
import { consolidatePoints } from "./consolidate.js";
import { statedSkills } from "./stated.js";
import { buildEvidence, buildRequirements, coverageScore, pointCorpus, type EvidenceIndex, type SimilarityFn } from "./evidence.js";
import { fitLoop, type RenderScorer } from "./fitloop.js";
import { renderResumePdf, type PdfRenderer } from "./pdf.js";
import { MAX_REWRITES, optimise, type OptimiseResult, type RejectedRewrite } from "./rewrite.js";
import { baselineContent, selectContent, yearsOfExperience, type Selection } from "./select.js";
import { findTerms, joinList, mentionsSkill, norm, numbersIn, sameSkill, wordCount } from "./text.js";
import { cleanStrength, notCredentials, roleFamily, roleNoun, summarySkills } from "./summary.js";
import { openerTense } from "./phrases.js";
import type { AtsReport, FontId, PageSize, ResumeBullet, ResumeChange, ResumeContact, ResumeContent, ResumeTemplate, TailoringReport } from "./types.js";
import { buildVocab, enforceFactCheckGate, supportOf, validateBullet, validateContent, type ContentCheck, type Support, type Vocab } from "./validate.js";

export { MAX_REWRITES };
export type { RejectedRewrite };

export type TailorInput = {
  userId: string;
  jobId: string;
  /** The application this resume is for. Default: the user's application for the job (created queued if missing). */
  applicationId?: string;
  /** Autopilot only: interrupt tailoring before revisions, rendering or persistence. */
  onSafetyVeto?: (reason: string) => never;
  /** Where PDFs are written (`<dir>/resumes/<userId>/<resumeId>.pdf`). Default: $ARTIFACTS_DIR or ./data/artifacts. */
  artifactsDir?: string;
  /** Object storage the PDF is also copied to. Default: from S3_* (none when unset). */
  fileStore?: FileStore | null;
  template?: ResumeTemplate;
  font?: FontId;
  size?: PageSize;
  /** A Playwright browser to render with. Default: a shared one launched on first use. */
  browser?: Browser;
  /** Replace the PDF renderer (tests). */
  renderer?: PdfRenderer;
  now?: Date;
  /** Use embedding similarity as the fallback evidence for descriptive requirements. Default true. */
  embeddings?: boolean;
  /**
   * The production scorer for the fit-tuned render loop (fitloop.ts), wired by the caller (the worker) from
   * @norinote/match. Without it, tailoring runs the plain selection as before.
   */
  scorer?: RenderScorer;
  /** The loop's target (calibrated, usually the person's lane minimum) and round budget. One emphasis round by default. */
  renderLoop?: { target: number; maxRounds?: number };
  /** Model calls tailoring may spend. 0 = the deterministic resume only (no rewrite, no summary). Default: no cap change. */
  maxModelCalls?: number;
};

export type TailorResult = {
  resumeId: string;
  applicationId: string;
  content: ResumeContent;
  changes: ResumeChange[];
  rejected: RejectedRewrite[];
  atsChecks: AtsReport;
  report: TailoringReport;
  pages: number;
  pdfPath: string;
  /** Model used for the rewrite, or null when it was not called or failed. */
  model: string | null;
  /** Why the model step was skipped or failed; the resume is then built from the career points alone. */
  modelError: string | null;
};

// ---------------------------------------------------------------------------------------------------------------------

const allBullets = (c: ResumeContent): ResumeBullet[] => [...c.experience.flatMap((r) => r.bullets), ...c.projects.flatMap((p) => p.bullets)];

/** Career point `kind` is a string union in the schema; parse rows into the shared contract. */
function toCareerPoints(rows: (typeof careerPoints.$inferSelect)[]): CareerPointT[] {
  return rows.map((r) => CareerPoint.parse({
    id: r.id, kind: r.kind, title: r.title, org: r.org, startDate: r.startDate, endDate: r.endDate, text: r.text,
    skills: r.skills, scope: r.scope, metrics: r.metrics, sourceQuote: r.sourceQuote, source: r.source, sourceRef: r.sourceRef, reviewStatus: r.reviewStatus,
  }));
}

/** The id prefix of a skill read from the person's own skills list, which is not a stored career point. */
const LISTED = "listed:";

/**
 * The skills the person listed on their resume that their stored facts no longer carry (the graph keeps only skills seen
 * in a job). Each stands on its own: it can be listed and named in the summary, and never moves into a job's bullet.
 */
function listedPoints(text: string | null, points: readonly CareerPointT[]): CareerPointT[] {
  if (!text) return [];
  return listedSkills(text).filter((s) => !points.some((p) => p.skills.some((x) => sameSkill(x, s)) || (p.kind === "skill" && sameSkill(p.title, s))))
    .map((s) => ({ id: `${LISTED}${norm(s)}`, kind: "skill", title: s, org: null, startDate: null, endDate: null, text: "", skills: [], scope: {}, metrics: {}, sourceQuote: null }) as CareerPointT);
}

const TITLE_LIKE = new Set(["registered nurse", "account executive", "charge nurse", "api"]);

/** How much a line reads as a finished result: a number, and a verb that says it is done ("Cut" is its own past tense). */
const resultScore = (text: string): number => (numbersIn(text).length > 0 ? 2 : 0) + (openerTense(text) === "past" || /^(?:cut|set|put)\b/i.test(text) ? 1 : 0);

/** A summary built from facts only, used when the model's is missing or rejected. */
export function factsSummary(points: CareerPointT[], selection: Selection, spec: JobSpec | null, jobTitle: string | null = null, now = new Date()): string | undefined {
  void spec;
  if (points.length === 0) return undefined;
  const fromEvidence = selection.evidence.supportedJobTerms.filter((t) => !TITLE_LIKE.has(aliasGroupOf(t.jobString)?.key ?? "")).map((t) => t.jobString);
  // A role noun the person truthfully is (never a raw title with course codes), the target role family when it differs.
  const noun = roleNoun(points, jobTitle, now);
  // Only skills the career points really show; never the posting's list when the person has none of it.
  // "Continuous integration" is written with a capital at the start of the posting's line, not in the middle of ours.
  const skills = summarySkills(notCredentials(fromEvidence, points), noun).map((s) => (/^[A-Z][a-z]+(?: [a-z]+)+$/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s));
  const family = jobTitle ? roleFamily(jobTitle) : null;
  const years = selection.years;
  // The posting's own title, unless it is already theirs.
  const targeting = family && !noun.toLowerCase().includes(family.toLowerCase()) ? ` targeting ${family} roles` : "";
  const first = `${noun}${years !== null && years >= 2 ? ` with ${years} years of experience` : ""}${targeting}${skills.length ? `, working with ${joinList(skills)}` : ""}.`;
  // One concrete strength: the heaviest shown bullet with a number that keeps the summary within 45 words.
  const bullets = selection.content.experience.flatMap((r) => r.bullets).filter((b) => b.weight > 0)
    .sort((a, b) => resultScore(b.text) - resultScore(a.text) || b.weight - a.weight);
  for (const b of bullets) {
    const clean = cleanStrength(b.text);
    // A finished result reads as one past-tense sentence; skip present-tense lines ("Carry a quota...") and fragments.
    if (wordCount(clean) < 6 || openerTense(clean) === "present") continue;
    const second = `${clean}.`;
    if (wordCount(first) + wordCount(second) <= 45) return `${first} ${second}`;
  }
  // A bare title says nothing the first job does not.
  return first === `${noun}.` ? undefined : first;
}

/**
 * Apply rewrites that pass the provenance validator; every other bullet keeps its original text. The simple, single-step
 * path (no retries or critique); kept for callers and tests that apply a list of rewrites directly.
 */
export function applyRewrites(
  content: ResumeContent, offeredIds: ReadonlySet<string>, rewrites: { id: string; text: string; reason: string }[],
  pointTexts: Map<string, string>, vocab: Vocab,
): { changes: ResumeChange[]; rejected: RejectedRewrite[] } {
  const changes: ResumeChange[] = [];
  const rejected: RejectedRewrite[] = [];
  const bullets = new Map(allBullets(content).map((b) => [b.id, b]));
  const seen = new Set<string>();
  for (const rw of rewrites) {
    const bullet = bullets.get(rw.id);
    if (!bullet || !offeredIds.has(rw.id)) { rejected.push({ bulletId: rw.id, text: rw.text, reason: "not one of the bullets offered for rewriting" }); continue; }
    if (seen.has(rw.id)) { rejected.push({ bulletId: rw.id, text: rw.text, reason: "duplicate rewrite" }); continue; }
    if (seen.size >= MAX_REWRITES) { rejected.push({ bulletId: rw.id, text: rw.text, reason: `more than ${MAX_REWRITES} rewrites` }); continue; }
    seen.add(rw.id);
    const support: Support = supportOf([bullet.text, ...bullet.careerPointIds.map((id) => pointTexts.get(id) ?? "")]);
    const verdict = validateBullet(bullet.text, rw.text, support, vocab);
    if (!verdict.ok) { rejected.push({ bulletId: rw.id, text: rw.text, reason: verdict.reason }); continue; }
    changes.push({ kind: "bullet", before: bullet.text, after: rw.text.trim(), reason: rw.reason.trim() || "Reworded in the posting's vocabulary", careerPointIds: bullet.careerPointIds, bulletId: rw.id });
    bullet.text = rw.text.trim();
  }
  return { changes, rejected };
}

async function resolveApplication(db: Db, input: TailorInput): Promise<string> {
  if (input.applicationId) {
    const [row] = await db.select({ id: applications.id }).from(applications).where(and(eq(applications.id, input.applicationId), eq(applications.userId, input.userId))).limit(1);
    if (!row) throw new Error(`Application ${input.applicationId} not found for user ${input.userId}`);
    return row.id;
  }
  const [existing] = await db.select({ id: applications.id }).from(applications).where(and(eq(applications.userId, input.userId), eq(applications.jobId, input.jobId))).limit(1);
  if (existing) return existing.id;
  // resumes.application_id is required, so a resume prepared before the click needs an application to hang on.
  const [created] = await db.insert(applications).values({ userId: input.userId, jobId: input.jobId, status: "queued" }).onConflictDoNothing().returning({ id: applications.id });
  if (created) return created.id;
  const [raced] = await db.select({ id: applications.id }).from(applications).where(and(eq(applications.userId, input.userId), eq(applications.jobId, input.jobId))).limit(1);
  return raced!.id;
}

function contactFrom(profile: typeof profiles.$inferSelect | undefined, email: string): ResumeContact & { name: string } {
  const c = profile?.contact ?? {};
  const pick = (...keys: string[]) => keys.map((k) => c[k]?.trim()).find(Boolean);
  const name = pick("name", "fullName", "full_name") ?? [pick("firstName", "first_name"), pick("lastName", "last_name")].filter(Boolean).join(" ");
  const out: ResumeContact & { name: string } = { name };
  const set = (k: keyof ResumeContact, v: string | undefined | null) => { if (v?.trim()) out[k] = v.trim(); };
  set("email", pick("email") ?? email);
  set("phone", pick("phone", "mobile"));
  set("location", profile?.location ?? pick("location"));
  set("linkedin", pick("linkedin"));
  set("github", pick("github"));
  set("website", pick("website", "portfolio"));
  return out;
}

const cosine = (a: readonly number[], b: readonly number[]): number => {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { const x = a[i] ?? 0, y = b[i] ?? 0; dot += x * y; na += x * x; nb += y * y; }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
};

/**
 * Embedding similarity for the descriptive requirements (those that name no term), against the user's stored point
 * embeddings. One small embedding call; null when nothing needs it or the AI service is unavailable.
 */
async function loadSimilarity(db: Db, userId: string, texts: string[]): Promise<SimilarityFn | null> {
  if (texts.length === 0) return null;
  try {
    const rows = await db.select({ id: careerPointEmbeddings.careerPointId, embedding: careerPointEmbeddings.embedding })
      .from(careerPointEmbeddings)
      .innerJoin(careerPoints, eq(careerPoints.id, careerPointEmbeddings.careerPointId))
      .where(and(verifiedFact, eq(careerPoints.userId, userId), eq(careerPointEmbeddings.revision, careerPoints.revision),
        eq(careerPointEmbeddings.userId, userId)));
    if (rows.length === 0) return null;
    const vectors = await embed(texts, { userId, db });
    const reqVec = new Map(texts.map((t, i) => [t, vectors[i]!]));
    const pointVec = new Map(rows.map((r) => [r.id, r.embedding as number[]]));
    return (text, pointId) => {
      const a = reqVec.get(text), b = pointVec.get(pointId);
      return a && b ? cosine(a, b) : null;
    };
  } catch {
    // Exact and alias evidence still work; embeddings are only the fallback.
    return null;
  }
}

const DEGREE_ASKED = /\b(?:bachelor|undergraduate degree|college degree|b\.?s\.? degree)/i;
const DEGREE_HELD = /^(?:b\.?\s?[a-z]|m\.?\s?[a-z]|ph\.?\s?d|bachelor|master|doctor)/i;

/**
 * A requirement the facts answer in a way the term match cannot see: a degree, a count of years, a licence by its
 * initials, "NetSuite or similar", a trade the person's title names. Telling someone they lack what their resume shows is
 * as wrong as hiding a real gap.
 */
function alreadyMet(requirement: string, points: readonly CareerPointT[], now: Date): boolean {
  if (points.length === 0) return false;
  const text = requirement.trim().replace(/\.$/, "");
  const all = points.map(pointCorpus).join("\n");
  const years = /^(?:at least |minimum (?:of )?)?(\d+)\s*(?:\+|or more)?\s*years?(?: of)?(?: (?:professional|work|working|relevant|total|overall))* experience$/i.exec(text);
  if (years) return (yearsOfExperience([...points], now) ?? 0) >= Number(years[1]);
  if (DEGREE_ASKED.test(text)) {
    const held = points.filter((p) => p.kind === "education" && DEGREE_HELD.test(p.title));
    const fields = /\b(?:in|of)\s+(?!science\b|arts\b)(.+)$/i.exec(text)?.[1]?.split(/,|\bor\b|\band\b/).map((f) => f.trim()).filter(Boolean) ?? [];
    return held.length > 0 && (fields.length === 0 || fields.some((f) => held.some((p) => norm(p.title).includes(norm(f)))));
  }
  const holds = (t: string) => t.trim().length > 1 && mentionsSkill(all, t.trim());
  if (/\bor (?:a |an |any )?(?:similar|equivalent|comparable)\b/i.test(text) && findTerms(text).some((t) => holds(t.as))) return true;
  const pair = /^([^()]+?)\s*\(([^)]+)\)$/.exec(text);
  if (pair) return holds(pair[1]!) || holds(pair[2]!);
  const licence = /^(?:(?:active|current|valid)\s+)?(.+?)\s+(?:licen[sc]e|licensure|certification)$/i.exec(text);
  if (licence) return points.some((p) => p.kind === "certification" && mentionsSkill(pointCorpus(p), licence[1]!));
  const trade = /^((?:\S+\s){0,3}\S+)ing$/i.exec(text)?.[1];
  return !!trade && points.some((p) => p.kind === "role" && ` ${norm(p.title)} `.includes(` ${norm(trade)} `));
}

/**
 * What the posting asks for and the resume does not show, as the person will read it: each thing once, must-haves first,
 * and nothing that matching already found in their history under other words.
 */
export function honestGaps(evidence: EvidenceIndex, fitMap: readonly FitMapEntry[], posting: string | null = null, points: readonly CareerPointT[] = [], now = new Date()): TailoringReport["gaps"] {
  const display = (k: string, e: EvidenceIndex["entries"][number]) => e.terms.find((t) => t.key === k)?.jobString ?? k;
  const covered = new Set(fitMap.filter((f) => f.score >= 0.6).map((f) => norm(f.requirement)));
  const open = evidence.entries.filter((e) => (e.terms.length > 0 ? e.lackedTerms.length > 0 : !e.supported && !covered.has(norm(e.text))));
  const out: TailoringReport["gaps"] = [];
  // A full requirement says more than the bare skill taken from it, so it is kept and the skill is not repeated.
  for (const e of [...open.filter((x) => x.kind !== "skill"), ...open.filter((x) => x.kind === "skill")]) {
    const lacking = e.lackedTerms.map((k) => display(k, e)).filter((t) => posting === null || mentionsSkill(posting, t));
    if (e.lackedTerms.length > 0 && lacking.length === 0) continue;
    if (alreadyMet(e.text, points, now)) continue;
    const said = (t: string) => out.some((g) => g.lacking.some((l) => sameSkill(l, t)) || norm(g.requirement).includes(norm(t)));
    if (lacking.length > 0 ? lacking.every(said) : said(e.text)) continue;
    out.push({ requirement: e.text, mustHave: e.mustHave, lacking, related: e.related });
  }
  return out.sort((a, b) => Number(b.mustHave) - Number(a.mustHave));
}

/** The report stored with the resume. */
function buildReport(
  evidence: EvidenceIndex, fitMap: readonly FitMapEntry[], posting: string | null, points: readonly CareerPointT[], now: Date, before: ResumeContent, selected: ResumeContent, after: ResumeContent, opt: OptimiseResult,
  summarySource: TailoringReport["summary"]["source"],
  renderLoop: TailoringReport["renderLoop"] = null,
  provenanceIssues: ContentCheck[] = [],
): TailoringReport {
  return {
    version: 2,
    coverage: {
      before: coverageScore(evidence, before), selected: coverageScore(evidence, selected), after: coverageScore(evidence, after),
      exactBefore: coverageScore(evidence, before, "exact"), exactAfter: coverageScore(evidence, after, "exact"),
      phraseBefore: coverageScore(evidence, before, "phrase"), phraseAfter: coverageScore(evidence, after, "phrase"),
    },
    gaps: honestGaps(evidence, fitMap, posting, points, now),
    keyPhrases: [...new Set(evidence.entries.filter((e) => e.supported && e.mirror && e.keyPhrase).map((e) => e.keyPhrase!))],
    bullets: opt.bullets,
    summary: { source: summarySource, failures: opt.summary.failures },
    rounds: opt.rounds,
    stopReason: opt.stopReason,
    renderLoop,
    provenance: { ok: provenanceIssues.length === 0, issues: provenanceIssues },
    model: opt.model,
    calls: opt.calls,
    costMicros: opt.calls.reduce((n, c) => n + c.costMicros, 0),
    aiUnavailable: opt.aiUnavailable,
    error: opt.error,
  };
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/**
 * Build, check and render the resume for one job.
 *
 * 0. Only skills the person named (stated.ts), one entry per job, degree and licence (consolidate.ts), and the skills
 *    the person listed themselves.
 * 1. Evidence: each requirement of the job against the career points (exact or alias match first, the fit map and
 *    embedding similarity for descriptive requirements). Unsupported requirements are gaps.
 * 2. Selection, deterministic: roles, bullets heaviest-first by supported must-haves, skills in the job's spelling.
 * 3. Model: one large-model rewrite of the top bullets and the summary, the gate on every bullet, one retry, then up to
 *    two critique-and-revise rounds (see rewrite.ts). Without the AI service the selection stands as written.
 * 4. Render to PDF: with room left, add the person's other lines; too long, trim the lowest-weight bullets until it is one
 *    page. Store changes, ATS checks and the report.
 */
export async function tailorResume(db: Db, input: TailorInput): Promise<TailorResult> {
  const { userId, jobId } = input;
  const now = input.now ?? new Date();
  const [jobRow] = await db.select({ title: jobs.title, descriptionText: jobs.descriptionText, company: companies.name })
    .from(jobs).innerJoin(companies, eq(companies.id, jobs.companyId)).where(eq(jobs.id, jobId)).limit(1);
  if (!jobRow) throw new Error(`Job ${jobId} not found`);

  const [specRow] = await db.select({ spec: jobSpecs.spec, model: jobSpecs.model }).from(jobSpecs).where(eq(jobSpecs.jobId, jobId)).orderBy(desc(jobSpecs.version)).limit(1);
  const specParsed = specRow ? JobSpec.safeParse(specRow.spec) : null;
  const spec = specParsed?.success ? specParsed.data : null;

  const [fitRow] = await db.select({ fitMap: shortlist.fitMap }).from(shortlist).where(and(eq(shortlist.userId, userId), eq(shortlist.jobId, jobId))).limit(1);
  const storedFitMap = z.array(FitMapEntry).catch([]).parse(fitRow?.fitMap ?? []);

  const { version, corrected } = await evidenceState(db, userId);
  const approved = await approvedEvidence(db, userId);
  const stored = toCareerPoints(approved.map(({ p }) => p));
  if (stored.length === 0) throw new Error(`User ${userId} has no career points to build a resume from`);
  const applicationId = await resolveApplication(db, input);
  const [profile] = await db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);
  const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  const [inbox] = await db.select({ address: inboxAddresses.address }).from(inboxAddresses)
    .where(eq(inboxAddresses.userId, userId)).orderBy(inboxAddresses.createdAt).limit(1);
  // One job, one entry, whichever reading of the resume it came from. The person's own skills list is read from the resume
  // text, unless they corrected their facts since: the old text may then say something they took back.
  const edited = corrected || approved.some(({ supports }) => supports.some((s) => s.source === "resume" && s.revision > 1));
  const resumeText = edited ? null : profile?.resumeText ?? null;
  const fromResume = new Map(approved.map(({ p, supports }) => [p.id, supports.every((s) => s.source === "resume")]));
  // The upload still tells which skills the person named, also after they corrected something else in it.
  const named = statedSkills(stored, { resumeText: profile?.resumeText ?? null, fromResume: (id) => fromResume.get(id) ?? false });
  const { points: merged, mergedInto } = consolidatePoints(named, resumeText);
  const points = [...merged, ...listedPoints(resumeText, merged)];
  const fitMap = storedFitMap.map((f) => ({ ...f, careerPointIds: [...new Set(f.careerPointIds.map((id) => mergedInto.get(id) ?? id))] }));
  const contact = contactFrom(profile, user?.email ?? "");
  const prefs = (profile?.preferences ?? {}) as Record<string, unknown>;
  const inboxPref = (prefs.inbox && typeof prefs.inbox === "object" && !Array.isArray(prefs.inbox) ? prefs.inbox : {}) as Record<string, unknown>;
  if (inboxPref.useInboxEmail !== false && inbox?.address) contact.email = inbox.address;

  // 1. Evidence.
  const descriptive = buildRequirements(spec, fitMap).filter((r) => r.terms.length === 0).map((r) => r.text);
  const similarity = input.embeddings === false ? null : await loadSimilarity(db, userId, descriptive);
  const evidence = buildEvidence({ spec, fitMap, points, similarity, requireDirectSupport: true });

  // 2. Selection.
  const selection = selectContent({ points, fitMap, spec, contact, now, evidence, jobTitle: jobRow.title });
  const selected = clone(selection.content);
  const changes: ResumeChange[] = [];

  // 2b. The fit-tuned render loop: measure what the employer reads, and when that reads under the target, put the
  // supported evidence the page hides onto it (verbatim career-point lines only, see fitloop.ts) and measure again.
  // What the loop decides stays inside the resume; the production fit of the profile is what the floor reads, so the
  // gate does not loosen - the score a maybe row or a strong fit earned is the same either way.
  let content = selection.content;
  let renderLoop: TailoringReport["renderLoop"] = null;
  if (input.scorer && input.renderLoop) {
    const loop = await fitLoop({
      points, spec, fitMap, contact, jobTitle: jobRow.title, now, evidence,
      target: input.renderLoop.target, maxRounds: input.renderLoop.maxRounds, scorer: input.scorer,
    });
    content = loop.content;
    renderLoop = { rounds: loop.rounds, stopReason: loop.stopReason, added: loop.added };
    for (const ins of loop.inserted) {
      const owner = [...content.experience, ...content.projects].find((x) => x.bullets.some((b) => b.id === ins.bulletId && b.text === ins.text));
      changes.push({
        kind: "bullet", before: null, after: ins.text,
        reason: "Emphasis: the posting asks for this and your history shows it",
        careerPointIds: owner ? [owner.careerPointId] : [ins.containerId], bulletId: ins.bulletId,
      });
    }
  }

  for (const r of selection.omittedRoles) {
    changes.push({
      kind: "trim", before: [r.title, r.org].filter(Boolean).join(", "), after: null,
      reason: "An older job, left off to keep the resume on one page", careerPointIds: [r.id],
    });
  }
  // The person's own wording of every line on the page: what a rejected rewrite goes back to.
  const asWritten = clone(content);

  const corpus = supportOf(points.map(pointCorpus));
  const vocab = buildVocab({
    userSkills: points.flatMap((p) => [...p.skills, ...(p.kind === "skill" ? [p.title] : [])]),
    specSkills: (spec?.skills ?? []).map((s) => s.name),
    orgs: points.flatMap((p) => (p.org ? [p.org] : [])),
    titles: points.filter((p) => p.kind === "role").map((p) => p.title),
  });

  // 3. Model steps and the gate. A zero model budget skips them entirely: the deterministic resume stands as written.
  const opt: OptimiseResult = input.maxModelCalls === 0
    ? { changes: [], rejected: [], bullets: [], rounds: [], stopReason: "deterministic-only", summary: { text: null, failures: [] }, calls: [], model: null, error: null, aiUnavailable: false }
    : await optimise({
      selection, points, vocab, corpus, userId, db, now,
      job: { title: jobRow.title, company: jobRow.company, clearanceRequired: spec?.clearanceRequired, yearsMin: spec?.yearsMin },
      onSafetyVeto: input.onSafetyVeto,
    }, content);
  changes.push(...opt.changes);

  // Summary: the model's if it passed the gate, else facts only.
  const topIds = [...new Set(selection.topRequirements.slice(0, 4).flatMap((r) => r.careerPointIds))].filter((id) => !id.startsWith(LISTED)).slice(0, 6);
  let summarySource: TailoringReport["summary"]["source"] = "none";
  if (opt.summary.text) {
    content.summary = opt.summary.text;
    summarySource = "model";
    changes.push({ kind: "summary", before: null, after: content.summary, reason: "Written from your own facts, around what the job asks for", careerPointIds: topIds });
  } else {
    const fallback = factsSummary(points, selection, spec, jobRow.title, now);
    if (fallback) {
      content.summary = fallback;
      summarySource = "facts";
      // Why the model's was not used is in the report (summary.failures); the person reads what this one is.
      changes.push({ kind: "summary", before: null, after: fallback, reason: "Put together from your own facts", careerPointIds: topIds });
    }
  }

  // 3.5. Hard fact-check gate: revert or drop any bullet, skill, or summary whose numbers, tools, titles,
  // or proper nouns are not backed by the user's source career points — before rendering the PDF.
  const baseline = baselineContent(points, contact);
  const facts = { years: selection.years };
  const gated = enforceFactCheckGate(content, asWritten, points, jobRow.title, facts);
  content = gated.content;
  if (gated.summaryBlocked) {
    // The blocked text is not on the resume, so the list of changes must not say it is. The facts summary stands in when
    // it was the model's text that failed; when the facts summary itself failed there is none.
    const blockedText = gated.blocked.find((b) => b.section === "summary")?.before;
    for (let i = changes.length - 1; i >= 0; i--) if (changes[i]!.kind === "summary" && changes[i]!.after === blockedText) changes.splice(i, 1);
    const fallback = summarySource === "model" ? factsSummary(points, selection, spec, jobRow.title, now) : undefined;
    const ok = fallback && enforceFactCheckGate({ ...content, summary: fallback }, asWritten, points, jobRow.title, facts).content.summary;
    if (ok) content.summary = ok;
    summarySource = ok ? "facts" : "none";
  }
  for (const b of gated.blocked) {
    // The bullet's own change said the rejected text is on the page; what follows says what happened instead.
    for (let i = changes.length - 1; i >= 0; i--) if (b.bulletId && changes[i]!.bulletId === b.bulletId && changes[i]!.after === b.before) changes.splice(i, 1);
    changes.push({
      kind: b.section === "summary" ? "summary" : "bullet",
      before: b.before,
      after: b.section === "summary" ? content.summary ?? null : b.after,
      reason: `Blocked by fact-check gate (${b.issues.map((i) => i.detail).join("; ")})`,
      careerPointIds: [],
      bulletId: b.bulletId,
    });
  }

  // 4. Render, trimming to one page.
  const rendered = await renderResumePdf(content, { template: input.template, font: input.font, size: input.size, browser: input.browser, renderer: input.renderer, fill: selection.fill });
  for (const b of rendered.dropped) {
    changes.push({ kind: "trim", before: b.text, after: null, reason: "Left off to keep the resume on one page: it says the least about this job", careerPointIds: b.careerPointIds, bulletId: b.id });
  }
  const finalContent = rendered.content;
  const [core, theirs] = [finalContent.skills.find((g) => g.group === "Core"), baseline.skills[0]].map((g) => g?.items.join(", "));
  if (core && core !== theirs) {
    changes.push({ kind: "skills", before: theirs ?? null, after: core, reason: "The skills this job asks for come first, spelled the way the posting spells them", careerPointIds: [] });
  }
  const provenanceIssues = validateContent(finalContent, points, jobRow.title, facts);
  // A posting read by rules alone can name skills it never mentions; those are not shown as the person's gaps.
  const posting = specRow?.model === "heuristic" ? `${jobRow.title}\n${jobRow.descriptionText ?? ""}` : null;
  const report = buildReport(evidence, fitMap, posting, points, now, baseline, selected, finalContent, opt, summarySource, renderLoop, provenanceIssues);
  const ats: AtsReport = { ...atsChecks(finalContent, rendered.html, spec, rendered.pages), tailoring: report };

  const resumeId = randomUUID();
  const root = input.artifactsDir ? path.resolve(input.artifactsDir) : artifactsRoot();
  const dir = path.join(root, "resumes", userId);
  await mkdir(dir, { recursive: true });
  const pdfPath = path.join(dir, `${resumeId}.pdf`);
  await writeFile(pdfPath, rendered.pdf);
  const store = input.fileStore === undefined ? fileStoreFromEnv() : input.fileStore;
  if (store) await store.put(storageKey(pdfPath, root)!, rendered.pdf, "application/pdf");

  try {
    await db.transaction(async (tx) => {
      await evidenceState(tx, userId, version);
      await tx.insert(resumes).values({
        id: resumeId, applicationId, evidenceVersion: version, content: finalContent as unknown as Record<string, unknown>, changes, pdfPath,
        pages: rendered.pages, atsChecks: { ...ats, evidence: approved.map(({ p }) => ({ id: p.id, revision: p.revision })) },
      });
      await tx.update(applications).set({ resumeId, updatedAt: new Date() }).where(and(eq(applications.userId, userId), eq(applications.id, applicationId)));
    });
  } catch (error) {
    await rm(pdfPath, { force: true });
    await store?.deletePrefix(storageKey(pdfPath, root)!);
    throw error;
  }

  return { resumeId, applicationId, content: finalContent, changes, rejected: opt.rejected, atsChecks: ats, report, pages: rendered.pages, pdfPath, model: opt.model, modelError: opt.error };
}
