# One-click apply (the rules)

Decided 26 Dec 2026. Where this page and another one disagree, this page is right. How the sending line works inside is in
[applying.md](applying.md), "Automatic sending".

**The promise:** the person presses Apply once. Nori makes the resume, writes the answers, fills in the form in a background tab
of their own Chrome, sends it and closes the tab. They read everything afterwards, on the application's page.

## What the person does

1. **Presses Apply**, in Nori or with the extension on any job page. That is the only approval. The first time, one sentence says
   that Nori sends for them, and they agree once.
   "No, I press Submit" is an answer too: Nori does not ask again, and Settings, Nori turns it on later.
2. **Only when something is missing:** the application says "Needs your attention". A click brings the form's own tab to the front.
   They fill in what is missing there. Nori waits until nothing is missing and they have stopped typing, says "Sending in 5 seconds" with a Stop button,
   sends it, closes the tab and brings Nori back.
3. **A check for humans** is theirs. Nori goes on by itself once it is passed.

Nobody approves a resume, reads answers before they go out, starts the extension or presses Submit.

On Nori's pages an application in line shows where it is and nothing else to press, except "Open the form" when it waits for the person
(`stageNow`, apps/landing/lib/stage.ts). One that is ready but not in line has "Send". Without the extension the Dashboard says so.

## Numbers

5 forms filled at once, 1 per company, and up to 10 more tabs that wait for the person: those do not use up the 5. The daily limit
stays the person's own (25 unless they set one, up to 100).

## What never changes

- **Never twice.** One record of a press and one gate (packages/apply/src/press.ts). No clear answer from the site: Nori asks the
  person and does not press again by itself.
- **True.** Every fact in a resume or an answer comes from the person. Better wording is Nori's work, new facts are not.
- **The person's own address, always.** Nori may write that they are open to moving to the job's city, only when they said so.
- **Stop holds.** Nori's server keeps it: no reload, closed Chrome or second computer undoes it. Only "Send it now" on the form, or Send in Nori, does.
- **Never without the resume.** A form with a box for it and nothing in it waits for the person, also where the site would take it empty.
- **An employer that wants no AI gets none.** Then the form gets facts and the person's own words only; the rest waits for them.
- **Checks for humans** are passed by the person. Nothing imitates a person or hides from a site.
- `ALLOW_REAL_SUBMIT` must be `true` on the API, else the form is filled and stays.

## Who answers what

| Question | Answer |
|---|---|
| Name, contact, links, address | The profile |
| Pay expected | The job's own pay, see below |
| Career, motivation, "tell us about", experience, projects, a cover note | Nori writes it, from the person's career points and the posting |
| Years with something, "have you used X" | Worked out from the career points. Nothing about it there: the person, once, then kept |
| Start date, notice, relocation, office days | What they said once at setup or in Settings |
| Work permission, visa, sponsorship, age, criminal history, agreements | Only the person's own answer, asked once and kept. Never a model |
| Current or past pay | Only the person's own answer |
| Self-identification | "Prefer not to say" when the form insists, else left empty |
| Signatures, puzzles, questions aimed at AI tools | The person |

An answer that a check throws out is written once more with the reason. Only when that fails too is it the person's.

A required question Nori first sees on the page itself (a site nobody could read beforehand, a question that only comes up there) is answered
the same way, once, and kept on the application (packages/apply/src/page-answers.ts). Someone who chose to read what Nori writes first gets no
text there: those questions wait for them.

**Pay.** One figure in the posting: that figure. A range: two thirds of the way up, rounded to a thousand (or to the dollar for hourly
pay). No pay in the posting: the person's own figure if they saved one; else "Negotiable" where text is taken; else, where a number is
required, the middle pay of similar open jobs in the same country; else the person. A choice of ranges: the one that holds the figure.
Always in the period and currency the question asks for; a question in another currency than the posting's goes to the person.

## The resume

- Uses the posting's exact words wherever the person's own experience supports them, and says nothing it does not support.
- The file is `First_Last_Resume.pdf`, everywhere: on the form, as a download, and as the PDF's own title ("First Last Resume").
- The application's page shows the PDF that is sent, with every changed line highlighted. A click on a highlight shows before, now and why.

## Any job page

The extension's button works on any page with a job on it, also when no Nori tab is open (it opens one in the background).

- Greenhouse, Lever or Ashby, on their own pages or built into a company's page: the job goes to Nori, and from there it is the same
  as Apply in Nori.
- Another site: Nori takes the job, makes the resume and the answers, and fills in the form in the tab the person has open. They check
  it and press Submit there. Nori reads the job from the site itself when it may; else from what the person's own Chrome shows.
- A page with several jobs, or whose link leads to a job with another name or level (unless the page's own address holds the job's number): nothing happens, and the person is told to open the job itself.
- LinkedIn, Indeed and Glassdoor are never read. The extension asks the person to open the job on the company's own site.
- A job taken from what the person's Chrome shows belongs to that person alone: nobody else ever sees it. The page's text goes to Nori only
  when they press Apply, and never what is typed into a form.
