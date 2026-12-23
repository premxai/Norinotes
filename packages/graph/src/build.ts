import { z } from "zod";
import type { Db } from "@norinote/db";
import { AiUnavailableError, BudgetExceededError, checkBudget, complete } from "@norinote/ai";
import type { CareerPoint } from "@norinote/shared";
import { catalogCertifications, certificationIds, issuersIn } from "./certifications.js";
import { parseContact, type Contact } from "./contact.js";
import { embedCareerPoints } from "./embeddings.js";
import { achievementLines, achievementText, certificationSections, heuristicPoints, type DraftPoint, type PointKind } from "./heuristic.js";
import { findSkills, normalizeSkills } from "./skills.js";
import { MAX_POINTS, insertUserPoints, replaceResumePoints } from "./store.js";
import { extractMetrics, extractScope, normalizeDate, type Metric } from "./text.js";

// ---- model contract -------------------------------------------------------------------------------------------------

const Scope = z.object({
  team_size: z.number().nullable(),
  users: z.number().nullable(),
  budget: z.string().nullable(),
  ownership: z.string().nullable(),
});

const ModelMetric = z.object({ value: z.number(), unit: z.string().nullable(), measures: z.string() });

const ModelPoint = z.object({
  title: z.string(),
  org: z.string().nullable(),
  start: z.string().nullable(),
  end: z.string().nullable(),
  text: z.string(),
  skills: z.array(z.string()),
  scope: Scope,
  metrics: z.array(ModelMetric),
  source_quote: z.string(),
});

export const ResumeGraphSchema = z.object({
  roles: z.array(ModelPoint),
  projects: z.array(ModelPoint),
  achievements: z.array(ModelPoint),
  education: z.array(ModelPoint),
  certifications: z.array(ModelPoint),
  skills: z.array(ModelPoint),
});
type ModelPointT = z.infer<typeof ModelPoint>;

const FactPoint = ModelPoint.omit({ source_quote: true }).extend({ kind: z.enum(["role", "project", "achievement", "education", "skill", "certification"]) });
export const FactSchema = z.object({ points: z.array(FactPoint) });

/** Stable instructions: identical on every call so the vendor's prompt cache applies. */
export const RESUME_SYSTEM = `You turn a resume into a career graph for a job-matching system. Return JSON only.

Groups:
- roles: each job or internship held (title, employer, dates). text = what they did, in the resume's own words, condensed.
- projects: named projects (personal, open source, academic, or inside a job).
- achievements: one per complete result bullet. Copy the whole bullet into text and source_quote, including wrapped lines. Keep the action, object and all metrics together ("Completed the payroll migration in 10 hours", never "10 hours").
- education: degrees and the schools that granted them. Not licences or certifications.
- certifications: every licence, professional certification and clinical card the resume states: RN, LPN or NP licences (with the state), BLS, ACLS, PALS, TNCC, CPR, PMP, CPA, CFA, AWS, Google Cloud or Azure certifications, CKA, CKAD, Security+, CISSP, Scrum or CSM, SHRM, Six Sigma, and the like. One point per credential, also when several share a line ("BLS; ACLS; PALS" is three points). A job title is not a licence: list "Registered Nurse" here only where the resume gives it as a licence or credential.
- skills: skill lists, one point per category line ("Languages: ..."). title = the category.

Rules for every point:
- Use only what the resume says. Never invent employers, dates, numbers, tools or claims.
- source_quote: copy the exact resume line (or the header line for a role) the point came from, character for character.
- start and end: "YYYY-MM" or "YYYY"; end is null when the role is current ("Present").
- certifications: title = the credential with its state when stated ("Registered Nurse (RN), Minnesota", "Basic Life Support (BLS)", "AWS Certified Solutions Architect - Associate"); org = the issuer only when the resume names it ("AHA" is "American Heart Association"), else null; start = the issue date when stated, else null; end = the expiry date when stated ("active through 2027", "expires 06/2026"), also when it has passed, else null; text = the resume line the credential is on; skills = its canonical short names (BLS, ACLS, RN, PMP, CKA) plus the platform it names (AWS, Kubernetes); scope null and metrics empty. A credential still being pursued ("candidate", "in progress") is listed as such in the title.
- skills: canonical names of technologies and competencies named in or clearly implied by the point (Kubernetes, not k8s; JavaScript, not JS). No soft-skill filler.
- scope: team_size, users (how many people use or were served), budget (as written, e.g. "$2M"), ownership ("lead", "owner", "contributor") when stated; otherwise null.
- metrics: every number that proves impact, with value, unit ("%", "USD", "x", "users", "ms"...) and measures (a few words: what the number measures).
- Keep roles and achievements separate: a role summarises the job; an achievement is one quantified bullet.`;

