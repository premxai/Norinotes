# State machines

Every status in Norinote, where it lives, what moves it, and what recovers it when a process dies. Audited 16–17 Nov 2026.
Change a machine here first, then in code.

## Applications (`applications.status`)

`queued → preparing → prepared → applying → (awaiting_code →) submitted`, with `needs_user`, `ready_to_finish` and `failed` as exits.

- **One table of allowed moves:** `TRANSITIONS` in `packages/apply/src/state.ts`, below. Every write goes through
  `transitionApplication` (`packages/apply/src/store.ts`), guarded on the status it read; nothing sets a status directly.

| From | May move to |
|---|---|
| `queued` | `preparing`, `needs_user`, `failed` |
| `preparing` | `prepared`, `needs_user`, `failed` |
| `prepared` | `applying`, `needs_user`, `failed` |
| `applying` | `awaiting_code`, `submitted`, `needs_user`, `ready_to_finish`, `failed`, `prepared` |
| `awaiting_code` | `applying`, `submitted`, `needs_user`, `failed` |
| `needs_user` | `preparing`, `applying`, `failed`, `submitted` |
| `ready_to_finish` | `applying`, `needs_user`, `failed`, `submitted` (user only) |
| `submitted` | — (final) |
| `failed` | `queued`, `needs_user`, `submitted` |

- **What each move needs** (`checkTransition`): `preparing → prepared` needs a resume; `applying` needs
  `approvedAt` (the person's click, a batch's turn, or autopilot); `ready_to_finish → applying` only for the person
  (`by: "user"`, Finish or Retry); `failed → queued` only for the person (Retry), which clears the old approval;
  `needs_user → applying` and `needs_user → preparing` need every required question answered; `applying → prepared` only
  for a dry run (it resets the attempts); `queued`, `prepared` and `failed → needs_user` only when the person pressed Submit in a form
  that was still open (`personPressed`); no move into `applying`, `preparing` or `failed` while the outcome of a press is unknown, a run on
  the page excepted; no move into `applying` or `queued` while `submitMayHaveHappened` (a press is on record, Nori's or the person's,
  and the person has not said that it was not sent; the run that waits for a code goes on), and none once the worker's 3 attempts are used up (the person's own answers and
  Retry start a fresh set).

- **Managed fallback:** SmartRecruiters, iCIMS, BambooHR, JazzHR and unsupported HTTPS forms require
  `STAGEHAND_FALLBACK=true`, `OPENAI_API_KEY` and a managed browser. During `applying`, follow at most six pages.
  Unanswered required fields go to `needs_user` with pending questions; user responses follow the existing
  answer-bank path. Completed dry runs return to `prepared`. Only a real run with `ALLOW_REAL_SUBMIT=true`,
  no pending questions and a successful `recordSubmitClick` can click Submit. No new transitions or batch defaults.

- **Tenant accounts (Workday and managed fallback):** Only real runs with explicit profile consent, an owned `@in.norinote.xyz` address,
  the inbox waiter and a worker `VAULT_MASTER_KEY` (32 random bytes encoded as base64) use the vault.
  Reserve a unique encrypted credential as `pending` before Create Account; sign in on later runs.
  Credentials remain unique per user and tenant host; a different ATS cannot reuse that row. Shared
  Workday hosts also require the same tenant in the path. The account wall only opens inbox links
  on the posting's exact HTTPS origin in the same context, without following redirects.
  Only an explicit expiry form after sign-in with a verified credential can rotate the password;
  update the vault after confirmation, never initiate unsolicited recovery.
  A confirmed activation link or successful wizard entry marks it `verified`. Code/link waits (up to 180 seconds)
  stay in `applying`: account creation is not application submission. Failed verification, missing consent
  or unusable credentials leave the account step to the person. Dry runs and live Finish never use the vault.
  Workday, iCIMS, SmartRecruiters, BambooHR, JazzHR, Oracle, careers-site and opt-in Stagehand can use isolated CDP sessions:
  `CLOUD_BROWSER_PROVIDER=browser-use` (default) with `BROWSER_USE_API_KEY`, or `browserbase` with
  `BROWSERBASE_API_KEY` (optional `BROWSERBASE_PROJECT_ID`). No selected key means local pool and no Stagehand.
  No provider recording, automatic CAPTCHA solving or retry on another network. Fonts and media are filtered.
  Images load only on manual Finish, since challenges can appear before detection or during sign-in.
  Each run requests release even on connection failure.
  Workday stays out of scheduled batches pending review of the 80–85% readiness target.
  For a dry run, supply 15–20 distinct tenants to
  `npx tsx scripts/eval/workday-live.mts --targets targets.json --limit 20` with the provider and key above.
  Check the reported tier: without a key it runs locally. Each tenant uses one routed session for prepare
  and fill. Bot checks (captcha/blocked) and wizard entry (an actual wizard step, not a sign-in wall)
  are fractions of all attempted tenants. `proxyMB` and mean `proxyMBPerRun` estimate completed HTTP
  request/response bytes in decimal MB, not billed proxy usage. Missing samples are null and excluded
  from the mean. No account access or submission.
