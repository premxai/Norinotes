import { parseLocation, parseWorkAuthMap, type PendingQuestion } from "@norinote/shared";
import { isNo, isYes, matchOption, normalizeQuestion } from "./text.js";

/** What the profile row says, read tolerantly (the profile is jsonb, so keys may be spelled a few ways). */
export type Facts = {
  firstName: string; lastName: string; fullName: string;
  email: string; phone: string; linkedin: string; github: string; website: string;
  location: string; city: string; state: string; country: string; zip: string; address1: string; address2: string;
  workAuth: Record<string, unknown>;
  salary: Record<string, unknown>;
  startDate: string;
  eeo: Record<string, string>;
  preferences: Record<string, unknown>;
};

export type ProfileRowLike = {
  contact?: Record<string, string> | null; location?: string | null; workAuth?: Record<string, unknown> | null;
  salaryExpectation?: Record<string, unknown> | null; startDate?: string | null; eeo?: Record<string, string> | null; preferences?: Record<string, unknown> | null;
};

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

export function factsFrom(profile: ProfileRowLike | undefined, userEmail = ""): Facts {
  const c = profile?.contact ?? {};
  const pick = (...keys: string[]) => keys.map((k) => str(c[k])).find(Boolean) ?? "";
  let first = pick("firstName", "first_name", "first");
  let last = pick("lastName", "last_name", "last");
  const full = pick("name", "fullName", "full_name") || [first, last].filter(Boolean).join(" ");
  if (!first && full) first = full.split(/\s+/)[0] ?? "";
  if (!last && full.includes(" ")) last = full.split(/\s+/).slice(1).join(" ");
  const location = str(profile?.location) || pick("location");
  const segs = location.split(",").map((s) => s.trim()).filter(Boolean);
  const tail = segs.at(-1) ?? "";
  const state = pick("state", "province");
  const isState = state && state.toLowerCase() === tail.toLowerCase();
  // "San Francisco, CA" ends in California, not Canada.
  const tailCode = countryCode(tail);
  const lastSegCountry = !isState && tailCode && (tail.length > 2 || parseLocation(location).countries.includes(tailCode)) ? tail : "";
  const address1 = pick("address1", "addressLine1", "address_line_1", "address", "street");
  const address2raw = pick("address2", "addressLine2", "address_line_2", "apt", "apartment", "unit");
  return {
    firstName: first, lastName: last, fullName: full,
    email: pick("email") || userEmail, phone: pick("phone", "mobile"),
    linkedin: pick("linkedin"), github: pick("github"), website: pick("website", "portfolio"),
    location, city: pick("city") || (segs.length > 1 ? (segs[0] ?? "") : ""), state: state || (segs.length > 2 ? (segs[1] ?? "") : ""),
    country: pick("country") || lastSegCountry, zip: pick("zip", "postalCode", "postal_code"),
    address1,
    // Address line 2 is its own value. Never a copy of line 1.
    address2: address2raw && normalizeQuestion(address2raw) !== normalizeQuestion(address1) ? address2raw : "",
    workAuth: profile?.workAuth ?? {}, salary: profile?.salaryExpectation ?? {}, startDate: str(profile?.startDate),
    eeo: {}, preferences: profile?.preferences ?? {},
  };
}

// ---- countries ------------------------------------------------------------------------------------------------------

