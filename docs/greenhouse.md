# Greenhouse, start to end

What Nori does with one Greenhouse application, in plain words, and how to send the first real one safely. The code behind
it is in [applying.md](applying.md#greenhouse). The measured results are in
[eval/greenhouse-live-run1.md](eval/greenhouse-live-run1.md).

## Who presses Submit

You do, in your own Chrome (since 24 Dec 2026). Nori prepares everything, and **Send from my Chrome** opens the form and fills it
with the Norinote extension. You check it and press Submit. If Greenhouse emails a code, the application's page in Nori shows it to
copy. Nori marks it as sent when Greenhouse's confirmation page opens. Nothing goes out while your computer is off. Steps 5 and 6,
the endings and "The first real application" describe Nori sending it itself, which is switched off
([applying.md](applying.md#send-from-my-chrome)).

## The steps

1. **Start.** Either you press Apply, and that press is your approval, or autopilot is on and the job passes every rule.
   - Always checked: the job is still open, you have not applied to it already (same job, or same title at the same company
     in the last 30 days), and today's limit.
   - Autopilot also checks: you have not paused Nori, the company is not on your skip list, you have not applied there in
     60 days, the weekly pace, and how well the job fits. A job without a listed salary, or one posted again and again, is
     offered to you instead of sent.
   - Your own Apply does not check the 60-day rule: you chose the job.
2. **Your Nori email address.** Nori makes sure you have one before it prepares anything. Employers write to it, Nori
   forwards their mail to you, and that is how it can read an emailed code.
3. **The questions.** Greenhouse publishes each job's questions. Nori reads them, writes the resume for this job, and
   answers only from what you told it. Everything missing is asked at once, and your answer is kept for the next form.
   Voluntary boxes and marketing stay unticked. Legal, visa, pay and personal questions are never guessed.
4. **Your OK.** Until five of your applications have been sent (your own count too), autopilot asks you before each one.
   After that it lines them up for you to send.
5. **Filling.** Nori opens the form, on Greenhouse or on the company's own site, fills it, and reads every field back. If
   something is missing it stops and asks.
6. **Sending.** Nori presses Submit once. What happens next is one of the endings below.
7. **After.** The proof is kept with the application. Replies from the employer are forwarded to you. One that could not be
   forwarded says so in your Nori inbox.

## Every ending

| What you see | What it means | What you do |
|---|---|---|
| Sent | The employer's page said thank you, and Nori kept those words | Nothing |
| Waiting for a code | The employer emailed a code. Nori reads it from your Nori inbox and types it, usually within seconds. The page stays open about 8 minutes | Nothing. If Nori has not found it after 2 minutes, Telegram asks you to look |
| No code, or the wrong code | Nothing was sent | Press Try again: the employer mails a new code |
| One step left | The site shows a check for humans. Nori never solves these | Press **Send from my Chrome**. The Norinote extension fills the page there; you do the check and press Submit. If Greenhouse then emails a code, the application's page in Nori shows it |
| Questions for you | The form asks something only you know | Answer once; Nori goes on |
| The site did not accept the form | The page marked some fields as wrong, and Nori shows what it said | Check the employer's site, then tell Nori whether it went through |
| Not confirmed | Submit was pressed, and the page never answered | Same. Nori never sends it a second time by itself |
| The site refused to open its form | The page answered "no" to Nori this time. Nori does not try again by itself | Try again later, or apply there yourself |
| Apply yourself | The company asks robots to stay out, or uses a form Nori does not fill | Open the posting and apply there |
| Didn't go through | The page did not load, or was too busy, after more than one try. Nothing was sent | Press Try again later |
| No longer open | The company took the job down | Nothing |

## The first real application

Nothing in this work has ever sent one. The first one should be watched. Before it, the code of this branch must be live:
the version that is live today still has the wrong answers listed in the results.

1. **Pick the job.** Best: a test job on a Greenhouse account you control, so you also see what arrives. Otherwise one job
   you truly want, on a `job-boards.greenhouse.io` address, not on a company's own site.
2. **Check the mail first.** From another email account, write to your Nori address (Inbox page). It must show in the Nori
   inbox and reach your own email. If it does not, stop: replies and codes would be lost.
3. **Turn autopilot off**: on the Nori page the Schedule must say "Off" (write "Pause autopilot" in the chat there). Then
   this is the only application that can go out. Do not use Pause all for this: it would hold this application too.
4. **Rehearse.** Have the worker run with `ALLOW_REAL_SUBMIT` set to `"false"` ([deploy.md](deploy.md)). Press Apply. Nori
   does everything except Submit. This switch is for everyone who uses Nori, so keep the rehearsal short.
5. **Read every answer** under "Your answers" on the application, and open the resume. Correct a wrong one with Change. If
   the page says the form could not be read ahead of time, stop there: pick another job for the first one.
6. **Send.** Set the switch back to `"true"`, then press Send on the same application. Keep its page open.
7. **Watch.** "Sent" must come with the employer's own words and a screenshot. If a code is asked for, it should be typed
   within a minute. If a check for humans stops it, press **Send from my Chrome**.
8. **Afterwards.** Look for the employer's "thank you" email in the Nori inbox and in your own. On your own test job, compare
   what arrived with what Nori showed.

**To stop:** Cancel application works until Submit is pressed. Pause all holds everything that has not opened a form yet,
your own Apply included. Setting
`ALLOW_REAL_SUBMIT` to `"false"` on the worker stops every send for everyone. After Submit nothing can take an application
back: write to the employer.

If the result is "Not confirmed", do not apply again until you have looked at the employer's site or your mail.
