# Ashby, start to end

What Nori does with one Ashby application, in plain words. The code behind it is in [applying.md](applying.md#ashby). The
measured results are in [eval/ashby-live-run2.md](eval/ashby-live-run2.md). Nothing in this work has ever sent a real one.

## The steps

The start checks, the Nori email address, your OK and what happens afterwards are the same for every job system:
[greenhouse.md](greenhouse.md#the-steps). What is special to Ashby:

| Step | What Nori does | What can stop it | Who fixes it |
|---|---|---|---|
| 1. Start | Asks Ashby's public job list whether the job is still open | The job is gone, or a rule says no | Nobody: Nori says why |
| 2. Questions | Ashby publishes no list of questions, so Nori opens the form and reads it, with the small text under each question | The page does not load | Nori tries again |
| 3. Answers | Answers only from what you told it, and asks everything else at once, once | Something only you know | You, once; Nori keeps the answer |
| 4. Your OK | The first five automatic applications wait for you | Your OK | You |
| 5. Filling | Puts in one answer at a time and waits until Ashby has stored it. **Ashby keeps every answer as it is typed, before anyone presses Submit** | Ashby did not store an answer: nothing is sent and Nori starts again with a fresh page | Nori |
| 6. Location | Types your city and picks your place from Ashby's list. Typed text alone does not count | Your place is not on the list. Optional: left empty. Required: Nori shows you Ashby's list | You pick one |
| 7. New questions | An answer can bring up another question. Nori asks it, or answers it, and goes on | Something only you know | You |
| 8. Read-back | Compares what Ashby has stored with what Nori shows you. Only what is stored is claimed | A required answer is missing | You |
| 9. Send | Notes the click first, then presses Submit once | See the endings | |
| 10. Proof | Ashby's own green box: "Your application was successfully submitted", or the company's own words in that same box | | |

Nori never uses Ashby's "Autofill from resume" button: it would let Ashby write its own guesses into your application.

## Every ending

| What you see | What it means | What you do |
|---|---|---|
| Sent | Ashby's receipt box came up, and Nori kept its words | Nothing |
| One step left | A check for humans stands in front of the form. Nori never solves these. Nothing was sent | Press Finish and do the check in the live view. Nori fills the rest and sends it |
| The site rejected this submission | Ashby answered no, and Nori shows its words: "flagged as possible spam", or the company's limit ("two jobs every 90 days") | Apply in your own browser if you still can, then tell Nori |
| The site did not accept the form | Ashby named the fields it did not like, or said that something went wrong | Check the employer's site, then tell Nori whether it went through |
| Questions for you | The form asks something only you know | Answer once; Nori goes on |
| Not confirmed | Submit was pressed, and no answer came, or the connection broke | Check the employer's site or your mail. Nori never sends it a second time by itself |
| Didn't go through | The page or the browser broke before Submit. Nothing was sent | Nori tries again; after that, press Try again |
| No longer open | The company took the job down | Nothing |

Ashby's page code has no step that asks for an emailed code. If one ever appears, Nori reads it as it does for Greenhouse.

## The check after Submit

When Submit is pressed, Google's check (reCAPTCHA) looks at the visit, and Ashby also reads technical details of the browser.
**It can show a picture puzzle**: a real application did, 2 seconds after Submit (24 Dec 2026). An earlier version of this page
said that Ashby never shows one. That came from reading its page code, and it was wrong. It can also say no without a puzzle:
"flagged as possible spam". The puzzle is always yours. Nori never solves it, and does nothing to look like a person.

Passing the check in Nori's browser may not be enough. On Lever a person did that, and Lever still refused ("There was an
error verifying your application"). How often Ashby shows the puzzle or says no is not known.

## Who presses Submit

Decided on 24 Dec 2026: you do, in your own Chrome. Nori prepares the answers and its extension fills the form. The steps from
5 on, and the endings above, describe Nori filling and sending in its own browser, which this replaces. What stays true either
way: how the questions are read, which answers are yours, that Ashby stores answers as they are typed, and its receipt box.

## What Nori leaves to you on purpose

- **A second file**, such as a portfolio. Nori only holds your resume and never puts it in another box. When the file is
  required, Nori says so and you finish on the employer's site.
- **Promises not to use AI**, signatures, and statements that go further than what you agreed to in Settings, such as a
  background check that also covers references or your social media.
- **Text message and WhatsApp consent**, left empty.
- **Where you will live**, when you told Nori you would move for a job.
- **The right to work, when one job is in two countries** ("London, NYC").
- **Checks for humans**, always.

The first real application follows the same steps as for Greenhouse:
[greenhouse.md](greenhouse.md#the-first-real-application). One thing differs: a rehearsal, or a try that stops halfway,
leaves an unfinished form with your details at Ashby, because Ashby stores answers as they are typed. Whether employers can
see unfinished forms is not known.
