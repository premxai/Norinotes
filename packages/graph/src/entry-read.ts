/**
 * Prototype, not used by the app yet: reads one job or project per AI call, all at once, and hands each back as it
 * finishes. The rules in heuristic.ts already found the jobs, dates and tools, so the model is only asked what they
 * cannot tell: who owned the work, what made it hard, what came of it, and how central each skill was. Every answer is a
 * quote from that one entry, checked here, or it is dropped. See docs/resume-ai-parallel-design.md.
 */
import { complete, type Usage } from "@norinote/ai";
import { z } from "zod";
import type { DraftPoint } from "./heuristic.js";
import { canonicalSkill, findSkills, mentionedSkills } from "./skills.js";

const Ownership = z.enum(["owner", "lead", "contributor", "assisted"]);
const Difficulty = z.enum(["scale", "speed", "cost", "reliability", "accuracy", "complexity", "new ground", "constraints"]);
const Centrality = z.enum(["central", "supporting", "mentioned"]);

export const EntrySchema = z.object({
  ownership: z.object({ level: Ownership, quote: z.string() }).nullable(),
  difficulty: z.array(z.object({ kind: Difficulty, quote: z.string() })),
  results: z.array(z.object({ quote: z.string() })),
  skills: z.array(z.object({ name: z.string(), use: Centrality, quote: z.string() })),
});
type EntryReply = z.infer<typeof EntrySchema>;

export const ENTRY_SYSTEM = `You read one job or project from a resume. Return JSON only. Every quote must be copied from the entry character for character, at most 20 words, and must by itself show the claim. When the entry does not say, leave it out.

- ownership: owner (it was theirs, or they built it alone), lead (they led people or the effort), contributor (they did part of it), assisted (they helped). null unless the words say which.
- difficulty: what made the work hard, only when stated: scale, speed, cost, reliability, accuracy, complexity, new ground, constraints. The quote holds the number or fact that shows it.
- results: each outcome that followed from the work. Quote the outcome with its number when it has one. A description of the work is not a result.
- skills: each technology or method the entry names, as written there. use = central when the work was mainly done in or on it, supporting when it was one part, mentioned when it is only listed. The quote contains the name.`;

export type Entry = Pick<DraftPoint, "kind" | "title" | "org" | "text" | "sourceQuote">;
export type EntryDetail = { [K in keyof EntryReply]: EntryReply[K] };
export type EntryRead = { index: number; detail: EntryDetail; kept: number; dropped: string[]; usage: Usage };

export const entryText = (e: Entry) => [...new Set([e.sourceQuote ?? [e.title, e.org].filter(Boolean).join(" | "), ...e.text.split("\n")])].join("\n");

const plain = (s: string) => s.replace(/[•·●▪■]/g, " ").replace(/[“”]/g, "\"").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim().replace(/[.,;:]+$/, "").toLowerCase();

/** Keeps only what the entry's own words support. `dropped` says what went and why, for measuring. */
export function groundEntry(reply: EntryReply, text: string): Omit<EntryRead, "index" | "usage"> {
  const source = ` ${plain(text)} `;
  const dropped: string[] = [];
  let kept = 0;
  const holds = (what: string, quote: string, also = true) => {
    const q = plain(quote);
    // A quote cut inside a number or a word says something else ("50" out of "150"), but the same words may stand whole
    // further on ("Rust" after "Trust").
    const wholeAt = (at: number) => !(/\w/.test(source[at - 1]!) && /^\w/.test(q)) && !(/\w$/.test(q) && /\w/.test(source[at + q.length]!));
    let at = q.length >= 2 ? source.indexOf(q) : -1;
    while (at > 0 && !wholeAt(at)) at = source.indexOf(q, at + 1);
    const whole = at > 0;
    if (whole && also) { kept++; return true; }
    dropped.push(`${what}: ${whole ? "quote does not show it" : "not an exact quote"}: ${quote}`);
    return false;
  };
  const ownership = reply.ownership && holds("ownership", reply.ownership.quote) ? reply.ownership : null;
  const difficulty = reply.difficulty.filter((d) => holds("difficulty", d.quote));
  const results = reply.results.filter((r) => holds("result", r.quote));
  const skills = reply.skills.filter((s) => holds("skill", s.quote, plain(s.quote).includes(plain(s.name))
    || findSkills(s.quote).includes(canonicalSkill(s.name) ?? s.name) || mentionedSkills(s.quote, [s.name]).length > 0));
  return { detail: { ownership, difficulty, results, skills }, kept, dropped };
}

/** Reads every entry at once, at most `limit` calls in flight. One entry's failure does not lose the others. */
export async function readEntries(entries: readonly Entry[], opts: { limit?: number; onEntry?: (read: EntryRead) => void | Promise<void> } = {}): Promise<{ reads: EntryRead[]; failed: number[] }> {
  const reads: EntryRead[] = [];
  const failed: number[] = [];
  let next = 0;
  const work = async () => {
    while (next < entries.length) {
      const index = next++;
      const text = entryText(entries[index]!);
      try {
        const res = await complete({ tier: "small", system: ENTRY_SYSTEM, input: text, schema: EntrySchema, schemaName: "career_entry", strict: true });
        const read = { index, ...groundEntry(res.output, text), usage: res.usage };
        reads.push(read);
        await opts.onEntry?.(read);
      } catch {
        failed.push(index);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.limit ?? 12, entries.length) }, work));
  return { reads: reads.sort((a, b) => a.index - b.index), failed };
}
