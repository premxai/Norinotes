# Norinote Local Autofill (Chrome 116+)

Fills a job application in your own Chrome with the answers you reviewed in Nori. You press Submit.

## Install

From the repository root, run `npm ci` and `npm run build -w @norinote/extension`.
Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select
`apps/extension/dist`. Refresh your Norinote tab. Rebuild and reload after changes.
This is an unpacked build, not a Web Store listing. It expects the API and dashboard changes to be deployed.

## Lever, Ashby and Greenhouse: no popup

1. On norinote.xyz choose **Send from my Chrome**. Keep that tab open. The employer's page opens in a new tab and is filled.
2. Read the note in the corner, check every answer, and complete what is outlined in orange. A check for humans is yours.
3. Press the site's **Submit** yourself. When the employer's page confirms it, Nori marks the application as sent.
   Greenhouse may email a code first: the application's page in Nori shows it to copy when the form has your Nori address.
   If the page never says, Nori does not guess: check your email before sending again.

**Several at once:** on the Queue page, **Start** opens the next ready applications, at most five at a time, each filled in its
own tab. Check and submit each one; the next opens when one is sent. Keep the Nori tab open.

Greenhouse's form in a frame on a company's own site is filled too, when the frame is Greenhouse's own page for that job.

## Other sites: the popup

1. Choose **Send from my Chrome** in Nori. Sign in to the employer's site yourself if needed.
2. Open the Norinote toolbar icon and choose **Fill this page**. Repeat on every step. Only fill a site you trust:
   it can read what goes into its form, including the PDF.
3. Review it and press **Submit** yourself. Then reopen the icon and choose **I submitted — save my edits**.
   Do not confirm a rejection. The popup also works on the sites above, for example when site access is switched off.

## What it may do

- Site access: `jobs.lever.co`, `jobs.eu.lever.co`, `jobs.ashbyhq.com`, and `boards` and `job-boards` on
  `greenhouse.io` and `eu.greenhouse.io`, and there only in a tab opened from Nori, on that posting. On Greenhouse's embed pages a
  small script tells the extension the frame is there; it reads nothing. Anywhere else only the page you press the icon on (activeTab).
- It never presses Submit, never touches a check for humans, and hides nothing from the site.
- The dashboard script uses your signed-in session and never reads cookies. Answers and the PDF are not kept in extension
  storage. Your edits to the form, and news for Nori while its tab is closed, stay in Chrome's session memory.
- A login or one-time-code page is left alone. Other frames and unknown controls are yours to fill.

`npm test -- apps/extension apps/api/src/autofill.test.ts` tests it on made-up pages, including the built extension in a real
Chromium that can reach nothing outside the computer (`src/extension.e2e.test.ts`).
