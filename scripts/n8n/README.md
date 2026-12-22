# Nori Apply v1 — one private n8n workflow per Nori account

Use **Import from File** in n8n with `all.json`, or run `node scripts/n8n/render.mjs greenhouse` and import the generated single-board JSON. Supported keys: greenhouse, lever, ashby, workable, rippling, workday. Each Nori API deployment intentionally observes only one account. For separate deployments sharing an n8n instance, give each a unique nonpersonal suffix (e.g. `node scripts/n8n/render.mjs all team-a` adds `-team-a` to the webhook path; import before regenerating). Do not enable both for the same events.

1. On the Webhook node set a Header Auth credential (name `X-Nori-Webhook`, value a dedicated random secret shared only with the Nori API). On **Read Nori runner** use a separate HTTP Header Auth credential: name `Cookie`, value the intended account's Nori session cookie, stored only in the credential vault. Treat it as full account access. Check the fixed HTTPS API host before enabling. Renew expired credentials in Nori. Never accept credentials or URLs in the body.
2. Activate privately. On the Nori API set `N8N_APPLY_USER_ID` to that same account's ID, `N8N_APPLY_WEBHOOK_SECRET` to the shared webhook secret and `N8N_APPLY_WEBHOOK_URL` to the HTTPS production URL ending in `/webhook/nori-apply-all`, or `/webhook/nori-apply-{ats}` for per-board routing. Append the same suffix if configured. Restart the API. Missing any setting disables delivery. Loopback HTTP is allowed only outside production.
3. Apply, approval, resumed answers, Finish, typed code, retry Chrome completion, manual sent/not-sent decisions, cancellation and Telegram Apply/resume/skip notify from the API after success. Only `{"applicationId":"<UUID>","ats":"greenhouse"}` is POSTed. One best-effort attempt, no redirects, five-second timeout. Nori does not wait for delivery, and ignores webhook output. No account cookies, answers, codes or secrets in the event body.
4. The webhook returns the latest redacted row. The minute trigger refreshes active applications for up to 30 consecutive observations per action. On timeout or auth errors inspect Nori and replay the same event, never the submission. The workflow reads only `GET /api/applications/:id`, checks job ATS and application ID and never mutates Nori. Nori's runner persists actual application status; n8n keeps a bounded status mirror and trace in global workflow static data (100 latest applications, 250 observations). Static data saves on successful production executions only; use serialized runs at low volume, not as a reliable audit log. API responses contain sensitive values in memory: keep execution saving disabled and avoid manual runs, pinning data or logging payloads.

| Nori owns | n8n next action |
| --- | --- |
| Apply: authenticated POST /api/applications; preparation picks resume and answers | poll |
| Prepared without automatic send / dry run | approve_in_nori / dry_run |
| Runner opens ATS, fills, uploads and submits only if authorized | poll; count reported fields/files, not independent upload proof |
| Missing answers, live sign-in/CAPTCHA, emailed code | answer_in_nori for pending questions; finish_in_nori, live_in_nori and verify_in_nori keep polling during handoff |
| Blocked without questions | chrome_in_nori on Ashby/Workday, manual_in_nori elsewhere. Check receipt first for ambiguous clicks. |
| User marks sent | marked_sent, not employer confirmation |
| Receipt and status update | confirmed only with submitted status/time, non-dry submitted receipt, confirmation text and either a worker click or explicit Chrome confirmation; otherwise check_receipt on uncertain send |

Local synthetic check (Node 24, no credentials or network): `node --test scripts/n8n/contract.test.mjs`. Executes exported Code node logic with simulated HTTP responses, not an n8n server. Regenerate exports with the renderer after changes.
