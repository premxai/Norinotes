# Now — product plan

> **Stop using AI to make your pictures better. Start using it to get better at taking them.**

## 1. The position

Every camera app ships AI that *replaces* the photographer: sky replacement, generative fill, automatic bokeh, "magic" eraser. The result is a feed that looks the same everywhere, made by people who never learned to see.

Now is the other side of that. It doesn't take the picture, doesn't edit the picture, and doesn't want to. It stands behind you, says one thing, shows you where the thing should be, and then shuts up. The claim is uncomfortable and testable: **your photographs get better because you got better, not because the software did.**

Three sentences that carry the whole product:

- It says one thing at a time.
- It shows you the distance to right.
- It forgets what you've learned, on purpose.

## 2. Who it's for

| Segment | What they want | Why they'll pay |
|---|---|---|
| **The phone-photographer** (largest) | Photos of their life that don't embarrass them | $4–8/month, or a one-time course |
| **The aspiring creator** | A feed that looks like them, not like a template | $10–15/month, brand-style coaching |
| **The learner** | To actually get good, not to collect tips | $79 six-week course |
| **The professional-adjacent** (agents, restaurants, salons) | Consistent, clean photos without a photographer | $30–50/month per seat |

The first and third are the launch market. The fourth is the revenue that makes the company real.

## 3. The wedge and the moat

**The wedge:** every other camera app is in the business of making *the output* better. Now is in the business of making *the person* better. That's a different product, a different metric, and a different story at a party.

**The moat — the progress record.** The app keeps a private, honest ledger of your photographs:

- every shot, scored blind by the same judge (never told which had coaching),
- every tip retired,
- every session where you needed fewer cues than the last one,
- one "clean" photo per week taken with the coach switched off, scored against your own history.

That record is the thing that can't be copied by a phone maker, because a phone maker's incentive is to make you feel your phone is good, not to make you better than it. It is also the thing users screenshot and post: **"my unaided shots, thirty days apart."** The product is a school with a scoreboard.

**The signature line for marketing:** the demo is not a beautiful photo. The demo is the graph of your own scores going up while the number of words the app said went down.

## 4. Features

### MVP — ship in 4 weeks (web app, installable)

Already built and working: live coaching, the level guide with degrees, the plain-language cue card, the target ring and distance, scene detection, modes, silence, tip retirement, "now", no-key fallback.

To add for launch:

1. **The ledger.** Every session stored: shots, cues given, cues retired, blind scores. A `Progress` screen: your first ten shots against your last ten, and the cue count per minute falling. This is the product; without it we're a camera trick.
2. **Sessions with an intention.** "Ten minutes, light." / "Ten minutes, where to put the subject." / "Ten minutes, waiting for the moment." Each session loads a small curriculum and ends with one thing to practise tomorrow.
3. **The clean shot.** One photo a week with the coach off. Scored blind against your own last four weeks. No score if the network is off — honest unavailability beats a fake number.
4. **Share card.** One image: your before, your after, the cue count down. Generated locally, no account needed.
5. **Onboarding in 20 seconds.** One line, camera on, first cue within three seconds, no sign-up until you want the ledger.
6. **Accounts (only when needed).** Anonymous by default with a device token; email sign-in to sync the ledger across devices.
7. **Domain + landing page.** `now.camera` or similar. The tagline above the fold, one video, one button.
8. **Analytics that matter:** time to first cue, cues per minute, retired tips per session, sessions per user per week, week-2 retention.

### v1.1 — weeks 4–8

- **Lessons, seven of them**, each a 6-minute session with a before/after example. Sold separately or bundled in the subscription.
- **The retirement curve**, per person and per skill: "you needed this tip 14 times last month, twice this month."
- **Night and low light**: torch, steady-hold detection, a long-exposure mode done honestly (stacking frames, not generating them).
- **Brand style opt-in** for creators: upload 20 photos you love, the coach learns *your* preferences and critiques against them, not against a universal rule.
- **Offline lessons** via the service worker; the vision model is the only thing that needs the network.

### v2 — weeks 8–20 (native iOS, then Android)

