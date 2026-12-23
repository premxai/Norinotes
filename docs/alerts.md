# Alerts: hearing about it when Nori breaks

Two parts work together. Nori sends you a Telegram message about problems it can see itself. A free outside monitor
emails you when Nori is too broken to send anything.

## Turn on Telegram alerts (about 5 minutes)

Deploy the version with this page first: older versions also alert when a job site only asks us to slow down.

1. **Open the bot.** In Telegram, open the bot named by `TELEGRAM_BOT_USERNAME` and press **Start**. A bot cannot write
   to you before you do this.
2. **Find your chat ID**, a plain number. In a private chat it is your own Telegram user ID. Use one of these:
   - Telegram Desktop: Settings, Advanced, Experimental settings, turn on **Show Peer IDs in Profile**, then open your own
     profile. The menu can move between versions; if you cannot see your ID there, use the next way.
   - Nori: connect Telegram in Nori's settings. Then, in the Supabase SQL editor, run this with your own email:
     `select c.address from channels c join users u on u.id = c.user_id where u.email = 'you@example.com' and c.kind = 'telegram';`

   Do not use `getUpdates`, or `scripts/telegram.mts poll` with the real bot: that disconnects the live bot from Nori.
3. **Save it on Fly.** Run these in PowerShell. Each asks for the number, so it does not end up in your command history,
   and restarts that app for a moment.

   ```powershell
   "ALERT_TELEGRAM_CHAT_ID=$((Read-Host 'Your chat ID').Trim())" | flyctl secrets import -a norinote-worker
   ```

   ```powershell
   "ALERT_TELEGRAM_CHAT_ID=$((Read-Host 'Your chat ID').Trim())" | flyctl secrets import -a norinote-api
   ```

4. **Send yourself a test.** You should get "Nori test alert: alerts are on."

   ```powershell
   flyctl ssh console -a norinote-worker -C "sh -c 'cd /app && node --import tsx apps/worker/src/send-test-alert.ts'"
   ```

To turn alerts off again:

```powershell
flyctl secrets unset ALERT_TELEGRAM_CHAT_ID -a norinote-worker
```

```powershell
flyctl secrets unset ALERT_TELEGRAM_CHAT_ID -a norinote-api
```

## Turn on the outside monitor (about 5 minutes)

Create a free UptimeRobot account and add four HTTP monitors, each every 5 minutes, alerting your email:

| Address | What an alert means |
|---|---|
| `https://norinote.xyz` | The site is down |
| `https://api.norinote.xyz/api/health` | The API is down or cannot reach the database |
| `https://api.norinote.xyz/api/health/worker` | No job board was read for 30 minutes: the worker is stopped or stuck |
| `https://api.norinote.xyz/api/health/ai` | Jobs are being read without OpenAI |

Add the third only after the version with this page is live; before that the address does not exist.

| Option | Cost | Fit |
|---|---|---|
| UptimeRobot (recommended) | Free: 50 monitors, every 5 minutes, business use allowed. From about $12 a month for every minute | Nothing to build |
| Better Stack | 10 monitors free; its free plan is described as for personal projects | Similar, less clear terms |
| Healthchecks.io | Free for 20 checks | Waits for a signal from Nori, so it needs code; does not check the site or API |
| GitHub Actions or a Cloudflare timer | Free | We would write and maintain it; GitHub's timers can run late |

Prices were read in December 2026; check them before paying.

## What is covered

| Problem | Who tells you | When |
|---|---|---|
| Worker stopped or stuck | Outside monitor | No board read for 30 minutes |
| API down, database unreachable | Outside monitor; the worker also reports the database | Two failed checks in a row for the worker, 10 minutes apart |
| Site down | Outside monitor | At its next check |
| Work waiting too long | Worker | Oldest ready job over 15 minutes; longer for slow queues (`apps/worker/src/watch.ts`) |
| Collection stopped or far behind | Worker | No board read for 30 minutes, or over half of the boards a day overdue |
| Many jobs failing | Worker | 10 of one kind out of retries in an hour. A person's own work (matching, applying, inbox) alerts at the first |
| Forwarding inbox mail failing | Worker | `inbox.receive` out of retries |
| OpenAI failing | Worker and outside monitor | Bad key or no credit at once; short hiccups only when 5 come within 10 minutes |
| Sign-in or account emails failing | API | 3 server failures in 10 minutes |
| Other API failures | API | 5 server failures in 10 minutes |

New failures repeat at most hourly and lasting conditions every 6 hours, per problem. A restart forgets this. A job site's
429 never alerts. Messages hold fixed text, counts, queue names, route patterns and `safeReason` values only.

Not covered: an account email that Supabase accepted but that never arrives, or that hit its sending limit (429); a wrong
answer that is not an error; Telegram itself being down (the outside monitor's email does not depend on it).
