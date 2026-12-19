import type { JobSpec } from "@norinote/shared";
import { detectRestrictions } from "./clearance.js";
import { DEFAULT_SKILL_MAP, canonicalSkill, findSkillsInText, skillDisplayName, type SkillMap } from "./skills.js";
import { detectSponsorship } from "./sponsorship.js";
import type { StoredJobSpec } from "./understand.js";

/**
 * A job spec without a model: what can be read from a posting with the shared detectors and word lists. It is stored with
 * `model: "heuristic"` under a spec version below the current one, so understanding upgrades it once the model is
 * available. It is coarser than the model's (no requirement sentences, no per-skill levels), but it is deterministic, it
 * never invents a requirement, and it is enough to gate, rank by skill overlap and show a shortlist.
 */

export type HeuristicJob = { title: string; descriptionText: string; location: string | null; remote: boolean };

const MAX_SKILLS = 30;
const MAX_TEXT = 12_000;

// ---- seniority and years ----------------------------------------------------------------------------------------------

/** Managers of a product, project or account are individual contributors, not people managers. */
const NOT_PEOPLE_MANAGER =
  /\b(?:product|project|program|programme|account|customer success|customer support|community|social media|content|marketing|brand|partnership|campaign|office|property|release|delivery)\s+manager\b/i;

type Seniority = JobSpec["seniority"];

/** Seniority from the title alone; null when the title says nothing. */
export function seniorityFromTitle(title: string): Seniority | null {
  const t = title.toLowerCase();
  if (/\b(?:intern|internship|co-?op|apprentice(?:ship)?|working student)\b/.test(t)) return "intern";
  if (/\bvp\b|\bvice president\b/.test(t)) return "director";
  if (/\b(?:chief|cto|ceo|cfo|coo|cio|ciso|cpo|evp|svp|president)\b/.test(t)) return "executive";
  if (/\b(?:director|head of)\b/.test(t)) return "director";
  if (/\bmanager (?:trainee|in training)\b/.test(t)) return "entry";
  if (/\bmanager\b/.test(t) && !NOT_PEOPLE_MANAGER.test(t)) return "manager";
  // Salesforce-style ladders: MTS, SMTS, LMTS, PMTS.
  if (/\bprincipal\b|\bdistinguished\b|\bfellow\b|\bpmts\b/.test(t)) return "principal";
  if (/\bstaff\b|\blmts\b/.test(t)) return "staff";
  if (/\b(?:senior|sr\.?|lead|iii|iv|smts)\b/.test(t)) return "senior";
  if (/\b(?:junior|jr\.?|entry[- ]level|new grad(?:uate)?|graduate|early career|associate|trainee|sdr|bdr|(?:sales|business) development representative)\b/.test(t) || /\b(?:engineer|developer|analyst|designer|scientist)\s+i\b/.test(t)) return "entry";
  if (/\b(?:engineer|developer|analyst|designer|scientist)\s+ii\b/.test(t) || /\bmts\b/.test(t)) return "mid";
  return null;
}

/** "5+ years of experience", "at least 3 years", "experience: 4 years". The smallest number wins: it is the floor. */
export function yearsFromText(raw: string): number | null {
  // Years a posting only prefers ("5+ years preferred", "ideally 3 years") are not a minimum.
  const text = raw.split(/(?<=[.;\n])/).filter((s) => !/\b(?:preferred|preferably|ideally|nice to have|a plus|bonus|desired|desirable)\b/i.test(s)).join(" ");
  const found: number[] = [];
  const add = (s: string | undefined) => {
    const n = Number(s);
    if (Number.isFinite(n) && n >= 1 && n <= 25) found.push(n);
  };
  for (const m of text.matchAll(/\b(\d{1,2})\s*(?:\+|plus)?\s*(?:-\s*\d{1,2}\s*)?(?:years?|yrs?)\b(?:\s+of)?[^.\n]{0,50}?\bexperience\b/gi)) add(m[1]);
  for (const m of text.matchAll(/\bexperience\b[^.\n]{0,40}?\b(\d{1,2})\s*(?:\+|plus)?\s*(?:years?|yrs?)\b/gi)) add(m[1]);
  for (const m of text.matchAll(/\b(?:at least|minimum(?: of)?|min\.?)\s+(\d{1,2})\s*(?:years?|yrs?)\b/gi)) add(m[1]);
  return found.length > 0 ? Math.min(...found) : null;
}

function seniorityFromYears(years: number | null): Seniority {
  if (years == null) return "unknown";
  if (years <= 1) return "entry";
  if (years <= 4) return "mid";
  return "senior";
}

// ---- role family -------------------------------------------------------------------------------------------------------