- **Chrome handoff:** opening or filling in Chrome does not change state. Only a person's explicit confirmation,
  or the employer's own confirmation after the person's click in their Chrome, moves `ready_to_finish`, `needs_user` or
  `failed` directly to `submitted`. With server sending off (`SERVER_SENDS` empty) every application goes `applying → ready_to_finish` at the approval itself
  (docs/applying.md, "Send from my Chrome"). The extension refuses an unresolved
  submit click. The transition stores the confirmation text and site path, clears pending questions, and stamps
  `submittedAt` and `replyAddresses`. Replaying confirmation does not learn answers twice.
- **One step left (`ready_to_finish`):** `applying → ready_to_finish` when the form is filled (every question answered) and
  a visible captcha or a sign-in page is all that is left (a bot-check page shown instead of the form, such as Cloudflare's
  "Performing security verification", counts as a captcha; a job system's own account step, such as Workday's Create
  Account/Sign In page, is kind `account`), or when the submit click met a captcha challenge (receipt `captchaHeld`: the
  challenge held the form, so most likely it was not sent; Retry still asks the person first). A careers-site application's sign-in page parks the same way: the
  company's own site asks for an account before its form, so the application is one step left with kind `account`. `ready_to_finish → applying` only for the person
  (`by: "user"`, approved), with a fresh set of attempts: Retry (or the unused Finish session below). `ready_to_finish → failed` on
  Cancel. The worker never moves it on its own; Telegram groups these into "N applications ready to send". A site that
  refuses the browser outright (Access Denied, 403) is `needs_user` with kind `blocked`, not `failed` and not one step left.
  An explicit Ashby rejection after submit also parks as `blocked`, even after a human CAPTCHA handoff.
  Keep the click recorded; never automatically retry or treat this as a held challenge.
- **Automatic sending** (docs/applying.md): an application in the sending line stays `ready_to_finish` while its form is open in the person's Chrome.
  `needs_user → applying → ready_to_finish` in line although answers are missing (`receipt.leftForPage`): the person fills them in on the form. `ready_to_finish → needs_user` when the site refuses
  (`blocked`), or gives no clear answer to Submit. The press is recorded (`submitClicked`, `sentByNori`) before it happens; only the employer's
  confirmation or the person moves it on after that.
- **Finish session, not used by the app since 24 Dec 2026** (`apply.finish`, `finishApplications`): up to 5 applications in order. Consecutive local runs share
  one fresh context; managed runs get one session each. Each moves `ready_to_finish → applying` when its turn comes, never earlier. While the person is at the wall the
  receipt holds `handoff`; afterwards the usual `applying` exits apply. A wall the person did not get past, or a run that
  broke, goes back to `ready_to_finish` (never a background retry: nobody would be there to take the step). The handoff
  wait (10 minutes) stays well inside `staleRuns`' 25 minutes. Browser Use and Browserbase cap each session at four minutes.
  Both are explicitly stopped in finally, including on park. Finish opens a fresh session.

