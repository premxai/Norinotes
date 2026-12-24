# Auto-apply, run 1 (23 Dec 2026): how far an application gets with nothing asked

Scripts: `scripts/eval/auto-apply-collect.mts` (reads public forms: one per company, robots.txt obeyed, types nothing, clicks
no submit), `scripts/eval/auto-apply-plan.mts` (answers them offline with the product's planner), and
`scripts/eval/auto-apply-throughput.mts` (sends to a form on this machine). The same 50 fresh US forms were used before and
after. The person is made up. No application was sent and no account was made.

**Ready** = the form could be read, sits behind no wall, and no required question is left. It is a planning number, so a
ceiling for sending: the widgets of the live pages were not filled, and a site can still refuse. Ten forms a system (three
for Workable) is a small sample: read "3 of 10" as "somewhere from one to six in ten".

| System | Forms | Ready before | Ready after | What stops the rest |
|---|---|---|---|---|
| Greenhouse | 10 | 2 | 3 | questions 4; form on the company's own site 3 (read only at the click, so not counted: a floor) |
| Lever | 10 | 5 | 5 | questions 5 |
| Ashby | 10 | 1 | 6 | questions 4 |
| Workable | 3 | 0 | 0 | questions 3 |
| Rippling | 7 | 0 | 0 | a real bot check on all 7: the person's step |
| Workday | 10 | 0 | 0 | sign-in to the employer's own account system 7, bot check 3 |

With the real model. Weighted by each system's share of open US jobs, about 13 of 100 before and 21 of 100 after.
Questions asked over the 50 forms: 139 before, 116 after. AI cost $0.0001 to $0.0014 a form; planning time median 0.1 to
2.4 s. The whole eval's AI spend is in the last section.

The "after" person also answered the settings added in this change (street address, ZIP, office work, every employer
listed). Without those answers, ready is 2, 5 and 3 of 10
(Greenhouse, Lever, Ashby) and 134 questions are asked: most of the gain (4 of the 6 extra ready forms) needs those settings answered.

**A person who only did the short sign-up** (contact details, nothing else; no model): nearly every form asks something the
first time. Answering the forms one after another, the 50 forms asked 242 questions before and 185 after, because an answer
now fills the empty place in Settings (`learnProfileFacts`).

## Answers

All 365 given answers of the last run with the model were read one by one. No false statement was found, but three needed a
fix, made after that run: a promise to settle disputes the company's own way was agreed to as a privacy consent, a box asking
for phone and email got only the email, and (found in the run before) the second address line repeated the first. The run
before this change had six wrong answers: a bonus and an equity figure given as the salary, "I am based in one of your
offices" for someone who is not, a non-compete question answered with an employer's name, work authorisation "details"
answered "Yes", a residence question answered from work authorisation, and an invented favourite food. All are tests now
(`packages/answers/src/standing.test.ts`).

What is still asked, most often: security clearance, certifications and licences, essays, relatives and former colleagues at
the company, overtime and shifts, drug tests, office or country choice, military status.

## Sending

- Every ending after the click (accepted, refused, silent, broken, signed out, code asked, wrong code, bot check, browser gone)
  is played on local copies of all six systems' forms: `packages/apply/src/submit-endings.e2e.test.ts`, 50 of 50. Receipt
  addresses were checked against the real Greenhouse and Lever pages; the receipt words of Ashby, Rippling, Workable and
  Workday are not verified, and words Nori does not know end as "check your email", never as sent.
- One worker with two browser slots sent 6 local applications in 12.3 s, 4.1 s each. That is a ceiling (about 1,700 an
  hour) that real pages will not reach. An emailed code holds a slot for up to 8 minutes, so if every site asked for one and
  nobody typed it, two slots would do 15 an hour. One person's applications are at least 4 minutes apart by default: 15 an
  hour for each person.

## Not measured

Real submits, live widget filling for this sample, how often sites ask for a code after a real submit, and memory use on the
production worker.

AI spend for this eval: about $0.31 (limit $1).
