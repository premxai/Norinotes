import type { CareerPoint } from "@norinote/shared";
import { containsTerm, norm } from "./text.js";
import { openerTense, verbLemma } from "./phrases.js";
import { splitBullets } from "./select.js";
import { isFillerLine } from "./facts.js";
import { namesRole } from "./summary.js";

/**
 * One job, one entry. A resume is read twice (the rules first, then the model) and both readings are stored, so the same
 * job, degree or licence can be there two or three times in slightly different words. Printed as they are, a resume shows
 * one employer twice, a duty as if it were an employer, or a sentence as a certificate. This step merges such copies just
 * before tailoring. It only ever drops a copy or keeps the person's own line: nothing is written here.
 */
export type Consolidated = {
  points: CareerPoint[];
  /** A dropped copy's id, to the id of the point that now stands for it. */
  mergedInto: Map<string, string>;
};

const STOP = new Set("a an the and or of for to in on at by with from into over per via as is are was were be been this that these those its their it".split(" "));

/** Content-word stems of a line, numbers included. */
export function stemsOf(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}+#.%$'-]*/gu) ?? [])
    .map((w) => w.replace(/[.'-]+$/, "").replace(/'s$/, "")).filter((w) => w && !STOP.has(w))
    .map((w) => (/\d/.test(w) ? w : verbLemma(w)));
}

/** How much of `line` is already said by `whole`, 0 to 1. A number `whole` lacks means it is not said. */
function saidBy(line: string, whole: string): number {
  const own = [...new Set(stemsOf(line))];
  if (own.length === 0) return 1;
  const have = new Set(stemsOf(whole));
  if (own.some((w) => /\d/.test(w) && !have.has(w))) return 0;
  return own.filter((w) => have.has(w)).length / own.length;
}
const SAID = 0.85;

/** The person's lines with every line another one already says removed; the fuller line stays, in the first order. */
export function mergeLines(lines: readonly string[]): string[] {
  const kept: string[] = [];
  for (const line of lines) {
    if (kept.some((k) => saidBy(line, k) >= SAID && stemsOf(k).length >= stemsOf(line).length)) continue;
    const covers = kept.findIndex((k) => saidBy(k, line) >= SAID);
    if (covers >= 0) {
      kept[covers] = line;
      for (let i = kept.length - 1; i > covers; i--) if (saidBy(kept[i]!, line) >= SAID) kept.splice(i, 1);
    } else kept.push(line);
  }
  return kept;
}

const sameDates = (a: CareerPoint, b: CareerPoint) => !!a.startDate && a.startDate === b.startDate && (a.endDate ?? "") === (b.endDate ?? "");
const names = (a: string | null, b: string | null) => !!a?.trim() && !!b?.trim() && (containsTerm(a, b) || containsTerm(b, a));

/** Two readings of the same job: the same dates, and the same employer, wherever each reading put its name. */
function sameJob(a: CareerPoint, b: CareerPoint): boolean {
  if (!sameDates(a, b)) return false;
  if (a.org && b.org) return (names(a.org, b.org) && names(a.title, b.title)) || (names(a.org, b.title) && names(b.org, a.title));
  if (a.org || b.org) {
    const [full, bare] = a.org ? [a, b] : [b, a];
    return names(bare.title, full.org) || names(bare.title, full.title);
  }
  return norm(a.title) === norm(b.title);
}

/** The reading that names both a title and an employer wins; then the one whose title is not a company line with a place. */
const headerScore = (p: CareerPoint) => (p.org ? 2 : 0) + (/,\s*[A-Z]{2}\b/.test(p.title) ? 0 : 1);

