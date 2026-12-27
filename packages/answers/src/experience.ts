/**
 * "Do you have experience with X?" and "How many years of X?", answered by code from the person's career facts. No model
 * reads or counts anything here. A résumé leaves things out, so nothing here ever says "no" or "none": what the facts do
 * not show is asked. Pure, no I/O.
 */
import { skillPeriod, type CareerPoint } from "@norinote/shared";
import { aliasesOf, findTerms, mentionsSkill } from "@norinote/tailor/terms";
import { contentTokens, isYes, normalizeQuestion } from "./text.js";
import type { SlotField } from "./slots.js";

/** `known`: a skill of the alias table, found by any of its names. Otherwise the words as asked ("enterprise sales"). */
export type AskedSkill = { key: string; name: string; known: boolean };
export type ExperienceAsk = {
  kind: "have" | "years";
  skills: AskedSkill[];
  /** "Python and SQL" needs both; "Python or Go" needs one. */
  all: boolean;
  /** Years of work in general, no skill named. */
  total: boolean;
  /** "At least 5 years": 5. "More than 5": the same, and exactly 5 is not enough. */
  atLeast: number | null;
  /** Asks about paid work, so a project of their own does not count. */
  professional: boolean;
  /** Words the dates cannot answer ("in production", "relevant"): then the number is a suggestion at most. */
  extra: string[];
  /** Kinds of work the question leaves out ("freelance"), as word starts. */
  without: string[];
  /** Asks for words, not only yes or a number. */
  describe: boolean;
};

const WORK = /^(professional(ly)?|full-?time|paid|commercial|work|working|job|jobs)$/;
const PLAIN = new Set(("both experience experiences background hand hands on hands-on direct practical prior previous previously any some total overall combined approximately about year years yr " +
  "programming coding development developing building using writing language languages framework frameworks library libraries tool tools software platform platforms database databases technology technologies " +
  "similar setting environment capacity").split(" "));
/** How much of it counts is the person's judgement. */
const JUDGED = /^(industry|relevant|related|applicable|significant|extensive|strong|solid|proven|deep)$/;
/** "Database experience", "in a similar setting": a kind of thing, not work in general, so it is never all their years. */
const A_KIND = /^(languages?|frameworks?|library|libraries|tools?|platforms?|databases?|technology|technologies|similar|setting|environment|capacity)$/;
/** Too short or too common to look for as a word of their own ("go", "it"). */
const VAGUE = new Set("management manager managers managerial leadership lead leader director executive supervisor supervisory supervising data go r c it ai this that these those them role field area position industry company team similar following above".split(" "));

/** Endings dropped, so "recruiting", "recruiter" and "recruited" are one word. */
export const stem = (w: string): string => { const s = w.replace(/^develop(ment|ments)$/, "develop").replace(/(ings?|ers?|ed|es|s)$/, ""); return w.length > 4 && s.length > 2 ? s : w; };
const stems = (s: string): string[] => normalizeQuestion(s).split(" ").filter(Boolean).map(stem);
/** Words next to each other in the text, whatever their endings. */
export const saysPhrase = (text: string, phrase: string): boolean => ` ${stems(text).join(" ")} `.includes(` ${stems(phrase).join(" ")} `);

/** The one skill a few words name, and what they say beyond it. */
function skillOf(part: string): { skill: AskedSkill | null; extra: string[]; professional: boolean } {
  const all = findTerms(part);
  // "REST APIs" holds "APIs" too: the longest name counts.
  const terms = all.filter((t) => !all.some((o) => o !== t && o.as.length > t.as.length && o.index <= t.index && o.index + o.as.length >= t.index + t.as.length));
  let rest = part;
  for (const t of terms) rest = rest.replace(t.as, " ");
  const words = normalizeQuestion(rest).split(" ").filter(Boolean);
  const professional = words.some((w) => WORK.test(w));
  const left = contentTokens(words.filter((w) => !WORK.test(w) && !PLAIN.has(w)).join(" "));
  if (terms.length === 1) return { skill: { key: terms[0]!.key, name: terms[0]!.display, known: true }, extra: left, professional };
  if (terms.length > 1) return { skill: null, extra: terms.map((t) => t.as), professional };
  // "Software development" is a trade, not work in general: a teacher's years are not years of it.
  const trade = words.filter((w) => /^(software|programming|coding|development|developing|writing|building)$/.test(w));
  if (!left.length && trade.length) return { skill: { key: stems(trade.join(" ")).join(" "), name: trade.join(" "), known: false }, extra: [], professional };
  const kind = words.filter((w) => A_KIND.test(w));
  if (!left.length && kind.length) return { skill: null, extra: kind, professional };
  if (!left.length || left.some((w) => JUDGED.test(w))) return { skill: null, extra: left, professional };
  const kept = new Set(words.filter((w) => !WORK.test(w) && !["a", "an", "the", "any", "years", "year", "of", "in"].includes(w)));
  const name = rest.split(/\s+/).filter((w) => kept.has(normalizeQuestion(w)) || normalizeQuestion(w).split(" ").some((x) => kept.has(x))).join(" ");
  if (left.length > 4 || left.every((w) => VAGUE.has(w)) || name.length < 3) return { skill: null, extra: left, professional };
  return { skill: { key: stems(name).join(" "), name, known: false }, extra: [], professional };
}

/** "Cloud platforms (AWS, GCP)" is about the ones named; "accounting (Excel)" is about accounting. */
const CATEGORY = /\b(tools?|platforms?|languages?|frameworks?|libraries|databases?|software|systems?|technolog(y|ies)|providers?|services?|packages?|crms?|warehouses?|stacks?)\s*$/i;

const LIST = /\s*,\s*(?:and\/or\s+|and\s+|or\s+)?|\s+(?:and\/or|and|or)\s+|\s+&\s+|\s*\/\s*/i;

