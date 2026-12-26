/**
 * Profile slots: what a form field asks about the person, decided deterministically from the field's name, id,
 * autocomplete, label, legend and placeholder, and the value each slot takes from the profile. Pure, no I/O.
 *
 * A slot never invents a value. Legal slots (work authorisation, sponsorship, criminal history, relocation, start date, age,
 * consent) come only from the profile; when the profile has no answer they become a pending question. Pay expected comes
 * from the posting first (pay.ts). Equal opportunity slots use the profile's choice, else the form's own "decline to self-identify" option.
 */
import type { CareerPoint, PendingQuestion } from "@norinote/shared";
import { parseLocation, parseWorkAuthMap, type JobPay } from "@norinote/shared";
import { authFor, CITIZENSHIP_QUESTION, countriesIn, countryCode, defaultAnswer, employerSupport, homeCountry, UNKNOWN_COUNTRY, workCountryIn, type Facts } from "./defaults.js";
import { finishedDegree } from "./experience.js";
import { PAY_HISTORY, payAnswer } from "./pay.js";
import { isNo, isYes, matchOption, normalizeQuestion } from "./text.js";

export const SLOTS = [
  "first_name", "last_name", "full_name", "preferred_name", "email", "phone", "phone_country",
  "linkedin", "github", "website", "social", "location", "city", "state", "country", "zip", "address",
  "resume", "resume_text", "cover_letter", "current_company", "current_title", "school", "degree", "discipline",
  "pronouns", "hear_about", "notice", "onsite", "prior_employer",
  "work_auth", "sponsorship", "criminal", "salary", "relocation", "start_date", "age", "consent", "sms_consent",
  "eeo_gender", "eeo_race", "eeo_hispanic", "eeo_veteran", "eeo_disability", "eeo_orientation", "eeo_signature",
  "history", "custom",
] as const;
export type Slot = (typeof SLOTS)[number];

/** Answered only from the profile (pay expected: from the posting first). Without that a pending question, never a model guess. */
export const LEGAL_SLOTS: ReadonlySet<Slot> = new Set<Slot>(["work_auth", "sponsorship", "criminal", "salary", "relocation", "start_date", "age", "consent"]);
export const EEO_SLOTS: ReadonlySet<Slot> = new Set<Slot>(["eeo_gender", "eeo_race", "eeo_hispanic", "eeo_veteran", "eeo_disability", "eeo_orientation"]);

/**
 * Asked in many wordings and answered from one thing the person told Nori once. When the profile cannot answer, the
 * person's own saved answer to the same question may; a model never does.
 */
export const STANDING_SLOTS: ReadonlySet<Slot> = new Set<Slot>(["notice", "onsite", "prior_employer"]);

export type FieldType = "text" | "email" | "tel" | "url" | "number" | "date" | "textarea" | "select" | "multiselect" | "radio" | "checkbox" | "boolean" | "file" | "location";

/** What the planner knows about one field, from the job system's schema or from the page. */
export type SlotField = {
  /** Stable key: the field's name or id (`question_123`, `urls[LinkedIn]`, `_systemfield_email`, a uuid on Ashby). */
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  options: string[];
  name?: string | null;
  id?: string | null;
  autocomplete?: string | null;
  placeholder?: string | null;
  /** Help text the form shows with the question (Greenhouse's description), as plain text. */
  description?: string | null;
  /** Where the field sits: the main form, an EEO block, a compliance block. */
  section?: "main" | "eeo" | "compliance" | null;
};

const lc = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();

/** Exact keys the supported job systems use for their standard fields (stable across postings). */
const KEY_SLOTS: Record<string, Slot> = {
  first_name: "first_name", last_name: "last_name", preferred_name: "preferred_name", email: "email", phone: "phone",
  resume: "resume", resume_text: "resume_text", cover_letter: "cover_letter", cover_letter_text: "resume_text",
  location: "location", "candidate-location": "location", "location-input": "location",
  // Greenhouse US EEOC block
  gender: "eeo_gender", race: "eeo_race", hispanic_ethnicity: "eeo_hispanic", veteran_status: "eeo_veteran", disability_status: "eeo_disability",
  // Lever
  name: "full_name", org: "current_company", pronouns: "pronouns", "urls[linkedin]": "linkedin", "urls[github]": "github",
  "urls[twitter]": "social", "urls[portfolio]": "website", "urls[other website]": "website", "urls[other]": "website", "urls[website]": "website",
  "eeo[gender]": "eeo_gender", "eeo[race]": "eeo_race", "eeo[veteran]": "eeo_veteran", "eeo[disability]": "eeo_disability",
  "consent[store]": "consent", "consent[marketing]": "consent",
  "eeo[disabilitysignature]": "eeo_signature", "eeo[disabilitysignaturedate]": "eeo_signature",
  // Ashby
  _systemfield_name: "full_name", _systemfield_email: "email", _systemfield_phone: "phone", _systemfield_resume: "resume",
  _systemfield_location: "location", _systemfield_linkedin: "linkedin", _systemfield_github: "github", _systemfield_website: "website",
  _systemfield_eeoc_gender: "eeo_gender", _systemfield_eeoc_race: "eeo_race", _systemfield_eeoc_veteran_status: "eeo_veteran",
  _systemfield_recording_consent: "consent",
  smsconsent: "sms_consent", whatsappconsent: "sms_consent", communicationconsent: "sms_consent",
};

const AUTOCOMPLETE_SLOTS: Record<string, Slot> = {
  "given-name": "first_name", "family-name": "last_name", name: "full_name", email: "email", tel: "phone", "tel-national": "phone",
  "address-level2": "city", "address-level1": "state", "postal-code": "zip", "country-name": "country", country: "country",
  "street-address": "address", "address-line1": "address", organization: "current_company", "organization-title": "current_title", url: "website",
};

const isText = (f: SlotField) => !["select", "multiselect", "radio", "checkbox", "boolean", "file"].includes(f.type) && f.options.length === 0;
const isChoiceLike = (f: SlotField) => !isText(f) && f.type !== "file";
const shortLabel = (f: SlotField) => lc(f.label).length <= 60;
const notProse = (f: SlotField) => !/\b(tell us|describe|explain|share|why|how (are|do|did|would))\b/.test(lc(f.label));

