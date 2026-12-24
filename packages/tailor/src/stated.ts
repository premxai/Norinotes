import type { CareerPoint } from "@norinote/shared";
import { SKILL_ENTRIES } from "@norinote/shared";
import { addedWords } from "./claims.js";
import { containsTerm, mentionsSkill, norm, sameSkill } from "./text.js";

/**
 * Only skills the person named. The graph files a skill under a common name so that matching can compare people and jobs,
 * and its table is loose on purpose: Dagster counts as Airflow, Selenium as Playwright, "on-call" as Site Reliability
 * Engineering. That is fine for finding jobs. Printed on a resume it is an invention, so here every such tag goes unless
 * the person's own words name the skill, and the tool they did name takes its place.
 */
export function statedSkills(input: readonly CareerPoint[], opts: { resumeText: string | null; fromResume: (id: string) => boolean }): CareerPoint[] {
  const own = (p: CareerPoint) => (p.kind === "skill" ? [p.sourceQuote ?? ""] : [p.title, p.org ?? "", p.text, p.sourceQuote ?? ""]);
  const lines = [...(opts.resumeText ?? "").split("\n"), ...input.flatMap(own).flatMap((t) => t.split("\n"))].map((l) => l.trim()).filter(Boolean);
  const all = lines.join("\n");
  const cache = new Map<string, string[]>();

  /** The skill itself when the person named it, else the names they used that the graph filed under it. */
  const said = (skill: string): string[] => {
    const known = cache.get(skill);
    if (known) return known;
    const words = norm(skill).split(/[\s-]+/);
    // "Fine-tuning" for "Fine-tuned": the same words in another form, within one line.
    const named = mentionsSkill(all, skill) || (words.every((w) => /^[a-z]{4,}$/.test(w)) && lines.some((l) => addedWords(skill.toLowerCase(), l).length === 0));
    const entry = SKILL_ENTRIES.find((e) => sameSkill(e.name, skill));
    const instead = named ? [] : (entry?.synonyms ?? []).flatMap((s) => namesIn(all, s));
    // Without the resume's text a tag can only be refuted, by the other name it was made from.
    const out = named || (opts.resumeText === null && instead.length === 0 && !(entry?.synonyms ?? []).some((s) => containsTerm(all, s))) ? [skill] : instead;
    cache.set(skill, out);
    return out;
  };

  return input.flatMap((p) => {
    // What the person added by hand is their own word.
    if (!opts.fromResume(p.id)) return [p];
    const skills = [...new Set(p.skills.flatMap(said))];
    if (p.kind !== "skill") return [{ ...p, skills }];
    const titles = said(p.title);
    return titles.length ? [{ ...p, title: titles[0]!, skills }] : [];
  });
}

/** A tool's name as the person wrote it: capitalised inside a line, so "Selenium" and never "on-call" or "mentoring". */
function namesIn(text: string, synonym: string): string[] {
  const re = new RegExp(`(?<![\\w.])${synonym.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w])`, "gi");
  for (const m of text.matchAll(re)) {
    const starts = m.index === 0 || /[\n.•*-]\s*$/.test(text.slice(0, m.index));
    if (/^[A-Z]/.test(m[0]) && !starts) return [m[0]];
  }
  return [];
}
