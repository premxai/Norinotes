# Greenhouse on live forms, run 1 (24 Dec 2026)

How far Nori gets with a real Greenhouse posting when nothing is sent. Script: `scripts/eval/greenhouse-live.mts`, which runs
the product's own preparer and runner. The person is made up. No application was sent and no account was made: the page may
only read, a submit throws, and a resume upload goes to a stand-in on this computer. robots.txt is obeyed and pages open at
least 6 s apart (since set 3).

Four sets, one posting per company, US job lists, last 7 days, 155 forms from 155 companies. About 74 of 100 open US
Greenhouse jobs sit on greenhouse.io ("hosted") and 26 on the company's own site ("site"); the totals out of 100 use that.

**Each set was run on code that had not seen it. Then its faults were fixed.** So sets 3 and 4 say best what to expect
from the next company.

## Results out of 100

| Set | Forms (hosted + site) | Form filled with nothing asked | Form filled once the person answered | Forms with a wrong or incomplete answer |
|---|---|---|---|---|
| 1 | 20 + 20 | 16 | 77 | not counted per form |
| 2 | 20 + 20 | 24 | 85 | not counted per form |
| 3 | 20 + 19 | 15 | 76 | 6 of 39 |
| 4 | 20 + 16 | 0 | 81 | 6 of 36 |

- "Filled" means every required field was filled and read back. It does not say that the employer would accept it: that was
  never tried. In set 4 it counts one form (Woolpert) whose required box was in fact left empty.
- The person's answers were stand-ins ("Yes", the last option), so "once the person answered" tests the page, not the answer.
- With 20 forms a group, one form is about 4 points hosted and 1.5 points site. Do not read a trend into 76 against 81.
- Most forms ask something only the person knows: median 2 to 3 questions. A made-up person starts with an empty answer
  bank; a real one is asked less with each form.

## Wrong answers

2,023 answers were read, all of them. The wanted number of wrong answers is 0. **Unseen forms still had some: 6 of 39 forms in
set 3 and 6 of 36 in set 4, about one form in six.** Each fault below is fixed with a test, but a fifth set would most
likely find new ones. That is the reason to read every answer before the first applications go out.

| Set | Form | Question | Nori said | Now |
|---|---|---|---|---|
| 3 | PagerDuty | Do you reside in one of these (excluded) regions? | Yes | asks |
| 3 | SMX | Signature under a statement that lets them ask former employers | Agree | asks |
| 3 | Elastic | In what countries may you work? | Yes | asks |
| 3 | BETA | City and State | city only | both |
| 3 | Riot Games | Current full address | street only | all of it |
| 3 | Glean | Desired OTE (base plus commission) | the base salary | asks |
| 4 | STR | Are you a dual citizen? | Yes, from "US citizen" | asks |
| 4 | Databricks | Graduation date | "B.S." | the date |
| 4 | Jump Trading | Non-compete / notice period | notice period only | asks |
| 4 | FanDuel | Total compensation | the base salary | asks |
| 4 | Airbnb | "My materials are my own work, made without AI tools" | I agree | asks |
| 4 | Woolpert | "I understand an identity check is required" | the person agreed, the box stayed empty | ticked |

Airbnb was missed when the answers were first read, and found after the Lever work met the same pledge. All 75 forms of sets 3
and 4 were then searched for statements that promise no AI, or go further than being accurate: no other was agreed to.

Sets 1 and 2 found, among others: visa and country answers for the wrong country, a security clearance question, consents
that were not the person's, and notices for another country. Their fixes are in commits `21b8d04` and `3127eca`.

## Why forms stopped, once everything was answered (sets 3 and 4, 75 forms)

| Stop | Forms | Now |
|---|---|---|
| Check for humans (Coinbase, Pinterest, Dropbox) | 3 | the person's step, in the live view |
| The company's own form, not Greenhouse's (Qualtrics, CarGurus, Upstart, Point) | 4 | the person applies there. Point was first tried as a form by mistake: fixed |
| The page refused, HTTP 403 (PDT, Valar, Hudson River Trading) | 3 | PDT and Valar opened on a later try, so the person is now offered Try again |
| robots.txt (Placer.ai) | 1 | the person applies there |
| Upload not confirmed (Konrad, own form) | 1 | the person applies there; cause not found |
| Required cover letter file (Tailscale) | 1 | the person's: Nori has no cover letter file |
| Nori's own faults (Verkada, Robinhood, The Trade Desk, T-Rex, SMX, Mixpanel) | 6 | all filled on a second visit |

Rechecked after the fixes on the live pages: the 8 faulty forms of set 3, Akuna (which had run into the time limit and is not in
the 39), and 10 forms of set 4. All filled, except Point and Konrad above. Two faults were larger than one form:

- **Mixpanel, and any company named like a tracker** (Amplitude, Intercom, Fullstory, Hotjar): the tracker filter read the
  company's name in the address and blocked the page, so no application there could ever open.
- **Akuna**: the form is folded away until ">_ Apply Now" is pressed, and Nori did not know that button. Text went in, the
  menus could not be clicked, and the run hit its time limit.

Glean, Riot Games and the "first and last name" fix for FanDuel were checked by test only, not on the live page again.

## Time and cost

| | Hosted | Site |
|---|---|---|
| Prepare: job still open, questions, answers (median, worst) | 2.4 s, 12 s | 2.5 s, 7 s |
| Browser: open, fill, read back (median, worst) | 14 s, 30 s | 17 s, 34 s |

Sets 3 and 4; the browser time includes waiting for the 6 s pace. Tailoring a resume adds time and cost: 5 real tailorings
in set 1 cost $0.009 to $0.037 each. Everything else costs about $0.001 a form. All Greenhouse runs together: $0.46.

## Not verified

- A real submit, a real receipt page, a real emailed code and the employer's side.
- Real mail to and from a Nori address.
- The answers of a real person, and a real resume.
- How often a check for humans appears after Submit. A dry run cannot see it, so the real share is higher than 3 of 75.
- Why some pages answered 403. It happened more often at a faster pace; the cause is not proven.
- Speed and memory on the production worker.