/** First match wins, so the specific families come before the general ones. */
const ROLE_FAMILIES: Array<[RegExp, string]> = [
  [/\b(?:machine learning|ml|ai|nlp|computer vision|deep learning|llm)\b.*\b(?:engineer|scientist|researcher|developer)\b|\b(?:engineer|scientist|researcher)\b.*\b(?:machine learning|ml|nlp|computer vision|deep learning|llm)\b/, "machine learning"],
  [/\bdata scien/, "data science"],
  [/\bdata (?:engineer|platform|infrastructure)|\banalytics engineer|\betl\b/, "data engineering"],
  [/\bdata analy|\bbusiness intelligence\b|\bbi (?:analyst|developer)\b/, "data analysis"],
  [/\b(?:devops|sre|site reliability|platform engineer|infrastructure engineer|cloud engineer|systems? engineer)\b/, "infrastructure engineering"],
  [/\b(?:security|appsec|infosec|cyber)\b/, "security engineering"],
  [/\b(?:ios|android|mobile|react native|flutter)\b/, "mobile engineering"],
  [/\b(?:front[- ]?end|ui engineer|web developer)\b/, "frontend engineering"],
  [/\bfull[- ]?stack\b/, "full-stack engineering"],
  [/\b(?:back[- ]?end|api|server[- ]side|distributed systems)\b/, "backend engineering"],
  [/\b(?:qa|quality assurance|test engineer|sdet|test automation)\b/, "quality engineering"],
  [/\b(?:embedded|firmware|hardware|fpga|robotics)\b/, "embedded engineering"],
  [/\b(?:software|application|applications|platform|web|cloud)\s+(?:engineer|developer)\b|\bprogrammer\b|\bswe\b/, "software engineering"],
  [/\bproduct design|\bux\b|\bui\b|\bdesigner\b|\buser experience\b/, "product design"],
  [/\bproduct manage|\bproduct owner\b/, "product management"],
  [/\bproject manage|\bprogram manage|\bscrum master\b/, "program management"],
  [/\b(?:marketing|growth|seo|content|brand|social media)\b/, "marketing"],
  [/\b(?:sales|account executive|business development|sdr|bdr|account manager)\b/, "sales"],
  [/\b(?:customer success|customer support|support engineer|solutions? (?:engineer|architect))\b/, "customer success"],
  [/\b(?:recruit|talent|people operations|human resources|hr)\b/, "people operations"],
  [/\b(?:finance|accountant|accounting|controller|fp&a)\b/, "finance"],
  [/\b(?:operations|logistics|supply chain)\b/, "operations"],
  [/\bengineer(?:ing)?\b/, "engineering"],
];

export function roleFamilyFromTitle(title: string): string {
  const t = title.toLowerCase();
  for (const [re, family] of ROLE_FAMILIES) if (re.test(t)) return family;
  return "";
}

// ---- skills ------------------------------------------------------------------------------------------------------------

const REQUIRED_HEADING = /^(?:(?:minimum|basic|required|essential|key|core|technical) )?(?:requirements?|qualifications?|skills|must[- ]haves?|what you.ll need|what we.re looking for|you have|you bring|about you|who you are)\b/i;
const PREFERRED = /\b(?:nice[- ]to[- ]haves?|preferred|optional|bonus(?: points)?|a plus|pluses|good to have|desired|ideally|not required)\b/i;
const DUTIES = /^(?:your |key |core )?(?:responsibilities|duties|what you.ll do|what you will do|you will|you.ll|in this role|the role|day to day)\b/i;
const OTHER = /^(?:benefits|about us|about the company|our team|what we offer|compensation|equal opportunity|perks|we offer)\b/i;

