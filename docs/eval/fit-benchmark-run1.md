# Fit benchmark, run1: the hand-labelled resume x posting scoring set

Generated 2026-12-03T05:40:51.991Z from the fixture set in packages/match/src/benchmark/fixtures.ts (22 postings, 88 labelled pairs), plus the calibration set re-scored on the same scorer (106 postings, 318 pairs). Hand labels follow the calibration convention (strong/plausible/weak) extended with an explicit irrelevant class; scoring goes through `scoreFit` exactly as the shortlist calls it with live embeddings. Raw scores: scripts/eval/results/fit-benchmark-run1.json.

Persona mix: senior_ic, contractor, new_grad, non_tech, career_changer; failure classes: baseline, phrase-requirement, missing-evidence, domain-words-in-title, transferable-skills, title-vs-content, quality-cap.

## Label classes

| class | n | min | p25 | median | p75 | max | mean | above 0.6 (raw) | min | p25 | median | p75 | max | mean | above (calibrated) |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| strong | 22 | 0.012 | 0.300 | 0.510 | 0.510 | 0.855 | 0.432 | 3 (14%) | 0.009 | 0.137 | 0.222 | 0.389 | 0.850 | 0.282 | 3 (14%) |
| plausible | 22 | 0.012 | 0.203 | 0.252 | 0.318 | 0.653 | 0.264 | 1 (5%) | 0.002 | 0.035 | 0.110 | 0.148 | 0.612 | 0.130 | 1 (5%) |
| weak | 22 | 0.012 | 0.108 | 0.162 | 0.197 | 0.604 | 0.167 | 1 (5%) | 0.003 | 0.026 | 0.048 | 0.067 | 0.537 | 0.070 | 0 (0%) |
| irrelevant | 22 | 0.003 | 0.005 | 0.013 | 0.024 | 0.064 | 0.017 | 0 (0%) | 0.001 | 0.009 | 0.025 | 0.027 | 0.036 | 0.021 | 0 (0%) |

Raw score at/above 0.6 per class; the calibrated column is the probability the production floor reads
(P(strong candidate), see packages/match/src/calibration.ts).

## The floor as a gate (precision / recall)

| gate | precision | recall | tp | fp | fn |
|---|--:|--:|--:|--:|--:|
| strong admitted, raw score | 0.600 | 0.136 | 3 | 2 | 19 |
| strong admitted, calibrated | 0.750 | 0.136 | 3 | 1 | 19 |
| strong or plausible admitted, raw score | 0.800 | 0.091 | 4 | 1 | 40 |
| strong or plausible admitted, calibrated | 1.000 | 0.091 | 4 | 0 | 40 |

## Failure classes

| tag | pairs | strong | strong below floor | weak/irrelevant admitted |
|---|--:|--:|--:|--:|
| baseline | 26 | 8 | 8 | 0 |
| transferable-skills | 19 | 1 | 1 | 0 |
| phrase-requirement | 18 | 9 | 7 | 0 |
| domain-words-in-title | 16 | 4 | 4 | 0 |
| missing-evidence | 9 | 3 | 2 | 0 |
| title-vs-content | 8 | 2 | 2 | 0 |
| quality-cap | 4 | 1 | 0 | 0 |

## Per-requirement evidence audit

Expected evidence: 143 must-have rows across 59 pairs; 77 scored at 0.5 or better, 66 missed at the relevant bar (score 0.5 up). False credits (evidence the hand label says is absent, scored at 0.35 or better): 20. Missed evidence, most repeated first:

| requirement | missed n | tags | pairs |
|---|--:|---|---|
| Comfortable partnering directly with engineering and design | 4 | domain-words-in-title | fb-004-strong, fb-004-plausible, fb-021-strong, fb-021-plausible |
| 5+ years of product management experience | 3 | domain-words-in-title | fb-004-strong, fb-021-strong, fb-021-plausible |
| Excellent written and verbal communication | 3 | phrase-requirement, transferable-skills, unspecified | fb-016-strong, fb-016-plausible, fb-016-weak |
| Deep experience with Go | 2 | unspecified | fb-001-strong, fb-001-plausible |
| Experience operating large-scale distributed systems in production | 2 | unspecified | fb-001-strong, fb-001-plausible |
| A track record of shipping reliable software | 2 | phrase-requirement | fb-002-strong, fb-002-plausible |
| Strong written and verbal communication skills | 2 | phrase-requirement | fb-002-strong, fb-002-plausible |
| Comfortable working with stakeholders to define metrics | 2 | title-vs-content | fb-005-strong, fb-005-plausible |
| Consistent over-quota attainment you can show with numbers | 2 | title-vs-content | fb-006-strong, fb-006-plausible |
| Comfortable running a full sales cycle from demo to close | 2 | title-vs-content | fb-006-strong, fb-006-plausible |
| 5+ years operating production systems | 2 | unspecified, transferable-skills | fb-007-strong, fb-007-plausible |
| 4+ years of applied statistics or experimentation work | 2 | unspecified, transferable-skills | fb-008-strong, fb-008-plausible |
| Strong communication to non-technical partners | 2 | unspecified, transferable-skills | fb-008-strong, fb-008-plausible |
| Comfortable explaining technical decisions clearly | 2 | phrase-requirement, transferable-skills | fb-010-strong, fb-010-plausible |
| Comfortable breaking a large App into modules | 2 | transferable-skills | fb-011-strong, fb-011-plausible |
| 3+ years shipping production web applications | 2 | unspecified, transferable-skills | fb-012-strong, fb-012-plausible |
| You have woken up for on-call pages and made the system better afterwards | 2 | phrase-requirement | fb-013-strong, fb-013-plausible |
| Comfortable building relationships with VP and C-level buyers | 2 | phrase-requirement, transferable-skills | fb-016-strong, fb-016-plausible |
| Comfortable writing for engineers and executives alike | 2 | phrase-requirement, transferable-skills | fb-017-strong, fb-017-plausible |
| 3+ years in FP&A, accounting, or corporate finance | 2 | unspecified, transferable-skills | fb-018-strong, fb-018-plausible |
| Comfortable presenting financial results to leadership | 2 | unspecified, transferable-skills | fb-018-strong, fb-018-plausible |
| Comfortable operating a service with an on-call rotation | 2 | missing-evidence | fb-019-strong, fb-019-plausible |
| Bachelor's degree in Computer Science or equivalent practical experience | 1 | phrase-requirement | fb-002-weak |
| 6+ years building production frontend applications | 1 | domain-words-in-title | fb-003-strong |
| Experience mentoring mid-level engineers | 1 | domain-words-in-title | fb-003-strong |
| Experience shipping B2B SaaS products end to end | 1 | domain-words-in-title | fb-004-plausible |
| Experience landing and growing accounts with VP-level buyers | 1 | title-vs-content | fb-006-plausible |
| Track record of improving reliability after incidents | 1 | unspecified | fb-007-strong |
| Graduate of an accredited nursing program (BSN preferred) | 1 | missing-evidence | fb-009-strong |
| 6+ years in infrastructure engineering | 1 | phrase-requirement | fb-013-strong |
| Deep experience with CI/CD pipelines and GitHub Actions | 1 | phrase-requirement | fb-013-strong |
| Comfortable narrating outages and writing postmortems | 1 | phrase-requirement | fb-013-plausible |
| Comfortable working with large, messy datasets | 1 | phrase-requirement | fb-014-plausible |
| Comfortable running usability research sessions | 1 | phrase-requirement | fb-015-strong |
| A portfolio showing shipped end-to-end product work | 1 | transferable-skills | fb-015-plausible |
| Experience carrying and consistently hitting an enterprise quota | 1 | transferable-skills | fb-016-plausible |
| Experience running competitive analyses and win-loss reviews | 1 | phrase-requirement | fb-017-strong |
| 4+ years in product marketing for technical products | 1 | transferable-skills | fb-017-plausible |
| Experience defining and tracking product metrics | 1 | domain-words-in-title | fb-021-weak |
| Experience operating high-throughput or rate-limited services | 1 | domain-words-in-title | fb-022-plausible |


## What the baseline shows

Run run1 is the baseline of the CURRENT scorer, recorded before any change (PRE-66 Phase 1). Reading the tables:

- The missed-evidence list is dominated by phrase must-haves - tenure and behaviour phrasings ("Strong written and verbal communication skills", "Comfortable partnering directly with engineering and design", "Deep experience with Go") whose only matchable tokens are ordinary words or a single skill word the finder will not resolve from prose. The scorer then sets the must-have cap from a near-zero evidence row even when the candidate's points carry the substance.
- Every domain-words-in-title strong pair lands below the floor: the title family classifier reads the product line ("AI-Driven Sales Solutions") as the function and crushes a complete candidate.
- The false-credit rows are dominated by years-phrases: an exact skill match plus the years-depth floor (0.55 when evidence years are unknown) lets a short-tenure candidate clear a "4+ years of X" must-have at 0.8 or better. The evidence audit counts these as over-credit, and they are the honest cost of fixing the misses naively.
- The hand set is deliberately phrase-adversarial (the classes were chosen from the calibration diagnosis), so its strong recall is lower than the calibration set's; the calibration table above is the faithful-coverage check. A fix in Phase 2 has to move both, not just the hand set.

## Calibration set, re-scored (comparison)

| class | n | min | p25 | median | p75 | max | mean | above 0.6 (raw) | min | p25 | median | p75 | max | mean | above (calibrated) |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| strong | 106 | 0.017 | 0.440 | 0.644 | 0.727 | 0.910 | 0.600 | 68 (64%) | 0.009 | 0.290 | 0.532 | 0.667 | 0.924 | 0.476 | 39 (37%) |
| plausible | 106 | 0.020 | 0.271 | 0.300 | 0.370 | 0.813 | 0.327 | 6 (6%) | 0.007 | 0.061 | 0.097 | 0.144 | 0.736 | 0.130 | 4 (4%) |
| weak | 106 | 0.002 | 0.035 | 0.167 | 0.270 | 0.370 | 0.156 | 0 (0%) | 0.001 | 0.010 | 0.048 | 0.087 | 0.176 | 0.052 | 0 (0%) |

Strong median: hand set 0.222, calibration set 0.532; both sets are scored by the same code path, so a change that helps one but not the other is overfitting to the hand labels.

This run cost $0.008 (embeddings only).