/** Asks whether the person can come to the office, not where they live, travel or how they work today. */
const ONSITE = /\b(on-?site|hybrid|in[- ]office|in[- ]person)\b|\b(work|working) (from|in|out of) (the|our|your|one of our|an?) ([\w']+ ){0,3}offices?\b|\boffice\(s\)|\d+\s+days?\s+(a|per|each)\s+week\b/;
const CAN_YOU = /\b(are|would|will|can) you\b.{0,40}\b(able|willing|available|comfortable|open|work|commit|accommodate|do this)\b/;
const NOT_ONSITE = /\b(proficien\w*|performing|patients?|provider|travel|shifts?|overtime|weekends?|nights?|on-?call|(live|living|reside|residing) (in|near|within)|currently|already|have you|experience|authori[sz]|sponsor|visa|citizen|salary|clearance|remote(ly)?|drug|lift|pounds|lbs)\b/;
const isOnsite = (f: SlotField) => { const l = lc(f.label); return isChoiceLike(f) && (f.options.length === 0 || f.options.some(isYes)) && CAN_YOU.test(l) && !NOT_ONSITE.test(l); };

/** Asks about past or present work for one company. Its affiliates, agencies and people there are other questions. */
const PRIOR_EMPLOYER = /\b(have|had|did|were|are) you\b.{0,60}\b(work(ed)?|employ(ed|ee))\b/;
const NOT_PRIOR_EMPLOYER = /subsidiar|affiliat|acquired|family of compan|\bagency|temporary|vendor|relative|friend|family|spouse|referr|government|military|interview|\bappl(y|ied)\b|competitor|client|customer|partner|non-?compete|authori[sz]|eligible|years|if yes/;

/** "Are you currently located in the United States?" and nothing more: a second condition ("or willing to move", "in Texas") is the person's. */
const LIVES_IN = /^(?:are you|do you) (?:currently |presently )?(?:physically )?(?:located|based|living|residing|live|reside) (?:with)?in (?:the )?([a-z. ]{2,30}?)\??$/;
/** The country such a question names in full. "CA" may be California, and living in the EU is not one country: neither counts. */
function livesInAsked(label: string): string | null {
  const place = lc(label).replace(/\*/g, "").trim().match(LIVES_IN)?.[1]?.trim();
  if (!place || (place.length < 4 && !/^(us|usa|uk)$/.test(place))) return null;
  const code = place === "u.s." || place === "u.s" ? "US" : countryCode(place);
  return code === "EU" ? null : code;
}

const NOT_ABOVE = /\bif (it (was|is) |they (were|are) )?not (already )?(indicated|listed|mentioned|included|shown|given)\b/;
const FUTURE_PLACE = /what will your (work(ing)? )?location be|where (you will|you['’]ll) be (located|based|living|working)|(city|country|state|where) will you be (working|based|located|living)/;
export const asksFuturePlace = (f: SlotField) => isText(f) && FUTURE_PLACE.test(lc(f.label));
const DATED_MOVE = /\buntil\b.{0,80}\breloca|\breloca.{0,80}\buntil\b/;
/** Theirs to say, whatever a model reads in the facts: a box for what stood in no list above, and a move with dates. */
export const onlyTheirs = (f: SlotField) => (isText(f) && NOT_ABOVE.test(lc(f.label))) || DATED_MOVE.test(lc(f.label));
const WHOLE_ADDRESS = /\bcity\b.{0,12}\bstate\b.{0,12}\b(zip|postal)\b/;
const VISA_HEADING = /^visa status\W+are you (currently |legally )*(authori[sz]ed|eligible) to work\b/;

/** Label rules, in order; the first that matches wins. */
const LABEL_RULES: [RegExp, Slot, ((f: SlotField) => boolean)?][] = [
  // A free-text follow-up ("If yes, what type of sponsorship?", "If other, please explain") is its own question.
  [/^(if ["“”']?(yes|so|not|other|applicable|you (answered|selected|chose|checked))|please (explain|elaborate|specify|provide (more|further|additional)))\b/, "custom", isText],
  // "School names, if not indicated above" only matters when the box above did not take the answer.
  [NOT_ABOVE, "custom", isText],
  // "Can you work in Austin until March and then relocate until June?" is a plan with dates, not a willingness.
  [DATED_MOVE, "custom"],
  [/cover letter/, "cover_letter", (f) => f.type === "file" || f.type === "textarea"],
  [/\b(resume|cv|résumé|curriculum vitae)(?!\p{L}|\p{N}|_)/u, "resume", (f) => f.type === "file"],
  [/^(resume|cv)\b.*\b(text|paste)|paste (your )?(resume|cv)/, "resume_text"],
  [/\b(record(ed|ing|s)?|transcri\w+|note-?tak(er|ing))\b/, "consent", (f) => isChoiceLike(f) && f.options.length <= 3 && /\binterviews?\b/.test(lc(f.label)) && /\b(can|may|consent|approval|approve|agree|allow|permission)\b/.test(lc(f.label)) && !/\bhave you\b/.test(lc(f.label))],
  // "Visa status - Are you authorized to work in the US?" is a yes or no about working, whatever its heading says.
  [VISA_HEADING, "work_auth", (f) => isChoiceLike(f) && !/sponsor/.test(lc(f.label))],
  [/\bsponsor|sponorship|\bvisa\b|h-?1b|file an? (petition|application) .{0,40}immigration|employment[\s-]+based immigration/, "sponsorship"],
  [/authori[sz](ed|ation) to (lawfully |legally )?work|work authori[sz]ation|legally (authori[sz]ed|eligible|able|permitted)|eligible to work|right to work|work permit|employment eligibility|legal(ly)? (right|entitled) to work|work authori[sz]ed/, "work_auth", (f) => !/^i (understand|acknowledge) that\b/.test(lc(f.label))],
  [/^(are|is) you (a |an )?[a-z .]{0,30}(citizen|permanent resident|green card holder|u\.? ?s\.? person)\b/, "work_auth", isChoiceLike],
  // Consenting to a background check is an attestation, not an answer about the person's record.
  [/\b(consent|agree|authori[sz]e|acknowledge)\b.{0,60}\bbackground (check|screen)|\bbackground (check|screen).{0,60}\b(consent|authori[sz]ation|disclosure)\b/, "consent", (f) => f.type === "checkbox" || f.type === "boolean" || f.options.length <= 3],
  [/\bwilling to (undergo|submit to|complete|consent to|allow .{1,60}\b(do|run|conduct|perform)) (a |an )?background (check|screen)/, "consent", (f) => isChoiceLike(f) && f.options.length <= 3],
  [/convicted|criminal|felony|misdemeanou?r|background check.*(pass|consent)|pass (a |the )?background check|arrest/, "criminal"],
  [/salary|compensation|pay (expectation|range|requirement)|(desired|expected) (hourly )?(pay|rate)|rate expectation|\bote\b/, "salary"],
  [ONSITE, "onsite", isOnsite],
  [/relocat/, "relocation", (f) => notProse(f) && !/\b(have|did) you\b.{0,30}\brelocated\b/.test(lc(f.label)) && !/address from which|where (do|will) you|plan on working from|currently based within|commuting distance/.test(lc(f.label))],
  [/notice period|how much notice|weeks('|’)? (of )?notice|notice (do|are|would) you/, "notice", (f) => !/non-?compete|non-?solicit|garden(ing)? leave/.test(lc(f.label))],
  [/start date|when are you (able|available|ready) to (start|begin|join)|when (can|could|would) you be (able|available|ready) to (start|begin|join)|when (can|could|would) you (start|begin|join)|earliest (possible )?(start|date|availab)|earliest .{0,30}\bstart|available to (start|begin)|availability to start|when would be your availability|how soon .{0,25}(start|begin|join)|available for full[- ]time/, "start_date"],
  [/(18|eighteen)( years)?( of age| years old| or older)|\bover 18\b|at least 18|legal (working )?age/, "age", (f) => !/\b(under|below|younger)\b/.test(lc(f.label)) || /\b(over|older|at least|above)\b/.test(lc(f.label))],
  [/\b(pronoun)/, "pronouns"],
  [/sms|text messages?|whatsapp/, "sms_consent", (f) => f.options.length > 0 || f.type === "checkbox" || f.type === "boolean"],
  [/hispanic|latin[oax]/, "eeo_hispanic"],
  [/\bveteran|military (service|status)|protected veteran|served in the (military|armed forces)/, "eeo_veteran"],
  // "Can you perform the essential functions, with or without accommodation?" is about the job, though its note mentions disability.
  [/essential (job )?(functions|duties)/, "custom"],
  [/disabilit/, "eeo_disability"],
  [/^gender identity|self-identification of gender/, "eeo_gender"],
  [/sexual orientation|lgbtq|transgender/, "eeo_orientation"],
  [/\bgender\b|\bsex\b/, "eeo_gender"],
  [/\brace\b|ethnic/, "eeo_race"],
  [/(i )?(consent|agree|agreeing|acknowledge|certify|confirm|accept)\b.*(privacy|data|information|processing|terms|policy|retain|collect|store|accurate|true|notetaker|record|arbitration|artificial intelligence|\bai\b|future (roles|positions|openings|opportunities)|talent (pool|community))|privacy (policy|notice)|personal data protection|gdpr|consent to (contact|be contacted)|has my consent|^i (confirm|acknowledge) (that )?i have read/, "consent", (f) => f.type === "checkbox" || f.type === "boolean" || f.options.length <= 3],
  [PRIOR_EMPLOYER, "prior_employer", (f) => isChoiceLike(f) && f.options.length > 0 && !NOT_PRIOR_EMPLOYER.test(lc(f.label))],
  [/(hear|heard|learn(ed)?|find|found) (out )?about (us|this|the|our|[a-z]+\?)|how did you (find|hear|learn|discover|come across)|where did you (first )?(hear|find|see|learn)|referral source|source of (this )?application/, "hear_about"],
  [/linkedin/, "linkedin"],
  [/github|samples of (your )?code|code samples/, "github", (f) => f.type !== "file"],
  [/^x$|twitter|\bx\.com\b|\bx (handle|profile|url)\b|mastodon|bluesky|dribbble|behance|stack ?overflow|facebook|instagram/, "social", (f) => isText(f) && (shortLabel(f) || /url|profile|handle|username|link/.test(lc(f.label)))],
  // Somebody else's name, email and phone; and a reason is not the company's name.
  [/\b(references?|referees?)\b/, "custom", (f) => isText(f) && /\b(names?|e-?mails?|phones?|contacts?|details|provide|list)\b/.test(lc(f.label))],
  [/\b(reasons?|why)\b.{0,40}\b(leav\w+|left)\b/, "custom"],
  [/e-?mail/, "email", isText],
  [/preferred (first )?name|nickname|name you go by|(like|want|wish|prefer) to be called|name you('d| would)? prefer/, "preferred_name"],
  [/^(\[?\(?optional\)?\]? )?preferred full name/, "full_name"],
  [/^(what is your |your )?(legal )?(first|given) name|^forename/, "first_name"],
  [/^(what is your |your )?(legal )?(last|family) name|^surname/, "last_name"],
  [/^(your )?(full |legal |complete )?name$|^full name|^legal name|^what is your legal name\??$|^name \(|what is your full legal name|^(please (list|enter|provide|state|give) )?(your )?(full )?(legal )?first and last( legal)? name\b|\bfull legal (birth )?name\b/, "full_name"],
  [/^(phone|mobile|telephone|cell)( number)?$|^(your |best )?(phone|mobile)|phone number/, "phone", isText],
  [/website|portfolio|personal (site|url|page)|^url$|\bblog\b|^where can we (learn more about you|see your work)/, "website", isText],
  [/(current|most recent|present)\)? (company|employer|organi[sz]ation)|(current|most recent).{0,20}\b(company|employer)\b|^company( name)?$|^employer$/, "current_company", (f) => isText(f) && notProse(f) && !/^(do|does|are|is|have|has|may|can|will|would)\b|non-?compete|non-?solicit/.test(lc(f.label))],
  [/(current|most recent|present) (job )?(title|role|position)|^(job )?title$|^current job$/, "current_title", (f) => isText(f) && shortLabel(f) && notProse(f)],
  [/^(school|university|college|institution)( name)?$|school name|university name|(name of|which) (school|university|college)|^school\b|which university/, "school", (f) => !/\b(date|year|month|when|gpa|graduat\w*|address|city|state|country|phone|website|start|end)\b/.test(lc(f.label))],
  [/^degree\b|(highest|most recent) (level of )?(formal )?(degree|education)|degree (type|level|obtained)/, "degree", (f) => !/\b(date|year|month|when|gpa)\b/.test(lc(f.label))],
  [/^(discipline|major|field of study|area of study)s?\s*(?=$|[:?(/,&-]|\b(or|and|field|discipline|in)\b)/, "discipline"],
  [/address( line)? ?2|\bline ?2\b|apartment|\bapt\b|\bsuite\b/, "custom", (f) => !WHOLE_ADDRESS.test(lc(f.label))],
  [WHOLE_ADDRESS, "address", isText],
  [/^what is your (current |full |complete |home |mailing |physical |street )*address\??$/, "address", isText],
  [/street address|address( line)? ?1|^address$|^(mailing|home|residential) address/, "address"],
  [/\b(zip|postal)( code)?\b/, "zip"],
  [/^(current |home )?city ?(and|&|\/|,) ?(state|province)\b/, "location", isText],
  [/^city\b|^current address \(city\)/, "city"],
  // A state/province field, but not a compound "City, State/Province & Country" question, which is the person's whole
  // location and belongs to the location slot below.
  [/^(state|province)\b|state ?\/ ?province/, "state", (f) => !/^state\s+(your|the|why|how|any|licen[cs]e|issued|of (birth|issue|licen))/.test(lc(f.label)) && (/^(state|province)\b/.test(lc(f.label)) || !/\bcity\b|location|where are you/i.test(lc(f.label)))],
  [/^current address \(state\)|^(in )?(which|what) (u\.?s\.? )?state( or (canadian )?(province|territory)(\/territory)?| ?\/ ?province)? (do|are) you (currently |presently )?(live|reside|located|based|living|residing)( in)?\??$/, "state"],
  [LIVES_IN, "country", (f) => livesInAsked(f.label) !== null],
  // "Are you located in Canada or the US?" over a menu of countries asks which one.
  [/^are you (currently |presently )?(located|based|living|residing) in\b.*\bor\b/, "country", (f) => f.options.length > 1 && !f.options.some((o) => isYes(o) || isNo(o)) && f.options.every((o) => /^other\b/i.test(o) || countryCode(o) !== null)],
  [/^country\b|country of residence|which country|^what is your country\b|country (do you|where you) (live|reside)|country (in which|where) you are (located|based)|what country are you (based|located)|country are you applying from/, "country", (f) => !asksJobCountry(f.label) && !/work|citizen|authori/.test(lc(f.label))],
  [FUTURE_PLACE, "location", isText],
  [/^(current )?location\b|location \(city\)|where are you (currently )?(based|located)|where (do you|will you) (currently )?(live|plan on working|plan to work)|from where do you (intend|plan) to work|address from which you plan|what is your (current )?location|current (city|address)|city and state/, "location", notProse],
];

// Current service transition is a screening question, not a veteran self-identification choice.
export const isServiceTransition = (label: string) => /\btransitioning service member\b/i.test(label);

/** "What country are you applying to?" asks where the job is, not where the person lives ("... applying from?"). */
export const asksJobCountry = (label: string) => /\bcountry\b.{0,30}\bappl(y|ying|ied)\b(?!.{0,20}\bfrom\b)/i.test(label) && !/authori[sz]|sponsor|visa|citizen|legal|eligib|permit|\b(city|state|office|location)\b/i.test(label);

/**
 * A question about work with a tool or a trade ("experience with GitHub Actions?", "portfolio management") only shares a word
 * with the box for a link or a contact: the person's own link is not its answer.
 */
const LINK_SLOTS: ReadonlySet<Slot> = new Set<Slot>(["linkedin", "github", "website", "social", "email", "phone"]);
const ABOUT_WORK = /\b(experience|years?|proficien\w*|familiar\w*|comfortable|knowledge|skills?|how (do|did|would|have|many|much)|have you|worked|manag\w+|marketing|campaigns?|actions|development|deploy\w*|describe)\b/;
export const asksAboutWork = (label: string) => ABOUT_WORK.test(lc(label));

const PERSON_DETAIL = String.raw`(full |first |last |work |corporate |company )?(names?|e-?mails?|phone|contact|title)`;
const ANOTHER_PERSON = new RegExp([
  String.raw`\breferr(ed|er|ing)\b`, String.raw`\breferral('s)? ${PERSON_DETAIL}\b`, String.raw`\b(indicate|specify|tell us|list|share|state) (by )?(who|whom)\b`, String.raw`\b(by whom|who referred)\b`,
  String.raw`\btheir ${PERSON_DETAIL}\b`, String.raw`\b(manager|supervisor|recruiter|references?|spouse|partner|parent|guardian|friend|relative|family member|employee|emergency contact)('s)?\b.{0,25}\b${PERSON_DETAIL}\b`,
  String.raw`\b${PERSON_DETAIL}( numbers?| address(es)?)? (of|for) (the |your |any |an? )?(\w+ ){0,2}(employee|person|referrer|recruiter|friend|manager|supervisor|reference|spouse|partner|parent|relative|colleague|employer|school)\b`, String.raw`\bemergency\b`,
  String.raw`\bnames? of (the |your |any |an? )?(\w+ )?(employee|person|referrer|recruiter|friend|manager|supervisor|relative|family member)`, String.raw`\bemergency contact\b`, String.raw`\bindicou\b|\bindica[cç][aã]o\b|\brefiri[oó]\b`,
].join("|"));
/**
 * A box about someone else: who referred the person, a manager, an emergency contact. It shares its words with the person's own
 * name, email and phone, which are never its answer. "How did you hear about us (referral, ...)?" is about the person.
 */
export function asksAboutAnotherPerson(f: SlotField): boolean {
  const label = lc(f.label).replace(/\*/g, "").trim();
  if (/^(were|are|have) you (been )?(personally )?referred\b/.test(label)) return true;
  if (!isText(f) || /^(how|where) (did|have) you\b/.test(label)) return false;
  return ANOTHER_PERSON.test(label) || /^if\b.{0,80}\b(employee|someone|referral)\b/.test(label);
}

/** Deterministic slot for a field, or "custom" when nothing identifies it. */
/** One box to tick under a long statement ("We are an equal opportunity employer ... I understand"): it asks nothing about gender or service, whatever it mentions. */
export const isNoticeToTick = (f: Pick<SlotField, "label" | "options">) => f.options.length === 1 && f.label.length > 200 && /\b(understand|acknowledge|agree|accept|confirm)\b/i.test(f.options[0]!);

const TRADE = /\b(years?|experience) (of|with|in|using|processing|managing|handling)\b|\bhow many years\b/;
const PLACE_OF = /\b(birth|born|last|previous|former|prior|job|employer|school|university|company|office|licen[cs]e)\b/;
/** Words that make a label a question about something else than the fact its other words name ("How long at your current employer?"). */
const SOMETHING_ELSE: Partial<Record<Slot, RegExp>> = {
  current_company: /\b(how|why|when|reasons?|responsibilit\w*|duties|enjoy|like|number|size|employees|address|phone|website|years?|dates?|start|end|salary|industry|city|location|supervisor|manager|contact|accomplish\w*|achieve\w*|about|working on)\b/,
  current_title: /\b(how|why|when|people|report\w*|enjoy|like|responsibilit\w*|duties|number|years?|dates?|start|end|salary|industry|about|accomplish\w*|achieve\w*|manager'?s|supervisor)\b/,
  location: PLACE_OF, city: PLACE_OF, state: PLACE_OF, country: /\b(birth|born|last|previous|former|prior|citizenship|nationality)\b/,
  salary: TRADE, sponsorship: TRADE, work_auth: TRADE, relocation: TRADE,
  start_date: /\b(current|previous|last|most recent|former|prior|present) (job|position|role|employer|employment|company)\b/,
};

export function classifySlot(f: SlotField): Slot {
  const keys = [f.key, f.name, f.id].filter((k): k is string => !!k).map((k) => k.toLowerCase());
  // Ashby's name entry is keyed `_systemfield_name` whether it holds the whole name or only the first or last of it: the
  // label says which, so "First name" never gets "Ada Lovelace" and "Last name" never gets the whole name.
  if (keys.includes("_systemfield_name")) {
    const l = lc(f.label).replace(/\*/g, "").trim();
    if (/\b(first|given) name\b.*\b(last|family) name\b/.test(l)) return "full_name";
    if (/^(first|given) name\b|^forename\b/.test(l)) return "first_name";
    if (/^(last|family) name\b|^surname\b/.test(l)) return "last_name";
  }
  if (keys.some((k) => HISTORY_KEY.test(k))) return "history";
  for (const k of keys) {
    const s = KEY_SLOTS[k];
    // Lever's spare link box carries whatever name the employer gave it ("Acme"): only a box for a site gets the person's site.
    if (k === "urls[other]" && f.label.trim() && !/\b(web ?sites?|site|portfolio|url|links?|blog|other|online|page|work)\b/i.test(f.label)) return "social";
    if (s) return s;
    if (/^gdpr_|consent_given|_systemfield_data_consent/.test(k)) return "consent";
  }
  const label = lc(f.label).replace(/\*/g, "").trim();
  if (asksAboutAnotherPerson(f)) return "custom";
  const fits = (slot: Slot) => !SOMETHING_ELSE[slot]?.test(label);
  if (isNoticeToTick(f)) return "consent";
  if ((isChoiceLike(f) || /^(will|do|would|are|can)\b/.test(label)) && employerSupport(label)) return "sponsorship";
  for (const [re, slot, guard] of LABEL_RULES) if (re.test(label) && (!guard || guard(f))) return !fits(slot) ? "custom" : LINK_SLOTS.has(slot) && asksAboutWork(label) ? "custom" : slot;
  const ac = lc(f.autocomplete);
  if (ac && ac !== "off" && ac !== "on" && AUTOCOMPLETE_SLOTS[ac]) return AUTOCOMPLETE_SLOTS[ac]!;
  const ph = lc(f.placeholder);
  if (ph) for (const [re, slot, guard] of LABEL_RULES) if (re.test(ph) && (!guard || guard(f))) return slot;
  return "custom";
}

/**
 * Attestations: what a consent, acknowledgement or certification checkbox is about. Each kind is ticked only when the
 * person said yes to that exact kind (`preferences.attestations`), never from a general consent or another kind.
 */
export const ATTESTATIONS = ["privacy", "demographic_data", "retention", "accuracy", "background_check", "ai_policy", "recording", "arbitration", "contact", "terms"] as const;
export type Attestation = (typeof ATTESTATIONS)[number];

const ATTESTATION_KEYS: Record<string, Attestation> = {
  "consent[store]": "privacy", gdpr_processing_consent_given: "privacy", gdpr_demographic_data_consent_given: "demographic_data", gdpr_retention_consent_given: "retention",
};

/** "I agree not to use any forms of AI in the application": Nori is one, so only the person can say what they did. */
export const asksForNoAi = (...texts: (string | null | undefined)[]) =>
  texts.some((t) => /\b(ai|chatgpt|llm)[- ](generated|written|assisted)\b[^.?!]{0,80}\b(not (be )?(accept|consider|review|allow|permit)\w*|reject\w*|disqualif\w*|discard\w*|prohibit\w*)/.test(lc(t)) || /\b(not|don't|never|without|refrain(ing)? from|prohibit\w*|forbid\w*)\b[^.?!]{0,60}\b(ai|a\.i\.|artificial intelligence|chatgpt|llms?|language models?)(?!\w)/.test(lc(t)) && /\b(us(e|es|ed|ing)|generat\w+|assist\w*|written|help)\b/.test(lc(t)));

/** First match wins: the specific kinds before the general privacy and terms ones. */
const ATTESTATION_RULES: [RegExp, Attestation][] = [
  [/background (check|screen)|consumer report|credit check/, "background_check"],
  [/arbitrat/, "arbitration"],
  [/notetaker|note-taker|\brecord(ed|ing|ings)?\b|transcri/, "recording"],
  [/\b(ai|a\.i\.|artificial intelligence|automated (decision|tools?|systems?|screening))\b/, "ai_policy"],
  [/demographic/, "demographic_data"],
  [/\bretain|retention|future (roles|positions|openings|opportunities)|talent (pool|community|network)/, "retention"],
  [/accurate|\btrue\b(,)? ((and|&) )?(complete|correct|accurate)|truthful|\bcertify\b|falsif|misrepresent|omission/, "accuracy"],
  [/consent to (be )?contact|contact(ed)? (me|you) (about|by|via|regarding)/, "contact"],
  [/privacy|gdpr|^data consent$|personal (data|information)|process(ing)?\b|data protection|\bcollect|\bstore\b/, "privacy"],
  [/terms|conditions|\bpolicy\b|i have read/, "terms"],
];

const GOES_FURTHER = /\b(employment|personnel) records?\b|(previous|former|past|prior) employers?|\breferences\b|\b(reference|recommendation) (or \w+ )?checks?\b|\bsocial media\b|\bonline screening\b|\bdrugs?\b|\bjury\b|class action|\brelease\b.{0,200}\bliab|\bat[- ]will\b|no (fixed|definite) (period|term)/;

/** The kind of attestation a consent field asks for, or null when it cannot tell. */
export function attestationType(f: Pick<SlotField, "key" | "label" | "description">): Attestation | null {
  const byKey = ATTESTATION_KEYS[f.key.toLowerCase()];
  if (byKey) return byKey;
  const l = lc(f.label);
  if (asksForNoAi(f.label, f.description)) return null;
  // What the person agreed to is a background check. A drug test is more than that, so it is asked.
  if (/\bdrugs?\b/.test(l)) return null;
  // Marketing mail is more than being contacted about jobs.
  if (/\bmarketing\b|newsletter|promotion(s|al)\b/.test(l)) return null;
  // A signature is the person's own, whatever it stands under.
  if (/\bsignature\b|\bsigning\b/.test(l)) return null;
  // "I certify this is true", and further down it lets them ask former employers, or gives up a claim: more than one yes covers.
  if (GOES_FURTHER.test(l)) return null;
  // "I agree to the statement below", and the statement does so.
  const below = lc(f.description);
  if (GOES_FURTHER.test(below)
    || (/arbitrat/.test(below) && !/arbitrat/.test(l)) || (/background (check|screen|invest)/.test(below) && !/background/.test(l))) return null;
  // Giving up the right to go to court some other way than arbitration is not a privacy or accuracy consent.
  if (/\bdisputes?\b|class action|\bjury\b/.test(l) && !/arbitrat/.test(l)) return null;
  return ATTESTATION_RULES.find(([re]) => re.test(l))?.[1] ?? null;
}

const ATTESTATION_WHAT: Record<Attestation, string> = {
  privacy: "processing your personal data", demographic_data: "storing your demographic answers", retention: "keeping your details for future roles",
  accuracy: "certifying that your application is accurate", background_check: "a background check", ai_policy: "the employer's AI policy",
  recording: "recording or transcribing interviews", arbitration: "an arbitration agreement", contact: "being contacted", terms: "the employer's terms",
};

type Span = { start: string; end: string };
/** Facts read from the career points: current employer and title, school, degree, and when. Dates are YYYY or YYYY-MM; "" when not known. */
export type CareerFacts = { currentCompany: string; currentTitle: string; school: string; degree: string; discipline: string; degreeCompleted: boolean; /** The highest degree that is finished, as written; "" when none is. */ finished: string; /** The job named as current has ended. */ jobEnded: boolean; job: Span | null; edu: Span | null };

/** Greenhouse's own work and school history blocks (`start-year--0` is the school, `start-date-year-0` the job). */
const HISTORY_KEY = /^(?:field:)?(?:(start|end)-(month|year)--(\d+)|(start|end)-date-(month|year)-(\d+)|(company-name|title|current-role)-(\d+))$/;
/** What the end date of a job still held is: the driver ticks "Current role" instead of typing a date. */
export const STILL_THERE = "Present";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** One box of those blocks, from the person's latest job or school only. A second entry, or a month Nori was never told, is theirs. */
function historyValue(f: SlotField, career: CareerFacts): string | null {
  const m = [f.key, f.id].map((k) => HISTORY_KEY.exec((k ?? "").toLowerCase())).find(Boolean);
  if (!m || Number(m[3] ?? m[6] ?? m[8]) > 0) return null;
  if (m[7]) return fit(f, m[7] === "company-name" ? career.currentCompany : m[7] === "title" ? career.currentTitle : career.job && !career.job.end ? "Yes" : "");
  const span = m[1] ? career.edu : career.job;
  if (!span) return null;
  const end = (m[1] ?? m[4]) === "end";
  if (end && !span.end) return m[4] ? STILL_THERE : null;
  const [year, month] = (end ? span.end : span.start).split("-");
  return fit(f, (m[2] ?? m[5]) === "year" ? year : MONTHS[Number(month) - 1]);
}

const sortKey = (d: string | null | undefined) => (d ?? "").padEnd(7, "-");

/** "B.S. Computer Science": the degree, and what in. */
function splitDegree(title: string): [string, string] {
  const m = /^(.*?\b(?:bachelor'?s?|master'?s?|b\.?\s?[as]\.?|m\.?\s?[as]\.?|b\.?eng|m\.?eng|ph\.?d\.?|mba|associate'?s?|bsc|msc|ba|bs|ms|ma)\b\.?)(?:\s+(?:of|in)\s+|,\s*|\s+)?(.*)$/i.exec(title);
  return m ? [m[1]!.trim(), (m[2] ?? "").trim()] : [title, ""];
}
const DEGREE_ORDER = [/ph\.?\s?d|doctor/, /^(mba|m\.?b\.?a|m\.?\s?[as]\b|m\.?eng|msc|ms\b|ma\b)|master/, /^(b\.?\s?[as]\b|b\.?eng|bsc|bs\b|ba\b)|bachelor/, /associate/];

export function careerFacts(points: readonly CareerPoint[]): CareerFacts {
  const roles = points.filter((p) => p.kind === "role");
  const current = roles.filter((p) => !p.endDate).sort((a, b) => sortKey(b.startDate).localeCompare(sortKey(a.startDate)))[0]
    ?? [...roles].sort((a, b) => sortKey(b.endDate).localeCompare(sortKey(a.endDate)))[0];
  const edu = points.filter((p) => p.kind === "education").sort((a, b) => sortKey(b.endDate ?? b.startDate).localeCompare(sortKey(a.endDate ?? a.startDate)))[0];
  // Education points are written "B.S. Computer Science" at "State University"; split degree and discipline at the first " in " or space after the degree.
  const [degree, discipline] = splitDegree(edu?.title ?? "");
  return {
    currentCompany: current?.org ?? "",
    currentTitle: current?.title ?? "",
    school: edu?.org ?? "",
    degree, discipline,
    job: current ? { start: current.startDate ?? "", end: current.endDate ?? "" } : null,
    edu: edu ? { start: edu.startDate ?? "", end: edu.endDate ?? "" } : null,
    degreeCompleted: !!edu && finishedDegree(edu),
    finished: DEGREE_ORDER.map((level) => points.filter((p) => finishedDegree(p)).map((p) => splitDegree(p.title)[0]).find((d) => level.test(d.toLowerCase()))).find(Boolean) ?? "",
    jobEnded: !!current?.endDate,
  };
}

/** Option patterns for the level of a degree written as "B.S.", "MSc", "Ph.D." and so on. */
const DEGREE_LEVELS: [RegExp, RegExp][] = [
  [/^(mba|m\.?b\.?a\.?)$/, /\bm\.?b\.?a\b|business administration/],
  [/^(ph\.?\s?d\.?|doctor of philosophy|doctorate)$/, /\bph\.?\s?d\b|doctor of philosophy|doctorate/],
  [/^(master'?s?|m\.?\s?[as]\.?|msc|m\.?eng|ms|ma)$/, /\bmaster|graduate degree/],
  [/^(bachelor'?s?|b\.?\s?[as]\.?|bsc|b\.?eng|bs|ba)$/, /\bbachelor/],
  [/^(associate'?s?)$/, /\bassociate/],
];

/**
 * A completed degree's level among options such as "Bachelor's Degree" or "Graduate degree earned", never an option for
 * a degree still in progress. Null when the degree is not finished or no option names its level.
 */
function degreeLevel(f: SlotField, career: CareerFacts): string | null {
  if (!career.degreeCompleted || f.options.length === 0) return null;
  const level = DEGREE_LEVELS.find(([deg]) => deg.test(lc(career.degree)))?.[1];
  if (!level) return null;
  const hits = f.options.filter((o) => level.test(lc(o)) && !/pursuing|in progress|currently|enrolled|some |will have|expect|within the next/.test(lc(o)));
  return hits.length === 1 ? hits[0]! : null;
}

export type SlotValue =
  | { status: "ready"; value: string; source: "profile" | "eeo" | "decline" | "job"; basis?: string[] }
  /** `figure`: the form insists on a number for the pay, and neither the posting nor the person named one. */
  | { status: "pending"; reason: string; figure?: true }
  | { status: "skip"; reason: string };

const DECLINE_RE = /decline|prefer not|don'?t wish|do not wish|choose not|not (to )?(say|answer|disclose|specify|identify)|rather not/i;

const toQuestion = (f: SlotField): PendingQuestion => ({
  id: f.key, text: f.label, required: f.required, options: f.options,
  type: f.type === "textarea" ? "textarea" : f.type === "file" ? "file" : f.type === "multiselect" || (f.type === "checkbox" && f.options.length > 1) ? "multiselect"
    : f.options.length > 0 ? "select" : f.type === "checkbox" || f.type === "boolean" ? "boolean" : "text",
});

/** A free-text value for a text field, the option it means for a choice. Null when no option means it. */
function fit(f: SlotField, v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  if (f.options.length === 0) return s;
  return matchOption(s, f.options);
}

/** A state in the menu's own form: "Texas" in a menu of "TX", "TX" in one of "Texas - TX". */
function stateOption(f: SlotField, state: string): string | null {
  const direct = fit(f, state);
  if (direct || !state) return direct;
  const codeOf = (s: string) => { const found = parseLocation(`Springfield, ${s.trim()}, United States`).states; return found.length === 1 ? found[0]! : null; };
  const code = codeOf(state);
  const hits = code ? f.options.filter((o) => codeOf(o) === code) : [];
  return hits.length === 1 ? hits[0]! : null;
}

function yesNo(f: SlotField, yes: boolean): string | null {
  if (f.options.length === 0) return yes ? "Yes" : "No";
  return f.options.find((o) => (yes ? isYes(o) : isNo(o))) ?? null;
}

const missing = (f: SlotField, what: string): SlotValue =>
  f.required ? { status: "pending", reason: `Your profile has no ${what}` } : { status: "skip", reason: `no ${what} in the profile` };

/** Dialing-code country for the phone widget, from the profile phone's prefix, else the profile country. */
export function phoneCountry(facts: Facts): string | null {
  const m = facts.phone.trim().match(/^(?:\+|00)\s*(\d{1,3})/);
  if (m?.[1]?.startsWith("1")) return countryCode(facts.country) === "CA" ? "Canada" : "United States";
  if (m) {
    const table: Record<string, string> = { "44": "United Kingdom", "91": "India", "49": "Germany", "33": "France", "61": "Australia", "353": "Ireland", "31": "Netherlands", "34": "Spain", "65": "Singapore", "81": "Japan", "972": "Israel", "55": "Brazil", "52": "Mexico" };
    for (const len of [3, 2]) { const c = table[m[1]!.slice(0, len)]; if (c) return c; }
  }
  return facts.country || null;
}

/**
 * The value a slot takes for this field, from the profile only. Choices map to one of the field's options exactly.
 * `jobCountry` decides which country's work authorisation a question is about when it does not say.
 */
const onlyCurrent = (f: SlotField, career: CareerFacts) => career.jobEnded && /\b(current|present)(ly)?\b/.test(lc(f.label)) && !/\b(recent|last|latest|previous)\b/.test(lc(f.label));

export type SlotContext = { jobCountry: string | null; pay?: JobPay | null; company?: string; jobLocation?: string | null; employers?: readonly string[] };

export function slotValue(slot: Slot, f: SlotField, facts: Facts, career: CareerFacts, ctx: SlotContext): SlotValue {
  const ready = (v: string | null, what: string, source: "profile" | "eeo" | "decline" = "profile"): SlotValue =>
    v ? { status: "ready", value: v, source } : missing(f, what);
  switch (slot) {
    case "first_name": return ready(fit(f, facts.firstName), "first name");
    case "last_name": return ready(fit(f, facts.lastName), "last name");
    case "full_name": return ready(fit(f, facts.fullName), "name");
    case "preferred_name": return f.required ? ready(fit(f, facts.firstName), "first name") : { status: "skip", reason: "optional" };
    case "email":
    case "phone": {
      // One box asking for both gets both, or is asked.
      if (isText(f) && /phone/.test(lc(f.label)) && /e-?mail/.test(lc(f.label)) && /\band\b|&/.test(lc(f.label))) {
        return ready(facts.phone && facts.email ? fit(f, `${facts.phone}, ${facts.email}`) : null, "phone number and email");
      }
      return slot === "email" ? ready(fit(f, facts.email), "email") : ready(fit(f, facts.phone), "phone number");
    }
    case "phone_country": return ready(fit(f, phoneCountry(facts)), "phone country");
    case "linkedin": return ready(fit(f, facts.linkedin), "LinkedIn URL");
    case "github": return ready(fit(f, facts.github), "GitHub URL");
    case "website": return ready(fit(f, facts.website || facts.github || facts.linkedin), "website");
    case "social": return missing(f, "social profile");
    case "location": case "city":
      // "What will your working location be?": someone who would move has not said where they will be.
      if (facts.preferences.willingToRelocate === true && /\bwill (you|your)\b|\byou(['’]ll| will)\b|\bplan(ning)? (on|to)\b|\bintend\b/.test(lc(f.label))) return missing(f, "answer about where you will be");
      if (slot === "location") return ready(fit(f, facts.location), "location");
      return ready(fit(f, facts.city || facts.location.split(",")[0]?.trim()), "city");
    case "state": return ready(stateOption(f, facts.state), "state");
    case "zip": return ready(fit(f, facts.zip), "postal code");
    case "address": {
      const l = lc(f.label);
      if (!WHOLE_ADDRESS.test(l) && /\bline ?2\b|address ?2\b|apartment|\bapt\b|\bsuite\b|\bunit\b/.test(l)) return ready(fit(f, facts.address2), "second address line");
      // "Full address" with help text that lists the parts asks for all of them.
      const all = /\b(full|complete|entire)\b/.test(l) || /^what is your (mailing )?address\b/.test(l) || (/\bcity\b/.test(l) && /\b(zip|postal)\b/.test(l));
      if (!all || (/\bstreet\b/.test(l) && !/\bcity\b/.test(l))) return ready(fit(f, facts.address1), "street address");
      // "Street, City, State, Zip" in one box: every part it asks for, or the person.
      const parts = [.../\b(street|address)\b/.test(l) ? [facts.address1, ...facts.address1 && facts.address2 ? [facts.address2] : []] : [], facts.city, `${facts.state} ${facts.zip}`.trim()];
      return ready(parts.every(Boolean) && facts.state && facts.zip ? parts.join(", ") : null, "full address");
    }
    case "notice": return ready(noticeAnswer(f, facts.preferences.noticePeriodWeeks), "notice period");
    case "onsite": return ready(onsiteAnswer(f, facts, ctx), "answer about being in the office");
    case "prior_employer": return ready(priorEmployerAnswer(f, facts, ctx), "answer about working there before");
    case "country": {
      const asked = livesInAsked(f.label);
      if (asked) {
        const home = homeCountry(facts);
        return ready(home ? yesNo(f, home === asked) : null, "country");
      }
      const v = defaultAnswer(toQuestion({ ...f, label: "Country" }), facts, { jobCountry: ctx.jobCountry });
      return ready(v, "country");
    }
    case "resume": return { status: "ready", value: "@resume", source: "profile" };
    case "resume_text": return { status: "skip", reason: "the resume is uploaded as a file" };
    case "cover_letter": return f.required ? { status: "pending", reason: "The form requires a cover letter file" } : { status: "skip", reason: "optional cover letter" };
    // A job that ended is not the current one; "current or most recent" may be it.
    case "current_company": if (onlyCurrent(f, career)) return missing(f, "current employer"); return ready(fit(f, career.currentCompany), "current employer");
    case "current_title": if (onlyCurrent(f, career)) return missing(f, "current title"); return ready(fit(f, career.currentTitle), "current title");
    // A menu of schools: theirs by name or not at all. "State University" is inside a hundred other names.
    case "school": return ready(f.options.length ? f.options.find((o) => normalizeQuestion(o) === normalizeQuestion(career.school)) ?? null : career.school, "school");
    // "Highest degree obtained" is one that is finished; the latest school may still be going on.
    case "degree": if (/\b(highest|complet\w*|obtain\w*|earned|attain\w*|achiev\w*|level)\b/.test(lc(f.label))) return ready(career.finished ? degreeLevel(f, { ...career, degree: career.finished, degreeCompleted: true }) ?? fit(f, career.finished) : null, "finished degree");
      return ready(fit(f, career.degree) ?? degreeLevel(f, career), "degree");
    case "discipline": return ready(fit(f, career.discipline), "field of study");
    case "pronouns": {
      const p = typeof facts.preferences.pronouns === "string" ? facts.preferences.pronouns : "";
      if (f.type === "checkbox" && f.options.length > 1) return p ? ready(fit(f, p), "pronouns") : { status: "skip", reason: "optional" };
      return ready(fit(f, p), "pronouns");
    }
    case "hear_about": return ready(defaultAnswer(toQuestion({ ...f, label: "How did you hear about us?" }), facts, { jobCountry: ctx.jobCountry }), "referral source");
    case "sms_consent": {
      // Messaging consent was never given: the privacy-preserving choice, and only when the form insists.
      if (!f.required) return { status: "skip", reason: "optional messaging consent" };
      const no = f.options.find((o) => /^no\b|do not consent|don'?t consent|opt out/i.test(o));
      return no ? { status: "ready", value: no, source: "decline" } : { status: "pending", reason: "The form asks for messaging consent" };
    }
    case "consent": {
      // Only the person's own answer for this exact kind of attestation; nothing else ticks it.
      // A consent the form can do without stays unticked, even one they agreed to elsewhere: it adds nothing to the application.
      if (!f.required) return { status: "skip", reason: "optional consent, left unticked" };
      const elsewhere = noticeForElsewhere(f.label, facts, ctx.jobCountry);
      if (elsewhere) return { status: "pending", reason: elsewhere };
      const kind = attestationType(f);
      const given = facts.preferences.attestations;
      const said = kind && given && typeof given === "object" ? (given as Record<string, unknown>)[kind] : undefined;
      const what = kind ? ATTESTATION_WHAT[kind] : "this statement";
      if (typeof said !== "boolean") {
        return { status: "pending", reason: `The form asks you to agree to ${what}; Nori only agrees where you said so` };
      }
      if (said) return ready(f.options.length ? (f.options.find((o) => isYes(o) || /agree|consent|accept|acknowledge|certify|\bconfirm\b/i.test(o)) ?? null) : "Yes", what);
      const no = f.options.find((o) => isNo(o) || /do not|don'?t|decline|disagree/i.test(o));
      if (no) return { status: "ready", value: no, source: "profile" };
      return { status: "pending", reason: `You chose not to agree to ${what}, and the form requires it` };
    }
    case "eeo_signature": return { status: f.required ? "pending" : "skip", reason: "a signature is the person's own" };
    case "eeo_gender": case "eeo_race": case "eeo_hispanic": case "eeo_veteran": case "eeo_disability": case "eeo_orientation": {
      if (f.type === "text" && f.options.length === 0 && !f.required) return { status: "skip", reason: "optional free-text EEO" };
      // An optional self-identification question with no choice in the profile is left blank (declining it changes nothing).
      const category = { eeo_gender: "gender", eeo_race: "race", eeo_hispanic: "hispanic", eeo_veteran: "veteran", eeo_disability: "disability", eeo_orientation: "orientation" }[slot];
      if (!f.required && !facts.eeo[category]) return { status: "skip", reason: "optional, no choice in the profile" };
      const v = defaultAnswer(toQuestion(f), facts, { jobCountry: ctx.jobCountry });
      if (!v) return f.required ? { status: "pending", reason: "No matching self-identification option" } : { status: "skip", reason: "no option to decline" };
      return { status: "ready", value: v, source: DECLINE_RE.test(v) ? "decline" : "eeo" };
    }
    case "salary": {
      const pay = payAnswer(f, { job: ctx.pay ?? null, saved: facts.salary, country: ctx.jobCountry });
      if ("value" in pay) return { status: "ready", ...pay };
      if ("theirs" in pay) return missing(f, pay.theirs);
      if (!f.required) return missing(f, LEGAL_WHAT.salary!);
      return pay.digits ? { status: "pending", reason: `Your profile has no ${LEGAL_WHAT.salary}`, figure: true }
        : { status: "ready", value: "Negotiable", source: "job", basis: ["The posting names no pay, and you saved no figure"] };
    }
    case "work_auth": case "sponsorship": case "relocation": case "start_date": {
      // Salary history, past sponsorship, visa details and office attendance are facts the profile does not hold: the
      // person answers them, whatever slot the label was read as.
      const lower = lc(f.label);
      const notHeld = NOT_IN_PROFILE.find(([re, , unless]) => re.test(lower) && !(unless && unless.test(lower)))?.[1];
      if (notHeld) return missing(f, notHeld);
      // "When can you start? (MM.YYYY)": the date in the form's own order.
      const wants = slot === "start_date" && isText(f) ? /\b(mm|dd)([./-])(?:(mm|dd)\2)?yyyy\b/.exec(lower) : null;
      const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(facts.startDate);
      if (wants && day) {
        const part = { mm: day[2]!, dd: day[3]! } as Record<string, string>;
        if (wants[3] || wants[1] === "mm") return ready([part[wants[1]!], ...(wants[3] ? [part[wants[3]]] : []), day[1]].join(wants[2]), "start date");
      }
      // The slot may come from a model's reading of an unusual label; the profile rules key on wording, so add the word.
      const hint = { work_auth: "authorized to work", sponsorship: "sponsorship", relocation: "relocate", start_date: "start date" }[slot];
      // A citizenship question never falls back to the work authorisation answer: being authorised is not being a citizen.
      // "Details", "basis" or "type" in a text box wants more than yes or no.
      if (slot === "work_auth" && isText(f) && /\b(details?|explain|describe|basis|type|status)\b/.test(lower)) return missing(f, "work authorisation details");
      // "In what countries may you work?" is a list, not a yes.
      if (slot === "work_auth" && isText(f) && /^(in |for )?(what|which|where)\b/.test(lower)) return missing(f, "list of countries you may work in");
      // Someone who needs sponsorship may work, but not without limits.
      if (slot === "work_auth" && /\bunrestricted\b|\bany employer\b/.test(lower) && authFor(facts, workCountryIn(f.label) ?? ctx.jobCountry)?.needsSponsorship !== false) return missing(f, "answer about unrestricted work");
      // "Can you prove citizenship or your right to work?": either will do, so being allowed to work is enough.
      if (slot === "work_auth" && isChoiceLike(f) && PROOF_OF_RIGHT.test(lower) && authFor(facts, workCountryIn(f.label) ?? ctx.jobCountry)?.authorized) return ready(yesNo(f, true), "answer about proof of your right to work");
      // Willing to move is not a plan with a date.
      if (slot === "relocation" && isText(f) && /\b(timeline|timeframe|when|how soon|explain|details?)\b/.test(lower)) return missing(f, "relocation timeline");
      const usPerson = usPersonOption(f, facts);
      if (usPerson !== undefined) return usPerson ? { status: "ready", value: usPerson, source: "profile" } : missing(f, "citizenship or permanent residence answer");
      const found = defaultAnswer(toQuestion(f), facts, { jobCountry: ctx.jobCountry })
        ?? (CITIZENSHIP_QUESTION.test(lc(f.label)) ? null : defaultAnswer(toQuestion({ ...f, label: `${f.label} (${hint})` }), facts, { jobCountry: ctx.jobCountry }));
      // Willing to move is not living there: never the option that says the person is already based there.
      const moves = slot === "relocation" && facts.preferences.willingToRelocate === true;
      const v = found && slot === "relocation" && LIVES_THERE.test(lc(found)) ? (isYes(found) ? moveOption(f) : null) : found ?? (moves && f.options.length ? moveOption(f) : null);
      // "Based in X or willing to relocate?": not willing does not make it No when the person may already live there.
      if (v && slot === "relocation" && /\b(based|located|live|living|reside)\b.{0,40}\bor\b|\bor\b.{0,40}\b(based|located|live|living|reside)\b|\blocal to\b/.test(lc(f.label)) && isNo(v)) {
        return f.required ? { status: "pending", reason: "It depends on where you live now" } : { status: "skip", reason: "depends on where the person lives" };
      }
      // "Do you live in NYC? If not, are you open to relocate?": a bare yes does not say which of the two it answers.
      if (v && slot === "relocation" && /\b(live|reside|based|located)\b[^?]*\?\s*if (not|no)\b/.test(lower) && /^\W*(yes|no)\W*$/i.test(v)) return missing(f, "answer that covers both where you live and moving");
      const city = slot === "relocation" && v === "Yes" && isText(f) ? moveCity(f, facts, ctx) : null;
      return v ? { status: "ready", value: city ? `Yes, I am open to relocating to ${city}.` : v, source: "profile" } : missing(f, LEGAL_WHAT[slot] ?? "answer");
    }
    case "criminal": {
      const c = facts.preferences.criminalRecord;
      if (typeof c === "boolean") { const v = yesNo(f, c); if (v) return { status: "ready", value: v, source: "profile" }; }
      return missing(f, "answer about criminal history");
    }
    case "age": {
      const adult = facts.preferences.over18 ?? facts.preferences.adult;
      // Being 18 is not being 21, and "Are you under 18?" is the other way round.
      if (/\b(1[69]|2\d)\b/.test(f.label) || (/\b(under|below|younger)\b/.test(lc(f.label)) && !/\b(over|older|at least|above)\b/.test(lc(f.label)))) return missing(f, "answer about your age");
      if (typeof adult === "boolean") { const v = yesNo(f, adult); if (v) return { status: "ready", value: v, source: "profile" }; }
      return missing(f, "answer about your age");
    }
    case "history": return ready(historyValue(f, career), "date or name for this entry");
    case "custom": return { status: "skip", reason: "not a profile slot" };
  }
}

/** Privacy laws of one place, by the names notices use for them. */
const FOREIGN_LAW = /\b(gdpr|kvkk|lgpd|pipeda|pdpa|popia)\b/;

/** Why a notice written for another country is the person's to accept, or null when it is for theirs or for everyone. */
function noticeForElsewhere(label: string, facts: Facts, jobCountry: string | null): string | null {
  const home = homeCountry(facts) ?? (jobCountry === UNKNOWN_COUNTRY ? null : jobCountry) ?? "US";
  const other = workCountryIn(label);
  const named = [...countriesIn(label), ...(other && other !== UNKNOWN_COUNTRY ? [other] : [])];
  if (named.includes(home) || (!named.length && !(home === "US" && FOREIGN_LAW.test(lc(label))))) return null;
  return "This notice is written for applicants in another country, so only you can accept it";
}

/** The one city the job is in, to name in "Yes, I am open to relocating to ...". Null at home, and when the question names another place. */
function moveCity(f: SlotField, facts: Facts, ctx: SlotContext): string | null {
  const location = (ctx.jobLocation ?? "").trim(), city = location.split(",")[0]!.trim(), place = parseLocation(location);
  if (place.multiple || place.cities.length !== 1 || lc(city) !== place.cities[0] || lc(city) === lc(facts.city)) return null;
  const named = /\breloca\w* (?:to|in|near) (?:the )?([A-Z][\w.]*)/.exec(f.label)?.[1];
  return !named || city.startsWith(named) ? city : null;
}

const IN_PLACE = /^(?:are|do) you (?:currently |presently )?(?:physically )?(?:located|based|living|residing|live|reside) (?:with)?in ((?:the )?[^?;]{2,40}?)\s*\??\s*\*?$/i;
/**
 * "Are you located in San Francisco?" Yes only when it is their own city or state. Else, in words or by the option for it, where
 * they live and that they would move, when they said so. Never a bare No: a wider area may still hold them. Null: theirs to say.
 */
export function livesInAnswer(f: SlotField, facts: Facts): string | null {
  const place = IN_PLACE.exec(f.label.trim())?.[1];
  // A named city, area or state: not a country, a time zone or "one of these states".
  if (!place || !facts.location || !/^(the )?\p{Lu}/u.test(place) || /\b(or|and|states|time ?zones?|E[SD]?T|P[SD]?T|C[SD]?T|M[SD]?T|GMT|UTC|EU|EMEA|APAC|LATAM|Europe|Asia|Africa|America)\b|\//i.test(place) || countryCode(place.replace(/^the /i, ""))) return null;
  const asked = parseLocation(place), home = parseLocation(facts.location);
  const sameState = asked.states.length === 1 && home.states.length === 1 && asked.states[0] === home.states[0];
  const city = lc(place).replace(/^the /, "").split(",")[0]!.trim();
  const here = (!!facts.city && city === lc(facts.city) && (sameState || !place.includes(","))) || (sameState && !asked.cities.length && place.length > 2);
  if (!isText(f)) {
    if (here) { const yes = f.options.filter(isYes); return f.options.length === 0 ? "Yes" : yes.length === 1 ? yes[0]! : null; }
    return facts.preferences.willingToRelocate === true ? moveOption(f, true) : null;
  }
  return here ? `Yes, I live in ${facts.location}.` : `I live in ${facts.location}${facts.preferences.willingToRelocate === true ? `, and I am open to relocating to ${place}` : ""}.`;
}

const PROOF_OF_RIGHT = /\b(proof|prove|verif\w+|documentation|evidence)\b.{0,40}\bcitizenship or\b.{0,30}\b(right|eligibility|authori[sz]ation) to work\b/;
/** An option that says the person already lives there. */
const LIVES_THERE = /\b(based|located|live|living|reside|residing|local)\b/;
/** The option that says the person would move there, when exactly one does. `away`: "No, but I would relocate" says it too. */
function moveOption(f: SlotField, away = false): string | null {
  const hits = f.options.filter((o) => /\brelocat|\bmove\b/.test(lc(o)) && (away || !isNo(o)) && !/\b(unable|unwilling|already|plans?|not (able|willing|open|interested|looking|planning)|cannot|can't|don't|do not|without)\b/.test(lc(o)));
  return hits.length === 1 ? hits[0]! : null;
}

/** US export rules ask which of several statements is true. Only a stated citizen or permanent resident is a "U.S. person". */
function usPersonOption(f: SlotField, facts: Facts): string | null | undefined {
  const says = f.options.filter((o) => /^(yes,? )?i am a u\.? ?s\.? person\b/.test(lc(o)));
  if (says.length === 0) return undefined;
  const us = parseWorkAuthMap(facts.workAuth, countryCode(facts.country) ?? "US").US;
  return says.length === 1 && (us?.citizen === true || us?.permanentResident === true) ? says[0]! : null;
}

/** The notice period in weeks, in the form's own words. */
function noticeAnswer(f: SlotField, weeks: unknown): string | null {
  if (typeof weeks !== "number" || !Number.isFinite(weeks)) return null;
  if (f.options.length === 0) {
    if (f.type !== "number") return weeks === 0 ? "None" : `${weeks} week${weeks === 1 ? "" : "s"}`;
    return /\bweeks?\b/.test(lc(f.label)) ? String(weeks) : /\bdays?\b/.test(lc(f.label)) ? String(weeks * 7) : null;
  }
  const per = { day: 1 / 7, week: 1, month: 52 / 12 };
  const hits = f.options.filter((o) => {
    const l = lc(o);
    if (/^(none|no notice|immediate(ly)?|n\/a)\b/.test(l)) return weeks === 0;
    const m = /(\d+)(?:\s*(?:-|–|to)\s*(\d+))?\s*(\+)?\s*(day|week|month)/.exec(l);
    if (!m) return false;
    const unit = per[m[4] as keyof typeof per], from = Number(m[1]) * unit, to = m[2] ? Number(m[2]) * unit : from;
    if (m[3] || /more than|over|or more/.test(l)) return weeks >= from - 0.01;
    if (/less than|under|up to|within/.test(l)) return weeks <= from + 0.01;
    return weeks >= from - 0.01 && weeks <= to + 0.01;
  });
  return hits.length === 1 ? hits[0]! : null;
}

/**
 * "Can you work from our office three days a week?" The person said once that they can work from an office where they live
 * or where they would move, so Yes needs the job to be in their own city, or their willingness to move. Never No: that is
 * theirs to say, job by job.
 */
function onsiteAnswer(f: SlotField, facts: Facts, ctx: SlotContext): string | null {
  if (facts.preferences.worksOnSite !== true) return null;
  const city = lc(facts.city);
  const places = (ctx.jobLocation ?? "").split(/[;|/]|\bor\b/).map(lc).filter(Boolean);
  const home = !!city && places.length === 1 && places[0]!.startsWith(city);
  const moves = facts.preferences.willingToRelocate === true;
  // Someone who would have to move first cannot commute yet.
  if (!home && (!moves || /\bcommut/.test(lc(f.label)))) return null;
  if (f.options.length === 0) return "Yes";
  if (!home) { const move = moveOption(f); if (move) return move; }
  const yes = f.options.filter((o) => isYes(o) && (home || !LIVES_THERE.test(lc(o))));
  return yes.length === 1 ? yes[0]! : null;
}

/**
 * "Have you worked for this company before?" No only when the person said their profile lists every employer, the question
 * names this job's company and no other, and that company is not among them. Anything else is theirs to answer.
 */
function priorEmployerAnswer(f: SlotField, facts: Facts, ctx: SlotContext): string | null {
  const company = normalizeQuestion(ctx.company ?? "").replace(/( (inc|incorporated|corp|corporation|llc|ltd|limited|co|company|plc|gmbh))+$/, "");
  if (facts.preferences.listsAllEmployers !== true || company.length < 3 || !ctx.employers?.length) return null;
  if (!` ${normalizeQuestion(f.label)} `.includes(` ${company} `) || /(,|\bor|\band) (for |at |by )?(?!I\b)[A-Z][a-z]/.test(f.label)) return null;
  const words = company.split(" ");
  if (ctx.employers.some((e) => { const n = normalizeQuestion(e); return n.includes(words[0]!) || (n.length >= 3 && company.includes(n)); })) return null;
  const never = f.options.filter((o) => isNo(o) || /\b(have )?never\b/.test(lc(o)));
  return never.length === 1 ? never[0]! : null;
}

/**
 * Legal questions whose fact the profile does not hold, whatever slot the label was read as: the person answers them,
 * never a rule reaching for a nearby fact. Salary history is not the expected salary, past sponsorship is not the
 * answer for the future, a visa is not the work authorisation, and office attendance is not the willingness to relocate.
 */
const NOT_IN_PROFILE: [RegExp, string, RegExp?][] = [
  [PAY_HISTORY, "salary history"],
  // "Do you now or will you ever require sponsorship?" asks about now and later.
  [/\b(ever|previously|in the past|before|used to)\b[^?]{0,40}\bsponsor|\bsponsor\w*\b[^?]{0,30}\b(in the past|previously|before)\b/, "past sponsorship", /\bwill you ever\b/],
  // Standard US sponsorship wording ("require sponsorship for employment visa status (e.g., H-1B visa status)") asks
  // whether sponsorship is needed, not what visa the person currently holds.
  [/^(?!visa status\W+are you (currently |legally )*(?:authori[sz]ed|eligible) to work\b).*(?:\bvisa (status|type)\b|\bwhat visa\b|\bvalid visa\b|\bvisa\b[^?]{0,25}\b(hold|have|status|type)\b|h-?1b status)/, "visa details", /\b(require|need|seeking)s?\b.{0,50}\bsponsor|\bsponsor\w*\s+(for|to)\b/],
  // Being allowed to work says nothing of limits, dates, refusals or the paper it rests on.
  [/\b(expir\w*|time-?limited|den(y|ied)|revoked|refused|temporary|opt|cpt|ead|which visa|valid (until|through)|end date)\b|(?<!without (any )?)\brestrict(ion|ions|ed)\b|\b(require|need|obtain|apply for)\b.{0,20}\b(work permit|work authori[sz]ation|employment authori[sz]ation)\b/, "details of your permission to work", /\bsponsor|\b(employer|company) (support|assistance|help)\b/],
  [/\b(\d+|one|two|three|four|five)\s+days?\s+(a|per|each)\s+week\b|\b(hybrid|onsite|on-site|in[- ]office|in[- ]person)\b|\bcommut\w*|\bwork(ing)? from (the|our|your) office\b/, "answer about being in the office"],
];

const LEGAL_WHAT: Record<string, string> = {
  work_auth: "work authorisation for this country", sponsorship: "sponsorship answer for this country", salary: "salary expectation",
  relocation: "relocation preference", start_date: "start date",
};

/** Normalised label used for recipe lookups and the answer bank. */
export const labelKey = (label: string): string => normalizeQuestion(label.replace(/\*/g, ""));
