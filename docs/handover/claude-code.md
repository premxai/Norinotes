# Handoff to Claude Code

State on 23 December 2026. Check GitHub before relying on a PR's status here.

`main` (`8401290`) includes the two sign-in fixes, [#173](https://github.com/premxai/Norinotes/pull/173) and [#174](https://github.com/premxai/Norinotes/pull/174), which are live. Everything below is pushed but **not merged and not live**. The sessions doing this work stopped partway, so "tests passed" means local tests with synthetic data unless stated otherwise.

## Start here

1. Release the nine approved fixes.
2. Finish the résumé and Career Graph work, in the order given.
3. Finish the move to Supabase Auth.
4. Turn on file backups.

## 1. Nine approved fixes

Prem approved releasing these together. Any that fails its review or the final test stays out. The combined final test never reported a result, so run it again.

| PR | What it does |
|---|---|
| [#171](https://github.com/premxai/Norinotes/pull/171) | Stops false pauses on "Have you currently got the right to work?" |
| [#175](https://github.com/premxai/Norinotes/pull/175) | Prevents graph edits saving to the wrong fact; recovers from résumé errors |
| [#176](https://github.com/premxai/Norinotes/pull/176) | Fixes Applied filters, bookmarks and unintended preference changes |
| [#177](https://github.com/premxai/Norinotes/pull/177) | Keeps unresolved applications visible; fixes tailored PDF preview and download |
| [#178](https://github.com/premxai/Norinotes/pull/178) | Fixes public page links, phone navigation and dashboard error recovery |
| [#179](https://github.com/premxai/Norinotes/pull/179) | Ranks direct title matches before related jobs |
| [#180](https://github.com/premxai/Norinotes/pull/180) | Respects job board rate limits; prevents false closures |
| [#182](https://github.com/premxai/Norinotes/pull/182) | Stops `120k` saving as 120 and `2.5` weeks as 2 |
| [#187](https://github.com/premxai/Norinotes/pull/187) | Checks operator access, guards production startup, alerts on failed jobs. Replaces closed #181 |

A trial merge in this order onto `main` had no conflicts. To repeat it locally:

```
bash -e <<'EOF'
git fetch origin
git switch -c release-check origin/main
for n in 171 175 176 177 178 179 180 182 187; do
  git fetch origin pull/$n/head
  git merge --no-edit FETCH_HEAD
done
npm install
ALLOW_REAL_SUBMIT=false node scripts/gate.mjs
EOF
```

It stops at the first failure, so the gate only runs when all nine are merged.

If it passes, merge the PRs, run the gate on the resulting `main` commit, note the current Fly image versions for rollback, then deploy the API and the worker ([docs/deploy.md](../deploy.md)). Vercel publishes the site from `main` as soon as it changes. Afterwards check https://api.norinote.xyz/api/health, https://api.norinote.xyz/api/health/ai, worker activity and the changed pages.

## 2. Résumé and Career Graph

What Prem decided:

- The first graph appears in under a second and is built by rules, from facts in context (roles, projects, dates, skills used there, achievements, education, licences). A bare list of skills never becomes a trusted fact. AI adds detail afterwards.
- A user's corrections survive a new upload and the later AI pass.
- GitHub, LinkedIn and portfolio evidence is added only with the user's approval.
- The original upload is kept privately. A replacement becomes a new version, and the user can download or permanently delete it.
- Every résumé Nori generates uses the one existing one-page ATS template. No template gallery.

| Order | Work | State |
|---|---|---|
| 1 | [#172](https://github.com/premxai/Norinotes/pull/172) fast first graph, `devin/1798050522-resume-speed` → `main` | Deliberately outside the nine. Its latest skill category and licence fixes are pushed. Conflicts with the nine in `apps/worker/src/consumers.ts`. **Deploy the worker before the API for this one.** |
| 2 | [#185](https://github.com/premxai/Norinotes/pull/185) no isolated keywords, stacked on #172 | Four review findings fixed. One commit behind #172. |
| 3 | `devin/1798058320-keep-corrections` keeps user corrections | One commit (`0e4104a`) on top of #185. **No PR yet**; treat as unreviewed. |
| 4 | [#188](https://github.com/premxai/Norinotes/pull/188) keep original résumés, stacked on #172 | Full local gate passed. Browser download and deletion are untested. Five commits behind #172; conflicts with #185 in `apps/api/src/routes/profile.ts`. |
| 5 | `devin/1798059799-one-page-resume` one-page output, from `main` | **Unfinished, no PR.** See below. |

One-page output: a six-role résumé fits one page. A 25-role export used 396 MiB of the API's 512 MiB with no other traffic, so an export could take down sign-in and the job board. Before release, show it stays safe under normal traffic, or that a failed export cannot take the API down. A larger or extra paid machine needs Prem's approval. The full gate was stopped before finishing. The branch conflicts with the nine in `ResumeBuilder.tsx` and with #188 in `profile.ts`.

## 3. Supabase Auth

[#186](https://github.com/premxai/Norinotes/pull/186), `devin/1798057615-supabase-accounts`. Replaces Nori's own passwords, Google sign-in, recovery and sessions, and adds database access rules on top of the API's ownership checks. There are no real customers to migrate. Do not deploy it yet.

- Finish the review. Check that the reset and resend screens behave correctly in a browser; a review found problems there, and later commits address them without a final browser pass.
- **Both #186 and #188 add a migration numbered `0033`.** Whichever lands second must regenerate its migration.
- It conflicts with the nine (operator checks from #187 and the browser tests from #182), and with #184 in account deletion and file storage. Keep both behaviours when resolving.
- [#183](https://github.com/premxai/Norinotes/pull/183) makes password changes and sign-out atomic in the current login. #186 replaces that code. Carry its tests forward, or release #183 only if #186 will be delayed.
- Test on a separate staging project first: email sign-up, confirmation, reset, Google, sign-out, revoked sessions, two users unable to reach each other's data, files, export and deletion.
- Real Google sign-in and real email delivery have never been tested. Going live needs Supabase Auth, email, Google and redirect settings; `docs/accounts.md` on that branch lists them.

## 4. File backups

[#184](https://github.com/premxai/Norinotes/pull/184), `devin/1798056474-artifact-backup`. Supabase backs up the database daily but not uploaded files. This adds a daily private copy to AWS S3, kept 30 days. Synthetic backup, deletion and restore passed.

It is off by default. **Keep it off until account deletion also removes the backup copies on every running API**, so deploy that part first. It then needs a private AWS bucket, separate AWS write and delete credentials, and Supabase storage credentials, all of which Prem has to create.

## Later

- Trim completed worker history, about a third of the database. Prem said this waits until accounts are finished. Do not delete job listings just because they look old.
- Continue Prem's review, one part at a time: accounts, résumé and graph, job collection, matching, job board, Auto Apply, public pages and phone, security and reliability.

## Corrections to HANDOVER.md

- Its latest migration number is out of date: `main` is at `0032`.
- Its API-then-worker deploy order is right except for #172.