- **Hidden state that changes behaviour:**
  - `attempts`: at most 3 browser tries. A browser retry counts; the person's own answer or Retry starts again at 1.
  - Before automatic preparation or approval, fewer than five `submitted` applications means ask first
    (`Autopilot Calibration (n/5)`). The target and explicit override are profile preferences. Pending automatic
    batches wait; manual approval and explicitly selected batches remain available. Unlocking does not rewrite
    the stored lane or bypass a hard veto, pause, pace or cap.
  - `approvedAt`: the person said send. Cleared on retry. Today's approvals count against the daily limit, counted in the person's own day (their schedule's time zone, `packages/apply/src/day.ts`; UTC before) against one limit: their own, or the default 25 when the profile has none (0). One in the sending line counts at the press instead (docs/applying.md, "Automatic sending"). Every approval (`approveAndSubmit`, `approveBeforePrepared`) counts and stamps inside one transaction that holds the user's row lock, so two at once cannot both take the last place.
  - `batchId`: the batch drain sends it when its spacing slot comes.
  - `pressOpenAt` alone decides whether a re-run could duplicate an application (packages/apply/src/press.ts). It is written, and the write confirmed, before every submit click; no confirmed write, no click. The receipt flags (`submitClicked`, `awaitingCode`, `codeMissing`, `captchaHeld`) only tell the story.
- **A click nobody could confirm:** Nori clicked submit and the employer's answer never arrived (`receipt.submitClicked`).
  The worker will not send it again (the employer may have it) and will not call it sent (it may not), so Approve and
  Retry are refused and Cancel is too: the person answers it, and both answers are final. `needs_user | failed →
  submitted` by `markSent` (their word that it went out; receipt `markedSent`), or `clearSubmitClick` on `needs_user` /
  `failed`, which closes the record of the press (receipt `clickClearedAt`) so Retry may send it and Cancel is allowed again. Only the
  person (`by: "user"`); the worker never moves an application this way.
- **Closed job:** an approval (`approveAndSubmit`) refuses a job whose board already took it down (`jobs.closed_at` set by
  any earlier check): `prepared → failed` or `needs_user → failed` with error "This job has closed", and no run starts. A
  batch can approve hours after it prepared, so this is checked again just before the browser: before `preparing` runs the
  preparer and before `applying` opens the browser, the worker re-reads the posting (`checkStillOpen`, run event
  `still_open` with `data.state` open, closed or unknown). Closed: `preparing → failed` or `applying → failed` with error
  "This job is no longer open: the company took the posting down." and the job's `closed_at` set. Unknown (network
  trouble) goes on. An open answer is trusted for 15 minutes. Retry works as for any failed application, and checks again.
- **Recovery:** the worker's drain loop re-queues `preparing` / `applying` / `awaiting_code` rows untouched for 25 minutes (`staleRuns`), and, unless Nori is paused, work whose queue job was lost before a run began: a `queued` row, and a `prepared` one the person approved that never went to the form (a finished dry run is not one). A company another person is applying to at that moment is not a failure: the row stays `applying` and is picked up the same way. A row whose submit may already have been clicked is never re-sent: a run that comes back to it parks it as `needs_user` (the person answers with marked-sent or not-sent), and a run that breaks after its own click goes to `failed` with the same reason. When the queue uses up its own retries for an `apply.run` that throws, the row is failed at once (`failAbandonedRun`, "The apply run stopped before it finished: …") rather than waiting out those 25 minutes, and Cancel works without waiting either (a run counts as live only while it is held by this process or wrote something in the last 2 minutes).
- **Who sends:** the prepare consumer sends approved applications (batch or not), and, when the person's schedule is on and
  not paused, a strong fit Nori prepared ahead that the apply decision sends (`autopilotStrongFit` calls `decideApplies`
  with what is left of today's limit: action `send` only, within the weekly pace, no hard no, no company applied to in
  60 days, skip list, not a ghost job reposted 3 or more times in 60 days; `BATCH_ATS`; the daily limit counted atomically by `approveAndSubmit`). `ask`, and `skip` leave it `prepared` for the person; one held as `later` goes out with the schedule's next look (`recommendedJobIds` counts it as unsent); the batch drain sends the batch's prepared, unapproved ones. The API's `sendsOnItsOwn` tells the UI which ones go out without another OK.

## Apply decision (`decideApplies`, no status of its own)

What Nori would do with a new match, recomputed from stored rows on every call and never stored itself
(`packages/match/src/decision.ts`, no model call). Each match gets a `group` and an `action`:

- Hard no's are `skip`: a failed gate (location and remote scope, authorisation and sponsorship, citizenship and
  clearance, a large years gap), a seniority gap of two levels or more either way, a central must-have the person clearly
  lacks, a skipped company, or a company applied to in the last 60 days.
- `strong`: every must-have evidenced, inside the person's level band, their own function, a posting the model read.
  `worth_a_shot`: most must-have weight evidenced, a title in or next to their function, posted under 48 hours ago.
  `stretch`: everything else that is not a hard no.
- `send`: the person's aggressiveness sends that group on its own (cautious: strong, 10 a week; balanced: strong and
  worth a shot, 20; wide: the same two, 30) and stays within the week's remaining pace, one per company, spread across
  kinds of jobs. `later`: it would, but the pace, today's limit or one-per-company holds it. `ask`: a one-tap prompt.
  A ghost job (reposted 3 or more times in 60 days) is at most `ask`.
