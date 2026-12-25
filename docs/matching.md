# Matching

How `@norinote/match` decides how well a job fits a person. This page covers the two places where
imported ontologies (ESCO v1.2.0, O*NET 31.0, the official ESCO ↔ O*NET-SOC crosswalk — sources and
licences in docs/data-sources.md) now back the hand-written tables. Scoring weights did not change.

## Skills: alias table first, ontology second

The hand skill table (`packages/shared/src/skills.ts`: about 150 canonical skills with synonyms and
parent groups) remains the first and authoritative vocabulary. `match/src/ontology.ts` builds a
 bridge between it and the imported ontologies, once per process:

- Every label_lookup key is normalized the same way (lower case, non-alphanumeric runs become spaces),
  so "Node.js", "node js" and "nodejs" land on the same key, whichever vocabulary wrote them.
- A label several vocabularies share resolves to the hand key: the hand table's names and aliases are
  written into the lookup last and win. An O*NET technology named like a hand skill ("Microsoft Excel")
  resolves to that hand skill; so does an ESCO concept ("PostgreSQL").
- Skills only one vocabulary has get their own canonical keys: `esco:<id>` for ESCO concepts,
  `onet:<slug>` for O*NET Hot Technology products ("Red Hat OpenShift" → `onet:red-hat-openshift`).
  A hand skill whose name or alias is an ESCO label is joined to that ESCO concept, so relations can
  cross between the two vocabularies.

Resolution order (`canonicalSkill`, `findSkillsInText`): hand aliases first; on a miss the ontology.
In free text the ontology runs an n-gram lookup (phrases up to 4 words) over the joined labels. Two
precision rules keep ordinary prose from resolving to skills: a single word only matches when the
vocabulary marks it safe in prose (O*NET product words after their vendor prefix is stripped, and ESCO
*knowledge* terms like "SQL" or "SaaS"); ESCO skill/competence labels ("communication", "upsell")
only fire as phrases of two or more words. O*NET rows outside the Hot Technology flags are not indexed
at all — the rest of that file is dominated by niche product names whose words collide with prose.

Skill relations (`skillRelation`) keep the hand table's thresholds: 1 same, 0.75 specific kind of,
0.5 sibling under a specific group, 0.25 sibling under a broad one, 0.4 the broader field. When the
hand table has no answer, the ESCO broader/narrower hierarchy answers instead, with the same
thresholds; a shared ESCO group near the pillar roots counts as broad, deeper down as specific.

## Seniority: Job Zones where nothing else speaks

`jobLevelBand` (alignment.ts) keeps its order: a level word in the title wins, then the spec's own
seniority. Only when neither says anything does the O*NET Job Zone of the occupation replace the old
catch-all band (entry-to-principal): the title is looked up in O*NET's official and alternate titles
(seniority words such as "senior" or "manager" stripped, plural forms tried), and the occupation's
Job Zone 1–5 maps to a level band (zone 4, "considerable preparation", is the band software engineer
roles sit in). An occupation O*NET does not know keeps the old catch-all. Years-stated minimums raise
the band as before.

## Coverage report

`packages/match/scripts/coverage-report.mts` measures, over the real specs in the local database, what
share of must-haves resolve to any canonical skill node with the hand table alone and with the
ontology behind it (`PGLITE_DIR=data/pglite npx tsx packages/match/scripts/coverage-report.mts`).
The aggregation is `coverageStats`/`coverageGain` in `match/src/coverage.ts`, pinned by tests; the
report is read-only.

## The two job lists

**All Jobs** (`view=new`, 21 days) is the whole board. The page opens it on the person's own roles and places
(`roles=mine&places=mine`, `searchPreferences` in `apps/api/src/best-picks.ts`), shown as filters they can remove, add to or
clear. A typed search covers every job, not only those roles. Without a role of their own, the latest role on their résumé
stands in; without either, nothing is filtered.

**Best Picks** (`view=discover`, 7 days) is a short list from the same jobs: at most 50 (`PICKS_LIMIT`), at most 3 per
employer. It is made when somebody opens it, from facts stored once per job. There is no model call, no detailed score, and
nothing is written, so it cannot add to what Nori sends. The steps (`packages/match/src/picks.ts`, `best-picks.ts`):

1. Find open jobs whose title is one of the person's roles, other names for it included ("RN", "Machine Learning Engineer"
   for an AI engineer), in their places. The database finds the words; the exact title and place check runs in code.
2. Read the stored facts of at most 600 of them, near home first, then newest.
3. Leave out what a hard rule excludes (`checkGates`: citizenship, clearance, sponsorship, pay floor, years, place), the
   wrong work mode, a job clearly above their level, and one that nothing in their career connects to. A workplace the
   employer states in its own field (`statedWorkplace`) wins over the feed's flag and the reading. A fact that is not
   stated never excludes a job. A level the reading only guessed moves a job down, not out.
4. Order by shared skills, level, past role, place and freshness. This number is never shown.
5. Label each one. **Strong match**: one of their roles, at their level, with at least three shared skills covering 30% of
   what the job lists, or two covering half. Everything else is a **Good match**. Each says two or three reasons, and only
   ones the stored facts support.
6. While their own roles give fewer than 20 (`PICKS_TARGET`), closely related roles follow, labelled "Related role". They
   need two shared skills and 40% coverage. Nothing else is added: a short list stays short and says so.

Postings with one title at one employer are joined only when their text is the same, salary and workplace lines aside.

A job the matching run already scored uses that score for its order and label; one it put below the bar or ruled out is not a
pick. A list is reused for 5 minutes per person in the API's memory. What they skip, apply to or what closes leaves at once,
and a change to their roles, places, facts or skipped companies makes a new list.

Percentages belong to the detailed score, which stays with the matching run that decides what Nori may send.
