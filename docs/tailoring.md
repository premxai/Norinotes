# Tailoring

How `@norinote/tailor` turns a person's career points into a resume for one job. The goal is the strongest truthful match:
mirror the posting's wording, lead with the most relevant real experience, and list every real skill the posting names.
Rewriting and reframing are allowed; adding a skill, tool, employer, number, scope or seniority is not. A must-have the
person lacks is a gap in the report, never a line on the resume.

## Pipeline (`tailorResume` in tailor.ts)

0. **The person's own facts, once each.** A resume is read twice (rules, then the model) and both readings are stored.
   `stated.ts` keeps only skills the person named: the graph files Dagster under Airflow and "on-call" under Site
   Reliability Engineering so that matching can compare people, and on a resume that would be an invention, so the tool
   they named takes its place. `consolidate.ts` makes one entry of a job, degree or licence that was read twice, puts a
   three-line job header back together from the uploaded text, and never lists a sentence about work as a certificate.
   Skills in the resume's own skills section count too (`listedSkills` in packages/graph), unless the person has
   corrected a fact since the upload; then the upload's text is no longer trusted for new facts.
1. **Evidence** (`evidence.ts`). Requirements come from the job spec (must-haves, nice-to-haves, listed skills not already
   named) or the fit map. Each names terms found through the alias table (`aliases.ts`, about 290 canonical terms with
   aliases and acronyms across tech, business and healthcare; short ambiguous names such as Go, R, ED, Epic match only
   in their exact case; false friends such as "MQL to SQL" are ignored). A term requirement is supported only by a point
   that names one of its terms, exactly or by alias. An acronym the posting spells out itself ("continuous renal
   replacement therapy (CRRT)") counts as a term when a career point names either form. A descriptive requirement is supported by shared words, then the fit
   map, then embedding similarity (cosine 0.45 or more) when vectors are available. A soft requirement (ownership,
   end-to-end, startup pace, stakeholder work, self-direction, ambiguity, mentoring, people leadership; `key-phrases.ts`)
   counts only where a point shows the behaviour ("from design through on-call", "partnered with supply chain"), and only
   the line that shows it supports it. Each descriptive requirement keeps the posting's own key phrase ("Experience building
   and operating production services" -> "production services"). No support is a gap.
2. **Selection** (`select.ts`, no model). A bullet's weight is the requirements its own text supports, must-haves
   counting double (plus a little for a number). Roles: the latest always, the rest by coverage, shown newest first. The
   latest and recent (ended within 3 years) or relevant (75% of the best role's coverage) roles get 3 to 5 bullets, older
   ones 1 to 2. Up to 10 jobs are listed; one with no bullet shows employer, title and dates, since a missing job reads as
   a gap in the career. Bullets in a role go best first, except that the latest role's first three each lead with a different
   supported must-have (its `focus`); the one-page fitter never cuts a role's heaviest bullet. Skills:
   every skill the job names that the person shows anywhere (skills lists or text), in the job's spelling and order, with
   the long form or acronym once when the person writes the other one ("Amazon Web Services (AWS)"), then the
   person's own skills that the posting's requirement and responsibility lines name, then the rest. A degree takes the
   posting's initials the same way ("Bachelor of Science in Nursing (BSN)"). The new order is one `skills` change.
   Years for the summary: whole years from the person's own dates in roles sharing a title word with the job title,
   rounded down; none (no year count at all) below 2.
3. **Rewrite** (`rewrite.ts`). One large-model call (gpt-4.1, temperature 0.2, strict JSON). Input: up to 6 bullets (every
   shown bullet of the top role, then the heaviest others), each with its source (its own line plus the role's title,
   organisation and dates), the requirements that source truly supports, the posting terms and key phrases it may carry
   (`mirror`: only for evidence that is a term match, shared words, the behaviour itself, or fit-map or semantic evidence of
   0.6 or more), its `focus`, and the terms and phrases the person lacks. Output: each bullet with its source id, and a 2 to
   3 sentence summary. Each bullet also carries `add` (supported posting terms and phrases the text lacks) and `fix`
   (tense, too long, generic wording, a repeated opening verb); with both empty the model returns it as written. Style:
   verb, what, how, result; 18 to 28 words, but a short original may stay short (never padded); keep a strong original
   verb (built, led, migrated...) and never trade any verb for a generic one (developed, helped, supported...); past
   tense, except a duty the person still has ("Care for 2 patients per shift"); the posting's key noun phrase woven into the
   work, never tacked on after the result and never as job-ad wording ("proficiency in", "ability to"); each phrase on one
   bullet only, each key term at most 3 times; numbers exactly as written (units may be spelled out); no generic phrases
   (`phrases.ts`). A bullet may only take a posting term that its own line states in other words; one the job title
   or another line shows is on the page already, and forced in it reads as stuffing. A bullet with nothing to add or fix
   is kept, the first one included.
4. **Gate** (`gateBullet` in validate.ts), per bullet, all failures reported: every number (digits or words), tool or
   skill term, employer and title must be in the cited source (alias aware); no term of a requirement the person lacks;
   no key phrase of an unsupported requirement, no wording of an unshown soft requirement; no tool released after the role
   ended (`release-years.ts`); no ordinary word, purpose or cause the source does not state ("resulting in", "ensuring
   stability"; `claims.ts`), no word said twice that the person said once, and none of their numbers or details dropped;
   at most 30 words and at least three quarters of the original's length (16 at most, 6 at least); no banned phrase; no job-ad
   boilerplate; no key phrase in the last 4 words after a number or result; a strong original verb kept (another strong
   verb only when another bullet already uses it) and no downgrade to a generic verb; opening verb unused elsewhere; the
   tense the job calls for, action verb first; no phrase already on another bullet; no fact (a number with its nearby
   words) already shown in another bullet; no term past 3 uses; no first person; no raised ownership. A rewrite that
   adds no supported term or phrase and fixes nothing is not applied: the original stays and counts as "kept", not
   reverted, with no retry. Failing bullets are retried once in one
   small-model call with the reasons; failing twice reverts to the person's words. The summary has its own gate: provenance
   against all career points; exactly 2 sentences of 25 to 45 words; opens with a role noun the person truthfully is or
   their field as a graduate (`summary.ts`: never a raw title with course codes or parentheses), names the target role
   family once, 2 to 4 of the posting's skills in its spelling and one concrete strength with its number; no job-ad
   wording; a year count only if it equals the target-function years (2 or more), and never tied to a
   skill or field ("9 years of experience in HubSpot" fails); every alias-table term in the career points; no title the person has
   not held (except "for X roles"), banned phrases, overuse. A rejected summary falls back to one built from facts,
   which says "targeting <role family> roles" unless the person's own noun already does.
5. **Critique and revise**, at most 2 rounds. A small-model reviewer sees the open gaps (supported requirements not shown,
   or supported must-haves whose key phrase is not on the resume word for word, with the bullets whose sources support them) and the rewrites with their sources, and may return only coverage gaps or
   faithfulness fixes. Revisions go through the same gate; an unfaithful rewrite that cannot be fixed reverts; a round
   that lowers coverage is undone. Stops when nothing is open, when coverage stops improving, or after round 2
   (`nextRound`).
6. **Render** to one page. With room left, the person's other lines and projects are added at normal size, best first
   (`fitToPages`); too long, the type tightens and then the lightest bullets go. Store: `resumes.changes` (each bullet change with its source ids, gate result and attempts)
   and `resumes.ats_checks.tailoring` (`TailoringReport`: supported must-have coverage for the resume as written, after
   selection and final, alias aware, exact spelling and verbatim key phrase; gaps with lacking terms; per-bullet results;
   rounds; calls and cost).

**What the person sees.** `toResume` (apps/api) sends the gaps of version 2 reports and whether the AI service was down.
The application page (`Resume.tsx`, `ResumePdf.tsx`) draws the PDF itself and marks each changed line on it; a press on a
mark says before, now and why. The marks are found by looking up the changed text in the PDF's own text
(`resume-lines.ts`). Below it: the same changes as a list, what was left off, how many of its own wordings Nori threw
out, and what the job asks for that Nori could not match. If the PDF does not load, the resume shows as text. `honestGaps` leaves out what the facts answer in other words (a degree, years, "NetSuite or similar", a licence
by its initials). The person can make a fresh copy until the application is under way. The PDF shown is the stored file
the application uploads.

Without the AI service (`AiUnavailableError`, budget, malformed reply) steps 3 to 5 are skipped: evidence, selection,
ordering, skills and a facts-only summary still produce a complete resume, and the report says why.

## Cost

One gpt-4.1 call (about 1,700 tokens in, 350 out) is about 0.6 cents; retries, critique and revisions run on gpt-4.1-mini.
Quality run (docs/eval/resume-quality.md): $0.0109 mean. Eval run 3: $0.0107 mean, $0.0163 max per resume (runs 3b and 3c: about 1.2 to 1.4 cents on top pairs).

## Eval

`npx tsx scripts/eval/tailor.mts` runs 27 pairs (12 fictional profiles x 2 shortlist jobs from a copy of the job index,
plus 3 adversarial pairs) under a hard cap ($1.21 across runs) and reports coverage before and after (alias aware, exact
spelling, verbatim key phrase), unsupported entities (independent check, must be 0), banned phrases, tense, words per
bullet, verb diversity, a gpt-4o judge (relevance, truthfulness, specificity, tone), and cost, compared with the previous run.
Run 1 (docs/eval/tailor-run1.md): coverage 80.5% -> 90.5%, judge truthfulness 4.7. Run 2 (docs/eval/tailor-run2.md, 26 of
27 pairs before the cap): coverage 83.4% -> 96.2%, exact spelling 82.7% -> 95.5%, verbatim key phrase 74.6% -> 86.6%,
0 unsupported entities, judge 3.0 / 4.8 / 3.8 / 3.8. Run 3 (docs/eval/tailor-run3.md) adds readability checks (strong
verbs kept, tacked-on phrases, boilerplate, no-op rewrites, summary shape) and sample PDFs in data/samples; its
follow-up runs 3b and 3c on top pairs reached judge truthfulness 4.8 and 5.0 with 0 fabrications and every summary in
shape, but on 3c's pairs the stricter keep-the-original rule gained no coverage (an open tuning point).

`npx tsx scripts/eval/resume-quality.mts --out <dir> --label <name> [--ai down]` runs 7 made-up people against 14 made-up
postings through the real path (reading, matching, tailoring, PDF) and checks each PDF's text for inventions, lost skills,
repeated jobs, reading order and false gaps. Replies are cached in `<dir>`, spending is capped with `--cap`. Results:
docs/eval/resume-quality.md.
