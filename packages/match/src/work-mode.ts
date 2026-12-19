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

// Resolve each attendance predicate independently. A waiver for another action
// (e.g. relocation) is not permission to skip a scheduled day in the office.
const ACTOR = /\b(?:you|employees?|candidates?|applicants?|hires?|staff|team members?|incumbent|individual|person)\b/gi;
const ACTION = /\b(be based|be|work|report|come|go|attend|visit)$/i;
const DIRECT = /(?:^|\bactor (?:(?:is|are|will be) )?)(?:must|shall|will|need to|expected to|required to)$/i;
const INDIRECT = /\b(?:requires?|expects?) (?:all |its |our |the )?actor to$/i;
// Focus particles negate exclusivity ("not just X"), not the obligation itself.
const NEGATED = /\b(?:not|never|no longer|\w+n['’]t)(?: (?!(?:only|merely|simply|solely|exclusively|purely)\b)\w+ly)*$/i;
const PERMISSION = /\b(?:may|can|welcome to|optional|voluntary|no|not|(?:remotely|from home) or)$/i;
const SCHEDULE_CONTEXT = /\b(?:schedule|arrangement|working|with|requires?|required|expected|must|actor (?:is|are|will be)|remote|remotely)\s*\/?$/i;
const CONTINUATION = /^(?:#|\/\s*(?:#|remote (?:the|for|on|remaining|rest))|(?:mon|tues|wednes|thurs|fri|satur|sun)days?\b|(?:in|at|from|on|every|each|for|per|to|or|with|is|are|work)\b)/i;

function attendanceConflict(before: string, place: string, after: string): boolean {
  const scheduled = before.endsWith("#") || after.startsWith("#");
  const left = before.replace(/#$/, "").trim();
  const right = after.replace(/^#/, "").trim();
  const action = left.match(ACTION)?.[1];
  const subject = left.replace(ACTION, "").trim().replace(ACTOR, "actor");
  const obligation = subject.match(INDIRECT);
  const governor = obligation ? subject.slice(0, obligation.index).trim() : subject;
  if (NEGATED.test(governor) || PERMISSION.test(subject)
    || /\b(?:not|never) (?:be )?(?:required|expected) to$/.test(subject)
    || /^(?:(?:is|are|will be) )?(?:optional|voluntary|not required|not mandatory)\b/.test(right)) return false;

  // Applicant interview attendance says nothing about regular work. Working
  // onsite to conduct interviews is a job duty, not an applicant interview.
  if (action !== "work" && /^(?:for|during|to attend) (?:(?:the|your|an?) (?:[\w-]+ ){0,4})?(?:interviews?|hiring process|selection process)\b/.test(right)) return false;
  if (!after.startsWith("#") && /^(?:support|users|customers|interviews?|training|events?|software|equipment)\b/.test(right)) return false;
  if (action && (DIRECT.test(subject) || obligation)) return true;
  if (place === "attendance" && /\b(?:mandatory|required)$/.test(left)) return true;
  if ((place === "attendance" || left.endsWith("working") || right.startsWith("work "))
    && /^(?:work )?(?:(?:is|are|will be) )?(?:mandatory|required|expected)\b/.test(right)) return true;

  if (!scheduled || place === "hybrid") return false;
  if (left && (!action || action === "be") && !SCHEDULE_CONTEXT.test(subject)) return false;
  return after.startsWith("#") || !right || CONTINUATION.test(right);
}

function requiredAttendance(clause: string): boolean {
  if (!/\b(?:office|hybrid|on[- ]?site|in[- ]person)\b/i.test(clause)) return false;
  if (assignment(clause) === "office") return true;
  const frequency = /\b(?:(?:at least |for |up to )?(?:\d+|one|two|three|four|five) days?(?: (?:a|per|each) week)?|weekly|twice a week)\b/gi;
  const schedule = clause.toLowerCase()
    .replace(/\b(?:in|at|to|from|attend)[- ](?:(?:the|our|an?|your|their) (?:[\w’'-]+ ){0,5})?office\b(?! (?:equipment|supplies|software|suite|365|tools))/gi, (place) => /^attend/i.test(place) ? "attend onsite" : "onsite")
    .replace(/\b(?:on[- ]?site|in[- ]person|office) (?:attendance|presence|visits?|days?)\b/gi, "attendance")
    .replace(frequency, "#")
    .replace(/[^\w\s#]+(?=\s*#)/g, " ")
    .replace(/[()\[\]–—+]/g, " ")
    .replace(/\s+/g, " ").trim();
  for (const match of schedule.matchAll(/\b(?:attendance|on[- ]?site|in[- ]person|hybrid)\b/g)) {
    const before = schedule.slice(0, match.index).trim();
    const after = schedule.slice(match.index + match[0].length).trim();
    if (attendanceConflict(before, match[0], after)) return true;
  }
  return false;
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
