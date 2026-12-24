# Lever, start to end

What Nori does with one Lever application, in plain words. The code behind it is in [applying.md](applying.md#lever). The
measured results are in [eval/lever-live-run1.md](eval/lever-live-run1.md). Nothing in this work has ever sent a real one.

## Who presses Submit

You do, in your own Chrome. Lever refused applications sent from Nori's browser, even after the person passed its check for
humans there. Nori prepares everything, and **Send from my Chrome** opens Lever's page and fills it with the Norinote
extension. You check it, do Lever's check if it asks, and press Submit. Nori marks it as sent when Lever's thank-you page
opens. The steps below from 8 on, and the endings, describe Nori sending it itself, which is switched off for Lever.

## The steps

The start checks, the Nori email address, your OK and what happens afterwards are the same for every job system:
[greenhouse.md](greenhouse.md#the-steps). What is special to Lever:

| Step | What Nori does | What can stop it | Who fixes it |
|---|---|---|---|
| 1. Start | Asks Lever's public board whether the job is still open (the European board for `jobs.eu.lever.co`) | The job is gone, or a rule says no | Nobody: Nori says why |
| 2. Questions | Lever publishes no list of questions, so Nori opens the form and reads it, sending nothing | The page does not load | Nori tries again |
| 3. Answers | Answers only from what you told it, and asks everything else at once, once | Something only you know | You, once; Nori keeps the answer |
| 4. Your OK | The first five automatic applications wait for you | Your OK | You |
| 5. Resume | Attaches it first. Lever reads it and types its own guesses into empty boxes. Nori overwrites them, and empties the ones it has no answer for | Lever cannot read the file: it is still attached and sent. Too large: Nori stops | Nori |
| 6. Location | Types your city and picks your place from Lever's list. Typed text alone does not count: Lever throws it away | Your place is not on the list. Optional: left empty. Required: Nori shows you Lever's list | You pick one |
| 7. Read-back | Reads every field again, and asks the page's own checks whether anything is still wrong. Lever shows such mistakes only in a small bubble, so they must be found before Submit | An answer in a form Lever does not take | You |
| 8. Send | Notes the click first, then presses Submit once | See the endings | |
| 9. Proof | Lever opens its own page ending in `/thanks` ("Application submitted!") | | |

## Every ending

| What you see | What it means | What you do |
|---|---|---|
| Sent | Lever opened its thank-you page | Nothing |
| One step left | Lever's hidden check for humans (hCaptcha) wants you. Nori never solves these. Nothing was sent | Press Finish and do the check in the live view. Lever then sends the form itself. If you close the check, nothing is sent and the step waits for you |
| Questions for you | The form asks something only you know | Answer once; Nori goes on |
| The site did not accept the form | Lever gave the form back, and Nori shows what it said | Check the employer's site, then tell Nori whether it went through |
| Not confirmed | Submit was pressed, and no answer came within 25 seconds, or the connection broke | Same. Nori never sends it a second time by itself |
| Didn't go through | The page or the browser broke before Submit. Nothing was sent | Nori tries again; after that, press Try again |
| No longer open | The company took the job down | Nothing |

Lever shows no step that asks for an emailed code on its public form. If one ever does, Nori reads it as it does for Greenhouse.

## What Nori leaves to you on purpose

- **The disability form.** Answering it opens a box for your signature and the date. A signature is yours, so Nori leaves
  this voluntary question blank. Where an employer requires it, Nori asks you for the signature and the date.
- **A second file**, such as a portfolio or a transcript. Nori only holds your resume and never puts it in another box. When
  the file is required, Nori says so and you finish on the employer's site.
- **"I agree not to use AI in this application."** Nori is AI, so it never agrees to this for you, and it writes no answers
  on such a form. You decide.
- **Other "I understand" and "I authorize" statements** that go further than what you agreed to in Settings.
- **Checks for humans**, always.

The first real application follows the same steps as for Greenhouse:
[greenhouse.md](greenhouse.md#the-first-real-application).
