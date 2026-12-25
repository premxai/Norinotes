# Ashby on live forms, run 2 (24 Dec 2026)

How far Nori gets with a real Ashby posting when nothing is sent. Script: `scripts/eval/page-form-live.mts --ats ashby`, which
runs the product's own preparer and runner. The person is made up. No application was sent. The page may ask Ashby for its form
and for places; everything else is stopped, and a submit throws. Ashby normally stores each answer as it is typed. Here those
saves were answered on this computer, so no answer and no file reached Ashby. ([Run 1](ashby-run1.md), 1 Dec, was older code, and
did let those saves through, with an invented person.)

Pages opened at least 3 s apart. Ashby's robots.txt allows posting pages and disallows `/api/`. Nori's code never calls `/api/`, but the
page calls it itself to show its form. See "Not verified and to decide".

Three sets, one posting per company, US jobs from the last 21 days: 94 postings from 94 companies.

## Results

| | Set 1 (first code) | Set 2, unseen | Set 3, unseen | All, last run of each |
|---|---|---|---|---|
| Postings | 49 | 25 | 20 | 94 |
| Taken down in the meantime | 1 | 0 | 1 | 2 |
| Filled with nothing asked | 19 | 6 | 4 | 28 |
| Asked the person something | 29 | 19 | 15 | 64 |
| Filled once the person answered | 45 | 22 | 19 | 89 |
| Check for humans when the form opens | 0 | 0 | 0 | 0 |
| Company's own site instead of Ashby | 0 | 0 | 0 | 0 |
| Needs a file that is not the resume | 0 | 0 | 0 | 0 |
| Forms with a wrong answer | 4 | 3 | 1, and 2 small ones | none left that we know of |

- "Filled" means every required question was filled and read back, and the page had no complaint. It does not say that the
  employer would accept it: that was never tried.
- The person's answers were stand-ins ("Yes", "Example answer"). The 3 open forms that were not filled at the end got such words where
  only a number, a web address or a listed place fits. A real person's answer would fit.
- That Ashby holds exactly what Nori shows the person is proven on the local copy (a test), not compared form by form here.
- More than half of the forms ask nothing or one thing. A made-up person starts with an empty answer bank; a real one is asked less
  with each form.

## Wrong answers

Every answer was read. The wanted number is 0. **Unseen forms still had some: 3 of 25, then 1 of 19 (and 2 small ones).** Each is fixed
with a test and was right on a second live run. A fourth set would most likely find new ones.

| Set | Form | Question | Nori said | Now |
|---|---|---|---|---|
| 1 | Talos (job in London and New York) | Authorised to work in the country of the job? Need sponsorship? | Yes, and No: the US answers | asks |
| 1 | Fama | Background check that includes reference checks and online screening | Yes | asks |
| 1 | Juicebox | Willing to relocate? | "Yes, I'm already planning to relocate" | "Yes" |
| 1 | Ava Labs | What will your working location be? | today's city, though the person would move | asks, or empty |
| 2 | Hadrian | First Name and Last Name | the first name only | the whole name |
| 2 | Goteleport | Do you live in NYC? If not, are you open to relocate? | Yes | asks |
| 2 | Brellium | If "YES", what is the basis of your authorization? | No | empty |
| 3 | Contoro | Work in Austin until March, then move until June? | Yes | asks |
| 3, small | Menlo | "School names, if not indicated above", "how you heard, if not listed" | the same answer again | asks, or empty |
| 3, small | GameChanger | Expected salary, "dollar amount only" | 165,000 USD per year | 165000 |

"Can you work from our office?" is answered Yes for a job in another city when the person said in Settings that they work on
site and would move. That is the agreed rule, not a fault.

## Faults in the filling, fixed