const COUNTRIES: Record<string, string[]> = {
  US: ["united states", "united states of america", "usa", "u.s.", "us"], CA: ["canada"], GB: ["united kingdom", "uk", "great britain", "england"],
  IE: ["ireland"], DE: ["germany"], FR: ["france"], NL: ["netherlands"], ES: ["spain"], PT: ["portugal"], IT: ["italy"], SE: ["sweden"],
  CH: ["switzerland"], PL: ["poland"], IN: ["india"], AU: ["australia"], NZ: ["new zealand"], SG: ["singapore"], JP: ["japan"], IL: ["israel"],
  BR: ["brazil"], MX: ["mexico"], TR: ["turkey", "türkiye", "turkiye"], AT: ["austria"], BE: ["belgium"], DK: ["denmark"], FI: ["finland"], NO: ["norway"],
  GR: ["greece"], CZ: ["czech republic", "czechia"], RO: ["romania"], HU: ["hungary"], BG: ["bulgaria"], UA: ["ukraine"], RS: ["serbia"], AR: ["argentina"], CL: ["chile"],
  CO: ["colombia"], PH: ["philippines"], VN: ["vietnam"], ID: ["indonesia"], MY: ["malaysia"], TH: ["thailand"], KR: ["south korea"], CN: ["china"], TW: ["taiwan"],
  HK: ["hong kong"], AE: ["united arab emirates", "uae"], SA: ["saudi arabia"], ZA: ["south africa"], NG: ["nigeria"], KE: ["kenya"], EG: ["egypt"], PK: ["pakistan"], BD: ["bangladesh"],
  // Not a country, but a question or a notice about it is not about the United States either.
  EU: ["european union", "european economic area", "europe", "eu", "eea"],
};
/** Short names that are also words, or codes, count only in capitals. */
const CAPITALS_ONLY = new Set(["us", "uk", "eu", "eea", "uae"]);
const DISPLAY: Record<string, string> = {
  US: "United States", CA: "Canada", GB: "United Kingdom", IE: "Ireland", DE: "Germany", FR: "France", NL: "Netherlands", ES: "Spain", PT: "Portugal",
  IT: "Italy", SE: "Sweden", CH: "Switzerland", PL: "Poland", IN: "India", AU: "Australia", NZ: "New Zealand", SG: "Singapore", JP: "Japan", IL: "Israel",
  BR: "Brazil", MX: "Mexico", TR: "Turkey", AT: "Austria", BE: "Belgium", DK: "Denmark", FI: "Finland", NO: "Norway", GR: "Greece", CZ: "Czech Republic", RO: "Romania",
  HU: "Hungary", BG: "Bulgaria", UA: "Ukraine", RS: "Serbia", AR: "Argentina", CL: "Chile", CO: "Colombia", PH: "Philippines", VN: "Vietnam", ID: "Indonesia", MY: "Malaysia",
  TH: "Thailand", KR: "South Korea", CN: "China", TW: "Taiwan", HK: "Hong Kong", AE: "United Arab Emirates", SA: "Saudi Arabia", ZA: "South Africa", NG: "Nigeria", KE: "Kenya",
  EG: "Egypt", PK: "Pakistan", BD: "Bangladesh",
};

/** ISO code of a country given as a code or a name, or null. */
export function countryCode(v: string | null | undefined): string | null {
  const t = (v ?? "").trim().toLowerCase().replace(/^the /, "");
  if (!t) return null;
  for (const [code, names] of Object.entries(COUNTRIES)) if (t === code.toLowerCase() || names.includes(t)) return code;
  return null;
}

/** Every country a text names, in the table's order (the United States first). "US", "UK" and "EU" count only in capitals. */
export function countriesIn(text: string): string[] {
  const t = text.replace(/\bnew mexico\b/gi, " ");
  return Object.entries(COUNTRIES).filter(([, names]) => names.some((n) => CAPITALS_ONLY.has(n)
    ? new RegExp(`\\b${n.toUpperCase()}\\b`).test(t)
    : new RegExp(`(?<![a-z])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z])`, "i").test(t))).map(([code]) => code);
}

/** The country a question names ("... to work in Canada?"), if any. */
export const countryIn = (text: string): string | null => countriesIn(text)[0] ?? null;

/** A country nobody could place: no fact about any country answers a question about it. */
export const UNKNOWN_COUNTRY = "ZZ";

/** Every other country, by its English name. Kept apart from the table above, whose names are also looked for in job locations, where "Georgia" or "Lebanon" is a US place. */
const OTHER_COUNTRIES: [string, RegExp][] = (() => {
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const known = new Set(Object.values(COUNTRIES).flat());
  const out: [string, RegExp][] = [];
  const AZ = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
  for (const code of AZ.flatMap((a) => AZ.map((b) => a + b))) {
    const name = names.of(code) ?? code;
    if (code in COUNTRIES || name === code || known.has(name.toLowerCase()) || /^(Georgia|Jersey|Eurozone|United Nations|Unknown Region|Pseudo)/.test(name)) continue;
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out.push([code, new RegExp(`(?<![A-Za-z])(${esc}|${esc.toUpperCase()})(?![A-Za-z])`)]);
  }
  return out;
})();