The web app is the fastest way to launch and the wrong place to stay. The platform owns the sensor.

| | Web (now) | Native (iOS/Android) |
|---|---|---|
| Ship today, no review | yes | no |
| All lenses, RAW, true exposure | no | yes |
| Manual focus, real ISO | no | yes |
| On-device subject tracking at 30fps | no (1s cloud round trip) | yes |
| Instant "now" | local reflex only | full sensor + on-device model |
| Widgets, Live Activity | no | yes |
| Camera-quality parity with the phone app | no | yes |

Native buys three things that matter: **the ring tracks the subject in real time instead of every 1.2 s**, **"now" fires from a real sensor pipeline**, and **the photograph is the quality the phone can actually make**. Nothing else changes — the coach is the same coach.

### Not building (yet)

Filters, editing, social feed, generative anything, cloud storage of photos, a "pro" settings sheet, Android-specific tuning. Every one of these dilutes the one claim that makes the product interesting.

## 5. Business model

- **Free:** camera, coaching, one lesson, the current week's clean shot.
- **Plus — $6/month or $48/year:** the ledger, all lessons, the share card, unlimited clean shots.
- **Creator — $14/month:** brand-style coaching, a feed-preview of your last 12 photos scored as a set, batch export.
- **The six-week course — $79 one-time:** daily sessions, a human-reviewed critique on weeks 2 and 4, a completion certificate with your unaided before/after.
- **Team — $39/seat/month:** real-estate offices, restaurant groups, salons. Same coach, a brand preset, and a compliance-friendly promise: nothing is generated.

The free tier has to be genuinely useful forever, because the promise is "you won't need us". Charging for the coach would contradict the manifesto; charging for the *record of your progress* doesn't.

## 6. Launch — first 30 days

1. **Landing page + 60-second video** the week the ledger ships. Tagline, one GIF of the guide counting to zero, one email field.
2. **The 7-day unaided challenge.** One photo a day, no edits, judged blind against day 1. Public scoreboard, joinable without an account. This is the growth loop: the challenge is the marketing.
3. **Where to post:** photography communities are allergic to generative AI, so lead with the anti-editing stance and nothing else — "an AI that refuses to touch your photo". That framing gets a hearing in places a filter app gets banned.
4. **Product Hunt** once, with the progress-record screenshot, not the camera screenshot.
5. **Ten real users on calls** in week one; the ledger's numbers are the only thing to talk about.

## 7. How we lose

- **Google ships this.** Pixel Camera Coach already gives tips on framing and light, for free, on the phone. The answer is not more tips; it is the record and the retirement. If we ship only "tips", we lose to a feature.
- **The web app isn't good enough as a camera.** Real risk: photos look worse than the phone's own app because the browser can't use the full pipeline. Mitigation: native within 90 days, and until then position as a *coach* rather than a camera.
- **Latency ruins the moment.** 1 s of cloud latency makes "now" late. Mitigation: on-device reflex now, on-device model next.
- **The promise is unverifiable.** "You got better" needs a believable score. Mitigation: blind scoring against the user's own history, never against a leaderboard, and publish how the judge works.
- **It's a feature, not a company.** Only if the ledger is weak. The ledger is the company.

## 8. The next seven days

| Day | Build |
|---|---|
| 1 | The ledger: storage, blind scoring of saved shots, the Progress screen |
| 2 | Sessions and the seven lessons' skeleton; cue-count-per-minute metric |
| 3 | Share card; clean-shot flow; anonymous device token |
| 4 | Landing page, domain, the one video; analytics events |
| 5 | Onboarding under 20 seconds; iOS project scaffolding (AVFoundation, one screen) |
| 6 | Ten users, recorded; fix the top three complaints |
| 7 | The 7-day challenge page; launch posts drafted |

## 9. What only Prem can decide

- The name. *Now* is memorable and impossible to Google. `now.camera` helps; *Unaided* is more ownable and less lovely. Decide in a week.
- Free-forever camera vs 7-day trial. The manifesto says free coach; the bank says trial.
- iOS first or both. iOS first for the photography audience; Android is where the volume is.
- Whether to raise, or to run the course as a business on its own.
