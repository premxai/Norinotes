# Resume parsing, run 3 (23 Dec 2026): messy layouts, links and skill strength

Code: `packages/graph/src` (extract, text, heuristic, skills, links, edges). No AI. Run it with
`npx tsx scripts/eval/parse-benchmark.mts`. Raw results: `scripts/eval/results/parse-benchmark-heuristic.*`.

## What changed

1. A bullet that wraps stays one bullet. The rest of it hangs under the text, so its position says it is not new.
2. "Research and Publications" is a section. Posts in it become roles; papers become projects marked
   `scope.type = "publication"` (the ORCID import also stores papers as projects). A paper's year is not project time.
3. " . " separates fields, and a trailing city leaves the title, employer and school.
4. The person's own skills list names tools to look for in their bullets, so tools the shared table lacks are found.
5. Project headers give a description, owner, link and tools in many orders and styles.
6. Dates or links set at one tab stop are no longer taken for a second column.
7. "Ran ablations" is no longer read as leading a team.
8. Results link to their job or project (`part_of`) and to the skills they show there (`evidence_for`). Two equally
   good parents give no link. Links are rebuilt after every correction and upload, using a fact's first wording too.
9. More verbs count as hands-on use ("migrated", "designed", "shipped", "cut X by building Y"); "assisted" and
   "exposure to" do not. A job's length is never shown as time spent on a skill.

## Numbers

The original 29 fixtures, before and after: **no change on any measure** (field F1 0.987, skills 0.794 / 0.963).

All 35 fixtures. "Before" is the old parser on the same files:

| measure | before | after |
|---|---|---|
| field F1 (roles, education, certifications) | 0.960 | 0.988 |
| role title F1 | 0.943 | 0.991 |
| role employer F1 | 0.934 | 0.974 |
| skills precision / recall | 0.825 / 0.971 | 0.825 / 0.971 |
| project fields F1 (name, description, owner, link) | 0.327 | 1.000 |
| publications recall | 0.000 | 1.000 |
| results found whole F1 | 0.718 | 1.000 |
| result to the right job or project F1 | 0.205 | 1.000 |
| skill to the work that names it F1 | 0.517 | 0.974 |

"Before" links use the new linking code on the old parser's output; the old code made no such links at all.

## How far to trust the 1.000s

The link scores come from six fixtures the rules were fixed against, so they show those layouts work, not that every
resume will. Fixtures 34 and 35 were written after the rules and scored before any further change. First scores:

| measure (correct / wrong / missed) | 34-stack-lines | 35-dash-bullets |
|---|---|---|
| project fields | 3 / 13 / 5 | 4 / 0 / 0 |
| publications | 2 / 0 / 0 | none |
| results found whole | 5 / 0 / 0 | 4 / 0 / 0 |
| result to the right job or project | 3 / 2 / 2 | 1 / 3 / 3 |
| skill to the work that names it | 3 / 4 / 4 | 4 / 0 / 0 |

A new layout can still go wrong, mostly in project headers. The gaps those two showed were then fixed.
