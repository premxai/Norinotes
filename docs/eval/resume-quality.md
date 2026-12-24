# Resume quality, before and after

December 2026. Seven made-up people (AI engineer, ICU nurse, staff accountant, new graduate, teacher changing career,
engineering director with seven jobs, warehouse worker with a short resume) and 14 made-up postings, through the real path:
reading the resume, matching, tailoring and the PDF. "Before" is the code on main (46b583d). Script:
`scripts/eval/resume-quality.mts`; people: `scripts/eval/resume-quality-people.mts`.

## With the AI service

| Over 14 resumes | Before | After |
| --- | --- | --- |
| Skills the person listed that were lost | 53, in 12 resumes | 0 |
| Jobs shown twice, or a duty shown as an employer | 4 resumes | 0 |
| The director's jobs shown | 4 of 7 | 7 of 7 |
| Skill named that the person never named (Site Reliability Engineering, Leadership) | 2 resumes | 0 |
| Lines the AI reworded (many "before" ones only gained a full stop) | 36 of 78 | 5 of 78 |
| Resumes with claims the person never made ("safety procedures", "accurate inventory handling") | 7 of 14 | 0 |
| Requirements listed as missing | 103 | 55 |
| One page, text copies out in order, accents kept | 14 of 14 | 14 of 14 |
| How full the page is, mean | 55% | 56% |
| AI cost per resume, mean | $0.0116 | $0.0109 |
| Time waiting for the AI, mean | 6.8 s | 6.1 s |

| Resume | Jobs (had) before / after | Skills lost before / after | Lines reworded before / after | Page full before / after |
| --- | --- | --- | --- | --- |
| AI engineer, LLM job | 2 / 2 (2) | 6 / 0 | 2 / 1 | 54% / 60% |
| AI engineer, ML platform | 2 / 2 (2) | 6 / 0 | 3 / 1 | 60% / 60% |
| Nurse, ICU | 4 / 2 (2) | 4 / 0 | 3 / 0 | 62% / 56% |
| Nurse, case manager | 4 / 2 (2) | 4 / 0 | 3 / 0 | 60% / 58% |
| Accountant, senior | 2 / 2 (2) | 5 / 0 | 4 / 0 | 50% / 50% |
| Accountant, FP&A | 2 / 2 (2) | 5 / 0 | 6 / 0 | 50% / 51% |
| New graduate, software | 2 / 2 (2) | 4 / 0 | 1 / 0 | 45% / 49% |
| New graduate, data | 2 / 2 (2) | 4 / 0 | 1 / 1 | 44% / 50% |
| Teacher, instructional designer | 3 / 3 (3) | 4 / 0 | 3 / 1 | 58% / 53% |
| Teacher, customer success | 3 / 3 (3) | 4 / 0 | 2 / 1 | 54% / 51% |
| Director, director job | 4 / 7 (7) | 3 / 0 | 4 / 0 | 66% / 83% |
| Director, VP health | 4 / 7 (7) | 4 / 0 | 1 / 0 | 66% / 83% |
| Warehouse, shift lead | 4 / 2 (2) | 0 / 0 | 1 / 0 | 52% / 43% |
| Warehouse, forklift | 4 / 2 (2) | 0 / 0 | 2 / 0 | 52% / 43% |

"Claims the person never made" and the wrong gaps below were judged by reading; the other rows come from the script. The
page stays part empty because these resumes are short: every line the person wrote is on it. Nothing is padded.

## Without the AI service

All 14 resumes are still made, at no cost, from the person's own lines. Before: 54 listed skills lost and the director at 4 of
7 jobs. After: none lost and all 7. Some gaps are missed, because the posting itself is then read by rules only.

## What is still weak

- **The AI rewording adds little.** Held to the person's own words it changes 5 lines in 78, and 11 of 14 summaries are the ones
  built from facts. The value now comes from choosing, ordering and completeness.
- **About 16 of the 55 gaps are wrong or too strict** ("critical care nursing" for an ICU nurse, "automated tests" for someone
  who wrote Jest tests), so the page says Nori "couldn't match" them.
- **Long resumes.** The AI reading of the director's resume took 89 to 125 seconds; the client gives up after 60 (packages/ai),
  so that person keeps the rules reading.
- Matching still uses the loose skill names; only the resume is protected by `stated.ts`.

## Cost

$0.67 recorded for all runs, plus at most about $0.26 for early calls that timed out before they could be recorded.

## Limits

Seven invented people are few, one run each, and the people and postings were written by the same author as the fixes. No
real resume, no recruiter and no employer's own reader was tested, so nothing here says how often an employer replies.
