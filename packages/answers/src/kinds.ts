/** What kind of question a label is: who may answer it, and what a text about it has to rest on. Pure, no I/O. */
import { findTerms } from "@norinote/tailor/terms";
import { parseExperience, stem } from "./experience.js";
import { contentTokens } from "./text.js";

const lower = (s: string) => s.toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();

/**
 * Law, money, papers, promises, other people and who the person is. Whatever box it comes in and whatever a résumé
 * seems to say, only the person answers. Their profile slots and saved answers come before this is asked.
 */
export const ONLY_THEIRS = /\b(visas?|sponsor\w*|citizen\w*|immigra\w+|authori[sz]\w*|work permit|right to work|salar(y|ies)|compensation|pay|wages?|remunerat\w+|start date|(can|could|would) you (start|begin|join)|notice period|availab\w+|relocat\w*|commut\w*|criminal\w*|convict\w*|felon\w*|misdemean\w*|arrest\w*|background check|drug|clearances?|licen[cs]\w+|certifi\w+|gender|race|ethnic\w*|veteran|disabilit\w+|orientation|pronouns?|religio\w+|marital|pregnan\w+|age|references?|referees?|referr\w+|relatives?|friends?|non-?competes?|agreements?|agree|consent|acknowledge|gpa|dui|guilty|offen[cs]es?|dismiss\w*|fired|terminat\w+|misconduct|covenants?|restrictive|ts\/sci|legally|nationals?|person of colou?r|family|leaving|overtime|weekends?|(night|day) shifts?|travel\w*|contact your|(worked|interviewed|applied|employed) (here|(at|for|with) (us|our|this))|interviewed)\b/;
export const onlyTheirsToSay = (label: string): boolean => ONLY_THEIRS.test(lower(label));

/** "Tell us ..." is how a question starts, not a question about the employer. */
const withoutAsking = (l: string) => l.replace(/\b(tell|walk|give|show|let|share with|help) us\b/g, "$1 them").replace(/\bwith us\b(?=[.?]?$)/g, (m, i: number) => (/\bshare\b/.test(l.slice(0, i)) ? "" : m));
/** "... relevant to this role" only says which experience to pick. */
const PICKING = /,?\s*(?:(?:that|which) (?:is|are|would be|makes? you)[\w ]{0,30}|(?:most |best )?(?:relevant|related|applicable)|as it (?:relates|applies)|(?:and )?how it (?:relates|applies)) (?:to|for) (?:this|the|our) [\w ]{3,30}/g;

/** True for one job only: the answer to it is not the answer to another. */
export const aboutThisJob = (label: string): boolean => JOB_WORDS.test(lower(label).replace(/\b(select|check|choose|mark|tick)?\s*(all|any) that apply\b|\bon the job\b/g, " "));
const JOB_WORDS =
  /\bthis (role|position|job|opportunity|vacancy|opening|posting)\b|\bthe (role|position|job|opportunity|vacancy|opening|posting|(listed|posted|advertised|stated|pay|salary) (pay |salary )?(range|rate)|office|location|product|team)\b|\bwhich team\b|\b(listed|described|above|below)\b|\bqualifications\b|\b(on-?site|in[- ]office|in[- ]person|hybrid)\b|\bdays? (per|a|each) week\b|\binterview(ing|s)?\b(?!ed)|\bhiring (manager|team)\b|\brecruiters?\b|\banything else\b|\belse (you|we)\b|\badditional (information|comments)\b|\bcover (letter|note)\b|\b(submit(ted)?|sen[dt]) an application\b|\bappl(y|ied|ying)\b/;
/** True for one employer only: "here", "us", "our company", past dealings with it. */
export const aboutThisEmployer = (label: string): boolean =>
  aboutThisJob(label) || /\b(here|us|our|ours|we|this (company|team|organi[sz]ation|employer|firm)|the (company|organi[sz]ation|employer|firm)|(current|former|existing) (or \w+ )?employees?|join(ing)? (the )?team)\b/.test(withoutAsking(lower(label)));