- The same decision is what "Apply for me" (`recommendedJobIds`, packages/apply/src/batch.ts), the schedule and the
  strong-fit autopilot (`autopilotStrongFit`, packages/apply/src/strong-fit.ts) send, so a job Nori sends on its own is
  one the decision says `send`.

## Apply batches (`apply_batches.status`)

`running → done` (nothing left to send) or `→ stopped` (the person stopped it; final). The drain reopens `done` when a batch application comes back to send. A recommended batch started less than 60 s ago is reused, not duplicated, and is capped at what is left of today's limit.

**The schedule** (`profiles.preferences.noriSchedule`, `packages/apply/src/schedule.ts`): on a chosen day, from the chosen time to midnight in the person's time zone, `runSchedules` looks every 30 minutes (`lastCheckAt`) for jobs the decision sends and starts a batch with them, at most what is left of today's limit. The limit is a maximum: nothing is sent to fill it. While a batch Nori started is still running it adds nothing. Two workers cannot both take one look.

**The one pause** (`profiles.preferences.noriPaused`, `packages/apply/src/pause.ts`): while it is set, `drainBatches` approves nothing (a running batch keeps its place and its view reads `waitingFor: "paused"`), `runSchedules` starts nothing and marks no look, `autopilotStrongFit` answers `paused`, `prepareStrongFitsAhead` and `actsForPerson` create nothing, and the prepare consumer holds an application the person approved before the pause, as does the auto-answer step. The person's own clicks, Finish and Cancel still work. The flag has its own key and the scheduler's `lastRunOn` write is guarded on it, so no scheduler or settings write can clear it.

## Jobs

- **Freshness window:** only a job posted in the last 7 days is matched to anyone or shown in Picks (`MAX_JOB_AGE_HOURS`
  in `packages/db/src/fresh.ts`); All Jobs lists 21 days (`DISCOVERY_AGE_HOURS`), and US jobs only for now. A newer job may rank higher; an older
  one is never listed. A job whose feed gives no posted date counts only when it appeared on a later read than the board's
  first. The 72-hour window of the first design is gone (Prem, 2026-11-25).
- **Lifecycle:** `open` (`closed_at` null) → `closed` after two complete reads without it, when the board is gone, or
  when the check before applying finds the posting gone (404/410, no longer listed, a "no longer accepting applications"
  page, or 403 twice). A board read that lists it again reopens it.
- **Reading:** none → version 0 (`heuristic`, the rule-based fallback while the AI is down) → version ≥ 1 (AI). The worker's catch-up pass (every 10 min, only while the AI answers) re-reads version-0 jobs and rebuilds their embedding. `GET /api/health/ai` returns 503 when nearly all jobs read in the last hour are version 0, or at once when no `OPENAI_API_KEY` is set. A missing key counts as the AI being down. The catch-up's first run in each worker process also repairs rows that the old no-key fake model wrote (specs with role family "fake", mostly-zero embeddings): those jobs go back to version 0, and the resumes are marked for re-reading (`apps/worker/src/repair-ai-stub.ts`).
- **Storage:** the sweep blanks the description and drops specs and embeddings of jobs that aged out.

## Boards (`companies.status`)

`candidate → active | dead`; `active → probation → dead` when a board disappears; `→ disabled` after repeated errors or 401/403. `blocked` is permanent. Polls outside the engine scope (`ENGINE_ATS`) are dropped. A back-off retry is kept to one per board per 5 minutes.

## Discovered boards (`board_candidates.status`)

`new → promoted | low_value | empty | dead | disallowed | failing` on verification (`verifyCandidates`,
packages/ingest/src/discovery/verify.ts). Promotion writes the board into `companies` (`active`, or brings back a
`candidate`/`dead`/`disabled` row that is not blocked). Every status is verified again later: promoted, low_value,
empty, disallowed and failing after 30 days, dead after 90; a failed read is retried after a day and becomes `failing`
on the third failure in a row. A low_value or empty board that reaches the bar later is promoted then. A promoted board
only gets fresh numbers: from then on the poller owns its `companies` row. A board already live when it is loaded
starts as `promoted`.

## Shortlist (`shortlist.status`)

`new → dismissed | applied`, never back, with the `maybe` queue beside it (the wide funnel, PRE-69): a posting that fell
under the lane floor is not dropped any more — it gets one second look (`packages/match/src/maybe.ts`) with measured
softeners, and what clears the maybe floor is saved as `maybe` instead of vanishing.