function postingSections(text: string) {
  const sections = { required: [] as string[], preferred: [] as string[], duties: [] as string[], other: [] as string[] };
  let section: keyof typeof sections = "other";
  for (const part of text.split(/(?:[;\n•]+|(?<=[.!?])\s+)/)) {
    const line = part.replace(/^[\s*-]+/, "");
    if (!line) continue;
    if (OTHER.test(line)) section = "other";
    else if (/^you(?: will|['’]ll) need\b/i.test(line)) {
      const action = line.match(/^you(?: will|['’]ll) need to\s+(.+)/i)?.[1];
      // Classify the verb phrase, not nouns like “experience” in “improve the customer experience”.
      const qualification = /^(?:have|know|bring|possess|hold|demonstrate|show|prove|be (?:proficient|experienced|fluent|certified|able|eligible|authorized))\b/i;
      section = action && !qualification.test(action) ? "duties" : "required";
    } else if (DUTIES.test(line)) section = "duties";
    else if (/^(?:nice[- ]to[- ]have|preferred|bonus|optional|desired)/i.test(line)) section = "preferred";
    else if (REQUIRED_HEADING.test(line) || /^required\b/i.test(line)) section = "required";
    // "Python required, SQL preferred" has two priorities, unlike "Python and SQL preferred".
    const mandatory = /\b(?:must (?:have|know|bring|be proficient)|required|mandatory|essential)\b/i;
    const mixed = PREFERRED.test(line) && (section === "required" || mandatory.test(line.replace(/not required/gi, "")));
    const clauses = mixed ? line.split(/\s*(?:,\s*(?:and |but )?|\b(?:and|but|while|whereas)\b)\s*/i) : [line];
    for (const clause of clauses) {
      const priority = PREFERRED.test(clause) ? "preferred" : mandatory.test(clause) ? "required" : section;
      if (clause) sections[priority].push(clause);
    }
  }
  return sections;
}

/** Preserve explicitly listed tools even outside the ontology. Do not treat
 * arbitrary sentence fragments or ambiguous prose aliases as named tools. */
function listedSkills(lines: string[], skills: SkillMap): Map<string, string> {
  const named = new Map<string, string>();
  for (const line of lines) {
    const list = line.replace(/^[^:]{1,40}:\s*/, "").replace(/[.!]$/, "");
    if (!line.includes(":") && !line.includes(",") && (REQUIRED_HEADING.test(list) || PREFERRED.test(list))) continue;
    for (const item of list.split(/\s*(?:,|\band\b)\s*/i)) {
      if (!/^[A-Z][\w+#.-]*(?: [A-Z][\w+#.-]*){0,2}$/.test(item)) continue;
      if (findSkillsInText(item, skills).length) continue;
      const key = canonicalSkill(item, skills);
      const display = skillDisplayName(key, skills);
      if (skills.aliases.has(item.toLowerCase()) || display.toLowerCase() === item.toLowerCase()) named.set(key, item);
    }
  }
  return named;
}

// ---- the spec ----------------------------------------------------------------------------------------------------------

export function heuristicSpec(job: HeuristicJob, skills: SkillMap = DEFAULT_SKILL_MAP): StoredJobSpec {
  const description = (job.descriptionText ?? "").slice(0, MAX_TEXT);
  const restrictions = detectRestrictions({ title: job.title, descriptionText: description });
  const sponsorship = detectSponsorship(description) ?? "unknown";

  const inTitle = new Set(findSkillsInText(job.title, skills));
  const sections = postingSections(description);
  const listed = listedSkills(sections.required, skills);
  const inRequired = new Set([...findSkillsInText(sections.required.join("\n"), skills), ...listed.keys()]);
  const preferred = new Set([...findSkillsInText(sections.preferred.join("\n"), skills), ...listedSkills(sections.preferred, skills).keys()]);
  const keys = [...new Set([...inRequired, ...inTitle, ...preferred, ...findSkillsInText(description, skills)])].slice(0, MAX_SKILLS);
  const specSkills = keys.map((k) => ({
    name: listed.get(k) ?? skillDisplayName(k, skills),
    level: "working" as const,
    years: null,
    required: inRequired.has(k),
  }));

  const yearsMin = yearsFromText([...sections.required, ...sections.other, ...sections.duties].join("\n"));
  const seniority = seniorityFromTitle(job.title) ?? seniorityFromYears(yearsMin);

  const where = `${job.location ?? ""} ${job.title}`.toLowerCase();
  const remote: JobSpec["location"]["remote"] = job.remote || /\bremote\b|\bwork from home\b|\banywhere\b/.test(where)
    ? "remote"
    : /\bhybrid\b/.test(where) || /\bhybrid\b/i.test(description.slice(0, 1500)) ? "hybrid"
    : /\bon-?site\b|\bin[- ]office\b/.test(where) ? "onsite" : "unknown";
  const countries = /\b(?:united states|usa|u\.s\.a?\.?|us)\b/i.test(job.location ?? "") ? ["United States"] : [];

  return {
    mustHaves: [],
    niceToHaves: [],
    skills: specSkills,
    seniority,
    roleFamily: roleFamilyFromTitle(job.title),
    yearsMin,
    location: { remote, countries, cities: [] },
    citizenshipRequired: restrictions.citizenship,
    citizenshipScope: restrictions.citizenshipScope,
    clearanceRequired: restrictions.clearance,
    sponsorship,
    preferredSkills: keys.filter((k) => preferred.has(k) && !inRequired.has(k)).map((k) => skillDisplayName(k, skills)),
    responsibilities: sections.duties.slice(0, 12),
    requirementWeights: {},
  };
}
