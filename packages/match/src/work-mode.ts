import type { JobSpec } from "@norinote/shared";
import { locationFits, type JobLike } from "./lanes.js";
import type { MatchProfile } from "./profile.js";

const SENSING = /\bremote[- ]sensing\b/i;
// A qualified restriction ("not permitted outside the US") is not a blanket denial.
const REMOTE_DENIAL = /\b(?:(?:no|not|never) (?:an? )?(?:fully |100% )?(?:remote(?: (?:role|position|job|work|option))?|work from home)|remote (?:work )?(?:is )?(?:not (?:allowed|available|offered|permitted|possible)|unavailable))(?: (?:for|in|on) (?:this|the) (?:role|job|position|opening|team))?\s*(?=$|[.!?;,\n])/i;
const OFFICE_MODE = /\b(?:hybrid|on[- ]?site|in[- ]office)\b/i;

// These feeds set the flag from a structured field or location, never the job title.
const TITLE_INDEPENDENT_FEEDS = new Set(["ashby", "lever", "smartrecruiters", "bamboohr", "icims", "careers-site"]);

type Preference = MatchProfile["remotePreference"];

export function needsWorkplaceText(preference: Preference, job: JobLike): boolean {
  if (preference === "only") return job.remote;
  return preference === "no" && (!job.remote || SENSING.test(job.title));
}

// Require an assignment, not a mention of a workplace, equipment, interview or skill.
function assignment(clause: string) {
  const label = clause.match(/^(?:workplace|work (?:mode|arrangement|location)|location|schedule) (.+)$/i);
  const statement = clause.match(/\b(?:this|(?:the |this )?(?:position|role|job)) (?:is|will be) (?:an? )?(.+)$/i);
  const direct = clause.match(/\b(?:this|the) ((?:(?:fully|100%) )?(?:hybrid|on[- ]?site|in[- ]office|remote) (?:role|position|job))\b/i);
  const value = label?.[1] ?? statement?.[1] ?? direct?.[1];
  if (!value) return;
  const mode = value.match(/^(?:based |fully |100% )?(remote|hybrid|on[- ]?site|in[- ]office)(?=$| (?:in|at|from|within|role|position|job|work|schedule|model|arrangement)\b)/i)?.[1];
  if (mode) return mode.toLowerCase() === "remote" ? "remote" : "office";
}