Where a `maybe` row goes: back to `new` when a later run scores the job above the lane floor again; to `dismissed` or
`applied` by the person. It is the person's judgement only: Nori never sends from a maybe row (the apply decision reads
`new` rows and the softened score never reaches it, so the gate does not loosen). Apply on a maybe creates the
application and marks the row `applied` like any other; Skip dismisses it. A full rebuild re-checks older `new` **and**
`maybe` rows against the person's current roles, gates, skip list and minimum fit, and removes those that fail (a maybe
stands at its own bar: below the maybe floor, or behind a gate, it goes).

Creating any application marks the row `applied`, including one Nori creates to
prepare a new strong fit (0.8+) ahead for a person with the schedule or the Telegram strong-fit alert on (run event
`strong_fit`; never a hard no of the apply decision). Skip on that alert cancels the application (`failed`, "Cancelled by you").
A skip records `dismissed_at` and, when the person gives one, `skip_reason` (it can be added to a row already dismissed;
the status does not change).

## Telegram outbox (`channel_messages.status`)

`pending → sent | skipped | failed` (failed after 5 attempts). Rows are claimed atomically, so two workers never send the same one.

## Graph sources (`graph_sources.status`)

`pending → reading → done | failed`. Failed remote reads are eligible for daily retry. A saved LinkedIn URL stays inert;
a LinkedIn export goes straight to done. Source deletion and committing read results lock the same source row.

### Career fact review (`career_points.review_status`)

Resume and manual facts start verified. Imported facts start `pending_review` and move to `verified` on approval or
edit, or to `rejected` on rejection. A refresh cannot overwrite a reviewed fact. Verification materializes skill
edges and queues matching. Derived skills disappear with their parent and never count as separate evidence.

## Onboarding (`profiles.preferences.onboarding.step`)

`resume → contact → authorization → screening → preferences → done`. It only moves forward.

- **Skip ("fill in later"):** the four personal-fact steps (authorization, screening, attestations,
  preferences) may be skipped instead of saved: `PUT /api/onboarding` with `skip: true` sends no data and
  advances the progress. The step is recorded in `preferences.onboarding.skipped` — a marker that nothing
  was answered there, never a default. Answering the step at last (an ordinary `PUT`) clears the mark; a
  skip of a step the profile already answers only moves the progress on, so the marker never covers stored
  answers. Resume and contact can't be skipped. What the funnel owes it instead: a personal fact a form
  needs is asked at the point of use — the application parks as `needs_user` with the question pending, and
  the answer lands in the application and the answer bank (see Applications above). A skipped preferences
  step means no lane and no lane filter: matching runs a temporary lane from the person's most recent role.

## Known issues, not fixed

Scored as how often (1–10) × how bad (1–10). Below 5: written down, code left alone.

| Score | Issue | Where |
|---|---|---|
| 4 | A drain pass between `startBatch` inserting the batch and linking its applications can mark it done and send a "0 sent" Telegram summary; the next pass reopens it. | `packages/apply/src/batch.ts` startBatch / drainBatches |
| 4 | "Show earlier messages" double-click duplicates chat messages. | `apps/landing/components/app/NoriV2.tsx` |
| 4 | A Telegram Apply on a job that has since closed still creates the application. | `apps/api/src/routes/applications.ts` |
| 3 | A double-click on the last onboarding step can create duplicate roles. | `apps/api/src/routes/onboarding.ts` |
| 3 | A failed onboarding load shows the error with no retry button. | `apps/landing` onboarding steps |
| 2 | A batch whose last item is an approved dry-run application can show `done` slightly early. | `apps/worker/src/consumers.ts` prepare consumer |
| — | Gmail connect passes no callback URL to Composio, so the person lands on Composio's page after approving. The dashboard now refreshes its Gmail status when they come back. Check whether Composio's link call accepts a callback. | `packages/inbox/src/gmail.ts` |

### Firecrawl supplements

A successful atomic reservation in `firecrawl_usage` (user, UTC date) precedes each paid job import, Hirebase search or Alexandria profile call. There is no retry refund. Exhaustion skips discovery without failing local matching; graph imports retain their existing failed/review states.

Hirebase core ATS hits and recognized apply links enter `board_candidates` as `new` without resetting existing candidates. Normal verification owns promotion to direct polling. Other fresh Hirebase postings enter the catalog before the usual understanding backlog. Extracted postings use disabled, unscheduled careers-site company rows; pasted jobs also follow the existing saved-job path.