function skillsOf(raw: string): Pick<ExperienceAsk, "skills" | "all" | "extra" | "professional"> {
  let x = raw.trim(), any = false;
  const inside = /^(.*?)\s*\((?:e\.?g\.?,?\s*|i\.?e\.?,?\s*|such as\s+|like\s+)?(.+?)(?:,?\s*etc\.?)?\)\s*(.*)$/i.exec(x);
  if (inside) {
    const head = skillOf(inside[1]!), list = skillOf(inside[2]!);
    const letters = inside[1]!.replace(/^(an?|the) /i, "").split(/[\s-]+/).map((w) => w[0]).join("").toLowerCase();
    if (letters === inside[2]!.toLowerCase()) x = `${inside[1]} ${inside[3]}`;
    else if (head.skill?.known) x = list.skill?.key === head.skill.key ? `${inside[1]} ${inside[3]}` : `${x.replace(/[()]/g, " ")}`;
    else if (CATEGORY.test(inside[1]!)) { x = `${inside[2]}`; any = true; }
    // "Account management (SaaS)" asks about the first, of the second kind.
    else return { skills: head.skill ? [head.skill] : [], all: true, extra: [...head.extra, inside[2]!], professional: head.professional };
  }
  const such = /^(.{2,60}?),?\s+(?:such as|like|including)\s+(.+)$/i.exec(x);
  if (such && CATEGORY.test(such[1]!)) x = such[2]!;
  else if (such) { const head = skillOf(such[1]!); return { skills: head.skill ? [head.skill] : [], all: true, extra: [...head.extra, such[2]!], professional: head.professional }; }
  x = x.replace(/,?\s*(?:or|and)\s+(?:similar|equivalent|other)\b.*$/i, "").replace(/,?\s*etc\.?$/i, "").trim();
  const whole = skillOf(x);
  const parts = whole.skill && (whole.skill.known || !LIST.test(x)) && !whole.extra.length ? [x] : x.split(LIST).filter((p) => p.trim());
  const read = parts.map(skillOf);
  return {
    skills: read.flatMap((r) => (r.skill ? [r.skill] : [])),
    all: !any && !/\bor\b/i.test(x),
    extra: read.flatMap((r) => (r.skill || r.extra.length ? r.extra : parts.length > 1 ? ["?"] : [])),
    professional: read.some((r) => r.professional),
  };
}

