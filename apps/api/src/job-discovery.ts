import { and, applications, companies, cosineDistance, desc, eq, inArray, isNull, jobs, jobEmbeddings, jobSpecs, shortlist, sql, type Db } from "@norinote/db";
import {
  adjacentTitles, deriveTemporaryLane, directTitleMatch, previewTitleFilter, findSkillsInText, loadMatchProfile, locationFits, meanVector, needsUsCitizenshipOrClearance,
  notDismissedRoleSql, roleFamilyOf, significantTitleWords, SPEC_VERSION, targetFamilyOf, titleMatches, type JobLike, type MatchProfile, type RoleFamily,
} from "@norinote/match";
import { isSkippedCompany, normalizeOfficeLocation, statedWorkplace, withoutStatedFacts } from "@norinote/shared";
import type { SQL } from "drizzle-orm";

// Shortlist requires a numeric fit even for a dismissal. Never present that placeholder as a score.
export const UNSCORED_DISMISSAL = "Skipped before scoring";

const DUTIES: Partial<Record<RoleFamily, RegExp>> = {
  software_engineering: /\b(?:build|develop|design|maintain|deploy|ship|implement|scale|train|fine[- ]tune)\w*\b[^.!?\n]{0,75}\b(?:software|apis?|microservices|applications?|distributed systems|backend|pipelines?|machine learning|models?|llms?|web services|infrastructure)\b/i,
  data_analysis: /\b(?:analy[sz]\w* (?:\w+ ){0,3}data|(?:build|create|develop)\w* (?:\w+ ){0,3}(?:dashboards?|reports?|predictive models)|statistical analysis)\b/i,
  product: /\b(?:product (?:strategy|roadmap|discovery)|prioriti[sz]\w* (?:the )?(?:backlog|features))\b/i,
  design: /\b(?:user research|usability testing|interaction design|wireframes?|design systems?|user flows?)\b/i,
};

function coreSkills(points: MatchProfile["points"]) {
  const counts = new Map<string, number>();
  for (const point of points) {
    for (const skill of new Set(point.skills)) counts.set(skill, (counts.get(skill) ?? 0) + 1);
  }
  return new Set([...counts].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([skill]) => skill));
}

