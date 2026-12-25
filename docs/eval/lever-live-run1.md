# Lever on live forms, run 1 (24 Dec 2026)

How far Nori gets with a real Lever posting when nothing is sent. Script: `scripts/eval/page-form-live.mts --ats lever`, which
runs the product's own preparer and runner. The person is made up. No application was sent: the page may only read (every other
request is stopped), a submit throws, and Lever's resume reader is answered on this computer, with wrong details on purpose.
Lever's robots.txt allows these pages for a general client and asks for 1 s between requests; pages opened at least 3 s apart.
It turns away named AI training crawlers. Nori's client is not one of them, but that is a choice the company may want to know.

Two sets, one posting per company, US jobs from the last 21 days: 70 forms from 70 companies.

- **Set 1:** 50 forms. The first run found the faults below. They were fixed, and all 50 were run again.
- **Set 2:** 20 other companies, first seen by the fixed code. It says best what to expect from the next company.

## Results

| | Set 1, first run | Set 1, after the fixes | Set 2, unseen |
|---|---|---|---|
| Forms | 50 | 50 | 20 |
| Filled with nothing asked | 24 | 26 | 5 |
| Asked the person something | 26 | 23 | 14 |
| Needs a file only the person has | (1, seen as a question) | 1 | 1 |
| Filled once the person answered | 47 | 49 | 19 |
| Failed | 1 | 0 | 0 |
| Check for humans when the form opens | 0 | 0 | 0 |
| Company's own site instead of Lever | 0 | 0 | 0 |
| Forms with a wrong answer | 5 | 0 left that we know of | 2 |

- "Filled" means every required field was filled and read back, and Lever's own page checks had no complaint. It does not say
  that the employer would accept it: that was never tried.
- The person's answers were stand-ins ("Yes", the last option), so "once the person answered" tests the page, not the answer.
- Half of the forms ask the person nothing or one thing. A made-up person starts with an empty answer bank; a real one is
  asked less with each form.
- Every form was compared with what the page would have sent. None of the wrong details from the resume reader was left on it.
  Lever adds one thing the person's list does not show: the browser's time zone, in a hidden field.

## Wrong answers

Every answer was read. The wanted number is 0. **Unseen forms still had some: 2 of 20.** Each is fixed with a test, but a third
set would most likely find new ones. That is the reason to read every answer before the first applications go out.

| Set | Form | Question | Nori said | Now |
|---|---|---|---|---|
| 1 | Bellese | "I agree not to use any forms of AI in the application" | Yes | always the person's, and Nori writes nothing on such a form |
| 1 | myLaurel | Highly proficient as a solo on-site provider (IV access, medication)? | Yes | asks |
| 1 | Loft Orbital | Can you easily commute to the office? (another city) | Yes | asks |
| 1 | Bloomwell | Pay expectation, hourly | a yearly salary | left empty, or asks |
| 1 | TeamBuilders | Do you plan to relocate, and when? | Yes | left empty, or asks |
| 1, rerun | Boston Red Sox | "I certify this is accurate", which also let them question former employers and freed them from liability | Yes | asks |
| 2 | Ion | Daily rate | a yearly salary | asks |
| 2 | Bellwether | Desired total compensation | the base salary | asks |

The Red Sox answer came in with a rule merged from the Greenhouse work, and was caught on the rerun.

Smaller faults, also fixed: the person's website typed into a link box that carried only the employer's name (3 forms), and a
start date not in the order the form asked for (1).

## Faults in the filling, fixed

| Fault | Seen on |
|---|---|
| Two questions with the same words crashed the run | Planned Parenthood of Greater New York |
| A plain menu of offices was typed into instead of chosen from, and could have landed on the wrong office | Reply |
| The person's answer to "can you do the essential functions?" was treated as a disability disclosure and never reached the form | NASA FCU |
| A statement was cut off where it quoted its own option, or after 300 characters, so the person could not read what they agreed to | Planned Parenthood of Michigan, Service Wire |
| A question with one box to tick was shown to the person as just "Yes" | CI&T |
| A required file was asked as a question that nobody could answer in Nori | Noodle |

## What still stops a form, most common first

Last run of each of the 70 forms: 31 needed nothing, 37 needed answers, 2 needed a file. A form can be in several rows.

| Blocker | Forms | Fix |
|---|---|---|
| Schedule, shifts, travel, commute, which office | 23 | Ask once in Settings: evenings and weekends, travel, how far you commute. The office itself stays a question |
| Experience and skills: "how many years of...", licences | 14 | Years per skill could be worked out from the resume and confirmed once. Licences: ask once |
| Worked here before, related to someone, referred by someone | 13 | "No" on its own only when the person has said their profile lists every employer (exists). Relatives stay a question |
| Personal and sensitive: drug test, conviction, clearance, vaccination, essential functions | 8 | Stays with the person, on purpose |
| "Why us?" and stories about your work | 7 | Nori drafts these only when the resume truly supports it. Otherwise the person's |
| Legal statements beyond what was agreed in Settings | 7 | Stays with the person, on purpose |
| A required file that is not the resume (Noodle, Brighton Jones) | 2 | Let the person upload a file to a question. Today they finish on the employer's site |
| Smaller ones: total pay, nationality, middle initial, today's date | 14 | One by one. "Total pay" and "date of application" are easy next ones |

## Time and cost

| | Median | 9 of 10 under | Worst |
|---|---|---|---|
| Prepare: job still open, questions, answers | 7.6 s | 12.6 s | 20.8 s |
| Browser: open, fill, read back (with the wait for the pace) | 11.7 s | 13.7 s | 21.9 s |
| - open the page | 1.5 s | 3.5 s | 7.2 s |
| - fill and read back | 4.9 s | 8.7 s | 13.3 s |

The 50 forms of set 1, last run. Preparing takes longer than on Greenhouse (2.4 s) because Lever publishes no list of
questions, so the form is opened twice. AI cost about $0.001 a form, at most $0.011. All Lever runs together: about $0.25.
Tailoring the resume is not in these numbers.

## Not verified

- A real submit, a real thank-you page and the employer's side. What Lever says when it refuses a form has not been seen.
- How often the check for humans appears after Submit. A dry run cannot see it: every Lever form runs hCaptcha at that moment.
  This is the biggest unknown for Lever.
- European postings (`jobs.eu.lever.co`): the addresses are handled and tested on copies, but no live one was found.
- Lever forms built into a company's own site: none came up, because the list came from Lever's own boards.
- The answers of a real person, a real resume, and speed on the production worker.
