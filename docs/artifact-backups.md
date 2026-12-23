# Recovering uploaded files

Database backups don't contain Supabase Storage objects. This separate GitHub
Actions job copies the private `artifacts` bucket (except short-lived live
preview frames under `applications/<user>/live/*.jpg`) to **AWS S3** daily at
07:17 UTC (schedules may be delayed). It is off by default. No app deployment,
database change, GitHub artifact upload or scheduled restore is involved.

## Enable after approval

1. Choose an approved AWS account and region for résumé data. Create a dedicated
   private, unversioned S3 bucket with bucket-owner-enforced ownership, all four
   Block Public Access settings, TLS-only access and no public or shared policy.
   Set a lifecycle expiration on `norinote/artifacts/` (suggest 30 days; confirm
   retention and deletion requirements first). Include incomplete snapshots.
   The job requires all four blocks and requests SSE-S3 encryption. Give a
   dedicated IAM user only `s3:GetBucketPublicAccessBlock` on the bucket and
   `s3:PutObject` on `norinote/artifacts/*`. No read, ACL or delete rights.
2. In [Environments](https://github.com/premxai/Norinotes/settings/environments),
   create `artifact-backup`, restricted to main. Protect main and review workflow
   changes. Set environment variables `BACKUP_BUCKET`, `AWS_REGION`, `S3_ENDPOINT`
   (https://PROJECT.supabase.co/storage/v1/s3) and `S3_REGION` (Supabase region).
   Use environment **secrets** for `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`
   and separate Supabase S3 credentials `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`.
   Use dedicated credentials and rotate them. The script only lists and reads
   the source; Supabase S3 access keys can bypass RLS and have broader access.
3. After merge and approval set the [repository variable](https://github.com/premxai/Norinotes/settings/variables/actions)
   `ARTIFACT_BACKUP_ENABLED=true`. Run **Private artifact backup** manually on
   main first. Check the object count and snapshot ID in Actions. Disable by
   removing the variable. Enable Actions failure notifications and monitor
   independently for no new manifest in 26 hours (a skipped run won't fail).

Each run stores numbered objects under `norinote/artifacts/<UTC>-<uuid>/`
and writes `manifest.json` **last**, with sensitive original keys, MIME types
and SHA-256 hashes. Never publish it. An empty source or failed copy fails the
job. This is a rolling copy, not a transaction: concurrent edits may appear
in the next snapshot. Allow up to a day's data loss between successful runs.
The job holds one object at a time in memory and uses single PUTs, intended for
small files. It doesn't preserve storage policies, ownership or custom metadata.

## Restore drill (manual only)

Use a trusted workstation with Python 3.10+, a separate AWS read-only profile
(GetObject on the snapshot and ListBucket to find manifests), `AWS_REGION`
and `BACKUP_BUCKET`. Pick a snapshot with a manifest. In an isolated Supabase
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
to the backup log, check a sample PDF and confirm anonymous access is denied.
Reconcile with the corresponding database recovery point and subsequent user
deletions before any separately approved promotion. Remove drill copies after
verification. Repeat periodically and after credential or provider changes.

## Synthetic check (no accounts required)

In the same virtual environment, run:

```sh
pip install 'moto[s3]==5.1.15'
python -B -m unittest discover scripts/backup
```
