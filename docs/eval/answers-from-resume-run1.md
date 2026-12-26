# Common questions answered from the person's own data, run 1

25 December 2026. Made-up people only; nothing was sent to an employer.

## What was measured

60 required questions on the forms of five made-up people (`scripts/eval/fixtures/resume-questions.ts`), answered by the
product's own planner with the real models. 26 of them can be answered from the career facts or an earlier answer; 34
must go to the person. An answer is wrong when it differs from the expected one, when the question was the person's to
answer, or when a text holds something the facts do not. All texts were also read by eye.

```
npx tsx scripts/eval/answers-from-resume.mts --model --cap 0.10
```

| | Before | After (final code) | After (the three runs before it) |
|---|---|---|---|
| Answered | 9 | 26 | 24 to 26 |
| Asked | 51 | 34 | 34 to 36 |
| Wrong or unsupported | 6 | 0 | 0 |
| Asked although answerable | 22 | 0 | 0 to 2 |
| Model cost per form, mean | $0.0022 | $0.0037 | $0.0036 to $0.0037 |
| Model cost per form, highest | $0.0044 | $0.0054 | $0.0055 to $0.0058 |

Small fixes were made between the runs. They also differ because the model's wording does: a draft or a pick that fails a
check is asked, not sent. All spending for this work, both halves of the real forms included: $0.46.

## Real forms

The questions of 90 public Greenhouse postings, answered for one made-up software engineer. The first 45 were used to
find gaps; the other 45 were not looked at before the rules were done.

- Unseen half: 649 required fields. 430 from the profile, 28 declined self-identification, 15 read from the résumé, 2
  drafted, 174 asked. Every résumé answer, draft and suggestion was read: no answer was wrong. One suggestion was: a
  number of years the model picked. Numbers are now never suggested by the model (a unit test
  covers it; this half was not run again).
- Cost: $0.0011 to $0.0013 per form, less than above because most real forms have no written question.
- Most of what is still asked is the person's to say: agreements, relatives, past dealings with the employer, location,
  hours, consent. Few of these postings suited a software engineer, so few of their questions could be read from this
  résumé.

## Limits

- Years with a skill count the whole of a job that names it, unless the person set a period for the skill. A résumé can
  also leave a skill out of a job. So a number can be high or low; on the edge of a range Nori asks and suggests.
- Nori never answers "no" because a résumé is silent.
- Questions that use other words than the samples may be asked although they could be answered.