| Fault | Seen on |
|---|---|
| Choice questions got a new id each time the page opened. The person's answer was lost and asked again for ever | Finch Legal, Green Tree |
| Nori could press Submit while Ashby was still storing an answer. Ashby then sends nothing | Ashby's page code |
| An answer Ashby had not stored was still shown as given (a typed place, a failed save) | Ashby's page code |
| A company's own thank-you words were not seen as a receipt | Ashby's page code |
| Ashby's reasons for a refusal were not shown to the person | Ashby's page code |
| Boxes that take only digits refused "165,000 USD per year" or "+1 415..." | Possible Finance, Fama |
| The text under a question, which says what "I agree" signs, was not shown | Green Tree |
| Yes/no questions were listed first, so "if yes to the previous question" lost its place | Kin |
| A half-filled education block blocked the form | Tembo Health |

## What Ashby forms are made of (92 open forms)

Yes/no buttons on 68, choice lists on 53, a place to pick on 43, long answers on 38, tick-all-that-apply on 18, digits only on 10, a date
picker on 3, an education block on 1. A second file (cover letter and such) was always optional. All of these were filled.

Forms kept on a company's own site: none here, and none among 2,348 US jobs on 162 Ashby boards (read from Ashby's public list).

## What still stops a form, most common first

Last run of each form, sorted by hand, so a row can be off by one or two: 28 needed nothing, 64 needed answers. A form can be in several rows.

| Blocker | Forms | Fix |
|---|---|---|
| Office, schedule, travel, commute, which office, "do you live in ..." | 26 | Ask once in Settings: evenings and weekends, travel, how far you commute. The office itself stays a question |
| "Why us?" and stories about your work | 22 | Nori drafts these only when the resume truly supports it. Otherwise the person's |
| Experience and skills: "how many years of...", licences, languages | 20 | Years per skill could be worked out from the resume and confirmed once. Licences and languages: ask once |
| Right to work in unusual words, another country, citizenship, export rules, clearance | 17 | Match more wordings of the plain US question (about 7 of the 17). The rest stays with the person |
| Worked or interviewed here before, referred, conflict of interest | 11 | "No" on its own only when the company is named and the person said their profile lists every employer (exists). The rest stays a question |
| Legal statements: non-compete, AI promises, policies, drug test | 10 | Stays with the person, on purpose |
| Smaller ones: extra links, licence numbers, contract length, odd questions | 9 | One by one |

## Time and cost

| | Median | 9 of 10 under | Worst |
|---|---|---|---|
| Prepare: job still open, questions, answers | 7.3 s | 10.8 s | 15.0 s |
| Browser: open, fill, read back (with the wait for the pace) | 11.8 s | 17.0 s | 41.6 s |
| - open the page | 1.6 s | 2.1 s | 5.8 s |
| - fill and read back | 5.2 s | 12.2 s | 36.2 s |

The worst one has 22 questions for the person. Waiting until Ashby has stored each answer costs time, and here the saves were
answered on this computer: with Ashby's real ones it will be slower. AI cost about $0.002 a form, at most $0.012. All Ashby
runs together: about $0.22. Tailoring the resume is not in these numbers.

## Receipt words

Read from Ashby's own public page code, not by submitting: a box headed "Success" with "Your application was successfully
submitted. We'll contact you if there are next steps.", or the company's own text in the same box. Nori looks for the box. A real one has not been
seen.

## Not verified and to decide

- A real submit, a real receipt and the employer's side.
- **How often Ashby's check after Submit shows a puzzle or says no.** A dry run cannot see it. A real application showed a
  picture puzzle 2 seconds after Submit (24 Dec 2026, not part of this run). Applications are to be sent from the person's own
  Chrome.
- Questions that come up only after an answer: tested on a local copy, not seen live, because saves were answered here.
- Whether employers can see an unfinished form. Ashby stores answers before Submit, so a try that stops halfway leaves one.
- To decide: is it fine that the page itself calls `/api/`, which robots.txt disallows, when Nori opens it?
- The answers of a real person, a real resume, and speed on the production worker.