const ABOUT_YOU = /\babout yourself\b|\bintroduce yourself\b|\b(tell|walk|talk|describe|share|summari[sz]e|outline|give|what is|what's)\b.{0,50}\byour? (?:own )?(?:professional |work |career |educational |technical |relevant |previous |past |overall )*(background|career|resume|résumé|work history|experience)\b/;
const BUILT = /\bwhat (did|have) you (recently |personally |last )?(build|built|make|made|create|created|ship|shipped|work on|worked on|design|designed|launch|launched|achieved?|accomplish(ed)?)\b|\b(describe|tell|share|discuss|give|explain|walk|talk|provide|summari[sz]e)\b.{0,70}\b(projects?|achievements?|accomplishments?|something you(?:'ve| have)? (built|made|shipped|created)|(systems?|products?|features?|tools?|apps?|applications?|services?) (that )?you(?:'ve| have)? (built|made|shipped|created|designed|worked on))\b|\b(proudest|proud of)\b|\b(what (is|was)|what's|which)\b.{0,40}\b(biggest|greatest|largest|most (significant|important|impressive|notable))\b.{0,40}\b(project|achievement|accomplishment)\b|\bmost (impressive|significant|notable|complex|challenging|interesting) (?:\w+ ){0,2}(thing|project|system|product|work)\b/;
const EXPERIENCE_WITH = /\b(describe|tell|share|explain|outline|summari[sz]e|walk|talk|detail|what is|what's|elaborate on)\b.{0,40}\b(your|any) [\w ,/+#.&-]{0,60}?\b(experience|background)\b|^(your )?[\w ]{0,20}experience (with|in|using)\b/;
/** "A time when ...": one situation, which a fact has to describe. */
const SITUATION = /\b(a|any|one|the last) (time|situation|instance|occasion|example|moment)\b/;
/** Regrets, failures, opinions, tastes and plans. A résumé says what was done, not these. */
const NOT_IN_A_RESUME = /\b(differently|mistakes?|fail(ed|ures?)?|disagree\w*|conflicts?|weakness\w*|feedback|critici[sz]\w*|struggl\w+|regret\w*|went wrong|opinions?|philosophy|style|would you|you would|if you (were|had|could)|future|goals?|(five|5|ten|10) years from|do you (think|feel|enjoy|love)|hobb\w+|favou?rite|prefer\w*|values?|ideal|expect\w*)\b/;
/** Why this employer, this role: answered from the posting and the person's facts together. */
const MOTIVE = /\b(why|interested in|excited|passionate|motivates?|attract\w*|appeals?|draws?|good fit|great fit|right fit|cover (letter|note)|anything else|additional information|else (we|you|them))\b/;

export type General = {
  /** Words the question asks about; a text that says nothing of them does not answer it. */
  about: string[];
  terms: string[];
  /** "In your last job": the text has to be about that one. */
  latest: boolean;
  /** What a résumé does not hold: Nori's text is a start at most, and the person finishes it. */
  beyond: boolean;
  /** "Mentoring, coaching or training": one of them is enough. */
  any: boolean;
  /** "Tell us about yourself": the latest job belongs in it. */
  intro: boolean;
};

const ASKING = new Set(("process processes program programs change changed impact overview today was did had managed lead leading led team size approach type kind outside open turn turned look other others various different improve improved measurable result results outcome outcomes include role part your describe tell share explain outline summarize summarise walk talk discuss detail provide give elaborate them time situation instance occasion example moment brief briefly short few sentence sentences word words paragraph " +
  "little bit more about yourself your you've you'd introduce background career resume résumé history experience experienced professional work working worked project projects achievement achievements accomplishment accomplishments something thing things " +
  "build built building make made making create created ship shipped design designed launch launched achieve achieved accomplish accomplished system systems product products feature features tool tools app apps application applications service services " +
  "someone somebody problem problems solve solved solving faced strength strengths skill skills strongest approach handle leverage challenge challenges difficult obstacle obstacles learn learned overcome overcame tradeoffs trade-offs why how proud proudest biggest greatest largest most significant important impressive notable complex challenging interesting technical relevant related previous previously past recent recently personally last current latest currently job jobs role roles position company employer team " +
  "across both between were contribution contributions specific specifically using used use including include tell one own overall some any etc please successfully success successful ever best top favorite detail details specific involved involving through throughout during while").split(" ").map(stem));

const LATEST = /\b(last|current|latest|most recent|present) (job|role|position|company|employer|team|project)\b/;
/** What it is about stands in the first sentence; what follows and what is in brackets only asks for more of it. */
function topicsOf(label: string): { terms: string[]; about: string[] } {
  const core = label.replace(/\([^()]*\)/g, " ").split(/(?<=[?.!])\s+/)[0]!;
  const terms = findTerms(core).map((t) => t.as);
  const about = contentTokens(terms.reduce((s, t) => s.replace(t.toLowerCase(), " "), withoutAsking(lower(core)).replace(PICKING, "")).replace(/'\w+/g, "")).filter((w) => w.length > 2 && !ASKING.has(stem(w)));
  return { terms, about };
}

/**
 * A question about the person's own work in general ("What did you build?", "Tell us about yourself", "Describe your
 * experience with X"), or null. The posting has nothing to do with the answer.
 */
export function generalQuestion(label: string): General | null {
  const l = withoutAsking(lower(label)).replace(PICKING, "");
  // A link or a file is not a text.
  if (onlyTheirsToSay(label) || /\b(links?|urls?|upload|attach|github|portfolio|work samples?)\b/.test(l)) return null;
  // "Your experience with our company", "with our products": past dealings with the employer.
  if (/\b(our|us|here)\b/.test(l)) return null;
  const did = /\b(describe|tell|share|discuss|walk|explain|summari[sz]e)\b.{0,40}?\b(an?|one|the) (?:[\w/-]+ ){1,7}(?:that )?you(?:'ve| have)? (?:personally )?(built|led|improved|designed|created|launched|owned|implemented|developed|delivered|shipped|ran|managed|worked on|solved|overcame|faced|fixed|handled|resolved)\b/.test(l);
  // "Do you have experience with X? What was your part in it?": the second sentence wants words.
  const tell = /^(do you have|have you)\b[^?]*\b(experience|worked (with|on|in)|used|built)\b[^?]*\?.*\b(describe|tell|explain|elaborate|share|what|where|examples?)\b/.test(l);
  const situation = SITUATION.test(l) && /\b(tell|describe|share|give|provide|discuss|walk|explain)\b/.test(l);
  const asks = parseExperience(label);
  if (!did && !tell && !ABOUT_YOU.test(l) && !BUILT.test(l) && !EXPERIENCE_WITH.test(l) && !situation && !(asks?.kind === "have" && asks.describe)) return null;
  // "Why do you want this job, and what have you built?" is about the job too.
  if (MOTIVE.test(l) && aboutThisEmployer(label)) return null;
  const { terms, about } = topicsOf(label);
  return { about, terms, latest: LATEST.test(l), beyond: NOT_IN_A_RESUME.test(l), any: /,?\s\bor\b/.test(l), intro: /\b(about|introduce) yourself\b|\byour (professional |work |career )?background\b/.test(l) };
}

/** A short fact in a long box, a follow-up, a yes or no, or something only they can say. */
const NOT_OPEN = /^\W*(if|when|where|which team|do|does|did|are|is|was|were|have|has|had|can|could|will|may|list)\b|\bhow (many|much|long|often|soon|far|old)\b|\b(links?|urls?|websites?|address|names?|numbers?|dates?|size|title|gpa|questions?|above|below|rate|scale|level|proficien\w*|confident|comfortable|outside (of )?work|fun|personal(ly)?|pets?|about (our|the) (interview|process)|heard?|look like|find (out )?about)\b/;
/** What they would bring here, or what draws them: answered from the posting and their facts together. */
const TOWARDS_JOB = /\b(you|your|you'd|you'll)\b.{0,60}\b(bring|contribut\w+|add|offer|fit|stand out|interest\w*|excit\w*|motivat\w*|draw|drawn|attract\w*|unique\w*|suited|qualified|qualif\w+|candidate)\b|\b(bring|contribut\w+|excites?|interests?|motivates?|draws?|attracts?|appeals?|sets?|makes?)\b.{0,30}\b(you|your)\b|\bhire you\b|\bnext (role|job|position|step|opportunity|challenge)\b|\bwhy\b/;
/** Their work and how they do it. */
const OWN_WORK = /\b(strengths?|skills?|skillset|leadership|le(a)?d|leading|approach|impact|responsib\w+|work(ed|ing|flow)?|career|professional\w*|roles?|teams?|projects?|manag\w+|built|build|technical|background|experiences?|expertise|process\w*|collaborat\w+|communicat\w+|stakeholders?|problems?|solv\w+|challeng\w+|customers?|clients?|tools?|technolog\w+|databases?|languages?|frameworks?|systems?|design\w*|test\w*|quality|deliver\w*|deadlines?|priorit\w+|mentor\w*)\b/;

/**
 * An open question the rules above do not know ("What are your strengths?", "What would you bring to the team?"): about
 * their own work, or about them and this job ("motive"). Null when it is not one a career can answer.
 */
export function openQuestion(label: string): General | "motive" | null {
  const l = withoutAsking(lower(label)).replace(PICKING, "");
  if (onlyTheirsToSay(label) || NOT_OPEN.test(l) || SITUATION.test(l)) return null;
  const beyond = NOT_IN_A_RESUME.test(l.replace(/\b(what|how|why) would you (bring|add|contribute|be a|fit)\b/g, " "));
  if (beyond) return null;
  if (TOWARDS_JOB.test(l)) return "motive";
  if (/\b(our|us|we|here)\b/.test(l) || !OWN_WORK.test(l)) return null;
  const { terms, about } = topicsOf(label);
  return { about, terms, latest: LATEST.test(l), beyond: false, any: /,?\s\bor\b/.test(l), intro: false };
}
