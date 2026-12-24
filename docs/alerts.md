# Alerts: hearing about it when Nori breaks

Nori sends you a Telegram message about problems it can see itself. A free outside monitor emails you when Nori is too
broken to send anything. You need both. Setting up takes about 15 minutes, one time.

**Before you start:** the version of Nori with this page must be live. Check: open
<https://api.norinote.xyz/api/health/worker>. You should see `{"ok":true}`. If you see `Not found`, stop here; it is not
live yet.

Never paste your chat ID, a token or a password into a chat with an AI assistant or a public page.

## Part 1: Telegram messages

**Step 1. Connect Telegram to Nori.** Sign in at <https://norinote.xyz>, open **Settings**, then **Connections**, and connect
Telegram. It opens Nori's bot in Telegram: press **Start**. Nori's page then says it is connected. (Skip this if it
already is.)

**Step 2. Find your chat ID.** It is a plain number that tells Nori where to send alerts.

1. Open <https://supabase.com/dashboard>, choose the Nori project, then **SQL Editor**.
2. Paste this, change `you@example.com` to the email you use for Nori, and press **Run**. It only reads.

   ```sql
   select c.address from channels c join users u on u.id = c.user_id
   where u.email = 'you@example.com' and c.kind = 'telegram';
   ```

3. You should see one row with one number. Keep that page open. No row means step 1 did not finish, or the email differs.

**Step 3. Check that you are signed in to Fly.** Open PowerShell and run:

```powershell
flyctl auth whoami
```

You should see your Fly email. If not, run `flyctl auth login` and sign in in the browser.

**Step 4. Save the number for the worker.** Run this. It asks for `Your chat ID`: type the number and press Enter. The
worker restarts, which takes a minute or two and loses nothing.

```powershell
"ALERT_TELEGRAM_CHAT_ID=$((Read-Host 'Your chat ID').Trim())" | flyctl secrets import -a norinote-worker
```

**Step 5. Save the same number for the API.** Wait until step 4 has finished. The API restarts for a moment too.

```powershell
"ALERT_TELEGRAM_CHAT_ID=$((Read-Host 'Your chat ID').Trim())" | flyctl secrets import -a norinote-api
```

**Step 6. Send yourself a test.**

```powershell
flyctl ssh console -a norinote-worker -C "sh -c 'cd /app && node --import tsx apps/worker/src/send-test-alert.ts'"
```

You should get "Nori test alert: alerts are on." in Telegram. If not, PowerShell says why:

| It says | Do this |
|---|---|
| `Alerts are off` | Step 4 did not work. Do it again |
| `Not sent` | The number is wrong, or the bot is blocked. Check step 2, press **Start** in the bot, then do steps 4 to 6 again |

A wrong or missing number never stops Nori. It only means no Telegram alerts.

## Part 2: the outside monitor

**Step 7.** Create a free account at <https://uptimerobot.com>. Use an email you read often: alerts go there.

**Step 8.** Add a new monitor of the type HTTP (website), checked every 5 minutes, with email alerts on. Do this four times,
once for each address:

| Address | What an alert means |
|---|---|
| `https://norinote.xyz` | The site is down |
| `https://api.norinote.xyz/api/health` | The API is down or cannot reach the database |
| `https://api.norinote.xyz/api/health/worker` | No job board was read for 30 minutes: the worker is stopped or stuck. Or the database is down |
| `https://api.norinote.xyz/api/health/ai` | Jobs are being read without OpenAI |

**Step 9.** After about 10 minutes, all four should show as up. You are done.

## When an alert comes

Copy the alert's text to your Claude Code session and ask what it means. Alerts hold no secrets or personal data. One
"down" email followed by an "up" email a few minutes later, during a release, is normal.

## Turning Telegram alerts off

```powershell
flyctl secrets unset ALERT_TELEGRAM_CHAT_ID -a norinote-worker
```

```powershell
flyctl secrets unset ALERT_TELEGRAM_CHAT_ID -a norinote-api
```

---

The rest is for developers.

## What is covered

| Problem | Who tells you | When |
|---|---|---|
| Worker stopped or stuck | Outside monitor | No board read for 30 minutes |
| API down, database unreachable | Outside monitor; the worker also reports the database | Two failed checks in a row for the worker, 10 minutes apart |
| Site down | Outside monitor | At its next check |
| Work waiting too long | Worker | Oldest ready job over 15 minutes; longer for slow queues (`apps/worker/src/watch.ts`). Job postings waiting to be read by the AI: over 3 hours, and more than 12 hours of work left at the current speed |
| Collection stopped | Worker and outside monitor | No board read for 30 minutes |
| Collection slow | Worker | Under 300 boards read successfully in the last hour, seen in 3 checks in a row (10 minutes apart), while at least 300 boards are due |
| Collection far behind | Worker | Over half of the boards more than a day overdue |
| Many jobs failing | Worker | 10 of one kind out of retries in an hour. A person's own work (matching, applying, inbox) alerts at the first |
| Forwarding inbox mail failing | Worker | `inbox.receive` out of retries |
| OpenAI failing | Worker and outside monitor | Bad key or no credit at once; short hiccups only when 5 come within 10 minutes |
| Sign-in or account emails failing | API | 3 server failures in 10 minutes |
| Other API failures | API | 5 server failures in 10 minutes |

New failures repeat at most hourly and lasting conditions every 6 hours, per problem. A restart forgets this. A job site's
429 never alerts by itself. Messages hold fixed text, counts, queue names, route patterns and `safeReason` values only.

Why "slow" waits: normal is about 1,400 to 2,300 boards an hour. A pause of up to about 45 minutes leaves enough reads in the
hour, and a restart starts the three checks again, so a deploy or a short pause stays quiet. A sudden slowdown is told after
about 65 to 90 minutes; a full stop after 30 to 40.

Some Workday addresses (wd1, wd3, wd5, wd103) refuse Nori all the time. A host with overdue boards and under 10% of its boards
read in a day is left out of "slow" and "far behind". If such hosts together hold more than a third of all boards, the
cause is more likely Nori itself, and they count again.

Not covered: one more job site starting to refuse Nori while the others work; an account email that Supabase accepted but
that never arrives, or that hit its sending limit (429); a wrong answer that is not an error; Telegram itself being down (the
outside monitor's email does not depend on it).

## Notes

Do not look up the chat ID with `getUpdates`, or `scripts/telegram.mts poll` with the real bot: that disconnects the live
bot from Nori. In a private chat the ID is the person's own Telegram user ID.

`/api/health/worker` is public. It answers only `{"ok":true}` (200) or `{"ok":false}` (503). One address may ask 30 times a
minute, and each API machine asks the database at most once every 30 seconds however many callers there are.

A failed Telegram send is logged (`worker.alert_failed`, `api.alert_failed`), never awaited, and stops after 15 seconds. The
same problem may be sent again after 5 minutes, only if it is still seen then.

Why UptimeRobot:

| Option | Cost | Fit |
|---|---|---|
| UptimeRobot (recommended) | Free: 50 monitors, every 5 minutes, business use allowed. From about $12 a month for every minute | Nothing to build |
| Better Stack | 10 monitors free; its free plan is described as for personal projects | Similar, less clear terms |
| Healthchecks.io | Free for 20 checks | Waits for a signal from Nori, so it needs code; does not check the site or API |
| GitHub Actions or a Cloudflare timer | Free | We would write and maintain it; GitHub's timers can run late |

Prices were read in December 2026; check them before paying.