/**
 * The country a question about working somewhere names. A place nobody knows ("authorized to work in Ruritania") is
 * UNKNOWN_COUNTRY, never silently the person's own: that would state a right to work they may not have.
 */
export function workCountryIn(text: string): string | null {
  // "The United States and Canada" is one question about two countries: no single fact answers it.
  if (countriesIn(text).length > 1) return UNKNOWN_COUNTRY;
  const known = countryIn(text) ?? OTHER_COUNTRIES.find(([, re]) => re.test(text))?.[0];
  if (known) return known;
  const place = /\b[Ww]ork(?:ing)?\b[^.?!]{0,30}?\bin (?:the )?([A-Z][A-Za-z.'-]*(?: [A-Z][A-Za-z.'-]*)*)/.exec(text)?.[1];
  if (!place || text === text.toUpperCase()) return null;
  const found = parseLocation(place).countries;
  return found.length === 1 ? found[0]! : UNKNOWN_COUNTRY;
}

/** Where the person lives, as a code: the country they gave, or the one their city and state are in. */
export function homeCountry(facts: Facts): string | null {
  const given = countryCode(facts.country);
  if (given || facts.country) return given;
  const found = parseLocation(facts.location).countries;
  return found.length === 1 ? found[0]! : null;
}

/** The one country a job is in, or null when its posting names none or several: the form's question is then the person's. */
export function onlyJobCountry(spec: { location?: { countries?: string[] } } | null | undefined, location: string | null | undefined): string | null {
  const place = parseLocation(location ?? "");
  const codes = new Set([...(spec?.location?.countries ?? []).map(countryCode), ...place.countries]);
  const [only] = codes;
  return codes.size === 1 && !place.regions.length && only && only !== "EU" ? only : null;
}

/** "US" as a form writes it: the name, or null for a code the table does not name. */
export const countryDisplay = (code: string): string | null => DISPLAY[code] ?? null;

/** Country of a job from its spec's countries, falling back to its location text. A place nobody could read, or offices in two countries, is UNKNOWN_COUNTRY; "Remote" is null. */
export function jobCountry(spec: { location?: { countries?: string[] } } | null | undefined, location: string | null | undefined): string | null {
  for (const c of spec?.location?.countries ?? []) { const code = countryCode(c); if (code) return code; }
  if (!location?.trim()) return null;
  const named = countryIn(location);
  if (named) return named;
  const place = parseLocation(location);
  if (place.remote === "remote") return null;
  // "London, NYC" is one job in two countries: a right to work in one of them is not the answer.
  return place.countries.length > 1 || (place.unknown && !place.multiple) ? UNKNOWN_COUNTRY : null;
}

type Auth = { authorized: boolean | null; needsSponsorship: boolean | null };

const bool = (v: unknown): boolean | null => {
  if (typeof v === "boolean") return v;
  if (typeof v === "string") { if (/^(yes|true|y)$/i.test(v.trim())) return true; if (/^(no|false|n)$/i.test(v.trim())) return false; }
  return null;
};

/** The profile's work authorisation for one country: keyed by country code, or flat (meaning the home country). */
export function authFor(facts: Facts, country: string | null): Auth | null {
  const wa = facts.workAuth;
  const read = (o: Record<string, unknown>): Auth => ({
    authorized: bool(o.authorized ?? o.authorised ?? o.authorizedUS ?? o.eligible),
    needsSponsorship: bool(o.needsSponsorship ?? o.requiresSponsorship ?? o.sponsorship ?? o.needsVisaSponsorship),
  });
  for (const [k, v] of Object.entries(wa)) {
    if (v && typeof v === "object" && !Array.isArray(v) && country && countryCode(k) === country) return read(v as Record<string, unknown>);
  }
  const flat = ["authorized", "authorised", "authorizedUS", "eligible", "needsSponsorship", "requiresSponsorship", "sponsorship", "needsVisaSponsorship"].some((k) => k in wa);
  if (flat) {
    const home = countryCode(str(wa.country)) ?? countryCode(facts.country) ?? (wa.authorizedUS !== undefined ? "US" : null);
    if (!country || !home || home === country) return read(wa);
  }
  return null;
}