const CLIENT_DEVELOPMENT = /\b(?:build|develop|design|implement|write|author)\w*\b[^.!?\n]{0,60}\b(?:software|code|apis?|sdks?|libraries|services|apps?|applications?)\b/i;
const AI_DUTIES = /\b(?:build|develop|design|deploy|train|fine[- ]?tun|evaluat|optimiz|implement|serv|scal)\w*\b[^.!?\n]{0,75}\b(?:machine learning|deep learning|neural networks?|language models?|ml models?|llms?|inference|ai (?:systems?|agents?|models?|applications?)|rag pipelines?|recommendation systems?)\b/i;
const AI_ROLES = /\b(?:forward[- ]deployed (?:software )?engineer|member of (?:the )?technical staff|research (?:engineer|scientist)|applied scientist|applied ai(?=$|[,(:])|(?:ml|machine learning|ai|llm|nlp|artificial intelligence) (?:[a-z]+ ){0,2}(?:engineer|researcher|scientist|architect|developer|intern))\b/i;

// Match engineering roles, not a team name after a nontechnical job title.
const AI_NEIGHBORS = /\b(?:(?:back[- ]?end|full[- ]?stack|platform|cloud|devops|mlops|site reliability|distributed systems|inference|computer vision|deep learning|genai|generative ai|founding|software development) (?:engineer|developer)|data scientist|sre|swe)\b/i;
const SOFTWARE_INFRASTRUCTURE = /^(?:(?:sr\.?|jr\.?|senior|junior|staff|principal|lead|founding|cloud|kubernetes|k8s|docker|aws|azure|gcp|oracle cloud|distributed systems|linux|software|compute|data|ai|ml|machine learning) )*infrastructure (?:engineer|developer)\b/i;
const AI_SPECIALISTS = /^(?:head of|intern[, -]+|research intern[, -]+)\s*(?:machine learning|artificial intelligence|ai|ml)(?=$|[,(:]|\s+[-–—&])/i;

// Some functions have an engineering suffix or no family in the shared classifier.
// Look only at the role, not its team ("Software Engineer, Marketing").
const OTHER_FUNCTION = /\b(?:investigat(?:or|ions?)|enforcement|economist|analyst|success manager|delivery lead|marketing|supplier quality|hardware|manufacturing|account engineer|network engineer|data cent(?:er|re) (?:systems? )?engineer|facilities|support|(?:corporate|energy|civil|transportation|electrical|physical) infrastructure)\b/i;
const TECHNICAL_CONTEXT = /\b(?:software|backend|full[- ]?stack|product engineer|founding engineer|data|machine learning|ml|ai|inference|agents?|platform|research|modeling|distributed systems)\b/i;

function roleSearch(target: string, points: MatchProfile["points"]) {
  const targets = [target, ...adjacentTitles(target)];
  const { family } = roleFamilyOf(target);
  const targetWords = significantTitleWords(target).join(" ");
  const targetFamily = targetFamilyOf(target);
  const ai = family === "software_engineering" && (targetFamily === "ai_ml" || /\bartificial intelligence engineer\b/i.test(target));
  const duties = ai ? AI_DUTIES : DUTIES[family];

  // A company's boilerplate and even its embedding can describe a different team.
  // Check the job's own function before using either as evidence of role meaning.
  function route(title: string) {
    const role = roleFamilyOf(title);
    if (significantTitleWords(title).join(" ") === targetWords) return "title";
    if (ai) {
      const head = title.split(/[,;|(]|\s[-–—]\s/, 1)[0]!;
      if (OTHER_FUNCTION.test(head)) return null;
      if (AI_SPECIALISTS.test(title)) {
        return role.family === "software_engineering" || role.family === "unknown" || role.specialty === "science" ? "title" : null;
      }
      // Explicit technical roles outrank broad labels like customer success
      // (AI Solutions Architect) or security (Software Engineer, AI Security).
      if (/\b(?:ai|ml|machine learning) (?:operations engineer|solutions? architect)\b/i.test(head)) return "title";
      if (role.family !== "software_engineering" && role.family !== "unknown" && role.specialty !== "science") return null;
      if (/\b(?:research|applied) scientist\b/i.test(head) && /\b(?:life sciences?|biology|chemistry|clinical|medical|medicine|materials science)\b/i.test(title)) return "duties";
      if (AI_ROLES.test(head) || titleMatches("Software Engineer", head)) return "title";
      if (role.subfamily && ["quality", "enterprise", "security", "mobile", "frontend"].includes(role.subfamily)) return null;
      // Client/endpoint platforms often manage employee devices, not software services.
      if (/\b(?:client|endpoint) platform engineer\b/i.test(head)) return "client";
      if (AI_NEIGHBORS.test(head) || SOFTWARE_INFRASTRUCTURE.test(head)) return "title";
    }
    if (targets.some((t) => titleMatches(t, title))) return "title";
    if (targetFamily === "data" && targetFamilyOf(title) === "data") return "description";
    if (family !== "unknown" && role.family !== family && role.family !== "unknown" && !(ai && role.specialty === "science")) return null;
    return ai && !TECHNICAL_CONTEXT.test(title) ? "duties" : "description";
  }

  const vector = meanVector(points.flatMap((p) =>
    p.embedding && p.kind === "role" && targets.some((t) => titleMatches(t, p.title)) ? [p.embedding] : []));
  const cache = new Map<string, ReturnType<typeof route>>();
  return {
    // Stored embeddings only. No model calls and no dependency on having a spec.
    meaning: vector ? sql`${cosineDistance(jobEmbeddings.embedding, vector)} <= 0.55` : sql`false`,
    route(title: string) {
      if (!cache.has(title)) cache.set(title, route(title));
      return cache.get(title);
    },
    descriptionFits(text: string, title: string) {
      // Require role context in addition to distinct skills, not a list of tools alone.
      const prose = text.toLowerCase().replace(/\s+/g, " ");
      return (cache.get(title) === "client" && CLIENT_DEVELOPMENT.test(prose)) || duties?.test(prose) || (!ai && targets.some((t) => prose.includes(t.toLowerCase())));
    },
  };
}

const nationwide = (location: string | null) =>
  !(location ?? "").replace(/\bU\.S\.(?:A\.)?/gi, "US").replace(/\b(?:remote|fully|anywhere|usa?|united states(?: of america)?|work from home|wfh|nationwide)\b/gi, "").match(/[a-z]/i);

// A part-week office schedule is hybrid even on feeds with only a remote boolean.
const office = String.raw`(?:on[- ]?site|in[- ]person|in[- ](?:the |our )?(?:[a-z]+ )?office)`;
const days = String.raw`(one|two|three|four|five|[1-5]) days?(?: (?:per|a|each) week|/week| weekly)?`;
const attendance = new RegExp(String.raw`\b(?:${days} ${office}|${office} (?:for )?${days})\b`, "i");

function officeSchedule(text: string) {
  if (!attendance.test(text)) return;
  for (const clause of text.split(/[.!?;\n]|\b(?:but|however)\b/i)) {
    const schedule = clause.match(attendance);
    if (!schedule) continue;
    if (/\b(?:optional(?:ly)?|voluntary|may|can|welcome to|choose to|option to|not required|not mandatory|no obligation)\b/i.test(clause)) continue;
    return /^(?:5|five)$/i.test(schedule[1] ?? schedule[2]!) ? "onsite" : "hybrid";
  }
}

function workplace(job: JobLike, description: string, mode: string | null) {
  const stated = statedWorkplace(description);
  if (stated) return stated;
  const label = job.title + " " + (job.location ?? "");
  if (/\b(?:fully|100%) (?:on[- ]?site|in[- ]office)|\b(?:on[- ]?site|in[- ]office) only\b/i.test(description)) return "onsite";
  const schedule = officeSchedule(description);
  if (schedule) return schedule;
  if (/\bhybrid\b/i.test(label) || /\bhybrid (?:work|role|position|schedule|model|arrangement)|\b(?:location|workplace|work mode|role is):? (?:a )?hybrid\b/i.test(description)) return "hybrid";
  if (/\bon[- ]?site\b/i.test(label) || /\b(?:this (?:role|position) is|workplace:|location:) (?:an? )?on[- ]?site\b/i.test(description)) return "onsite";
  if (mode && mode !== "unknown") return mode;
  return job.remote || /\b(?:remote(?![- ]sensing)|work from home|wfh)\b/i.test(label) ? "remote" : "onsite";
}

// Walk fresh metadata by recency. Only read descriptions for possible locations;
// neither a page of unrelated jobs nor a shortlist limit can exhaust the search.
export async function discoverJobs(db: Db, userId: string, now: Date, filters: SQL | undefined,
  options: { sort?: "best" | "new"; group: boolean; limit: number; clearance: string; remote?: boolean; onsite?: boolean },
  locationsById?: Map<string, Set<string>>) {
  const profile = await loadMatchProfile(db, userId, now);
  const lanes = profile.lanes.length ? profile.lanes : [deriveTemporaryLane(profile.points, profile.location, now)].filter((l) => l !== null);
  if (!lanes.length) return [];
  const skills = coreSkills(profile.points);
  const searches = lanes.flatMap((lane) => lane.titles.map((title) => ({ lane, target: title, ...roleSearch(title, profile.points) })));
  if (!searches.length) return [];
  const meaning = sql<boolean[]>`array[${sql.join(searches.map((s) => s.meaning), sql`, `)}]`;
  const best = options.sort === "best";
  const directFilter = best ? previewTitleFilter(lanes) : undefined;
  const direct = new Set<string>();
  const related = new Set<string>();
  const full = () => (best ? direct : related).size >= options.limit;
  const scored = sql`(${shortlist.id} is not null and ${shortlist.laneReason} is distinct from ${UNSCORED_DISMISSAL})`;
  const groups = new Map<string, string>();
  const employers = new Set<string>();
  const posted = sql`coalesce(${jobs.postedAt}, ${jobs.firstSeenAt})`;
  const batch = 1000;
  let cursor: SQL | undefined;
  // After filling the feed, only check the selected employers for older copies.
  const collectPlaces = options.group && locationsById;
  // Walk scored rows first, then resume the indexed recency scan for unscored jobs.
  let rankByFit = best;
  while (!full() || collectPlaces) {
    const copies = inArray(jobs.companyId, [...employers]);
    const remaining = full() ? copies : related.size >= options.limit && directFilter
      ? sql`(${copies} or ${directFilter})` : undefined;
    const page = await db.select({
      id: jobs.id, title: jobs.title, location: jobs.location, remote: jobs.remote, company: companies.name,
      score: shortlist.fit, companyId: jobs.companyId, posted: sql<string>`${posted}::text`,
    }).from(jobs).innerJoin(companies, eq(companies.id, jobs.companyId))
      .leftJoin(applications, and(eq(applications.jobId, jobs.id), eq(applications.userId, userId)))
      .leftJoin(shortlist, and(eq(shortlist.jobId, jobs.id), eq(shortlist.userId, userId)))
      .where(and(filters, cursor, remaining,
        best ? (rankByFit ? scored : sql`not ${scored}`) : undefined,
        isNull(applications.id), notDismissedRoleSql(userId, { matchDescription: true }),
        sql`${shortlist.status} is distinct from 'dismissed'`))
      .orderBy(...(rankByFit ? [desc(shortlist.fit)] : []), desc(posted), desc(jobs.id)).limit(batch);
    const candidates = page.flatMap((job) => {
      if (profile.skipCompanies && isSkippedCompany(profile.skipCompanies, job.company)) return [];
      const local = { ...job, location: normalizeOfficeLocation(job.location), remote: false };
      const possible = searches.filter(({ lane, route }) =>
        (nationwide(job.location) || locationFits(lane, local)) && route(job.title));
      if (!possible.length) return [];
      const titles = possible.filter((s) => s.route(job.title) === "title");
      const targets = best ? titles.filter((s) => directTitleMatch(s.target, job.title)) : [];
      if (!targets.length && related.size >= options.limit && !employers.has(job.companyId)) return [];
      return titles.length || skills.size >= 2 ? [{ job, local, possible, titles, targets }] : [];
    });
    const details = candidates.length ? await db.select({
      id: jobs.id, text: jobs.descriptionText, meaning, mode: sql<string | null>`${jobSpecs.spec} #>> '{location,remote}'`,
    }).from(jobs).leftJoin(jobSpecs, and(eq(jobSpecs.jobId, jobs.id), eq(jobSpecs.version, SPEC_VERSION)))
      .leftJoin(jobEmbeddings, eq(jobEmbeddings.jobId, jobs.id))
      .where(inArray(jobs.id, candidates.map(({ job }) => job.id))) : [];
    const byId = new Map(details.map((row) => [row.id, row]));
    for (const { job, local, possible, titles, targets } of candidates) {
      const detail = byId.get(job.id);
      if (!detail) continue;
      const mode = workplace(job, detail.text, detail.mode);
      if ((profile.remotePreference === "only" || options.remote) && mode === "onsite") continue;
      if ((profile.remotePreference === "no" || options.onsite) && mode === "remote") continue;
      let strongSkills: boolean | undefined;
      const inPlace = (search: typeof searches[number]) => mode === "remote" ? search.lane.remote : locationFits(search.lane, local);
      const isDirect = targets.some(inPlace);
      const eligible = isDirect || possible.some((search) => {
        if (!inPlace(search)) return false;
        if (titles.includes(search)) return true;
        strongSkills ??= findSkillsInText(detail.text).filter((s) => skills.has(s)).length >= 2;
        return strongSkills && (search.descriptionFits(detail.text, job.title) ||
          (search.route(job.title) === "description" && detail.meaning[searches.indexOf(search)]));
      });
      if (!eligible || (options.clearance === "hide" && needsUsCitizenshipOrClearance({ title: job.title, descriptionText: detail.text }))) continue;
      const ids = isDirect ? direct : related;
      if (options.group) {
        // Generic titles can cover distinct openings at the very same employer.
        const key = job.companyId + "|" + job.title.trim().toLowerCase() + "|" + withoutStatedFacts(detail.text).trim();
        const representative = groups.get(key);
        if (representative) {
          const places = locationsById?.get(representative);
          if (job.location) places?.add(job.location);
          // A different city can qualify under a more specific lane.
          if (isDirect && !full() && related.delete(representative)) {
            direct.add(job.id);
            groups.set(key, job.id);
            locationsById?.delete(representative);
            if (places) locationsById?.set(job.id, places);
          }
          continue;
        }
        if (ids.size >= options.limit) continue;
        groups.set(key, job.id);
        employers.add(job.companyId);
        locationsById?.set(job.id, new Set(job.location ? [job.location] : []));
      }
      if (ids.size < options.limit) ids.add(job.id);
      if (!collectPlaces && full()) break;
    }
    const last = page.at(-1);
    if (!last || page.length < batch) {
      if (!rankByFit) break;
      rankByFit = false;
      cursor = undefined;
      continue;
    }
    const older = sql`(${posted}, ${jobs.id}) < (${last.posted}::timestamptz, ${last.id}::uuid)`;
    cursor = rankByFit
      ? sql`(${shortlist.fit} < ${last.score} or (${shortlist.fit} = ${last.score} and ${older}))`
      : older;
  }
  return [...direct, ...related].slice(0, options.limit);
}
