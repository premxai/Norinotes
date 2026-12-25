# Recovering uploaded files

Database backups don't contain Supabase Storage objects. This separate GitHub
Actions job copies the private `artifacts` bucket (except short-lived live
preview frames under `applications/<user>/live/*.jpg`) to **AWS S3** daily at
07:17 UTC (schedules may be delayed). It is off by default. Deploy and verify the API purge first. No database change, GitHub artifact
upload or scheduled restore is involved.

## Enable after approval

1. Choose an approved AWS account and region for résumé data. Create a dedicated
   private, unversioned S3 bucket with bucket-owner-enforced ownership, all four
   Block Public Access settings, TLS-only access and no public or shared policy.
   Set one enabled lifecycle rule with filter prefix `norinote/artifacts/`
   and expiration **30 days**. AWS expiration is asynchronous. Never enable
   versioning, replication or Object Lock. The job checks versioning, the
   rule and all four public access blocks and requests SSE-S3 encryption.
2. Configure every API instance with `BACKUP_BUCKET`, `BACKUP_REGION` and
   secrets `BACKUP_ACCESS_KEY_ID`, `BACKUP_SECRET_ACCESS_KEY` for a separate
   purge identity (permissions below). **Deploy this API before enabling
   backups.** Test account deletion in staging against this layout. Confirm
   the API and workflow point to the same bucket. Keep purge credentials in
   place even if the schedule is paused, until all copies have expired.
   All four unset means no backup integration; partial settings fail deletion.
3. In [Environments](https://github.com/premxai/Norinotes/settings/environments),
   create `artifact-backup`, restricted to main. Protect main and review workflow
   changes. Set environment variables `BACKUP_BUCKET`, `AWS_REGION`, `S3_ENDPOINT`
   (https://PROJECT.supabase.co/storage/v1/s3) and `S3_REGION` (Supabase region).
   Use environment **secrets** for `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`
   and separate Supabase S3 credentials `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`.
   Use dedicated credentials and rotate them. The script only lists and reads
   the source; Supabase S3 access keys can bypass RLS and have broader access.
4. After merge and approval set the [repository variable](https://github.com/premxai/Norinotes/settings/variables/actions)
   `ARTIFACT_BACKUP_ENABLED=true`. Run **Private artifact backup** manually on
   main first. Check the object count and snapshot ID in Actions. Disable by
   removing the variable. Enable Actions failure notifications and monitor
   independently for no new completion index in 26 hours (a skipped run won't fail).

### AWS permissions

Use separate identities. Both need `s3:GetBucketVersioning` and
`s3:ListBucket` on this dedicated bucket (including for missing markers to
return 404, not 403). Neither needs GetObject on the backup files.

- Schedule: `s3:GetBucketPublicAccessBlock`, `s3:GetLifecycleConfiguration`;
  PutObject on `norinote/artifacts/*`; GetObject, PutObject and DeleteObject on
  `norinote/control/writing/*`; GetObject on `norinote/control/deleted/*`.
- API: DeleteObject on `norinote/artifacts/*`, PutObject on
  `norinote/control/deleted/*`, GetObject on `norinote/control/writing/*`.
- Neither identity should be allowed to change bucket settings or delete
  deletion markers. Never apply expiration rules to the control prefix.

### What deletion removes

Each run stores numbered objects and a private manifest of keys, MIME types
and SHA-256 hashes under `norinote/artifacts/<scope>/<snapshot>/`. Only when
all copies succeed does it write `norinote/artifacts/complete/<snapshot>`
with opaque scope hashes and counts. The scope covers `applications/<userId>/`
and `resumes/<userId>/` including `originals/<versionId>/`. Legacy keys get
individual scopes matched from account records. Before enabling, reconcile
unattributed legacy objects: only files mapped to an account can be purged.
Always put new user uploads inside the above per-user paths.

Confirmed account deletion first places a persistent, content-free deletion
marker keyed by the scope hash so old backups cannot be restored or stray
source files copied again. It removes every snapshot for that scope (including
partial writes and manifests) and verifies the prefix is empty before deleting
database rows. If a backup is writing that scope or AWS fails, the API returns
503 and keeps the account retryable. Provider-side deletions bypass the
API precheck: the Auth cascade queues the purge for the API cleanup sweep,
which retries failures. These external deletions are not synchronous.
Monitor cleanup failures and leave API purge credentials configured.
A failed attempt can already have erased
some copies and stopped future backups for that account: retry deletion.
A new run can reclaim an abandoned writing marker after an hour. Only run
backups under the scheduled workflow’s 45-minute timeout. For an earlier
retry after a crashed job, pause the schedule, verify no
writer is running, then remove only that stale writing marker and retry.
Never clear a deletion marker as part of recovery.

An empty source or failed copy fails the job. This is a rolling copy, not a transaction: concurrent edits may appear
in the next snapshot. Allow up to a day's data loss between successful runs.
The job holds one object at a time in memory and uses single PUTs, intended for
small files. It doesn't preserve storage policies, ownership or custom metadata.

## Restore drill (manual only)

Use a trusted workstation with Python 3.10+, a separate AWS read-only profile
(GetObject on the snapshot, completion index and deletion markers, plus ListBucket), `AWS_REGION`
and `BACKUP_BUCKET`. Pick a snapshot from the completion index. In an isolated Supabase
project create an **empty private** bucket named `recovery-<suffix>`, with no
other writers or user access. Check privacy in the dashboard; the S3 API
does not establish Supabase policy or bucket visibility. Set `RESTORE_BUCKET`,
`RESTORE_ENDPOINT`, `RESTORE_REGION`, `RESTORE_ACCESS_KEY_ID` and
`RESTORE_SECRET_ACCESS_KEY` for that project via a secret manager.
Never supply live write credentials.

```sh
python3 -m venv ~/.norinote-recovery
. ~/.norinote-recovery/bin/activate
pip install -r scripts/backup/requirements.txt
python scripts/backup/artifacts.py restore --snapshot <snapshot-id>
```

The command refuses the live bucket name and nonempty targets. It checks each
hash before writing and reads back every restored file. On any failure treat
the entire target as incomplete and retry in a new bucket. Compare the count
to the backup log minus deleted scopes, check a sample PDF and confirm anonymous access is denied.
Original résumé objects are encrypted: they need the matching database rows
and per-version keys. Never reinstate keys for deleted versions.
Reconcile with the corresponding database recovery point and subsequent user
deletions before any separately approved promotion. Remove drill copies after
verification. Repeat periodically and after credential or provider changes.

## Synthetic check (no accounts required)

In the same virtual environment, run:

```sh
pip install 'moto[server]==5.1.15' -c scripts/backup/requirements.txt
python -B -m unittest discover scripts/backup
# From repo root with Node 24 and npm dependencies installed:
python -B scripts/backup/drill.py
```