// ---- answers --------------------------------------------------------------------------------------------------------

const DECLINE = [/decline/i, /prefer not/i, /don'?t wish/i, /do not wish/i, /choose not/i, /not (to )?(say|answer|disclose|specify|identify)/i];
const isDecline = (o: string): boolean => DECLINE.some((r) => r.test(o));

/** Pick by pattern order, skipping options that match `avoid`. */
function pick(options: readonly string[], patterns: RegExp[], avoid?: RegExp): string | null {
  for (const re of patterns) {
    const hit = options.find((o) => re.test(o) && !(avoid && avoid.test(o)));
    if (hit) return hit;
  }
  return null;
}

/** Answer yes or no: the matching option for choices, the bare word otherwise. */
function yesNo(q: PendingQuestion, yes: boolean): string | null {
  if (q.options.length === 0) return yes ? "Yes" : "No";
  // "Yes" before "Yes, I'm already planning to relocate". Two that each say more than yes are the person's choice.
  const says = q.options.filter((o) => (yes ? isYes(o) : isNo(o)));
  return says.find((o) => /^\W*(yes|no)\W*$/i.test(o)) ?? (says.length === 1 ? says[0]! : null);
}

/** A free-text value for a text question, or the option it means for a choice. Null when no option means it. */
function value(q: PendingQuestion, v: string): string | null {
  if (!v) return null;
  if (q.options.length === 0) return v;
  return matchOption(v, q.options);
}

const EEO_CATEGORY: [RegExp, string][] = [
  [/veteran/, "veteran"], [/disab/, "disability"], [/sexual orientation|lgbtq/, "orientation"],
  [/hispanic|latin[oax]/, "hispanic"], [/race|racial|ethnic/, "race"], [/gender|\bsex\b|transgender/, "gender"],
];

// A current-status answer cannot attest to someone's disability history (or vice versa).
export function disabilityOption(answer: string, options: string[]): string | undefined {
  const wording = (s: string) => s.toLowerCase().replace(/don['’]t/g, "do not")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/ or have had one in the past$/, " or had one in the past");
  const chosen = wording(answer);
  return options.find((option) => wording(option) === chosen);
}

/** EEO questions: the user's stored choice, otherwise decline to answer. Never guesses. */
function eeoAnswer(q: PendingQuestion, label: string, facts: Facts): string | null {
  const cat = EEO_CATEGORY.find(([re]) => re.test(label))?.[1];
  const chosen = ((cat && facts.eeo[cat]) || "decline").trim();
  const decline = (): string | null => (q.options.length === 0 ? "Decline to answer" : pick(q.options, DECLINE));
  if (/^(decline|prefer not|n\/a)/i.test(chosen)) return decline();
  if (q.options.length === 0) return chosen;
  const open = q.options.filter((o) => !isDecline(o));
  if (cat === "disability") return disabilityOption(chosen, open) ?? decline();
  if (isYes(chosen) || isNo(chosen)) return yesNo({ ...q, options: open }, isYes(chosen)) ?? decline();
  return matchOption(chosen, open) ?? decline();
}

function salaryAnswer(q: PendingQuestion, label: string, facts: Facts): string | null {
  const s = facts.salary;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : typeof v === "string" && Number(v.replace(/[^\d.]/g, "")) > 0 ? Number(v.replace(/[^\d.]/g, "")) : null);
  const amount = num(s.amount) ?? num(s.target) ?? num(s.max) ?? num(s.min);
  if (amount === null) return null;
  if (q.options.length > 0) {
    // Range options ("$100,000 - $150,000", "150k+", "Under 80k"): the one that contains the amount.
    const nums = (o: string) => [...o.toLowerCase().replace(/,/g, "").matchAll(/(\d+(?:\.\d+)?)\s*(k\b)?/g)].map((m) => Number(m[1]) * (m[2] ? 1000 : 1));
    for (const o of q.options) {
      const n = nums(o);
      if (n.length >= 2 && amount >= n[0]! && amount <= n[1]!) return o;
      if (n.length === 1 && /\+|above|over|more|or higher/i.test(o) && amount >= n[0]!) return o;
      if (n.length === 1 && /under|below|less|up to/i.test(o) && amount < n[0]!) return o;
    }
    return null;
  }
  if (/number|numeric|digits|\bamount only\b|\busd\b|\(\$\)|\$/.test(label) || /^\d+$/.test(String(amount)) && /\b(usd|\$)\b/i.test(label)) return String(Math.round(amount));
  const currency = str(s.currency) || "USD";
  const period = str(s.period);
  return `${Math.round(amount).toLocaleString("en-US")} ${currency}${period ? ` per ${period}` : ""}`;
}

const HEAR = /(hear|heard|learn(ed)?|find|found) (out )?about (us|this|the|our)|how did you (find|hear|learn|discover|come across)|where did you (first )?(hear|find|see|learn)|referral source|source of (this )?application/;
const SALARY = /salary|compensation|pay (expectation|range|requirement)|desired (pay|rate)|expected (pay|rate)|rate expectation/;
const START = /start date|when (can|could|would) you (start|begin|join)|when (can|could|would) you be (able|available|ready) to (start|begin|join)|earliest (possible )?(start|date|availab)|available to start|availability (to start|date)|when would be your availability|how soon .{0,25}(start|begin|join)/;
const AUTH = /(authori[sz]ed|authori[sz]ation|eligible|legally|right|permitted|legal right) to (lawfully |legally )?work|work authori[sz]ation|work permit|employment eligibility/;
const EMPLOYER_HELP = /\b((employer|company)('s)? (support|assistance|help)|(support|assistance|help) from ((your|the|an|our) (employer|company)|us))\b/;

/** Employer help with a work permit is sponsorship, not evidence of current authorization. */
export function employerSupport(label: string): "required" | "not_required" | "without" | null {
  const help = EMPLOYER_HELP.exec(label);
  if (!help) return null;
  if (!AUTH.test(label) && !/\b(employment authori[sz]ation|permission to work|immigration|visa|legally work)\b/.test(label)) return null;
  const before = label.slice(0, help.index).replace(/n['’]t\b/g, " not");
  const qualifier = before.replace(/\b(any |future |kind of |form of |type of )+$/, "");
  if (/\b(not (need|require)|no need for) $/.test(qualifier)) {
    // "Are you authorized to work and do not need support?" requires both facts.
    const eligible = /\b(are you|you are|will you be) (currently |legally |already )*(authori[sz]ed|eligible|permitted|able|entitled) to work\b|\bcan you (legally )?work\b/;
    const holdsPermit = /\b(have|hold|possess) (a |the |an |valid |current |legal )*(work permit|work authori[sz]ation|(authori[sz]ation|right) to work)\b/;
    return eligible.test(before) || holdsPermit.test(before) ? "without" : "not_required";
  }
  if (/\bwithout (needing |requiring )?$/.test(qualifier)) return "without";
  return /\b(need|require|required|requiring|seek)\b/.test(label) ? "required" : null;
}
export function needsPersonalAuthAnswer(label: string, support = employerSupport(label)): boolean {
  if (CITIZENSHIP_QUESTION.test(label) && (AUTH.test(label) || support || /sponsor/.test(label))) return true;
  // Authorization alone does not establish that the applicant holds a visa or a permit.
  if ((support === "without" || /\bwithout the need for\b/.test(label)) && /\b(visa|work permit)\b/.test(label)) return true;
  // “Have you got” asks about current possession; other “have you” clauses may ask about past help.
  const current = support === "without" ? label.replace(/^have you currently got\b/, "have you got") : label;
  const history = current.replace(/\bwill you ever\b/g, "will you").replace(/\bhave you got\b/g, "do you have");
  return !!support && /\b(ever|previously|in the past|before|used to|formerly|did you|have you|had you|were you)\b/.test(history);
}

/** A question about citizenship or permanent residence ("Are you a US citizen?", "... or green card holder?", "a U.S. person?"). */
export const CITIZENSHIP_QUESTION = /\bcitizen|permanent resident|green card|\bu\.? ?s\.? persons?\b/;
const EEO = /\b(gender|sex|race|racial|ethnicity|ethnic|hispanic|latino|latina|latinx|veteran(?:status)?|disability|disabled|sexual orientation|lgbtq|transgender)\b/;

/**
 * Answer from facts only, or null. Every choice is one of `q.options` exactly; when no option means the answer, null.
 * `targetCountry` is the country the job (or the question) is about, for work authorisation.
 */
export function defaultAnswer(q: PendingQuestion, facts: Facts, ctx: { jobCountry: string | null }): string | null {
  if (q.type === "file") return null;
  const label = q.text.toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();
  if (!label) return null;
  const short = label.length <= 70;

  if (EEO.test(label) && !/sponsor|authori[sz]|work/.test(label)) return eeoAnswer(q, label, facts);

  if (HEAR.test(label)) {
    // Only what the person said. Nothing said, or no option that means it: the person answers.
    const stated = str(facts.preferences.heardAbout);
    if (!stated) return null;
    return q.options.length === 0 ? stated : matchOption(stated, q.options);
  }

  if (SALARY.test(label)) return salaryAnswer(q, label, facts);

  if (START.test(label) && !/why|motivat/.test(label)) return value(q, facts.startDate);

  if (/relocat/.test(label)) {
    // "Do you require relocation (assistance) to work in our SF office?" asks where the person lives now, not whether they
    // are willing to move: willingness says nothing about it, so it is left to the person.
    if (/\b(require|requires|need|needs)\b[^?]{0,40}\breloca|\breloca\w*\s+(assistance|package|support|benefits?|stipend|help)\b/.test(label)) return null;
    const r = bool(facts.preferences.willingToRelocate ?? facts.preferences.relocate ?? facts.preferences.openToRelocation);
    return r === null || (q.options.length > 0 && !q.options.some((o) => isYes(o) || isNo(o))) ? null : yesNo(q, r);
  }

  const target = workCountryIn(q.text) ?? ctx.jobCountry ?? countryCode(facts.country) ?? countryCode(str(facts.workAuth.country));
  const support = employerSupport(label);
  if (needsPersonalAuthAnswer(label, support)) return null;
  // Whether an agency would clear someone is not in the profile, and "a citizen living in the US" is two facts.
  if (/\bclearance\b/.test(label)) return null;
  // Being a citizen here says nothing about a second citizenship.
  if (/\b(dual|multiple|another|other|second)\b.{0,20}\b(citizen|national)/.test(label)) return null;
  if (CITIZENSHIP_QUESTION.test(label)) {
    if (/\b(resid(e|es|ing)|living|located)\b/.test(label)) return null;
    // Only the citizenship and permanent residence the profile states; being authorised to work says neither.
    const a = target ? parseWorkAuthMap(facts.workAuth, countryCode(facts.country) ?? "US")[target] : undefined;
    if (!a) return null;
    const citizenAsked = /citizen/.test(label);
    const residentAsked = /permanent resident|green card|\bu\.? ?s\.? persons?\b/.test(label);
    // "Are you a permanent resident?" alone: a citizen is not one, so that answer is left to the person.
    if (residentAsked && !citizenAsked && !/person/.test(label) && a.citizen === true) return null;
    const holds = residentAsked ? a.permanentResident : a.citizen;
    return holds === null ? null : yesNo(q, holds);
  }
  if (support || /sponsor/.test(label)) {
    const a = authFor(facts, target);
    if (!a) return null;
    const needs = a.needsSponsorship;
    if (needs == null) return null;
    if (support === "without") {
      if (a.authorized == null) return null;
      return yesNo(q, a.authorized && !needs);
    }
    if (support) return yesNo(q, support === "required" ? needs : !needs);
    // "Are you able to work without sponsorship?" asks the opposite way round. A "not" about the person in any other place
    // could turn it round too, so that is theirs to answer: a wrong No here ends an application.
    // Only the question is read: a note after it ("this applies even if you don't need sponsorship immediately") is not it.
    const bare = label.replace(/\([^)]*(\)|$)/g, " ").replace(/\b(please )?note\b.*$/, " ");
    const asked = (bare.match(/[^.?!;]*\?/g) ?? [bare]).join(" ").replace(/\s+/g, " ").trim() || label;
    if (/\b(unable|cannot|can't|not able)\b[^.?;]{0,60}\bwithout\b[^.?;]{0,60}\bsponsor/.test(asked)) return null;
    if (/\b(if|although|though|whether|unless)\b[^.?;]{0,60}(\bnot\b|n't\b)[^.?;]{0,80}\bsponsor/.test(asked)) return null;
    const inverted = /\bwithout\b[^.?;]{0,60}\bsponsor|not (require|need) (visa |employer )?sponsorship|able to work (in|without)/.test(asked)
      || /\b(you|i)\b[^.,?;]{0,25}(\bnot\b|n't\b)[^.,?;]{0,40}\b(require|need)\b[^.?;]{0,40}\bsponsor/.test(asked);
    if (!inverted && /\b(you|i)\b[^.?;]{0,25}(\bnot\b|n't\b)[^.?;]{0,80}\bsponsor/.test(asked)) return null;
    if (inverted && (AUTH.test(label) || /able to work/.test(label))) {
      if (a.authorized === false || needs) return yesNo(q, false);
      if (a.authorized === null) return null;
    }
    return yesNo(q, inverted ? !needs : needs);
  }
  if (AUTH.test(label)) {
    const a = authFor(facts, target);
    if (!a || a.authorized === null) return null;
    return yesNo(q, a.authorized);
  }

  if (short) {
    if (/^(legal )?(first|given) name\b/.test(label)) return value(q, facts.firstName);
    if (/^(legal )?(last|family) name\b|^surname\b/.test(label)) return value(q, facts.lastName);
    if (/^(your )?(full|legal) name\b|^(your )?name\b$/.test(label)) return value(q, facts.fullName);
    if (/^(your )?e-?mail( address)?\b/.test(label)) return value(q, facts.email);
    if (/^(your )?(phone|mobile|telephone|cell)( number)?\b/.test(label)) return value(q, facts.phone);
    if (/linkedin/.test(label)) return value(q, facts.linkedin);
    if (/github/.test(label)) return value(q, facts.github);
    if (/\b(website|portfolio|personal (site|url|page)|blog)\b/.test(label) && !/company|employer/.test(label)) return value(q, facts.website);
    if (/address( line)? ?2\b|apartment|\bapt\b|\bsuite\b|\bunit\b/.test(label)) return value(q, facts.address2);
    if (/address( line)? ?1\b|street address|^address\b/.test(label)) return value(q, facts.address1);
    if (/\b(zip|postal)\b/.test(label)) return value(q, facts.zip);
    if (/^city\b/.test(label)) return value(q, facts.city);
    if (/^(state|province)\b|state\s*\/\s*province/.test(label)) return value(q, facts.state);
    if (/^country\b|country of residence|country.*(reside|live|based)/.test(label) && !/work|citizen/.test(label)) {
      const code = homeCountry(facts);
      if (!facts.country && !code) return null;
      if (q.options.length === 0) return facts.country || (code ? (DISPLAY[code] ?? null) : null);
      return matchOption(facts.country, q.options) ?? (code && DISPLAY[code] ? matchOption(DISPLAY[code], q.options) ?? q.options.find((o) => countryCode(o) === code) ?? null : null);
    }
    if (/^(current |your )?(location|city)\b|where (are you|do you) (currently )?(located|based|live)|current (city|location)/.test(label)) return value(q, facts.location);
  }
  return null;
}