const STATE = /^(?:[A-Z]{2}|[A-Z][\p{L}.' -]+,\s*[A-Z]{2})\s+(?=\S)/u;

const CERT_ID = /\b[A-Z][A-Z0-9+-]{1,7}\b/g;

/** Reads like a line of work ("Led PCI DSS certification for...", "pass rate on the state exam rose..."), not like a name. */
const isSentence = (title: string): boolean =>
  title.trim().split(/\s+/).length >= 4 && (openerTense(title) !== "unknown" || /^[a-z]/.test(title.trim()) || title.trim().split(/\s+/).length > 14);

/** "TX Bachelor of Science": the state of the school's address, stuck to the degree. */
const DEGREE_STATE = /^[A-Z]{2}\s+(?=(?:B\.|M\.|Ph\.|Bachelor|Master|Associate|Doctor)\S*)/;
const PLACE_TAIL = /,\s*[\p{L}.' -]+,\s*[A-Z]{2}$/u;
const bare = (l: string) => l.replace(/^[\s•*\-–—▪◦·]+/, "").trim();

/**
 * What the quick reading of a resume gets wrong when a job's header takes three lines ("Title", "Company, City, ST",
 * "Dates"): the company line becomes the title, or the duty lines under it become a job of their own. The resume's own
 * lines put both back.
 */
function repairHeaders(points: CareerPoint[], resumeText: string, drop: (p: CareerPoint, into: CareerPoint) => void): void {
  const lines = resumeText.replace(/\r\n?/g, "\n").split("\n");
  const at = (t: string) => lines.findIndex((l) => norm(bare(l)) === norm(t));
  const roles = points.filter((p) => p.kind === "role");
  for (const r of roles) {
    if (r.org || !r.startDate || !PLACE_TAIL.test(r.title)) continue;
    const i = at(r.title), above = i > 0 ? lines[i - 1]!.trim() : "";
    if (!above || above !== bare(above) || above.length > 80 || !namesRole(above) || /\b(?:19|20)\d{2}\b/.test(above)) continue;
    r.org = r.title.replace(PLACE_TAIL, "");
    r.title = above;
  }
  for (const r of roles.filter((x) => !x.startDate && !x.endDate && !namesRole(x.title))) {
    const i = at(r.title);
    if (i < 0) continue;
    const above = roles.filter((d) => d.startDate).map((d) => ({ d, i: at(d.title) })).filter((x) => x.i >= 0 && x.i < i).sort((a, b) => b.i - a.i)[0]?.d;
    // Only a job left with no lines of its own, directly above.
    if (!above || !splitBullets(above.text).every((l) => isFillerLine(l, above.title, above.org))) continue;
    const block: string[] = [];
    for (let k = i; k < lines.length && lines[k]!.trim(); k++) block.push(bare(lines[k]!));
    above.text = block.join("\n");
    drop(r, above);
  }
}

/** `resumeText`: the uploaded resume, when nothing in it has been corrected since. */
export function consolidatePoints(input: readonly CareerPoint[], resumeText: string | null = null): Consolidated {
  const mergedInto = new Map<string, string>();
  let points = input.map((p) => ({ ...p }));
  const drop = (p: CareerPoint, into: CareerPoint) => {
    mergedInto.set(p.id, into.id);
    for (const [from, to] of mergedInto) if (to === p.id) mergedInto.set(from, into.id);
    into.skills = [...new Set([...into.skills, ...p.skills])];
    points = points.filter((x) => x.id !== p.id);
  };
  const of = (kind: CareerPoint["kind"]) => points.filter((p) => p.kind === kind);

  if (resumeText) repairHeaders(points, resumeText, drop);
  for (const e of of("education")) e.title = e.title.replace(DEGREE_STATE, "");

  // A company line of the next job glued to the end of a bullet ("...healthy Nordwave Analytics, Portland, OR").
  const orgs = [...new Set(points.filter((p) => p.kind === "role" || p.kind === "education").map((p) => p.org?.trim() ?? "").filter((o) => o.length >= 4))];
  for (const p of of("role").concat(of("project"), of("achievement"))) {
    p.text = p.text.split("\n").map((line) => {
      for (const org of orgs) {
        if (p.org && names(org, p.org)) continue;
        const at = line.lastIndexOf(` ${org}`);
        if (at <= 0) continue;
        const before = line.slice(0, at).trimEnd(), after = line.slice(at + 1 + org.length);
        // Only a bare "Company, City, ST" tail, never an employer the sentence itself names ("moved from Acme").
        if (!/^,\s*[\p{L}.' -]+(?:,\s*[\p{L}.]{2,})?\s*$/u.test(after)) continue;
        if (before.split(/\s+/).length < 4 || /(?:[,&]|\b(?:at|for|with|to|by|from|and|or|of|in|on|via|the|into|between|joined|like))$/i.test(before)) continue;
        return before;
      }
      return line;
    }).join("\n");
  }

  // Jobs read twice.
  for (const a of of("role")) {
    if (mergedInto.has(a.id)) continue;
    for (const b of of("role")) {
      if (a.id === b.id || mergedInto.has(a.id) || mergedInto.has(b.id) || !sameJob(a, b)) continue;
      const [keep, copy] = headerScore(b) > headerScore(a) ? [b, a] : [a, b];
      // The reading with the fuller lines leads, so a paraphrase never replaces what the person wrote.
      const [lead, rest] = stemsOf(copy.text).length > stemsOf(keep.text).length ? [copy.text, keep.text] : [keep.text, copy.text];
      keep.text = mergeLines([...splitBullets(lead), ...splitBullets(rest)]).join("\n");
      drop(copy, keep);
    }
  }

  // Duty lines read as an employer: no dates, and a dated job already says all of it.
  const dated = of("role").filter((r) => r.startDate || r.endDate);
  for (const r of of("role").filter((x) => !x.startDate && !x.endDate)) {
    const said = [r.title, r.org ?? "", ...splitBullets(r.text)].filter(Boolean);
    const owner = dated.find((d) => said.every((l) => saidBy(l, `${d.title}\n${d.org ?? ""}\n${d.text}`) >= SAID));
    if (owner) drop(r, owner);
  }

  // A result without an employer belongs to the one job with exactly its dates; one the job already lists is a copy.
  for (const a of of("achievement")) {
    if (!a.org && a.startDate) {
      const at = of("role").filter((r) => sameDates(r, a));
      if (at.length === 1) a.org = at[0]!.org ?? at[0]!.title;
    }
    if (!a.org) continue;
    const text = a.text.trim() || a.title;
    const owner = of("role").find((r) => (names(r.org, a.org) || names(r.title, a.org))
      && splitBullets(r.text).some((l) => saidBy(text, l) >= SAID && saidBy(l, text) >= 0.5));
    if (owner) drop(a, owner);
  }

  // Degrees read twice.
  for (const a of of("education")) {
    for (const b of of("education")) {
      if (a.id === b.id || mergedInto.has(a.id) || mergedInto.has(b.id)) continue;
      const strip = (t: string) => norm(t.replace(STATE, ""));
      const same = strip(a.title) === strip(b.title) || strip(a.title).endsWith(` ${strip(b.title)}`) || strip(b.title).endsWith(` ${strip(a.title)}`);
      if (!same || (a.org && b.org && !names(a.org, b.org)) || (a.endDate && b.endDate && a.endDate !== b.endDate)) continue;
      const [keep, copy] = STATE.test(a.title) || (!a.org && b.org) ? [b, a] : [a, b];
      keep.startDate ??= copy.startDate; keep.endDate ??= copy.endDate; keep.org ??= copy.org;
      drop(copy, keep);
    }
  }

  // Licences: a sentence about work is not one, and the same licence is listed once, with the issuer the person wrote.
  const worked = of("role").concat(of("project"), of("achievement"));
  for (const c of of("certification")) {
    const said = worked.find((w) => splitBullets(w.text).some((l) => saidBy(c.title, l) >= SAID));
    // Only a line the work already tells: "Registered Nurse" and "Certified Public Accountant" open like verbs too.
    if (said && isSentence(c.title)) drop(c, said);
  }
  const idsOf = (c: CareerPoint) => new Set(c.title.match(CERT_ID) ?? []);
  const issuerWritten = (c: CareerPoint) => !!c.org && norm(c.sourceQuote ?? "").includes(norm(c.org));
  for (const a of of("certification")) {
    for (const b of of("certification")) {
      if (a.id === b.id || mergedInto.has(a.id) || mergedInto.has(b.id)) continue;
      if (norm(a.title) !== norm(b.title) && !(idsOf(a).size > 0 && idsOf(a).size === idsOf(b).size && [...idsOf(a)].every((x) => idsOf(b).has(x)))) continue;
      if (a.endDate && b.endDate && a.endDate !== b.endDate) continue;
      const [keep, copy] = !issuerWritten(a) && issuerWritten(b) ? [b, a] : [a, b];
      drop(copy, keep);
    }
  }
  return { points, mergedInto };
}
