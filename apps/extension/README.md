# Norinote Local Autofill (Chrome 116+)

From the repository root, run `npm ci` and `npm run build -w @norinote/extension`.
Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select
`apps/extension/dist`. Pin Norinote and refresh your dashboard. Rebuild and reload after changes.
This is an unpacked build, not a Web Store listing. It expects the API and dashboard changes to be deployed.

1. While signed in on norinote.xyz, choose **Fill in Chrome Extension** on Queue or Applications.
   Leave that dashboard tab open. The employer page opens in a separate tab.
2. Check the employer, job and URL. Sign in yourself if needed. Open the Norinote toolbar icon
   and choose **Fill this page**. Repeat after moving to another step. Only fill a site you trust:
   it can read what goes into its form, including the PDF.
3. Review the values and attachment, fill highlighted gaps and handle any custom widgets or challenges yourself.
   If no PDF was prepared, tailor one in Applications first or upload it manually.
   Only you click **Submit**. The extension does not bypass checks or guarantee acceptance.
4. Once the site confirms, reopen the toolbar icon on that tab. Optionally enter the confirmation
   wording (no codes). Choose **I submitted — save my edits**. Do not confirm a rejection.
   If redirected off-site, return to the original employer origin first.

The dashboard content script uses the existing session; it never reads cookies. The employer script is
injected only on demand with activeTab, in the top frame on the expected HTTPS origin. No broad host access.
Prepared answers and PDF bytes are not saved in extension storage. Eligible edits to discovered fields
are held in Chrome session memory until confirmation, closing the employer tab or one hour.
A login/one-time-code page is left alone. Cross-origin frames and unknown controls require manual entry.

Tests use local synthetic forms and an in-memory API: `npm test -- apps/extension apps/api/src/autofill.test.ts`.
