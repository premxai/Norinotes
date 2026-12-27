# Nori in the Chrome Web Store

What to paste into the [developer dashboard](https://chrome.google.com/webstore/devconsole). The package is `apps/extension/dist` as a zip, with
`manifest.json` at its top. Raise `version` in `apps/extension/manifest.json` for every upload. Once it is listed, set
`NEXT_PUBLIC_EXTENSION_URL` in Vercel to its address and publish the website again. That turns on everything that asks people to add it: the
last step of onboarding, the reminder on the Dashboard, the card in Settings, and "Add Nori" where an application needs it. To see these
before that, set it for `npm run dev` and open `/dashboard?demo=nochrome`.

The dashboard, the API and the extension belong together: release the first two before the extension is public.

## Store listing

**Name:** Nori

**Summary:** Apply to a job in one press. Nori makes your resume for it, fills in the form in your own Chrome and sends it.

**Category:** Tools. **Language:** English (United States). **Regions:** United States.

**Description:**

> Press Apply once, on Nori or on a job's own page. Nori makes a resume for that job from your own experience, answers the form's questions and
> fills it in, in a tab of your own Chrome.
>
> • Greenhouse, Lever and Ashby: Nori also presses Submit, once you have said that it may. Pause this or turn it off at any time.
> • Other job sites: Nori fills in the form, you check it and press Submit.
> • Something missing? Nori shows you which application needs you, waits in its tab, and goes on when you are done.
> • Stop: before it sends a form you filled in yourself, Nori counts down five seconds.
> • Checks that you are a person are yours. Nori never solves them.
>
> You need a Nori account (norinote.xyz), and a Nori tab open while it sends. What it reads: the forms of applications you started in Nori, and
> a job's page when you press Apply with Nori there. It doesn't read your other tabs or your browsing history.

**Pictures:** the icon is in the package. Screenshots are 1280 by 800, made with sample data (`npm run dev`, then `/jobs?demo=1`).

## Privacy

**Single purpose:** Fill in and send the job applications a person starts in Nori.

| Permission | Why |
|---|---|
| `activeTab` | Reads the job on the page the person is on, and fills in its form, only when they press Nori's button there. |
| `scripting` | Puts the script that fills in the form into the tab of an application the person started. |
| `storage` | Remembers which open tab belongs to which application, and that Submit was pressed, so nothing is sent twice. |
| `alarms` | Looks every 30 seconds whether an application the person started is ready to be filled in, and forgets a tab's notes when they expire. |
| Host access: Greenhouse, Lever and Ashby job pages | The application forms Nori fills in and sends live there, and they open from Nori, without a press on the button in each tab. |
| Content script on norinote.xyz | Takes the answers and the resume from the person's own signed-in Nori page. |

**Remote code:** none. Everything it runs is in the package.

**Data it handles:** personally identifiable information (name, contact details, resume), authentication information: none, website content (the job's text and the
form's questions), user activity: that Submit was pressed. It is used only to fill in and send the person's applications, and is not sold, not used for
advertising or credit, and not read by people.

**Privacy policy:** https://norinote.xyz/privacy

**For the reviewer:** they need an account to try it. Make one for them in Nori and put it in the dashboard's test instructions, never in this file.
