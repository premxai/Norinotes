import { titleAlignment, type MatchTarget } from "./alignment.js";
import { requirementWords, type FitMapItem } from "./fit.js";
import { roleFamilyOf } from "./roles.js";
import type { EvidencePoint } from "./profile.js";

const generic = new Set(requirementWords("collaborate build lead support deliver manage improve help stakeholders customers projects business partners develop maintain company product solution client process results goals communication requirements"));

/** Keep duties separate from tool lists: two jobs using Excel need not involve the same work. */
function dutyWords(text: string): string[] {
  return [...new Set(requirementWords(text.toLowerCase()).filter((w) => !generic.has(w)))];
}

export function dutyMatcher(points: readonly EvidencePoint[]) {
  const history = points.filter((p) => p.kind === "role" || p.kind === "project")
    .map((p) => ({ point: p, words: new Set(dutyWords(p.text)) }));
  return (duties: readonly string[]) => {
    for (const duty of duties) {
      const words = dutyWords(duty);
      if (words.length < 2) continue;
      for (const p of history) {
        const shared = words.filter((w) => p.words.has(w));
        if (shared.length >= Math.min(3, words.length) && shared.length * 2 >= words.length) return { point: p.point, shared };
      }
    }
    return null;
  };
}

/** Only for the signed-in user's response, never for saved reasons or notifications. */
export function dutyExplanation({ point, shared }: { point: EvidencePoint; shared: string[] }): string {
  const quote = point.sourceQuote?.trim();
  const text = quote ? quote + "\n" + point.text : point.text;
  let best = "";
  let count = 1;
  for (const sentence of text.split(/(?:[\n•]+|(?<=[.!?])\s+)/)) {
    const excerpt = sentence.trim().slice(0, 160);
    const hits = dutyWords(excerpt).filter((word) => shared.includes(word)).length;
    if (hits <= count) continue;
    best = excerpt + (sentence.trim().length > excerpt.length ? "…" : "");
    count = hits;
  }
  const source = quote?.includes(best.replace(/…$/, "")) ? "résumé" : "profile";
  return best ? "Shared words in your " + source + " (" + point.title + "): “" + best + "”"
    : "Shared words across your " + point.title + " profile entry; no single supporting excerpt.";
}

/** Read-only discovery, not an apply decision. An unsupported core stack or a different
 * function cannot qualify just because of optional skills or incidental shared words. */
export function discoveryReason(title: string, target: MatchTarget, entries: FitMapItem[], dutyRole: string | null): string | null {
  const alignment = titleAlignment(title, { ...target, roleTitles: target.laneTitles.length ? [] : target.roleTitles });
  const ownRole = alignment != null && alignment >= 0.8;
  const unknown = roleFamilyOf(title).family === "unknown";
  if (!ownRole && (!dutyRole || (!unknown && alignment != null && alignment < 0.5))) return null;
  const musts = entries.filter((e) => e.mustHave);
  const direct = (e: FitMapItem) => e.evidence === "exact" || (e.evidence !== "none" && e.score >= 0.5);
  // A single shared tool cannot stand in for a different required stack.
  const supported = musts.filter(direct);
  if (musts.length && !supported.length) return null;
  if (!dutyRole && musts.length >= 3 && supported.length === 1) return null;
  if (!dutyRole && !entries.length && alignment !== 1) return null;
  if (!dutyRole && !entries.some(direct) && entries.length) return null;
  if (dutyRole) return "Similar duties in your history: " + dutyRole;
  return "Role matches your search: " + title;
}