// Only a schedule fragment or an employee/work directive establishes attendance.
// "Interviews take place onsite weekly" has its own subject, not the applicant.
function hasWorkSchedule(schedule: string): boolean {
  const location = /\b(?:attendance|on[- ]?site|in[- ]person) #|# (?:on[- ]?site|in[- ]person)\b/gi;
  const workContext = /\b(?:schedule|arrangement|work|working|come|go|report|with|requires?|required|expected|must|you must be|(?:you|employees|staff) (?:are|will be)|remote|remotely)\s*\/?$/i;
  const continuation = /^(?:#|\/\s*(?:#|remote (?:the|for|on|remaining|rest))|(?:mon|tues|wednes|thurs|fri|satur|sun)days?\b|(?:in|at|from|on|every|each|for|per|to|or|with|is|are|work)\b)/i;
  for (const match of schedule.matchAll(location)) {
    const before = schedule.slice(0, match.index).trim();
    if (before && !workContext.test(before)) continue;
    const after = schedule.slice(match.index + match[0].length).trim();
    if (match[0].endsWith("#") || !after || continuation.test(after)) return true;
  }
  return false;
}

function requiredAttendance(clause: string): boolean {
  if (!/\b(?:office|hybrid|on[- ]?site|in[- ]person)\b/i.test(clause)) return false;
  if (assignment(clause) === "office") return true;
  // Bind obligation and frequency to the attendance action, not to the entire sentence.
  const action = clause
    .replace(/\b(?:not|never|no longer|\w+n['’]t) (?:\w+ly )?(?:require|expect)\b/gi, "optional")
    .replace(/\b(?:on[- ]?site|in[- ]person|in (?:the |our )?office) (?:for|during|to attend) (?:[\w'-]+ ){0,4}(?:interviews?|interviewing|hiring process|selection process)\b/gi, "interview")
    .replace(/\b(?:requires?|expects?) (?:all |its |our |the )?(?:you|employees?|candidates?|applicants?|hires?|staff|team members?|incumbent|individual|person) to\b/gi, "you must")
    .replace(/\b(?:you|employees?|candidates?|applicants?|hires?|staff|team members?|incumbent|individual|person) (?:(?:are|is|will be) (?:expected|required) to|must|will|shall|need to) be\b/gi, "you must be")
    .replace(/\b(?:not|never) (?:be |have to |going to be )?(?:required to|expected to|need to|have to)\b/gi, "optional")
    .replace(/\b(?:in|at|to|from|attend)[- ](?:(?:the|our|an?|your|their) (?:[\w’'-]+ ){0,5})?office\b(?! (?:equipment|supplies|software|suite|365|tools))/gi, (place) => /^attend/i.test(place) ? "attend onsite" : "onsite")
    .replace(/\b(?:on[- ]?site|in[- ]person|office) (?:attendance|presence|visits?|days?)\b/gi, "attendance");
  if (/\b(?:no|not|optional|voluntary) (?:onsite |office )?attendance\b/i.test(action)) return false;
  // The frequency can occur on either side of the workplace. Resolve permission on
  // the action without that modifier; a choice of two offices still requires travel.
  const frequency = /\b(?:(?:at least |for |up to )?(?:\d+|one|two|three|four|five) days?(?: (?:a|per|each) week)?|weekly|twice a week)\b/gi;
  // An adjective modifying another activity ("weekly onsite interviews") is not a work location.
  const schedule = action.replace(frequency, "#")
    .replace(/[^\w\s#]+(?=\s*#)/g, " ")
    .replace(/[()\[\]–—+]/g, " ")
    .replace(/\s+/g, " ").trim();
  const directive = schedule.replace(/# */g, "").trim();
  const optionalSchedule = /\b(?:optional|voluntary|not required|not mandatory)\b/i.test(directive)
    || /\b(?:may|can|welcome to) (?:work|be|come|go|attend|visit) (?:on[- ]?site|in[- ]person|attendance)\b/i.test(directive)
    || /\b(?:remotely|from home) or (?:work |come |go )?on[- ]?site\b/i.test(directive);
  const applicant = /(?:^|\b(?:you|employees?|candidates?|applicants?|hires?|staff|team members?|incumbent|individual|person) (?:(?:is|are|will be) )?)(?:must|shall|will|need to|expected to|required to) (?:be |work |report |come |go |attend |be based )(?:on[- ]?site|in[- ]person|hybrid)\b(?! (?:support|users|customers|interviews?|training|events?|software|equipment))/i;
  return applicant.test(directive)
    || /\b(?:mandatory|required) attendance\b|\b(?:attendance|on[- ]?site work|working on[- ]?site) (?:is |are |will be )?(?:mandatory|required|expected)\b/i.test(directive)
    || (!optionalSchedule && hasWorkSchedule(schedule));
}

function clauses(text: string): string[] {
  return text.replace(/^\s*(?:[-*•–—]+|\d+[.)])\s*/gm, "")
    .replace(/\b(?:[A-Z]\.){2,}(?= office\b)/g, (place) => place.replaceAll(".", ""))
    .replace(/\b(?:(?:Microsoft|MS|Libre|Open) ?Office|Office (?:365|suite|software))\b/gi, "software")
    .replace(/,\s*(?=(?:[\w’'-]+ ){1,3}office\b)/gi, " ")
    .split(/[.!?;,\n]|\b(?:but|however|whereas|although|and|while)\b/i).map((part) => part.replace(/[:\s]+/g, " ").trim());
}

/** A veto for saves only. An explicit contradiction disqualifies; silence doesn't override a feed flag. */
export function workModeExclusion(
  profile: Pick<MatchProfile, "lanes" | "remotePreference">, job: JobLike,
  mode: JobSpec["location"]["remote"] | undefined, evidence?: { ats: string; text: string },
): string | undefined {
  if (!profile.remotePreference) return;
  const text = evidence?.text ?? "";
  const statements = clauses(text);
  // Some feeds and the heuristic spec both derive remote from the same title.
  const sensing = SENSING.test(job.title);
  const titleOnly = sensing && !TITLE_INDEPENDENT_FEEDS.has(evidence?.ats ?? "");
  const assignedRemote = statements.some((part) => assignment(part) === "remote" || /^you (?:will|can|may) work (?:remotely|from home)\b/i.test(part));
  const remoteLabel = /\b(?:remote|work from home|wfh|anywhere)\b/i.test(job.location ?? "")
    || /(?:^|[-–(|,] *)(?:fully |100% )?(?:remote|work from home|wfh)\s*(?:$|[)|,])/i.test(job.title);
  const remote = (job.remote && !titleOnly) || remoteLabel || assignedRemote;
  if (profile.remotePreference === "only") {
    if (!job.remote || !remote || mode === "hybrid" || mode === "onsite" || OFFICE_MODE.test(job.location ?? "")
      || /(?:^|[-–(|,] *)(?:hybrid|on[- ]?site|in[- ]office)\s*(?:$|[)|,])/i.test(job.title)
      || REMOTE_DENIAL.test(text) || statements.some(requiredAttendance)) return "You only want remote roles.";
  } else {
    if (remote || (!sensing && mode === "remote")) return "You excluded remote roles.";
    if (sensing && !profile.lanes.some((lane) => locationFits(lane, { location: job.location, remote: false }))) return "This workplace is outside your search.";
  }
}
