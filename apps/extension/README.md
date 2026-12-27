# Nori for Chrome (116+)

Apply once, in Nori or on any job page. Nori makes the resume, fills in the form in your own Chrome and sends it. The rules are in
[docs/one-click.md](../../docs/one-click.md).

## Install

From the repository root, run `npm ci` and `npm run build -w @norinote/extension`.
Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select
`apps/extension/dist`. Refresh your Norinote tab. Rebuild and reload after changes.
This is the unpacked build. For the Chrome Web Store: [docs/chrome-web-store.md](../../docs/chrome-web-store.md). It expects the API and dashboard changes to be deployed.

## Automatic sending (Lever, Ashby and Greenhouse)

You agree to it once. Pause it or turn it off in Nori whenever you like.

1. Press **Apply** and stay where you are. Keep a Nori tab open: without it nothing opens and nothing is sent.
2. Nori opens the company's form in a tab behind it, at most five at a time, and fills it in. When something is missing, open that tab and
   fill it in: Nori counts down five seconds, with a **Stop** button, and sends it.
3. When everything required is filled in, Nori presses the site's **Submit** once. A code the company emails is taken from your Nori inbox.
4. When the company's page confirms it, the application is marked as sent and its tab closes. When the page does not say, Nori tells you
   so and never presses again by itself.

**What stays yours:** a check for humans (Nori stops and shows you the tab), a sign-in, a file Nori does not have, private questions. Nori
never sends while you are typing. Cancel works until Submit is pressed. If a site takes Nori for a bot, Nori
stops sending to that job system until you resume it.

## Lever, Ashby and Greenhouse: no popup

1. On norinote.xyz choose **Send from my Chrome**. Keep that tab open. The employer's page opens in a new tab and is filled.
2. Read the note in the corner, check every answer, and complete what is outlined in orange. A check for humans is yours.
3. Press the site's **Submit** yourself. When the employer's page confirms it, Nori marks the application as sent.
   Greenhouse may email a code first: the application's page in Nori shows it to copy when the form has your Nori address.
   If the page never says, Nori does not guess: check your email before sending again.

**Several at once:** on the Queue page, **Start** opens the next ready applications, at most five at a time, each filled in its
own tab. Check and submit each one; the next opens when one is sent. Keep the Nori tab open.

Greenhouse's form in a frame on a company's own site is filled too, when the frame is Greenhouse's own page for that job.

## Any job page: the icon

Open a job anywhere and press the Nori icon, then **Apply with Nori**. A Lever, Ashby or Greenhouse job, also one built into a company's
own page, goes out by itself as above. On other sites:

1. Wait about half a minute for the resume and the answers. Sign in to the employer's site yourself if needed.
2. Open the form, press the icon and choose **Fill this page**. Repeat on every step. Only fill a site you trust:
   it can read what goes into its form, including the PDF.
3. Review it and press **Submit** yourself. Then reopen the icon and choose **I sent it**.
   Do not confirm a rejection. The popup also works on the sites above, for example when site access is switched off.

## What it may do

- Site access: `jobs.lever.co`, `jobs.eu.lever.co`, `jobs.ashbyhq.com`, and `boards` and `job-boards` on
  `greenhouse.io` and `eu.greenhouse.io`, and there only in a tab opened from Nori, on that posting. On Greenhouse's embed pages a
  small script tells the extension the frame is there; it reads nothing. Anywhere else only the page you press the icon on (activeTab).
- It presses Submit only for an application you put in line while automatic sending is on, and only after Nori's server said yes to that
  one press. It never touches a check for humans, does not imitate a person, and hides nothing from the site.
- On a page where you press the icon it reads the job: the heading, the text, and links to application forms. That goes to Nori when you press
  **Apply with Nori**, never before, and never what you typed. LinkedIn, Indeed and Glassdoor are not read.
- The dashboard script uses your signed-in session and never reads cookies. Answers and the PDF are not kept in extension
  storage. Your edits to the form, and news for Nori while its tab is closed, stay in Chrome's session memory. That you pressed Submit is
  kept on the computer (the application's id and the time, no answers) until Nori has it, so nothing is sent twice.
- A login or one-time-code page is left alone. Other frames and unknown controls are yours to fill.

`npm test -- apps/extension apps/api/src/autofill.test.ts` tests it on made-up pages, including the built extension in a real
Chromium that can reach nothing outside the computer (`src/extension.e2e.test.ts`; automatic sending with the real API: `apps/api/src/sending.e2e.test.ts`).