const WITH = String.raw`(?:with|in|using|of|on|as an?|working (?:directly |closely )?(?:with|in|on|as an?)|building with|developing (?:with|in))`;
const YEARS = [
  new RegExp(String.raw`^(?:approximately |about |roughly )?how many (?:total |full )?years(?:['’])?(?: of)?(?<q>[^?]*?)\s*\bexperience\b(?: do you (?:currently )?have| have you(?: had)?| you have)?(?: ${WITH} (?<x>[^?]+?))?(?: do you (?:currently )?have| have you had)?$`, "i"),
  new RegExp(String.raw`^how (?:many years|long) have you (?:been )?(?:used|using|worked (?:with|in|on|as an?)|working (?:with|in|on|as an?)|practi[sc]ing|programming in|coding in) (?<x>[^?]+)$`, "i"),
  new RegExp(String.raw`^how much (?<q>[^?]*?)\s*\bexperience\b do you have(?: ${WITH} (?<x>[^?]+))?$`, "i"),
  new RegExp(String.raw`^(?<x>[^?]{1,40}?)\s*(?:-|–|—|:)\s*(?:number of |total )?years(?: of)?(?<q>[^?]*?)\s*\bexperience$`, "i"),
  new RegExp(String.raw`^(?:total |number of |your )*years(?: of)?(?<q>[^?]*?)\s*\bexperience\b(?: ${WITH} (?<x>[^?]+))?$`, "i"),
];
const AT_LEAST = new RegExp(String.raw`^do you (?:currently )?have (?<more>at least|a minimum of|minimum|over|more than)?\s*(?<n>\d{1,2}|one|two|three|four|five|six|seven|eight|ten)\s*(?:\+|plus|or more)?\s*\+?\s*(?:years?|yrs?)(?:['’])?(?: or more)?(?: of)?(?<q>[^?]*?)\s*\bexperience\b(?: ${WITH} (?<x>[^?]+))?$`, "i");
const HAVE = [
  new RegExp(String.raw`^do you (?:currently )?have (?<q>[^?]*?)\s*\b(?:experience|background)\b(?: ${WITH} (?<x>[^?]+))?$`, "i"),
  /^have you (?:ever |previously |recently |personally )?(?:used|worked (?:with|in|on)|programmed in|coded in|(?:built|developed)(?: \w+)? (?:with|in|using)) (?<x>[^?]+)$/i,
  /^are you (?:familiar with|experienced (?:with|in|using)) (?<x>[^?]+)$/i,
];
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, ten: 10 };
/** A second sentence that only asks for more words. */
const AND_DESCRIBE = /^(if (so|yes),? )?(please )?(briefly )?(what (was your (part|role)|did you (do|use it for|work on))|tell us what you (used it for|did|built)|describe|explain|elaborate|give (us )?(an? )?(brief )?examples?|tell us more|provide (details|examples?|an example)|share details)\b(?!.*\b(why|when|leav\w*|left|salar\w*|pay)\b)[\w ,']{0,40}$/i;
/** Papers and permissions are never read off a résumé. */
const PAPERS = /certif|licen[cs]|clearance|degree|diploma|visa|citizen|authori[sz]|permit/i;

/** What a question about experience asks, or null when it is another kind of question. */
const NOT_JOBS = String.raw`(?:internships?|interns|boot ?camps?|co-?ops?|course ?work|academic|freelance\w*)`;
const OUT = String.raw`(?:exclud\w*|not (?:including|counting|counted|be (?:counted|included))|without|leave out|omit|(?:do not|don't) (?:count|include))`;
/** A bracket, a sentence or the end of one that says what not to count. */
const LEFT_OUT = new RegExp(String.raw`\([^()]*(?:${OUT}[^()]*${NOT_JOBS}|${NOT_JOBS}[^()]*${OUT})[^()]*\)|(?<=[?.]\s)[^?.()]*${OUT}[^?.()]*${NOT_JOBS}[^?.()]*\.?|,?\s*\b${OUT}\s+(?:any )?${NOT_JOBS}[^?.()]*`, "gi");

export function parseExperience(label: string): ExperienceAsk | null {
  const said = label.replace(/[*’]/g, (c) => (c === "’" ? "'" : "")).replace(/\s+/g, " ").trim();
  // "Not counting internships", in whatever words and wherever it stands: paid work only.
  const left = said.match(LEFT_OUT) ?? [];
  const paidOnly = left.length > 0;
  const clean = said.replace(LEFT_OUT, " ").replace(/\([^()]*\binternships?\b[^()]*\bcount(?: too)?\.?\)/i, "").replace(/\(or (?:equivalent|similar)[^)]*\)/gi, "")
    .replace(/^([^?]+?) experience \((?:yrs?|years|in years|# of years)\)$/i, "Years of $1 experience").replace(/\bhands[- ]on\b,?\s*/gi, "").replace(/ (?:in your (?:day-to-day|daily|everyday) (?:work|job)|yourself)(?=[?.*]|$)/i, "").replace(/\bpaid, full[- ]time\b/gi, "professional").replace(/\((?:in |as an? )?(?:years|yrs|numbers? only|whole number|whole numbers?|required|optional)[^)]*\)/gi, "").replace(/\s+/g, " ").trim();
  if (PAPERS.test(clean)) return null;
  const [first = "", ...more] = clean.split(/(?<=\?)\s+|(?<=[a-z)])\.\s+/).map((s) => s.trim().replace(/[?.:\s]+$/, "")).filter(Boolean);
  if (more.some((s) => !AND_DESCRIBE.test(s))) return null;
  const years = YEARS.map((re) => re.exec(first)).find(Boolean);
  const least = years ? null : AT_LEAST.exec(first);
  const m = years ?? least ?? HAVE.map((re) => re.exec(first)).find(Boolean);
  if (!m) return null;
  const before = skillOf(m.groups?.q ?? "");
  const x = (m.groups?.x ?? "").trim();
  const paid = /\s*\b(professionally|(in|at) (a |your )?(professional|work|job|industry)( (setting|environment|capacity|context))?|at work|on the job)$/i;
  const named = x ? skillsOf(x.replace(paid, "")) : /,|\b(and|or)\b|\//.test(m.groups?.q ?? "") ? skillsOf(m.groups!.q!) : null;
  const skills = named ? named.skills : before.skill ? [before.skill] : [];
  // "Software engineering experience with Python" asks two things at once.
  const extra = [...(named?.extra ?? []), ...(x || !named ? before.extra : []), ...(x && before.skill && !skills.some((s) => s.key === before.skill!.key) ? [before.skill.name] : [])];
  const kind = years || least ? "years" : "have";
  const professional = paidOnly || before.professional || !!named?.professional || paid.test(x);
  const judged = extra.length > 0 && extra.every((w) => JUDGED.test(w));
  if (!skills.length && (kind === "have" || (extra.length && !judged))) return null;
  if (/\b(our|us|this|these|your)\b/i.test(x)) return null;
  // "Recently" is a question of when, and "familiar" of how well.
  if (/\b(recently|familiar)\b/i.test(first)) extra.push(/recently/i.test(first) ? "recently" : "familiar");
  const n = least?.groups?.n;
  return {
    kind: least ? "have" : kind, skills, all: named?.all ?? true, total: !skills.length, without: left.some((x) => /freelance/i.test(x)) ? ["freelanc", "self-employ"] : [], professional: professional || !skills.length, extra, describe: more.length > 0,
    atLeast: n ? (NUMBER_WORDS[n.toLowerCase()] ?? Number(n)) + (/over|more than/i.test(least!.groups?.more ?? "") ? 1 / 12 : 0) : null,
  };
}

/** Two questions ask for the same experience, however they are worded. */
export function sameAsk(a: ExperienceAsk, b: ExperienceAsk): boolean {
  const id = (x: ExperienceAsk) => JSON.stringify([x.kind, x.skills.map((s) => s.key).sort(), x.skills.length > 1 && x.all, x.total, x.atLeast, x.professional, [...x.extra].sort()]);
  return id(a) === id(b);
}

// ---- a degree ----------------------------------------------------------------------------------------------------------

const DEGREES: [RegExp, RegExp][] = [
  [/\bassociate/i, /\bassociate|\ba\.?a\.?s?\b/i],
  [/\bbachelor|\bundergraduate degree/i, /\bbachelor|\bb\.?\s?(s|a|sc|eng|tech|com)\.?(?![a-z])/i],
  [/\bmaster/i, /\bmaster|\bm\.?\s?(s|a|sc|eng|tech|ba)\.?(?![a-z])/i],
  [/\bph\.?\s?d|\bdoctora/i, /\bph\.?\s?d|\bdoctor/i],
];
const HAS_DEGREE = /^do you (?:currently )?(?:have|hold) (?:an? |at least an? )?(?:completed )?((?:associate|bachelor|master|ph\.?d|doctora|undergraduate degree)[\w'’.]*)(?: degree)?( or (?:higher|above|equivalent)| or a higher degree)?\??\*?$/i;

/** A degree with an end that has passed, and no word that it was never finished. "2026" is not over in 2026. */
export function finishedDegree(p: CareerPoint, now = new Date()): boolean {
  const today = now.toISOString().slice(0, 7);
  return p.kind === "education" && !!p.endDate && (p.endDate.length > 4 ? p.endDate <= today : p.endDate < today.slice(0, 4))
    && !/course ?work (toward|for)|\btowards?\b|not (complet|finish|earn)|incomplete|unfinished|candidate|in progress|expected|withdr[ae]w|dropped out|left before|before (finish|complet|graduat)|did not|\d of \d (years|semesters|credits)|on leave|paused/i.test(`${p.title} ${p.text}`);
}

/** "Do you have a Bachelor's degree?": the finished degree that shows it, or null. Never a "no". */
export function degreeShown(label: string, points: readonly CareerPoint[], now = new Date()): CareerPoint | null {
  const m = HAS_DEGREE.exec(label.trim().replace(/\s+/g, " "));
  const level = m ? DEGREES.findIndex(([asked]) => asked.test(m[1]!)) : -1;
  if (level < 0) return null;
  const done = points.filter((p) => finishedDegree(p, now) && !/^minor\b|certificat|scrum|diploma|exchange|boot ?camp/i.test(p.title));
  // A master's comes after a bachelor's, but only the degree they name is on the page.
  return done.find((p) => DEGREES[level]![1].test(p.title)) ?? (/higher|above/i.test(m![2] ?? "") ? done.find((p) => DEGREES.slice(level + 1).some(([, has]) => has.test(p.title))) : undefined) ?? null;
}

// ---- what the facts show ---------------------------------------------------------------------------------------------

const MONTH_NAMES = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const monthYear = (d: string): string => { const [y, m] = d.split("-"); return m ? `${MONTH_NAMES[Number(m) - 1]} ${y}` : y!; };
export const headerOf = (p: CareerPoint): string => {
  const when = p.startDate ? `${monthYear(p.startDate)} to ${p.endDate ? monthYear(p.endDate) : "now"}` : p.endDate ? monthYear(p.endDate) : "";
  return `${p.title}${p.org ? ` at ${p.org}` : ""}${when ? ` (${when})` : ""}`;
};
/** One line a person recognises: where it is from, and the words themselves. */
export const basisLine = (p: CareerPoint, words = ""): string => `${headerOf(p)}${words.trim() ? `: ${words.trim()}` : ""}`;

/**
 * Whose work a line tells of. A résumé line is one or more things done, each starting with its verb ("Sold software and
 * tracked deals in Salesforce"). The part that names the skill has to be the person's own doing, not a look at it, a
 * course in it, or people hired for it.
 */
const LOOKED = /^(evaluat|consider|compar|sourc|recruit|hir|staff|interview|plac(ed|ing)|s(old|ell)|process|shadow|observ|attend|learn|stud(y|ied)|complet|research|explor|pilot|trial|assist|support|interest|plann|retir|deprecat|introduc(ed|tion) to|expos|familiar|report|mentored by|coordinat|liais)/i;
/** Somewhere before the name. */
const NOT_OWN = /\b(no|not|never|without|who|whose|whom|by the|led by|managed by|owned by|instead of|rather than|alternatives?|(engineers?|developers?|teams?|candidates?|consultants?|contractors?|vendors?|agency|people|staff|analysts?) (\w+ ){0,3}(using|used|skilled|working|building|in|with|for)|vendors?|contractors?|agency|courses?|class(es)?|tutorials?|training (in|on)|exposure to|familiar\w* with|plan(s|ned|ning)? to|want(ed|s)? to|hop(e|ing) to|introduc(ed|tion) to|(invoices|accounts|clients|customers|orders|contracts|shipments) (for|from|of)|(moved|migrated|migrating|switched|converted|ported|rewrote|rewritten|away)\b.{0,60}\b(from|off)(?!\b.*\b(to|onto|into)\b))\b[^;]*$|(?<!\b(machine|deep|reinforcement|supervised|transfer|statistical) )\blearning\b(?! (models?|pipelines?|systems?|platforms?))[^;]*$/i;
/** The same, said after the name: "Python was considered and rejected", "Kubernetes as an alternative to Nomad". */
const NOT_USED_AFTER = /^\W*((was|were|is|had been) (\w+ )?(considered|rejected|evaluated|replaced|dropped|retired|not |never )|as an? (alternative|option|candidate)|(rollout|migration|project|build)?\s*(led|run|owned|managed|built) by\b|courses?\b|training\b|certification\b)/i;
/** Names that are also plain words: "react to incidents", "go-to-market". */
const ALSO_A_WORD = /^(go|react|swift|rust|spark|flask|express|excel|word|access|chef|puppet|ruby|julia|scala|dart|elm|ember|vue|segment|slack|snowflake|looker|tableau|airflow|salt|storm|hive|pig|sketch|figma|r|c)$/i;
/** A field of work, not a tool: naming it ("worked with product management") is not having done it. */
const FIELD = /(?:\b|cyber)(management|marketing|sales|finance|accounting|design|engineering|security|training|recruit\w*|operations|nursing|support|research|consulting|compliance|legal|logistics|strategy|success|resources|science|analytics|teaching|education|procurement|development)$/i;
const PEOPLE_AFTER = /^(?:(?:,|\/| and| or|,? and) ?[\w+#.]+){0,3} (engineers?|developers?|candidates?|recruits?|hires|positions|consultants|specialists|customers|clients|users|vendors?|teams?|departments?)\b/i;
/** "Built reports for marketing" is not marketing experience. */
const FOR_OTHERS = /\b(for|with|by|from|to|of|helped|helping) (?:the |a |an |our |their |its )?$/i;

const naming = (text: string, s: AskedSkill): boolean => (s.known ? mentionsSkill(text, s.name) : saysPhrase(text, s.name));

/** The things done in a sentence, each with its own verb. */
export const doings = (sentence: string): string[] => sentence.split(/(?<=[.!?])\s+|\s+but\s+|;\s*|,?\s+(?:and|then)\s+(?=(?:then |also |later )?(?:[a-z]+(?:ed|ing)|built|led|ran|wrote|cut|grew|made|won|taught|drove|shipped|set|kept|took|gave|brought|sold|run|write|build|manage|lead|own|maintain|use)\b(?! (?:engineers?|developers?)))|,\s+(?=(?:then |also )?(?:[a-z]+ed|built|led|ran|wrote|cut|grew|made|taught|kept|sold)\b)/i);

/** The one who does it and the field have one name here: an accountant has done accounting. */
const FIELDS: Record<string, string> = { engineering: "engineer", management: "manager", nursing: "nurse", accounting: "accountant", science: "scientist", development: "developer", developing: "developer", design: "designer", designing: "designer", recruiting: "recruiter", recruitment: "recruiter", teaching: "teacher", writing: "writer", consulting: "consultant", administration: "administrator", analytics: "analyst", analysis: "analyst", architecture: "architect", editing: "editor", research: "researcher", programming: "programmer", supervision: "supervisor", supervising: "supervisor", coordination: "coordinator" };
const fieldWords = (s: string) => normalizeQuestion(s).split(" ").filter(Boolean).map((w) => { const one = FIELDS[w] ?? (w.length > 4 ? w.replace(/(?<!s)s$/, "") : w); return FIELDS[one] ?? one; });
/** What may follow the field in a title: "Sales Manager" sells, a "Sales Tax Accountant" does not. */
const ROLE_NOUN = /^(shift|floor|team|operations|engineer|developer|manager|lead|leader|analyst|associate|representative|rep|specialist|director|coordinator|consultant|executive|assistant|intern|head|officer|administrator|technician|architect|supervisor|agent|clerk|advisor|adviser|trainer|partner|staff|professional|person|expert|i|ii|iii|iv|\d)$/;

/** The title says it is their trade. What stands after a comma is where they did it ("Receptionist, Finance Department"). */
function titleShows(title: string, s: AskedSkill): boolean {
  const said = fieldWords(title.split(/\s*[,(|/]|\s+[-–—]\s+/)[0]!);
  return (s.known ? [s.name, ...aliasesOf(s.name)] : [s.name]).some((name) => {
    const want = fieldWords(name);
    const at = want.length ? said.findIndex((_, i) => want.every((w, k) => said[i + k] === w)) : -1;
    return at >= 0 && (at + want.length === said.length || ROLE_NOUN.test(said[at + want.length]!));
  });
}

type Use = { sentence: string; since: string | null; /** Taken up at some point in the job, and the line does not say when. */ later: boolean };
/** How this point uses the skill: the sentence ("" when only its title or list names it), or null when it does not. */
function useOf(p: CareerPoint, s: AskedSkill): Use | null {
  const parts = p.text.split(/(?<=[.;!?])\s+|\n+/).flatMap((sentence) => doings(sentence).map((part) => ({ sentence: sentence.trim(), part: part.trim() })));
  const hits = parts.filter(({ part }) => naming(part, s));
  const used = hits.filter(({ part }) => {
    const term = s.known ? findTerms(part).find((t) => t.key === s.key) : null;
    const at = Math.max(0, term ? term.index : part.toLowerCase().indexOf(stem(s.name.split(" ")[0]!.toLowerCase())));
    const before = part.slice(0, at), after = part.slice(at + (term ? term.as.length : s.name.length)).replace(/^\w+/, "");
    const as = term?.as ?? "";
    if (ALSO_A_WORD.test(as) && (!/^[A-Z]/.test(as) || /^-\w/.test(part.slice(at + as.length)))) return false;
    const verb = before.replace(/^\W*(?:(?:I|also|then|currently|\w+ly) )*/i, "");
    if (LOOKED.test(verb) || NOT_OWN.test(before) || NOT_USED_AFTER.test(after) || PEOPLE_AFTER.test(after)) return false;
    // "Replaced React with Vue": the second is used, the first is gone.
    if (/^replac/i.test(verb) && !/\b(with|by|in|using)\b/i.test(verb)) return false;
    return s.known || !FOR_OTHERS.test(before);
  });
  if (used.length) {
    // "Adopted Kubernetes in 2024", "moved the scheduler from Java to Go in 2023": not since the first day of the job.
    const taken = used.find(({ part }) => /\b(adopt|introduc|migrat|mov(ed|ing)|switch|convert|port(ed|ing)|rewr(ote|itten|iting)|replac|roll(ed|ing) out|since (19|20)\d\d)/i.test(part));
    const when = taken && /\b(?:in|since|from|starting|by|during)\s+(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+)?((?:19|20)\d\d)(?:-(\d\d))?\b/i.exec(taken.sentence);
    const month = when?.[3] ?? (when?.[1] ? String(MONTH_NAMES.findIndex((m) => m.toLowerCase() === when[1]!.toLowerCase()) + 1).padStart(2, "0") : null);
    return { sentence: used[0]!.sentence.replace(/;$/, ""), since: when ? `${when[2]}${month ? `-${month}` : ""}` : null, later: !!taken && !when };
  }
  if (titleShows(p.title, s)) return { sentence: "", since: null, later: false };
  if (hits.length) return null;
  return p.skills.some((x) => naming(x, s)) || naming(p.title, s) ? { sentence: "", since: null, later: false } : null;
}
/** The sentence in which this point uses the skill; "" when only its title or skill list names it; null when it does not. */
export const usedIn = (p: CareerPoint, s: AskedSkill): string | null => useOf(p, s)?.sentence ?? null;

type Shown = { point: CareerPoint; words: string; paid: boolean; intern: boolean; /** In the title or the skill list, not only somewhere in the text. */ core: boolean; since: string | null; later: boolean };
const isIntern = (p: CareerPoint) => /\b(intern(ship)?|trainee|apprentice|volunteer|student|co-?op|teaching assistant|working student)\b/i.test(p.title);
const sameOrg = (a: CareerPoint, b: CareerPoint) => !!a.org && !!b.org && normalizeQuestion(a.org) === normalizeQuestion(b.org);

/** The dated jobs and projects that use the skill. A result at an employer counts for the job there. */
export function shownBy(points: readonly CareerPoint[], s: AskedSkill): { dated: Shown[]; undated: CareerPoint[] } {
  const roles = points.filter((p) => p.kind === "role");
  const dated = new Map<CareerPoint, Shown>(), undated: CareerPoint[] = [];
  for (const p of points) {
    const use = useOf(p, s);
    if (!use) continue;
    const words = use.sentence;
    if (p.kind === "certification" || p.kind === "education" || p.kind === "skill") { undated.push(p); continue; }
    const jobs = p.kind === "role" ? [p] : roles.filter((r) => sameOrg(r, p));
    const home = jobs.length === 1 ? jobs[0]! : p;
    // The dates of a repository say when it was open, not when a skill was used.
    if (!home.startDate || (home.source === "github" && home.kind !== "role")) { undated.push(home); continue; }
    const known = dated.get(home);
    // A date, or "moved to it at some point", holds for the whole job, whichever line says it.
    if (known && (use.since || use.later)) { known.since ??= use.since; known.later ||= use.later; }
    if (!known?.words) dated.set(home, { since: use.since ?? known?.since ?? null, later: use.later || !!known?.later, point: home, words, paid: home.kind === "role", intern: isIntern(home), core: (s.known && !FIELD.test(s.name)) || titleShows(home.title, s) || home.skills.some((x) => naming(x, s)) });
  }
  return { dated: [...dated.values()].sort((a, b) => Number(b.paid) - Number(a.paid) || Number(!!b.words) - Number(!!a.words) || (b.point.endDate ?? "9999").localeCompare(a.point.endDate ?? "9999")), undated };
}

/** Months worked: at least, most likely, at most. They differ when dates are years only, or a fact may not count. */
export type Months = { low: number; likely: number; high: number };
type Span = { low: [number, number]; likely: [number, number]; high: [number, number]; sure: boolean };

const monthOf = (now: Date) => now.getUTCFullYear() * 12 + now.getUTCMonth();
function spanOf(start: string, end: string | null, now: Date, sure: boolean): Span | null {
  const read = (d: string) => { const m = /^(\d{4})(?:-(\d{2}))?$/.exec(d); return m ? { y: Number(m[1]) * 12, m: m[2] ? Number(m[2]) - 1 : null } : null; };
  const a = read(start), b = end ? read(end) : null, today = monthOf(now);
  if (!a || (end && !b)) return null;
  const from = a.m === null ? [a.y + 11, a.y + 6, a.y] : [a.y + a.m, a.y + a.m, a.y + a.m];
  const to = !b ? [today - 1, today, today + 1] : b.m === null ? [b.y, b.y + 6, b.y + 12] : [b.y + b.m, b.y + b.m + 1, b.y + b.m + 1];
  const cut = to.map((x, i) => Math.min(x, today + (i === 2 ? 1 : 0)));
  if (cut[2]! < from[2]!) return null;
  const pair = (i: number): [number, number] => [from[i]!, Math.max(from[i]!, cut[i]!)];
  return { low: pair(0), likely: pair(1), high: pair(2), sure };
}

/** Overlapping jobs are counted once. */
function together(spans: [number, number][]): number {
  let total = 0, end = -Infinity;
  for (const [s, e] of [...spans].sort((a, b) => a[0] - b[0])) { total += Math.max(0, e - Math.max(s, end)); end = Math.max(end, e); }
  return total;
}
const monthsOf = (spans: Span[]): Months => ({
  low: together(spans.filter((s) => s.sure).map((s) => s.low)),
  likely: together((spans.some((s) => s.sure) ? spans.filter((s) => s.sure) : spans).map((s) => s.likely)),
  high: together(spans.map((s) => s.high)),
});

export type Counted = { months: Months | null; from: CareerPoint[]; words: string[]; missing: CareerPoint[] };

/** How long the person has used a skill: the periods they gave for it, else the jobs that name it. */
export function countYears(points: readonly CareerPoint[], ask: ExperienceAsk, now = new Date()): Counted {
  points = points.filter((p) => !ask.without.some((w) => `${p.title} ${p.org ?? ""}`.toLowerCase().includes(w)));
  const spans: Span[] = [], from: CareerPoint[] = [], words: string[] = [], missing: CareerPoint[] = [];
  const add = (p: CareerPoint, start: string, end: string | null, sure: boolean, said = "") => {
    const span = spanOf(start, end, now, sure);
    if (!span) { missing.push(p); return; }
    spans.push(span);
    if (sure && !from.includes(p)) { from.push(p); words.push(said); }
  };
  const roles = points.filter((p) => p.kind === "role");
  if (ask.total) {
    for (const p of roles) { if (p.startDate) add(p, p.startDate, p.endDate, !isIntern(p)); else missing.push(p); }
    return { months: spans.length ? monthsOf(spans) : null, from, words, missing };
  }
  for (const s of ask.skills) {
    const { dated, undated } = shownBy(points, s);
    // Only a line that names the skill can give its dates: "JavaScript, 2021-01 to 2024-03" says nothing of Java.
    const periodOf = (p: CareerPoint) => {
      const text = p.text.split(/[\n;.!?]/).filter((line) => naming(line, s)).join("\n");
      return (s.known ? [s.name, ...aliasesOf(s.name)] : [s.name]).map((n) => skillPeriod({ ...p, text }, n)).find(Boolean) ?? null;
    };
    const own = points.filter((p) => periodOf(p));
    for (const p of own) { const period = periodOf(p)!; add(p, period.startDate, period.endDate, !ask.professional || (p.kind === "role" && !isIntern(p))); }
    for (const d of dated) if (!own.includes(d.point)) {
      const since = d.since && d.since > d.point.startDate! && (!d.point.endDate || d.since <= d.point.endDate) ? d.since : null;
      add(d.point, since ?? d.point.startDate!, d.point.endDate, d.paid && d.core && (!d.later || !!since) && !(ask.professional && d.intern), d.words);
    }
    missing.push(...undated.filter((p) => p.kind === "role"));
    // A job that names the tool, but not clearly as their own work, may count too: then the number is not sure.
    for (const p of roles) if (s.known && p.startDate && !own.includes(p) && !dated.some((d) => d.point === p) && naming(p.text, s)) add(p, p.startDate, p.endDate, false);
    // A trade ("sales") and not a tool: another job may well have been the same trade under another title.
    if (!s.known && !/\b[A-Z]{3,}\b|\d/.test(s.name) && (dated.length || own.length)) for (const p of roles) if (p.startDate && !own.includes(p) && !dated.some((d) => d.point === p)) add(p, p.startDate, p.endDate, false);
  }
  return { months: spans.length ? monthsOf(spans) : null, from, words, missing };
}

// ---- options that are ranges of years ----------------------------------------------------------------------------------

type Range = { option: string; lo: number; hi: number; from: number; to: number };

/** Options such as "Less than 1 year", "3-5 years", "10+" in months. Null when one of them holds a number it cannot read. */
export function readRanges(options: readonly string[]): Range[] | null {
  const out: Range[] = [];
  for (const option of options) {
    const inside = /\(([^)]*\d[^)]*)\)/.exec(option)?.[1] ?? option;
    const o = inside.toLowerCase().replace(/[–—−]/g, "-").replace(/\bof (?:\w+ ){0,3}experience\b|\bexperience\b/g, "").trim();
    if (!/\d/.test(o)) continue;
    const months = /\bmonths?\b|\bmos?\b/.test(o);
    if (months && /\byears?\b|\byrs?\b/.test(o)) return null;
    const unit = months ? 1 : 12;
    const t = o.replace(/\b(years?|yrs?|months?|mos?)\b\.?/g, "").replace(/\s+/g, " ").trim();
    let m: RegExpExecArray | null;
    const push = (from: number, to: number, hi = to) => out.push({ option, lo: from * unit, hi: hi * unit, from, to });
    if ((m = /^(?:less than|under|fewer than|below|<)\s*(\d+)$/.exec(t))) push(0, Number(m[1]));
    else if ((m = /^up to (\d+)$/.exec(t))) push(0, Number(m[1]));
    else if ((m = /^(?:more than|over|above|greater than|at least|>=?|≥)\s*(\d+)$/.exec(t) ?? /^(\d+)\s*(?:\+|plus|or more|and (?:up|above|over|more)|or (?:above|over))$/.exec(t))) push(Number(m[1]), Infinity);
    else if ((m = /^(?:between )?(\d+)\s*(?:-|to|and)\s*(?:less than |<)?(\d+)$/.exec(t))) push(Number(m[1]), Number(m[2]));
    else if ((m = /^(\d+)$/.exec(t))) { if (Number(m[1]) > 0) push(Number(m[1]), Number(m[1]), Number(m[1]) + 1); }
    else return null;
  }
  if (out.length < 2) return null;
  // "0-2" next to "3-5": someone with two and a half years has completed two.
  for (const r of out) {
    const next = Math.min(...out.map((x) => x.lo).filter((lo) => lo > r.lo));
    if (Number.isFinite(next) && Number.isFinite(r.hi) && next > r.hi) r.hi = next;
  }
  return out;
}

/** The one range that holds every number the facts allow, and the one that holds the likely number. */
export function pickRange(options: readonly string[], months: Months): { sure: string | null; likely: string | null } {
  const ranges = readRanges(options) ?? [];
  const holds = (r: Range, x: number) => x >= r.lo && x < r.hi;
  const sure = ranges.filter((r) => holds(r, months.low) && holds(r, months.high));
  // "2-4" and "4-6" both hold four years: whoever is right at it chooses.
  const shared = ranges.some((r) => ranges.some((o) => o !== r && o.from === r.to && Math.abs(o.lo - months.likely) <= 2));
  const touching = ranges.filter((r) => holds(r, months.low) || holds(r, months.high));
  return { sure: !shared && sure.length === 1 && touching.length === 1 ? sure[0]!.option : null, likely: ranges.find((r) => holds(r, months.likely))?.option ?? null };
}

/** A number of years the person gave, as one of these ranges. Null when it is on the edge of two. */
export function rangeForNumber(options: readonly string[], years: number): string | null {
  const hits = (readRanges(options) ?? []).filter((r) => years >= r.from && years <= r.to && !(/less than|under|<|fewer|below/i.test(r.option) && years === r.to));
  return hits.length === 1 ? hits[0]!.option : null;
}

const inWords = (months: number): string => {
  if (months < 12) return `${Math.max(1, Math.round(months))} month${Math.round(months) > 1 ? "s" : ""}`;
  const y = Math.round((months / 12) * 10) / 10;
  return `${y} year${y === 1 ? "" : "s"}`;
};

// ---- the answer --------------------------------------------------------------------------------------------------------

/** The option that says yes and no more ("Yes, 5+ years" says more), or null. A lone box to tick is a yes. */
export function plainYes(f: Pick<SlotField, "type" | "options">): string | null {
  if (!f.options.length) return f.type === "boolean" || f.type === "checkbox" ? "Yes" : null;
  const yes = f.options.filter(isYes);
  return yes.length === 1 && /^\W*(yes|true|y)\b[\s,.:;!-]*(i (do|have|am|did|can))?\W*$/i.test(yes[0]!) ? yes[0]! : null;
}

export type ExperienceAnswer = { value?: string; basis: string[]; suggestion?: string; reason?: string };

const listOf = (xs: string[], or = false) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} ${or ? "or" : "and"} ${xs.at(-1)}` : xs[0] ?? "");
/** "Built the dashboard." as something the person says; other sentences stay as they are written. */
const FIRST_WORD = /^(built|led|ran|wrote|cut|grew|made|won|taught|drove|shipped|set|kept|took|began|gave|brought|sold|[a-z]+ed)$/i;
export const sayIt = (words: string): string => { const w = words.trim().replace(/[.;]$/, ""); const first = w.split(" ")[0] ?? ""; return FIRST_WORD.test(first) ? `I ${first.toLowerCase()}${w.slice(first.length)}.` : `${w}.`; };

/** The answer the facts give to a question about experience, or what to ask with. */
export function answerExperience(ask: ExperienceAsk, f: Pick<SlotField, "type" | "options">, points: readonly CareerPoint[], now = new Date()): ExperienceAnswer {
  // What is asked beyond the skill: how much counts is theirs to weigh; anything else ("pediatric") may not be true at all.
  const judged = ask.extra.every((w) => JUDGED.test(w));
  const name = listOf(ask.skills.map((s) => s.name), !ask.all) || "work";
  const box = f.type === "text" || f.type === "textarea" || f.type === "number";
  const yesOption = plainYes(f);

  if (ask.kind === "have" && ask.atLeast === null) {
    const shown = ask.skills.map((s) => ({ s, ...shownBy(points, s) }));
    const counts = shown.map(({ dated }) => dated.filter((d) => d.core && (!ask.professional || (d.paid && !d.intern))));
    const enough = ask.all ? counts.every((c) => c.length) : counts.some((c) => c.length);
    const best = counts.flatMap((c) => c.slice(0, 1));
    const basis = [...new Set(best.map((d) => basisLine(d.point, d.words || `lists ${name}`)))];
    if (!enough) {
      const other = shown.flatMap(({ dated, undated }) => [...dated.map((d) => d.point), ...undated]);
      const missing = listOf(shown.filter((_, i) => !counts[i]!.length).map(({ s }) => s.name), !ask.all);
      if (!other.length || (ask.all && shown.some((x) => !x.dated.length && !x.undated.length))) return { basis: [], reason: `Your résumé does not show ${missing}` };
      // A course, a certificate or a project of their own is not the experience asked about: shown, but no yes offered.
      const listed = !ask.professional && !ask.extra.length && !shown.some((x) => x.dated.length) && other.every((p) => p.kind !== "certification" && p.kind !== "education");
      return { basis: other.slice(0, 2).map((p) => basisLine(p)), ...(listed ? { suggestion: yesOption ?? (box ? "Yes" : undefined) } : {}), reason: ask.professional && shown.some((x) => x.dated.some((d) => d.core)) ? `Your résumé shows ${missing} only in a project or an internship` : shown.some((x) => x.dated.length) ? `Your résumé mentions ${missing}, but not clearly as your own work` : `Your résumé names ${missing}, but not in a job or project with dates` };
    }
    if (ask.extra.length) return { basis, ...(judged && yesOption ? { suggestion: yesOption } : {}), reason: `Your résumé shows ${name}, but only you can say the rest` };
    if (!box) return yesOption ? { value: yesOption, basis } : { basis, reason: "None of the options is a plain yes" };
    const d = best[0]!;
    return { value: `Yes. ${headerOf(d.point)}${d.words ? `: ${sayIt(d.words)}` : "."}`, basis };
  }

  const { months, from, words, missing } = countYears(points, ask, now);
  const basis = from.map((p, i) => basisLine(p, words[i]));
  const what = ask.total ? "work" : name;
  if (!months) return { basis: [], reason: missing.length ? `Your résumé has no dates for ${what}` : `Your résumé does not show ${what} in a dated job` };
  const about = `Your résumé shows about ${inWords(months.likely)} of ${what}`;
  if (ask.atLeast !== null) {
    if (!missing.length && !ask.extra.length && months.low >= ask.atLeast * 12 && !(ask.all && ask.skills.length > 1)) return yesOption || box ? { value: yesOption ?? "Yes", basis } : { basis, reason: about };
    return { basis, reason: about, ...(judged && months.low >= ask.atLeast * 12 && yesOption ? { suggestion: yesOption } : {}) };
  }
  const whole = String(Math.floor(months.likely / 12));
  const unsure = missing.length ? `${about}, but one of the jobs has no dates`
    : ask.extra.length ? `${about}; only you know how much of it counts`
    : ask.all && ask.skills.length > 1 ? `${about} for all of them together`
    : !from.length ? `${about}, but it does not say for how long`
    : months.high - months.low > 3 ? `${about}, but the dates leave room for more or less` : null;
  // With years only ("2019 to 2022") the number is loose, yet a wide option may still hold all of it.
  const loose = !missing.length && !ask.extra.length && from.length > 0 && !(ask.all && ask.skills.length > 1);
  if (f.options.length) {
    const { sure, likely } = pickRange(f.options, months);
    if (sure && loose) return { value: sure, basis };
    return { basis, ...(likely && judged ? { suggestion: likely } : {}), reason: unsure ?? `${about}, which is at the edge of an option` };
  }
  if (f.type === "boolean") return { basis, reason: about };
  const long = f.type === "textarea" || ask.describe;
  if (!unsure && long && months.high - months.low <= 3 && from.length) return { value: `About ${inWords(months.likely)}: ${from.map(headerOf).join("; ")}.`, basis };
  const settled = Math.floor(months.low / 12) === Math.floor(months.high / 12) && months.low >= 12;
  if (loose && !long && settled) return { value: whole, basis };
  return { basis, ...(judged ? { suggestion: months.likely < 12 ? (f.type === "number" ? "0" : "Less than 1") : whole } : {}), reason: unsure ?? about };
}
