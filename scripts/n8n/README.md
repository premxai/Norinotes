# Nori Apply v1 — one private n8n workflow per Nori account

Use **Import from File** in n8n with `all.json`, or run `node scripts/n8n/render.mjs greenhouse` and import the generated single-board JSON. Supported keys: greenhouse, lever, ashby, workable, rippling, workday. For multiple accounts on one instance, give each a unique nonpersonal suffix (e.g. `node scripts/n8n/render.mjs all team-a` adds `-team-a` to the webhook path; import before regenerating). Do not enable both for the same events.

1. On the Webhook node set a Header Auth credential (a dedicated random secret shared only with the trusted caller). On **Read Nori runner** use a separate HTTP Header Auth credential: name `Cookie`, value the intended account's Nori session cookie, stored only in the credential vault. Treat it as full account access. Check the fixed HTTPS API host before enabling. Renew expired credentials in Nori. Never accept credentials or URLs in the body.
2. Activate privately. From a trusted server after Apply returns an application ID, POST JSON `{"applicationId":"<UUID>","ats":"greenhouse"}` to the production webhook `/webhook/nori-apply-all` (or `/webhook/nori-apply-greenhouse` for that export), using the webhook credential. Repeat after human actions in Nori. This is an opt-in caller contract, **not** an installed dashboard hook. Do not put a secret in browser code.
3. The webhook returns the latest redacted row. The minute trigger refreshes active applications for up to 30 observations. On timeout or auth errors inspect Nori and replay the same event, never the submission. The workflow reads only `GET /api/applications/:id`, checks job ATS and application ID and never mutates Nori. Nori's runner persists actual application status; n8n keeps a bounded status mirror and trace in global workflow static data (100 latest applications, 250 observations). Static data saves on successful production executions only; use serialized runs at low volume, not as a reliable audit log. API responses contain sensitive values in memory: keep execution saving disabled and avoid manual runs, pinning data or logging payloads.

| Nori owns | n8n next action |
| --- | --- |
| Apply: authenticated POST /api/applications; preparation picks resume and answers | poll |
| Prepared without automatic send / dry run | approve_in_nori / dry_run |
| Runner opens ATS, fills, uploads and submits only if authorized | poll; count reported fields/files, not independent upload proof |
| Missing answers, live sign-in/CAPTCHA, emailed code | answer_in_nori, finish_in_nori or verify_in_nori; user acts in Nori then caller repeats event |
| Receipt and status update | confirmed only with submitted status/time, non-dry submitted receipt, click and confirmation text; otherwise check_receipt on uncertain send |

Local synthetic check (Node 24, no credentials or network): `node --test scripts/n8n/contract.test.mjs`. Executes exported Code node logic with simulated HTTP responses, not an n8n server. Regenerate exports with the renderer after changes.
