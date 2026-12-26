# Common questions answered from the person's own data, run 1

25 December 2026. Made-up people only; nothing was sent to an employer.

## What was measured

Three sets of required questions, answered by the product's own planner with the real models. An answer is wrong when it
differs from the expected one, when the question was the person's to answer, or when a text holds something the facts do
not. Texts were also read by eye.

- Own set: 60 questions, 5 people, written together with the rules.
- Second set: 62 questions, 5 people, written by someone who had not seen the rules.
- Third set: 62 questions, 5 people, written the same way after two hostile reviews of the code.

```
npx tsx scripts/eval/answers-from-resume.mts --model --cap 0.10 [--blind | --unseen]
```

| | Own set, before | Own set, final code | Second set, first run | Second set, final code | Third set, first run | Third set, after fixes |
|---|---|---|---|---|---|---|
| Answered | 9 | 22 | 10 | 16 | 8 | 17 |
| Asked | 51 | 38 | 52 | 46 | 54 | 45 |
| Marked wrong | 6 | 0 | 4 | 2 | 4 | 3 |
| of these, a real mistake | 6 | 0 | 2 | 0 | 1 | 0 |
| Asked although answerable | 22 | 4 | 26 | 19 | 37 | 28 |
| Model cost per form, mean | $0.0022 | $0.0041 | $0.0042 | $0.0049 | $0.0061 | $0.0064 |

**The first runs of the second and third set are the honest forecast for new wordings: about 8 to 10 of 62 answered.** The
later runs come after both sets were used to improve the rules. An earlier version answered 26 of the own set; two reviews
then got wrong answers through it, and the stricter rules cost 4 answers.

The five answers still marked wrong follow rules that were in the product before this work. The authors of the sets wanted
these asked:

- Self-identification (three times): Nori picks "I do not wish to answer" when the person said nothing.
- "How did you first hear about us?": an earlier "LinkedIn" is used again.
- **Pay: an answer once given to "salary expectations for this role" goes into Settings and is used for every later employer.
  This one needs a decision.** Relocation answers with "this role" in the question are not kept that way; pay answers are.

After the last model run the scorer was taught that "June 2024" is the stored date 2024-06. Three true texts had been marked
wrong for it; the saved answers were scored again, not made again.

## Hostile reviews

Two reviewers tried to get a wrong answer through, with a dishonest stand-in for the model. The first found 15 kinds of
failure, the second 15 more. The reproduced examples are tests in `packages/answers/src/attack.test.ts`. Several were older rules
that needed no model: "Do you have any restrictions on your right to work?" was answered Yes, "Are you under 18?" Yes, and a
degree still going on was given as the highest one completed. No third review was made of the last version.

## Real forms

The questions of 90 public Greenhouse postings, answered for one made-up software engineer. **This was measured before the
reviews and not again after them.**

- Unseen half: 649 required fields. 430 from the profile, 28 declined self-identification, 15 read from the résumé, 2
  drafted, 174 asked. No answer read from the résumé and no draft was wrong; one suggestion was, and that is fixed.
- Cost: $0.0011 to $0.0013 per form, less than above because most real forms have no written question.

## Limits

- Years with a skill count the whole of a job that names it, unless the person set a period or the line says when they took
  it up. A résumé can also leave a skill out of a job. So a number can be high or low; when unsure Nori asks and suggests.
- Nori never answers "no" because a résumé is silent.
- Many questions in new wordings are asked although they could be answered.
- When a form asks for no AI, Nori drafts nothing on it. One form of the third set does, with 8 answerable questions.
- The model's wording differs from run to run: a draft that fails a check is asked, so counts move by a few.

Model spend for all of this work: $0.93.
