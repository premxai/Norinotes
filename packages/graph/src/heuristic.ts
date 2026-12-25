/**
 * Deterministic resume parser: sections, role headers with date ranges, bullets, skill lists. It is the fallback when
 * the model's output is invalid, so a resume still yields career points. It never invents anything: every point carries
 * the resume line it came from.
 */
import { certificationsFromSections, type CertSections } from "./certifications.js";
import { CERT_WORD } from "./certifications.js";
import { canonicalSkill, findSkills, mentionedSkills, normalizeSkills } from "./skills.js";
import {
  DATE_RANGE, DATE_SOURCE, extractMetrics, extractScope, isPresent, normalizeDate, sectionOf, type Metric, type Section,
} from "./text.js";

export type PointKind = "role" | "project" | "achievement" | "education" | "skill" | "certification";

/** A career point before it is stored. Skills are canonical; `metrics` hold numbers and what they measure. */
export type DraftPoint = {
  kind: PointKind;
  title: string;
  org: string | null;
  startDate: string | null;
  endDate: string | null;
  text: string;
  skills: string[];
  scope: Record<string, unknown>;
  metrics: Metric[];
  sourceQuote: string | null;
};

const BULLET = /^\s*(?:[•·●▪■◦‣▸►○∙]\s*|[-–—*]\s+)(.+?)\s*$/;
const TITLE_RE = /\b(engineer(?:ing)?|developer|programmer|manager|director|analyst|designer|scientist|lead|intern|internship|consultant|architect|specialist|associate|officer|president|vp|vice president|head|founder|co-founder|cto|ceo|coo|cfo|coordinator|representative|executive|administrator|technician|strategist|researcher|recruiter|accountant|owner|principal|staff|senior|junior|sr\.?|jr\.?|assistant|advisor|writer|editor|marketer|agent|trainee|apprentice|fellow|teacher|instructor|professor|sales|swe|sde|devops|sre|tester|qa|admin|partner|supervisor|generalist)\b/i;
const COMPANY_HINT = /\b(?:inc|llc|ltd|limited|corp|corporation|company|gmbh|plc|pvt|labs?|technologies|group|holdings|bank|studios?|ventures|solutions|university|hospital|agency)\b\.?/i;
const EMPLOYMENT_PART = /^\(?(?:intern(?:ship)?|contract(?:or)?|freelance|part[- ]time|full[- ]time|temporary|temp|apprentice(?:ship)?|seasonal|permanent|self[- ]employed)\)?$/i;
/** "City, ST", "City, State", "Remote" — but not a title or employer that merely contains a comma ("Supervisor, Home Improvement"). */
function isLocationPart(p: string): boolean {
  if (/^(?:remote|hybrid|on-?site)(?:\s*\(.*\))?$/i.test(p)) return true;
  if (TITLE_RE.test(p)) return false;
  if (/^[A-Z][\p{L}.' ]{1,40},\s*[A-Z]{2},\s*(?:USA?|United States|Canada)$/u.test(p)) return true;
  const m = /^([A-Z][\p{L}.' ]{1,40}?),\s*([A-Z][\p{L}]*(?:\s+[A-Z][\p{L}]*)?)$/u.exec(p);
  if (!m) return false;
  if (/^[A-Z]{2}$/.test(m[2]!)) return true;
  return m[1]!.trim().split(/\s+/).length <= 2 && m[2]!.split(/\s+/).length <= 2;
}
/** Product names that tag a role ("Cloud Infrastructure Engineer, Google Cloud") are employer context, not the title. */
const PRODUCT_TAIL = /[,–-]\s*(?:Google Cloud(?: Platform)?|Amazon Web Services|AWS|Microsoft Azure|Azure|GCP)\s*$/i;
const SEP_RE = /\s[|•·—–.-]\s/;
/** The visible text of a link beside a header ("Details", "Demo"), which names nothing. */
const LINK_LABEL = /^(?:details|links?|website|(?:live )?demo|view(?: project)?|source code|case study)$/i;
const DEGREE_RE = /\b(?:bachelor|master|doctor|ph\.?d|b\.?s\.?c?|b\.?a\.?|b\.?e\.?|b\.?tech|m\.?s\.?c?|m\.?a\.?|m\.?tech|mba|diploma|associate|certificate|certification|high school|degree)\b/i;
const SCHOOL_RE = /\b(?:university|college|institute|school|academy|polytechnic)\b/i;

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const stripEdges = (s: string) => s.replace(/^[\s,;:|•·–—)-]+|[\s,;:|•·–—(-]+$/g, "");

/** "DataEngineer" from a poor text layer: split camelCase runs, glued small words and dot joins. Used sparingly. */
function deglue(s: string): string {
  if (/\s/.test(s) || s.length < 10 || !/[a-z][A-Z]/.test(s)) return s;
  const camel = s.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/\.(?=[a-z])/g, ". ");
  const out: string[] = [];
  for (const token of camel.split(/\s+/)) {
    // "inStatistics" -> "in Statistics", "Instituteof" -> "Institute of"; never split inside an ordinary word.
    const mid = /^(.+?[a-z])(of|in|for|and|the|at|on|to)([A-Z].*)$/.exec(token);
    if (mid) { out.push(mid[1]!, mid[2]!, mid[3]!); continue; }
    const end = /^(.+?[a-z])(of|in|for|and|the|at|on|to)$/.exec(token);
    if (end) { out.push(end[1]!, end[2]!); continue; }
    out.push(token);
  }
  return out.join(" ").trim();
}

/** "Northwind Robotics, Austin, TX" is Northwind Robotics; "University of California, Davis, CA" needs its campus. */
function withoutCity(org: string): string {
  const name = org.replace(/,\s*[A-Z][\p{L}.' ]{1,30},\s*[A-Z]{2}$/u, "");
  return /\bUniversity of [A-Z]\w+$/.test(name) ? org : name;
}

type Header = { title: string; org: string | null; start: string | null; end: string | null; lone: boolean; raw: string };

function parseHeader(rawLines: string[]): Header {
  const raw = rawLines.join(" | ");
  // A pending line that carried an inline heading label ("EXPERIENCE: Senior Engineer | …") loses the label.
  let s = raw.replace(/^\s*(?:(?:professional|work|relevant|contract|consulting|freelance)\s+)?(?:experience|employment|education(?:\s+and\s+certifications?)?|certifications?|licen[sc]es?|skills?|summary|projects?)\s*:\s*/i, "");
  let start: string | null = null, end: string | null = null, lone = false;
  const m = DATE_RANGE.exec(s);
  if (m) {
    start = normalizeDate(m[1]);
    end = isPresent(m[2]) ? null : normalizeDate(m[2]);
    s = s.replace(m[0], " | ");
  } else {
    // "Product Analytics Intern | Fernwood Software | Summer 2023": a single date is the start, open-ended.
    const single = new RegExp(`(?<![A-Za-z])(${DATE_SOURCE})(?![\\w])`, "i").exec(s);
    if (single) {
      start = normalizeDate(single[1]);
      lone = true;
      s = s.replace(single[0], " | ");
    }
  }
  let parts = s.split(/\s*[|•·]\s*|\s+[—–.]\s+|\s+-\s+|\s{3,}/).map((p) => stripEdges(clean(p))).filter(Boolean);
  parts = parts.flatMap((p) => {
    const at = /^(.+?)\s+(?:at|@)\s+(.+)$/i.exec(p);
    return at && TITLE_RE.test(at[1]!) ? [at[1]!, at[2]!] : [p];
  });
  parts = parts.map(deglue).filter((p) => !EMPLOYMENT_PART.test(p) && !LINK_LABEL.test(p) && !isLocationPart(p));
  if (parts.length === 1) {
    const c = parts[0]!.split(/\s*,\s*/);
    if (c.length >= 2 && TITLE_RE.test(c[0]!) && !TITLE_RE.test(c[1]!)) parts = [c[0]!, c.slice(1).join(", ")];
  }
  // The title is the part with the most title words; company hints ("Inc", "Labs") count against it.
  let ti = 0, best = -Infinity;
  const words = new RegExp(TITLE_RE.source, "gi");
  parts.forEach((p, i) => {
    const n = p.match(words)?.length ?? 0;
    const score = n * 2 - (COMPANY_HINT.test(p) ? 3 : 0) - i * 0.1;
    if (n > 0 && score > best) { best = score; ti = i; }
  });
  let title = clean(parts[ti] ?? "");
  const org = parts.find((p, i) => i !== ti && !/^\d+$/.test(p)) ?? null;
  if (parts.length >= 2) title = title.replace(PRODUCT_TAIL, "").trim();
  return { title, org: org ? withoutCity(clean(org)) : null, start, end, lone, raw: rawLines.join(" ") };
}

function looksLikeHeader(line: string, previous?: string): boolean {
  if (DATE_RANGE.test(line)) return true;
  if (line.length <= 90 && !/[.;]$/.test(line) && (SEP_RE.test(line) || (/\s(?:at|@)\s/.test(line) && TITLE_RE.test(line)))) return true;
  // Explicit employer/date boundaries win, but a team name can continue a wrapped result.
  if (previous && (/\b(?:for|with|to|by|across|from|in|of|and|the)$/i.test(previous) || extractMetrics(line).length)) return false;
  return line.length <= 60 && /^[A-Z]/.test(line) && TITLE_RE.test(line) && !/[.;,]$/.test(line);
}

type Block = { header: Header; bullets: string[]; quotes: string[] };

/** Keep wrapped bullets intact when locating a model's partial source quote. */
export function achievementLines(resume: string): string[] {
  const lines: string[] = [];
  let inBullet = false;
  for (const raw of resume.split("\n")) {
    const line = raw.trim();
    const bullet = BULLET.test(line);
    if (!line || sectionOf(line) || CONTACT_LINE.test(line)) { inBullet = false; continue; }
    if (inBullet && !bullet && !looksLikeHeader(line, lines.at(-1))) {
      lines[lines.length - 1] += " " + line;
    } else {
      lines.push(line);
      inBullet = bullet;
    }
  }
  return lines;
}

export function achievementText(quote: string): string | null {
  const text = clean(BULLET.exec(quote)?.[1] ?? quote);
  // A standalone quantity has no attributable result.
  const quantity = text.replace(/(?:\s*\/\s*|\s+per\s+)[a-z]+[.!]?$/i, "");
  return /^(?:in |by |within )?[$€£]?\d[\d,.]*\s*(?:%|x|×|[a-z]+)?[.!]?$/i.test(quantity) ? null : text;
}

const TITLE_LIMIT = 200;
const CLAUSE_END = /[;:,](?=\s)|\.(?=\s+[A-Z])|\s+[–—-](?=\s)/g;

/** A result's title in its own words. One too long for a title stops at its last clause, or failing that word, and says so with "…". */
export function resultTitle(text: string): string {
  const full = clean(text);
  if (full.length <= TITLE_LIMIT) return full;
  const room = full.slice(0, 140);
  // Stopping inside brackets would leave half an aside.
  const open = (at: number) => room.lastIndexOf("(", at - 1) > room.lastIndexOf(")", at - 1);
  const ends = [...room.matchAll(CLAUSE_END)].map((m) => m.index).filter((at) => at >= 40 && !open(at) && !/\b(?:e\.g|i\.e|vs)\.?$/i.test(room.slice(0, at)));
  const word = room.lastIndexOf(" "), aside = open(word) ? room.lastIndexOf("(") : -1;
  const at = ends.at(-1) ?? (aside >= 40 ? aside : word);
  return `${room.slice(0, at > 0 ? at : room.length).replace(/[\s,;:(–—-]+$/, "")}…`;
}

/**
 * Flat ATS exports keep every entry on one line ("Principal Engineer | Acme | Mar 2021 - Present | did things; Senior
 * Engineer | ..."). A line with two or more date ranges is cut where a new "Title | Org | date" header begins.
 */
const DATE_RANGE_G = new RegExp(DATE_RANGE.source, "gi");
const NEW_ENTRY = /(?:;\s*|\.\s+)(?=[A-Z][^;|]{0,70}\|[^|]+\|)/;

function expandEntries(line: string): string[] {
  if ((line.match(DATE_RANGE_G)?.length ?? 0) < 2) return [line];
  const out: string[] = [];
  for (const piece of line.split(NEW_ENTRY)) {
    if (out.length && !/^[A-Z][^;|]{0,70}\|[^|]+\|/.test(piece)) {
      out[out.length - 1] = `${out[out.length - 1]}; ${piece}`;
      continue;
    }
    out.push(piece);
  }
  return out;
}

/** Group lines into entries: a header (title, organisation, dates) followed by bullets. Used for experience and projects. */
const CONTACT_LINE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}|^\s*(?:phone|e-?mail|tel(?:ephone)?)\s*[:=]/i;

/** "Cashier", "Corner Store", "2018 - 2019" on their own lines: short lines leading to a date line open a new entry. */
function opensDatedHeader(line: string, following: string[], previous: string): boolean {
  if (line.length > 60 || !/^[A-Z]/.test(line) || /[.;,]$/.test(line)) return false;
  // A long line without a full stop may have wrapped.
  if (!/[.!?]$/.test(previous) && previous.length > 60) return false;
  const next = following.map((l) => l.trim()).filter(Boolean).slice(0, 2);
  const at = next.findIndex((l) => l.length <= 60 && DATE_RANGE.test(l));
  return at >= 0 && next.slice(0, at + 1).every((l) => !BULLET.test(l));
}

function parseEntries(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let pending: string[] = [];
  let cur = null as Block | null;
  let hasLast = false;
  const flush = () => {
    if (!pending.length) return;
    const header = parseHeader(pending);
    pending = [];
    hasLast = false;
    if (!header.title) return;
    cur = { header, bullets: [], quotes: [] };
    blocks.push(cur);
  };
  for (const [at, raw] of lines.entries()) {
    for (const line of expandEntries(raw.trim())) {
      if (!line) continue;
      // A contact line never belongs to a role header.
      if (CONTACT_LINE.test(line)) { flush(); continue; }
      const b = BULLET.exec(line);
      if (b) {
        if (pending.length) flush();
        if (!cur) continue;
        cur.bullets.push(clean(b[1]!));
        cur.quotes.push(line);
        hasLast = true;
        continue;
      }
      const hasRange = DATE_RANGE.test(line);
      if (cur && hasLast && !pending.length && !looksLikeHeader(line, cur.bullets.at(-1))
        && !opensDatedHeader(line, lines.slice(at + 1, at + 6), cur.quotes.at(-1) ?? "")) {
        const last = cur.bullets.length - 1;
        cur.bullets[last] = clean(`${cur.bullets[last]} ${line}`);
        cur.quotes[last] = `${cur.quotes[last]} ${line}`.trim();
        continue;
      }
      if (hasRange && pending.some((p) => DATE_RANGE.test(p))) flush();
      if (pending.length >= 3) flush();
      // A sentence under a header describes the job; it is never the employer.
      const words = line.split(/\s+/).length;
      const prose = line.length > 110 || words > 14 || (words > 4 && /[a-z]{2}\.$/.test(line) && !COMPANY_HINT.test(line));
      if (prose && !hasRange && pending.length) flush();
      // A prose line carrying a date range is a new entry header, not a bullet of the previous one.
      if (cur && !hasLast && !pending.length && prose && !hasRange) {
        cur.bullets.push(clean(line));
        cur.quotes.push(line);
        hasLast = true;
        continue;
      }
      if (prose && !hasRange) continue;
      pending.push(line);
    }
  }
  flush();
  return blocks;
}

const uniqMetrics = (ms: Metric[]) => {
  const seen = new Set<string>();
  return ms.filter((m) => { const k = `${m.value}|${m.unit}|${m.measures}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 8);
};

// Preserve non-metric terms such as 5G/LTE even if they resemble rates.
const keepDescription = (line: string) => !!achievementText(line) || !extractMetrics(line).length;

/** A bullet with a number is worth its own point: "cut p95 latency 40%" is what a recruiter reads. */
function resultPoints(b: Pick<Block, "bullets" | "quotes">, owner: Pick<DraftPoint, "org" | "startDate" | "endDate">): DraftPoint[] {
  return b.bullets.flatMap((bullet, i) => {
    const metrics = extractMetrics(bullet);
    if (!metrics.length || !achievementText(bullet)) return [];
    return [{
      kind: "achievement" as const, title: resultTitle(bullet),
      org: owner.org, startDate: owner.startDate, endDate: owner.endDate, text: bullet,
      skills: findSkills(bullet), scope: extractScope(bullet), metrics, sourceQuote: b.quotes[i] ?? bullet,
    }];
  });
}

function entryToPoints(b: Block): DraftPoint[] {
  const bullets = b.bullets.filter(keepDescription);
  const text = bullets.map((x) => `• ${x}`).join("\n");
  const all = `${b.header.title} ${text}`;
  const scope: Record<string, unknown> = {};
  for (const bullet of bullets) for (const [k, v] of Object.entries(extractScope(bullet))) if (!(k in scope)) scope[k] = v;
  const role: DraftPoint = {
    kind: "role",
    title: b.header.title,
    org: b.header.org,
    startDate: b.header.start,
    endDate: b.header.end,
    text: text || b.header.raw,
    skills: findSkills(all),
    scope,
    metrics: uniqMetrics(bullets.flatMap(extractMetrics)),
    sourceQuote: b.header.raw,
  };
  return [role, ...resultPoints(b, role)];
}

const OWNER_PART: [RegExp, string][] = [
  [/^(?:solo(?:[- ](?:build|built|project|developer|dev|founder|creator|maintainer))?|built solo|sole (?:developer|author|creator|engineer|maintainer))$/i, "owner"],
  [/^(?:creator|author|owner|founder|co-?founder|maintainer|creator (?:&|and) maintainer)$/i, "owner"],
  [/^(?:tech(?:nical)? lead|team lead|project lead|lead (?:developer|engineer))$/i, "lead"],
  [/^(?:(?:core |open[- ]source )?contributor|team member|team project|group project)$/i, "contributor"],
];
const URL_PART = /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,12}(?:\/[^\s,]*)?$/;
const STORE_PART = /^(?:marketplace|github|gitlab|app store|google play|play store|chrome web store|npm|pypi|devpost|paper|arxiv|code|live|site|video)$/i;

type ProjectHeader = { name: string; description: string | null; scope: Record<string, unknown>; tools: string[] };

/** "Name - What it is . Solo build . Python, Docker   example.com" and the many shorter forms of it. */
function projectHeader(raw: string, listed: readonly string[]): ProjectHeader {
  const segments = raw.replace(DATE_RANGE, " | ").split(/\s*[|•·]\s*|\s+\.\s+|\s{3,}/).map((p) => clean(stripEdges(p))).filter(Boolean);
  const first = segments.shift() ?? raw;
  const cut = /\s[—–-]\s|:\s/.exec(first);
  const name = clean(stripEdges(cut ? first.slice(0, cut.index) : first)) || clean(raw);
  const known = new Set(listed.map((s) => s.toLowerCase()));
  const isTool = (s: string) => canonicalSkill(s) !== null || known.has(s.toLowerCase());
  const head: ProjectHeader = { name, description: null, scope: {}, tools: [] };
  const stack = /^(.+?)\s*\(([^()]+)\)$/.exec(name);
  const inside = stack?.[2]?.split(/\s*[,;/]\s*/) ?? [];
  if (stack && inside.every(isTool)) { head.name = stack[1]!; head.tools.push(...inside); }
  const place = (part: string, last: boolean) => {
    const owner = OWNER_PART.find(([re]) => re.test(part));
    if (owner) { head.scope.ownership = owner[1]; return; }
    if (URL_PART.test(part) && !isTool(part) && (last || /^https?:|\//.test(part))) {
      head.scope.url = /^https?:/.test(part) ? part : `https://${part}`;
      return;
    }
    // A tool list names at least one known tool, and every item is as short as a tool's name.
    const items = part.replace(/^(?:tech(?:nologies| stack)?|stack|tools|built with)\s*:\s*/i, "").split(/\s*[,;]\s*/).filter(Boolean);
    if (items.some(isTool) && items.every((i) => i.split(" ").length <= 3 && /^[A-Z0-9]|^[a-z]+[A-Z.]|^\S+$/.test(i))) { head.tools.push(...items); return; }
    if (last && (STORE_PART.test(part) || LINK_LABEL.test(part))) return;
    if (/^(?:19|20)\d{2}$|^(?:personal|side|hobby|academic|class|course) project$/i.test(part) || isLocationPart(part) || !/[a-z]/i.test(part)) return;
    if (!head.description && /\s/.test(part)) head.description = part;
  };
  if (cut) place(clean(stripEdges(first.slice(cut.index + cut[0].length))), false);
  segments.forEach((part, i) => place(part, i === segments.length - 1));
  return head;
}

export function inlineProjectDescription(p: Pick<DraftPoint, "kind" | "sourceQuote" | "title">) {
  if (p.kind !== "project" || !p.sourceQuote?.startsWith(p.title)) return false;
  const rest = p.sourceQuote.slice(p.title.length).replace(DATE_RANGE, "").trim();
  return /^[:–—|-]\s*.*[a-z]/i.test(rest);
}

const STACK_LINE = /^(?:tech(?:nologies| stack)?|stack|tools|built with)\s*:\s*\S/i;

function parseProjects(lines: string[], listed: readonly string[]): DraftPoint[] {
  // Projects usually are "Name | Stack (dates)" followed by bullets; lines with no title word still count as headers here.
  const out: DraftPoint[] = [];
  let cur = null as { name: string; raw: string; bullets: string[]; quotes: string[] } | null;
  const done = () => {
    if (!cur) return;
    const header = parseHeader([cur.raw]);
    const bullets = cur.bullets.filter(keepDescription);
    const head = projectHeader(cur.raw, listed);
    const text = bullets.length ? [head.description, ...bullets.map((x) => `• ${x}`)].filter(Boolean).join("\n") : "";
    const year = normalizeDate(/\b(?:19|20)\d{2}\b/.exec(cur.raw)?.[0]);
    const project: DraftPoint = {
      kind: "project", title: head.name, org: null, startDate: header.start ?? year, endDate: header.start ? (header.lone ? year : header.end) : year, text: text || cur.raw,
      skills: normalizeSkills([...findSkills(`${cur.raw} ${text}`), ...head.tools]), scope: head.scope,
      metrics: uniqMetrics(bullets.flatMap(extractMetrics)), sourceQuote: cur.raw,
    };
    out.push(project, ...resultPoints(cur, project));
    cur = null;
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const b = BULLET.exec(line);
    // The link or the stack on a line of its own still belongs to the project above.
    if (cur && !b && ((URL_PART.test(line) && canonicalSkill(line) === null) || STACK_LINE.test(line))) { cur.raw += `   ${line}`; continue; }
    if (b && cur) { cur.bullets.push(clean(b[1]!)); cur.quotes.push(line); continue; }
    if (b) continue;
    if (cur && cur.bullets.length === 0 && line.length > 90) { cur.bullets.push(clean(line)); cur.quotes.push(line); continue; }
    // "Name: what it is . Tech lead . React" after a finished bullet starts the next project, however long it is.
    const named = /[.!?]$/.test(cur?.bullets.at(-1) ?? "") && /^[A-Z][\w .&'-]{0,40}:\s/.test(line) && SEP_RE.test(line);
    if (cur && cur.bullets.length > 0 && !named && !looksLikeHeader(line) && line.length > 40 && !/^[A-Z][\w .&'-]{0,40}\s[|:–—-]/.test(line)) {
      const last = cur.bullets.length - 1;
      cur.bullets[last] = clean(`${cur.bullets[last]} ${line}`);
      cur.quotes[last] = `${cur.quotes[last]} ${line}`;
      continue;
    }
    done();
    cur = { name: clean(line), raw: line, bullets: [], quotes: [] };
  }
  done();
  return out;
}

const VENUE = /\b(?:arxiv|biorxiv|medrxiv|ssrn|preprint|journal|proceedings|proc\.|conference|workshop|symposium|transactions|letters|ieee|acm|springer|elsevier|nature|neurips|icml|iclr|cvpr|iccv|eccv|acl|emnlp|naacl|aaai|kdd|sigir|usenix|doi|under review|in review|submitted|in press|published)\b/i;
const YEAR = /\b(?:19|20)\d{2}\b/;
/** "R. Osei, L. Brandt" or "Osei, R., & Brandt, L.": initials beside surnames. */
const AUTHORS = /^(?:[A-Z]\.\s?)+[A-Z][\p{L}'-]+|^[A-Z][\p{L}'-]+,\s*(?:[A-Z]\.\s?)+|\bet al\b/u;

function publicationPoint(raw: string, bullets: string[]): DraftPoint | null {
  const quoted = /["“]([^"”]{8,}?)[.,]?["”]/.exec(raw)?.[1];
  const parts = raw.split(/\s*[|•·]\s*|\s+[—–.]\s+|\s{3,}|(?<=[a-z)\d]{2}[.?!])\s+(?=[A-Z])|(?<=\((?:19|20)\d{2}\)\.?)\s+/).map((p) => clean(stripEdges(p))).filter(Boolean);
  const named = parts.filter((p) => !AUTHORS.test(p) && !STORE_PART.test(p) && /\s/.test(p));
  const title = quoted ?? named.find((p) => !VENUE.test(p) || p.split(" ").length > 8) ?? named[0];
  if (!title) return null;
  const year = normalizeDate([...raw.matchAll(new RegExp(YEAR.source, "g"))].at(-1)?.[0]);
  return {
    kind: "project", title: title.replace(/[.]$/, "").replace(new RegExp(`,\\s*(?:${YEAR.source})$`), ""), org: null, startDate: year, endDate: year,
    text: [raw, ...bullets.map((b) => `• ${b}`)].join("\n"), skills: findSkills([raw, ...bullets].join("\n")),
    scope: { type: "publication" }, metrics: uniqMetrics(bullets.flatMap(extractMetrics)), sourceQuote: raw,
  };
}

type Paper = { raw: string; bullets: string[]; listed: boolean };

/** A research section mixes positions (an organisation, a title, dates) with papers (a title, a venue, a year). */
function parseResearch(lines: string[]): DraftPoint[] {
  const positions: string[] = [];
  const papers: Paper[] = [];
  let paper = null as Paper | null;
  let inPosition = false;
  lines.forEach((source, i) => {
    const line = source.trim();
    if (!line) return;
    const bullet = BULLET.exec(line)?.[1];
    const following = lines.slice(i + 1).find((l) => l.trim())?.trim() ?? "";
    if (bullet) {
      if (inPosition) positions.push(line);
      else if (paper && !paper.listed) paper.bullets.push(clean(bullet));
      else papers.push(paper = { raw: clean(bullet), bullets: [], listed: true });
      return;
    }
    if (DATE_RANGE.test(line) || (TITLE_RE.test(line) && line.length <= 90 && !VENUE.test(line) && DATE_RANGE.test(following))) {
      inPosition = true;
      paper = null;
      positions.push(line);
      return;
    }
    const cites = VENUE.test(line) || YEAR.test(line);
    // A header's second line, or the rest of a wrapped bullet, stays with the position.
    if (inPosition && (!cites || !/^[A-Z"“]/.test(line))) { positions.push(line); return; }
    inPosition = false;
    if (paper && (paper.bullets.length ? !cites : !YEAR.test(paper.raw))) {
      if (paper.bullets.length) paper.bullets.push(`${paper.bullets.pop()} ${line}`);
      else paper.raw += ` ${line}`;
      return;
    }
    papers.push(paper = { raw: line, bullets: [], listed: false });
  });
  const roles = parseEntries(positions).filter((b) => b.header.start && b.header.title);
  return [
    ...roles.flatMap(entryToPoints),
    // A line with neither a venue nor a year is a research interest, not a paper.
    ...papers.filter((p) => VENUE.test(p.raw) || YEAR.test(p.raw)).flatMap((p) => publicationPoint(p.raw, p.bullets) ?? []),
  ];
}

function parseEducation(lines: string[]): DraftPoint[] {
  const out: DraftPoint[] = [];
  let group: string[] = [];
  const flush = () => {
    if (!group.length) return;
    const raw = group.join(" ");
    group = [];
    const range = DATE_RANGE.exec(raw);
    const year = /\b((?:19|20)\d{2})\b/.exec(raw)?.[1] ?? null;
    const body = clean(raw.replace(DATE_RANGE, " ").replace(/\b(?:GPA|CGPA)\b[^|,;]*/i, " "));
    const parts = body.split(/\s*[|•·]\s*|\s+[—–.]\s+|\s+-\s+|\s{2,}|,\s*(?=[A-Z]|\d{4})/).map((p) => stripEdges(clean(deglue(p)).replace(/[.]+$/, ""))).filter(Boolean);
    const schoolMatches = parts.filter((p) => SCHOOL_RE.test(p));
    const school = schoolMatches.find((p) => !DEGREE_RE.test(p)) ?? schoolMatches[schoolMatches.length - 1] ?? parts[parts.length - 1] ?? null;
    const degree = parts.find((p) => p !== school && DEGREE_RE.test(p)) ?? parts.find((p) => p !== school) ?? school;
    if (!degree) return;
    out.push({
      kind: "education", title: degree.replace(/\s+(?:19|20)\d{2}$/, ""), org: school === degree ? null : school,
      startDate: range ? normalizeDate(range[1]) : null,
      endDate: range ? (isPresent(range[2]) ? null : normalizeDate(range[2])) : normalizeDate(year),
      text: raw, skills: findSkills(raw), scope: {}, metrics: [], sourceQuote: raw,
    });
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    const b = BULLET.exec(line);
    // "Certificate in Data Analytics | …" is a certification, not a degree: keep it out of degree groups.
    if (CERT_WORD.test(line) && !/\b(?:bachelor|master|doctor|ph\.?d|b\.?s|b\.?a|m\.?s|m\.?a|mba|diploma|high school|degree)\b/i.test(line)) { flush(); continue; }
    if (b && group.length) { group.push(clean(b[1]!)); continue; }
    if (group.length && (SCHOOL_RE.test(line) || DEGREE_RE.test(line)) && group.some((g) => SCHOOL_RE.test(g) || DEGREE_RE.test(g)) && /(?:19|20)\d{2}/.test(group.join(" "))) flush();
    group.push(clean(b ? b[1]! : line));
  }
  flush();
  return out;
}

function parseSkillLines(lines: string[]): DraftPoint[] {
  const out: DraftPoint[] = [];
  for (const raw of lines) {
    let line = raw.trim();
    if (!line) continue;
    const b = BULLET.exec(line);
    if (b) line = b[1]!;
    const cat = /^([A-Za-z][A-Za-z &/+#.-]{1,35}):\s*(.+)$/.exec(line);
    const label = cat?.[1] ? clean(cat[1]) : "Skills";
    const body = cat?.[2] ?? line;
    const items = body.split(/\s*[,;|•·]\s*|\s{2,}/).map((i) => clean(i).replace(/\([^)]*\)\s*$/, "").replace(/[.:]+$/, "")).filter((i) => i && i.length <= 40 && /[A-Za-z]/.test(i));
    const skills = normalizeSkills([...findSkills(body, { list: true }), ...items.filter((i) => i.split(" ").length <= 3)]);
    if (!skills.length) continue;
    out.push({ kind: "skill", title: label, org: null, startDate: null, endDate: null, text: skills.join(", "), skills, scope: {}, metrics: [], sourceQuote: raw.trim() });
  }
  return out;
}

function splitSections(text: string): Map<Section | "head", string[]> {
  const sections = new Map<Section | "head", string[]>();
  let current: Section | "head" = "head";
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const sec = sectionOf(line);
    if (sec) { current = sec; if (!sections.has(sec)) sections.set(sec, []); continue; }
    const bucket = sections.get(current) ?? [];
    bucket.push(line);
    sections.set(current, bucket);
  }
  return sections;
}

/** A resume's lines split for the certification finder: the licences section apart from every other section. */
export function certificationSections(text: string): CertSections {
  const sections = splitSections(text);
  return {
    certifications: sections.get("certifications") ?? [],
    others: [...sections.entries()].filter(([k]) => k !== "certifications").map(([k, lines]) => ({ lines, head: k === "head" })),
  };
}

/** Inline section markers in flat exports ("…leadership. EXPERIENCE: Senior Engineer | Acme | 2020 - 2022 …"). */
const INLINE_HEADING = /(?:^|(?<=[.;]\s))\s*((?:professional\s+|work\s+|relevant\s+)?experience|education(?:\s+and\s+certifications?)?|certifications?|licen[sc]es?|skills?)\s*:\s*/gi;

/** A resume with no section headings but inline "EXPERIENCE:" markers gets them turned into heading lines. */
function expandInlineHeadings(text: string): string {
  if (/EXPERIENCE|EDUCATION|CERTIFICATIONS?|SKILLS?/i.test(text) && !text.split("\n").some((l) => sectionOf(l))) {
    return text.replace(INLINE_HEADING, "\n$1\n");
  }
  return text;
}

/**
 * The skills a resume lists in its own skills section. The graph keeps only skills seen in a job or project; a resume
 * made from it must still be able to list what the person listed themselves, by the names they used: Selenium stays
 * Selenium, not the Playwright it is filed under for matching.
 */
export function listedSkills(text: string): string[] {
  // "Excel (Power Query, pivot tables)" is three skills.
  const lines = (splitSections(expandInlineHeadings(text)).get("skills") ?? []).map((l) => l.replace(/\s*\(([^)]*)\)/g, ", $1"));
  const items = lines.flatMap((l) => (BULLET.exec(l)?.[1] ?? l).replace(/^[A-Za-z][A-Za-z &/+#.-]{1,35}:\s*/, "").split(/\s*[,;|•·]\s*|\s{2,}/))
    .map((i) => clean(i).replace(/[.:]+$/, "")).filter((i) => i && i.length <= 40 && i.split(" ").length <= 4 && /[A-Za-z]/.test(i) && !/^\d|\byears?$/i.test(i));
  return items.filter((x, i) => items.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i);
}

/** Parse resume text into draft career points without a model. */
export function heuristicPoints(textRaw: string): DraftPoint[] {
  const expanded = expandInlineHeadings(textRaw);
  const sections = splitSections(expanded);
  const points: DraftPoint[] = [];
  const exp = sections.get("experience") ?? [];
  let roleBlocks = [...parseEntries(exp), ...parseEntries(sections.get("volunteer") ?? [])];
  // Contract work, academic appointments and section-less resumes: roles can live in the head or an unrecognised section.
  // The fallback is strict: an entry needs an organisation or dates, so prose and stray lines do not become roles.
  if (!roleBlocks.length) {
    const name = clean(textRaw.trim().split("\n")[0] ?? "");
    roleBlocks = parseEntries([...(sections.get("head") ?? []), ...(sections.get("other") ?? [])])
      .filter((b) => b.header.start !== null || b.header.org !== null)
      // The name at the top of the page is not a job title.
      .filter((b) => b.header.title !== name);
  }
  const lists = parseSkillLines(sections.get("skills") ?? []);
  const listed = [...new Set(lists.flatMap((p) => p.skills))];
  for (const b of roleBlocks) points.push(...entryToPoints(b));
  points.push(...parseResearch(sections.get("publications") ?? []));
  points.push(...parseProjects(sections.get("projects") ?? [], listed));
  // The person's own skills list names tools the shared table does not know: look for them where the work is described.
  for (const p of points) p.skills = normalizeSkills([...p.skills, ...mentionedSkills(`${p.title}\n${p.text}\n${p.sourceQuote ?? ""}`, listed)]);
  points.push(...parseEducation(sections.get("education") ?? []));
  // Licences, certifications and clinical cards: the licences section, then credentials named anywhere else in the text.
  // The expanded text is used so flat exports get their inline headings too.
  points.push(...certificationsFromSections(certificationSections(expanded)));
  points.push(...lists);
  return points;
}
