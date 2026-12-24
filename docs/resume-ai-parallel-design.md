# Reading each job with its own AI call

Status: a local prototype (`packages/graph/src/entry-read.ts`), not used by the app. Measured on 23 Dec 2026, see
"Measured". Numbers marked "estimate" were guesses made before that.

## Why

The rules build the first graph in well under a second. A single AI call then reads the whole resume again (about 14
seconds) and mostly repeats what the rules know. The person sees nothing new until it all ends, and one bad reply loses
everything.

## The idea

- One call per job or project, all at once, at most 12 in flight.
- Ask only what the rules cannot tell: who owned the work, what made it hard, what came of it, how central each skill was.
- Difficulty is a fixed list (scale, speed, cost, reliability, accuracy, complexity, new ground, constraints), so the
  model cannot write its own story.
- Every answer carries a quote. It must be in **that job's** text word for word, not cut inside a number or word, and a
  skill's quote must name the skill. Otherwise the answer is dropped. Tested in `entry-read.test.ts`.
- One failed call loses one job's details, not the rest.

An exact quote shows the words are real. It does not prove the label is right ("lead" for a quote that says "helped"), so
labels still need checking by hand.

## Saving each job as it finishes

Do **not** write details with an update to `career_points`. The evidence trigger (migration 0032) treats any update as
the owner's correction: it raises the revision, marks the resume as corrected and clears prepared application materials.

Use a new table keyed by point id and revision: ownership, difficulty, results, skills with their quotes, model and time.
A row for an older revision is ignored, so a correction always wins. Skill centrality can then raise or lower
`career_edges.depth`. Before each save, check that the same upload is still current and that no application is being
prepared, as `refineResume` does now. The page refreshes as rows arrive.

The current large call also finds things the rules miss on unusual layouts. Keep it as the fallback when the rules find
no jobs.

## Expected cost (estimate)

Prices are the ones in `packages/ai/src/config.ts` ($0.40 in, $1.60 out per million tokens); check them first. For 11 jobs
and projects: about 9,000 tokens in and 3,000 out, near **$0.008** a resume. The current call should cost about the same.
The instructions repeat in each call and are too short for OpenAI's prompt cache (1,024 tokens), so input goes up while
output goes down.

## Expected speed (estimate)

2 to 3 seconds to the first job and about 5 in total. The total is the slowest single call, so one slow reply matters.
Rate limits can queue calls when many people upload together.

## Measured

Real OpenAI calls with the small model, one at a time. Time is the median, with the fastest and slowest run in brackets.

| resume | way | first detail s | total s | cost $ |
|---|---|---|---|---|
| made-up, 5 jobs and projects, 3 runs | one call, whole graph (today) | 24.1 | 24.1 (18.3 to 41.7) | 0.0035 |
| | one call, new questions | 5.3 | 5.3 (5.2 to 6.0) | 0.0010 |
| | one call per job, at once | 1.3 | 2.8 (2.6 to 3.4) | 0.0017 |
| real, 11 jobs and projects, 5 runs | one call, whole graph (today) | 46.4 | 46.4 (36.5 to 237.7) | 0.0066 |
| | one call, new questions | 15.1 | 15.1 (13.5 to 21.0) | 0.0022 |
| | one call per job, at once | 1.5 | 3.3 (2.8 to 4.1) | 0.0042 |

No call failed. Reading the answers by hand, one run in full and the rest for agreement:

- No invented fact got through. The quote check dropped the one or two quotes a run that were not exact.
- It also wrongly dropped a real skill in every real-resume run ("Rust", because "Trust" came first). Fixed since, with a test.
- Labels are weaker than quotes. "Built X" was read as sole ownership, tools in a project header were sometimes "central"
  and sometimes "mentioned", and a few "results" were descriptions of the work or bare figures.
- Some skills were products or parts of the work, not tools.
- Repeat runs mostly agreed; the number of results was the least steady.

By the rule below, one call per job is worth building. Before the app uses it: tighten the ownership and results
questions, take skills only from the known list or the rules' own findings, and check again on several resumes. Two
resumes are too few to state an accuracy.

## How to measure

```
npx tsx scripts/eval/resume-ai-speed.mts --fixture 30-hanging-bullets --runs 3
npx tsx scripts/eval/resume-ai-speed.mts --file <resume.pdf> --runs 5 --details <a path outside the repo>
```

It compares three ways and changes their order each round:

1. one call for the whole graph (today);
2. one call with the new questions, to separate "asking less" from "asking at once";
3. one call per job, at once.

It reports time to the first detail, total time, tokens, cost, supported claims out of all claims, and failures. It
stops at `--max-usd` (default $0.30). Then read the details file beside the PDF and count anything invented or missed.

Adopt it only if the total is at least twice as fast as today, no invented claim survives the quote check, and it misses
no more than the current call. If way 2 is nearly as fast as way 3, prefer way 2: it is simpler.