export const FACT_SYSTEM = `You turn one free-text fact a person tells about their own career into one or more career points. Return JSON only.

- Use only what the person wrote. Never add employers, dates, numbers, tools or claims they did not state.
- One point per distinct thing (a role, a project, a result, a degree, a skill group). Most facts are one point.
- kind is role, project, achievement, education, skill or certification (a licence, professional certification or clinical card; start = issued, end = expiry when stated, org = issuer only when stated).
- title: a short noun phrase. text: the fact, tidied, in the first person dropped ("Led a team of 5" not "I led a team of 5").
- start and end: "YYYY-MM" or "YYYY", null when not stated; end null when it is current.
- skills: canonical technology and competency names (Kubernetes, not k8s). scope: team_size, users, budget, ownership when stated, else null.
- metrics: every stated number with value, unit and measures.`;

const MAX_RESUME_CHARS = 30_000;
const MAX_FACT_CHARS = 2_000;

// ---- normalising model output ---------------------------------------------------------------------------------------

const squash = (s: string) => s.toLowerCase().replace(/[•·●▪■◦‣▸►○∙]/g, " ").replace(/\s+/g, " ").trim();
const tokens = (s: string) => new Set(squash(s).split(/[^a-z0-9+#.]+/).filter((t) => t.length > 1));

function scopeOf(s: z.infer<typeof Scope>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (s.team_size !== null) out.teamSize = s.team_size;
  if (s.users !== null) out.users = s.users;
  if (s.budget) out.budget = s.budget;
  if (s.ownership) out.ownership = s.ownership;
  return out;
}

const cleanMetrics = (ms: Metric[]): Metric[] =>
  ms.filter((m) => Number.isFinite(m.value) && m.measures.trim()).map((m) => ({ value: m.value, unit: m.unit?.trim() || null, measures: m.measures.trim().slice(0, 120) })).slice(0, 8);

function toDraft(kind: PointKind, p: ModelPointT | z.infer<typeof FactPoint>, quote: string | null): DraftPoint | null {
  const title = p.title.replace(/\s+/g, " ").trim();
  if (!title) return null;
  return {
    kind,
    title: title.slice(0, 200),
    org: p.org?.trim() || null,
    startDate: normalizeDate(p.start),
    endDate: normalizeDate(p.end),
    text: p.text.trim() || title,
    skills: normalizeSkills(p.skills),
    scope: scopeOf(p.scope),
    metrics: cleanMetrics(p.metrics),
    sourceQuote: quote,
  };
}

/**
 * Checks a model point against the resume. A quote found in the resume is kept as it is; a paraphrased one is replaced
 * by the resume line it most resembles; a point whose quote resembles nothing is dropped as invented. A multi-line
 * quote (a role header plus its bullets) is grounded by its first segment that verifies.
 */
function verifiedQuote(quote: string, fullSquashed: string, lines: { raw: string; tokens: Set<string> }[]): string | null {
  const verify = (candidate: string): string | null => {
    const q = squash(candidate);
    if (!q) return null;
    if (fullSquashed.includes(q)) return candidate.trim();
    const qt = tokens(candidate);
    if (!qt.size) return null;
    let best: { raw: string; score: number } | null = null;
    for (const l of lines) {
      let hit = 0;
      for (const t of qt) if (l.tokens.has(t)) hit++;
      const score = hit / qt.size;
      if (!best || score > best.score) best = { raw: l.raw, score };
    }
    return best && best.score >= 0.6 ? best.raw : null;
  };
  const whole = verify(quote);
  if (whole) return whole;
  for (const seg of quote.split("\n")) {
    const v = verify(seg);
    if (v) return v;
  }
  return null;
}

/**
 * A certification must not claim more than the resume states: the issuer has to be named in the text (or be the full name
 * of an abbreviation it uses, "AHA"), and a date has to be a year the text shows. Anything else is dropped to null.
 */
function groundCertification(d: DraftPoint, fullSquashed: string, resumeText: string): DraftPoint {
  const stated = (year: string | null) => (year && new RegExp(`\\b${year.slice(0, 4)}\\b`).test(resumeText) ? year : null);
  const org = d.org && (fullSquashed.includes(squash(d.org)) || issuersIn(resumeText).includes(d.org)) ? d.org : null;
  return { ...d, org, startDate: stated(d.startDate), endDate: stated(d.endDate) };
}

const durationSuffix = /(\d)(?=(?:milliseconds?|ms|seconds?|secs?|s|minutes?|mins?|hours?|hrs?|h|days?|weeks?|wks?)\b)/g;
const normalizeResult = (s: string) => squash(s)
  .replace(/[.!;]+$/, "")
  .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
  .replace(/\s+per\s+|\s*\/\s*/g, "/")
  .replace(durationSuffix, "$1 ");

function containsResult(line: string, phrase: string): boolean {
  if (!phrase) return false;
  for (let at = line.indexOf(phrase); at >= 0; at = line.indexOf(phrase, at + 1)) {
    const end = at + phrase.length;
    if (/^\d/.test(phrase) && /\d[.,]$/.test(line.slice(Math.max(0, at - 2), at))) continue;
    if (/\d$/.test(phrase) && /^[.,]\d/.test(line.slice(end, end + 2))) continue;
    if (at && /\w/.test(line[at - 1]!) && /^\w/.test(phrase)) continue;
    if (/\w$/.test(phrase) && /\w/.test(line[at + phrase.length] ?? "")) continue;
    return true;
  }
  return false;
}

/** A verified substring like "10 hours" is not evidence on its own. Never guess between repeated numbers. */
function achievementQuote(p: ModelPointT, lines: { raw: string; normalized: string; tokens: Set<string> }[], isolated: Set<string>): string | null {
  const quote = normalizeResult(p.source_quote);
  if (!quote) return null;
  const candidates = lines.filter(({ normalized }) => containsResult(normalized, quote));
  const original = squash(p.source_quote);
  const exact = candidates.find(({ raw }) => squash(raw) === original);
  if (exact) return exact.raw;
  // A partial quote's spelling is weaker evidence than the task it qualifies.
  const statement = normalizeResult(p.text);
  const specific = statement && statement !== quote ? candidates.filter(({ normalized }) => containsResult(normalized, statement)) : [];
  if (isolated.has(quote) && !specific.length) return null;
  const contextual = specific.length ? specific : candidates;
  const verbatim = contextual.filter(({ raw }) => {
    const line = squash(raw);
    return containsResult(/\d$/.test(original) ? line.replace(durationSuffix, "$1 ") : line, original);
  });
  const matches = verbatim.length ? verbatim : contextual;
  // Identical evidence can recur across employers; the draft key includes org and dates.
  if (matches.length && matches.every((line) => line.normalized === matches[0]!.normalized)) return matches[0]!.raw;
  if (matches.length > 1) return null;
  if (!achievementText(p.source_quote)) return null;
  // A paraphrase must agree on every number and have a unique best source.
  const numbers = quote.match(/\d+(?:[.,]\d+)*/g) ?? [];
  const words = tokens(original);
  if (!words.size) return null;
  let best: string | null = null;
  let score = 0;
  for (const line of lines) {
    const stated: string[] = line.normalized.match(/\d+(?:[.,]\d+)*/g) ?? [];
    if (!numbers.every((n) => stated.includes(n))) continue;
    const hits = [...words].filter((w) => line.tokens.has(w)).length;
    if (hits > score) { score = hits; best = line.raw; }
    else if (hits === score && line.raw !== best) best = null;
  }
  return score / words.size >= 0.6 ? best : null;
}

/** Model output to drafts: quotes verified, skills canonical, dates normalised, duplicates dropped. */
export function draftsFromModel(out: z.infer<typeof ResumeGraphSchema>, resumeText: string): DraftPoint[] {
  const fullSquashed = squash(resumeText);
  const evidence = achievementLines(resumeText);
  const isolated = new Set(evidence.filter((raw) => !achievementText(raw)).map((raw) => normalizeResult(raw).replace(/^[-–—*]\s+/, "")));
  const results = evidence.filter(achievementText).map((raw) => ({ raw, normalized: normalizeResult(raw), tokens: tokens(raw) }));
  const lines = resumeText.split("\n").map((l) => l.trim()).filter(Boolean).map((raw) => ({ raw, tokens: tokens(raw) }));
  const groups: [PointKind, ModelPointT[]][] = [
    ["role", out.roles], ["project", out.projects], ["achievement", out.achievements], ["education", out.education],
    ["certification", out.certifications], ["skill", out.skills],
  ];
  const seen = new Set<string>();
  const drafts: DraftPoint[] = [];
  for (const [kind, list] of groups) {
    for (const p of list) {
      const quote = kind === "achievement" ? achievementQuote(p, results, isolated) : verifiedQuote(p.source_quote, fullSquashed, lines);
      if (!quote) continue;
      const made = toDraft(kind, p, quote);
      if (!made) continue;
      const d = kind === "certification" ? groundCertification(made, fullSquashed, resumeText) : made;
      if (kind === "achievement") {
        const text = achievementText(quote);
        if (!text) continue;
        d.text = text;
        d.title = text.length <= 200 ? text : "Achievement";
        const extracted = extractMetrics(text);
        const values = new Set([...extracted.map((m) => m.value), ...(text.replace(/,/g, "").match(/\d+(?:\.\d+)?/g) ?? []).map(Number)]);
        const supported = d.metrics.filter((m) => values.has(m.value));
        d.metrics = supported.length ? supported.map((m) => ({ ...m, measures: text })) : extracted;
      }
      const key = `${kind}|${squash(kind === "achievement" ? d.text : d.title)}|${squash(d.org ?? "")}|${d.startDate ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      drafts.push(d);
    }
  }
  // A model reply with nothing usable stays empty so the caller falls back to the heuristic parser.
  return (drafts.length ? withCertificationBackfill(drafts, resumeText) : drafts).slice(0, MAX_POINTS);
}

/**
 * The model sometimes skips a credential in a long list. The resume's named licences and certifications (the same finder
 * the fallback parser uses, so only what the text states) that the model's certification points do not cover are added
 * before the skills.
 */
function withCertificationBackfill(drafts: DraftPoint[], resumeText: string): DraftPoint[] {
  const covered = new Set(drafts.filter((d) => d.kind === "certification").flatMap((d) => certificationIds(`${d.title}; ${d.skills.join(", ")}`)));
  const missing = catalogCertifications(certificationSections(resumeText)).filter((c) => !covered.has(c.id)).map((c) => c.draft);
  if (!missing.length) return drafts;
  const at = drafts.findIndex((d) => d.kind === "skill");
  return at < 0 ? [...drafts, ...missing] : [...drafts.slice(0, at), ...missing, ...drafts.slice(at)];
}

// ---- public API -----------------------------------------------------------------------------------------------------

export type BuildResult = {
  /** The user's resume-sourced points after the rebuild (user-added facts are not listed here). */
  points: CareerPoint[];
  /** "model" when the model's output was valid, "heuristic" when the fallback parser was used, "none" when nothing could be read (nothing was changed). */
  source: "model" | "heuristic" | "none";
  contact: Contact;
  /** True when every point has an embedding. False when embedding failed: the points are saved and `embedCareerPoints` picks them up on its next run. */
  embedded: boolean;
  /** True when the AI service could not be used (bad key, outage, rate limit): the fallback parser read the text, or embedding was left for later. */
  aiUnavailable: boolean;
};

export type FactResult = {
  points: CareerPoint[];
  /** "model" when the model structured the fact, "heuristic" when it was recorded from the user's own words. */
  source: "model" | "heuristic";
  embedded: boolean;
  aiUnavailable: boolean;
};

/**
 * Embeds the given points, but a failure of the AI service does not fail the caller: the points stay saved without
 * embeddings and `embedCareerPoints` embeds them on its next run. A spent budget still throws.
 */
async function embedQuietly(db: Db, userId: string, ids: string[]): Promise<{ embedded: boolean; aiUnavailable: boolean }> {
  try {
    await embedCareerPoints(db, userId, ids);
    return { embedded: true, aiUnavailable: false };
  } catch (e) {
    if (e instanceof BudgetExceededError) throw e;
    return { embedded: false, aiUnavailable: e instanceof AiUnavailableError };
  }
}

/** Pending detailed reading, including uploads served immediately by the local parser. */
export const RESUME_READ_BASIC = "resumeReadBasic";

// A list is useful raw input, not proof that a tool was used in a role.
function contextual(d: DraftPoint) {
  if (d.kind === "skill") return false;
  if (d.kind !== "role" && d.kind !== "project") return true;
  // A one-line project can put the description after its name on the same line.
  const inlineProject = d.kind === "project" && d.sourceQuote?.startsWith(d.title) &&
    /^(?:\s*[:–—-]|\s+\|)\s*\S/.test(d.sourceQuote.slice(d.title.length));
  return !!(d.org || d.startDate || d.text !== d.sourceQuote || inlineProject);
}

/** Parse without writing so the worker can recheck the upload and owner edits before committing. */
export async function readResume(db: Db, userId: string, text: string, options: { localFirst?: boolean; refine?: boolean } = {}) {
  const resume = text.replace(/\r\n?/g, "\n").trim();
  if (!resume) throw new Error("Resume text is empty");
  if (options.localFirst) {
    const drafts = heuristicPoints(resume).filter(contextual).slice(0, MAX_POINTS);
    if (drafts.length) await checkBudget(db, userId);
    return { drafts, source: "heuristic" as const, aiUnavailable: false, pending: true };
  }

  let drafts: DraftPoint[] = [];
  let source: BuildResult["source"] = "model";
  let aiUnavailable = false;
  try {
    const res = await complete({
      tier: "small",
      system: RESUME_SYSTEM,
      input: `Resume:\n\n${resume.slice(0, MAX_RESUME_CHARS)}`,
      schema: ResumeGraphSchema,
      schemaName: "career_graph",
      strict: true,
      userId,
      db,
    });
    drafts = draftsFromModel(res.output, resume);
  } catch (e) {
    if (e instanceof BudgetExceededError) throw e;
    aiUnavailable = e instanceof AiUnavailableError;
    drafts = [];
  }
  if (!drafts.length) {
    drafts = heuristicPoints(resume).slice(0, MAX_POINTS);
    source = "heuristic";
  }
  if (options.refine) {
    drafts = drafts.filter(contextual).map((d) => {
      if (d.kind === "certification") return d;
      // A skill elsewhere in the file cannot be assigned to this role by inference.
      const stated = new Set(findSkills(d.sourceQuote ?? ""));
      return { ...d, skills: d.skills.filter((skill) => stated.has(skill)) };
    });
  }
  return { drafts, source, aiUnavailable, pending: aiUnavailable && source === "heuristic" };
}

/** Full model-first read and embedding for callers that need the completed graph. */
export async function buildCareerPoints(db: Db, userId: string, text: string): Promise<BuildResult> {
  const { drafts, source, aiUnavailable } = await readResume(db, userId, text);
  const contact = parseContact(text);
  if (!drafts.length) return { points: [], source: "none", contact, embedded: false, aiUnavailable };

  const points = await replaceResumePoints(db, userId, drafts);
  const emb = await embedQuietly(db, userId, points.map((p) => p.id));
  return { points, source, contact, embedded: emb.embedded, aiUnavailable: aiUnavailable || emb.aiUnavailable };
}

/**
 * Turns one free-text fact into career points (source: user) and embeds them. Without the AI service the fact is recorded
 * from the user's own words (`source: "heuristic"`) and left unembedded for later.
 */
export async function addFact(db: Db, userId: string, text: string): Promise<FactResult> {
  const fact = text.replace(/\s+/g, " ").trim().slice(0, MAX_FACT_CHARS);
  if (!fact) throw new Error("Fact is empty");
  let drafts: DraftPoint[] = [];
  let source: FactResult["source"] = "model";
  let aiUnavailable = false;
  try {
    const res = await complete({
      tier: "small", system: FACT_SYSTEM, input: `Fact:\n${fact}`, schema: FactSchema, schemaName: "career_fact", strict: true, userId, db,
    });
    drafts = res.output.points.map((p) => toDraft(p.kind, p, fact)).filter((d): d is DraftPoint => d !== null).slice(0, 6);
  } catch (e) {
    if (e instanceof BudgetExceededError) throw e;
    aiUnavailable = e instanceof AiUnavailableError;
  }
  if (!drafts.length) { drafts = [factFallback(fact)]; source = "heuristic"; }
  const points = await insertUserPoints(db, userId, drafts);
  const emb = await embedQuietly(db, userId, points.map((p) => p.id));
  return { points, source, embedded: emb.embedded, aiUnavailable: aiUnavailable || emb.aiUnavailable };
}

/**
 * Career points from other text the person pointed Nori at (their own website), read the way a resume is: the model's
 * points are kept only when their quotes are in the text, so nothing is invented. Throws when the AI service cannot be
 * used (AiUnavailableError, BudgetExceededError); there is no basic parser for free-form pages.
 */
export async function draftsFromText(db: Db, userId: string, text: string): Promise<DraftPoint[]> {
  const body = text.replace(/\r\n?/g, "\n").trim();
  if (!body) return [];
  const res = await complete({
    tier: "small", system: RESUME_SYSTEM, input: `Resume (the text of the person's own website):\n\n${body.slice(0, MAX_RESUME_CHARS)}`,
    schema: ResumeGraphSchema, schemaName: "career_graph", strict: true, userId, db,
  });
  return draftsFromModel(res.output, body).filter((d) => d.kind !== "skill" || d.skills.length > 0).slice(0, MAX_POINTS);
}

/** One achievement point straight from the user's words when the model could not structure the fact. */
function factFallback(fact: string): DraftPoint {
  const first = fact.split(/(?<=[.!?])\s/)[0] ?? fact;
  return {
    kind: "achievement",
    title: first.length > 80 ? `${first.slice(0, 77).trimEnd()}...` : first.replace(/[.!?]$/, ""),
    org: null, startDate: null, endDate: null, text: fact,
    skills: findSkills(fact), scope: extractScope(fact), metrics: extractMetrics(fact), sourceQuote: fact,
  };
}
