"""Daily Supabase artifacts snapshots. See docs/artifact-backups.md."""
import argparse
import base64
import hashlib
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

SOURCE = "artifacts"
PREFIX = "norinote/artifacts/"
MARKERS = "norinote/control/"
RETENTION_DAYS = 30
SNAPSHOT = r"[0-9]{8}T[0-9]{6}Z-[a-f0-9]{32}"


def supabase(prefix):
    endpoint = os.environ[prefix + "ENDPOINT"].rstrip("/")
    if not re.fullmatch(r"https://[a-z0-9]+(?:\.storage)?\.supabase\.co/storage/v1/s3", endpoint):
        raise ValueError("Expected Supabase endpoint")
    return boto3.client(
        "s3", endpoint_url=endpoint, region_name=os.environ[prefix + "REGION"],
        aws_access_key_id=os.environ[prefix + "ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ[prefix + "SECRET_ACCESS_KEY"],
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"},
                      request_checksum_calculation="when_required"),
    )


def require_private(aws, bucket):
    block = aws.get_public_access_block(Bucket=bucket)["PublicAccessBlockConfiguration"]
    if not all(block.get(k) for k in ("BlockPublicAcls", "IgnorePublicAcls",
                                      "BlockPublicPolicy", "RestrictPublicBuckets")):
        raise ValueError("Enable all S3 public access blocks")


def write(aws, bucket, key, body):
    digest = hashlib.sha256(body).digest()
    aws.put_object(Bucket=bucket, Key=key, Body=body, IfNoneMatch="*",
                   ServerSideEncryption="AES256",
                   ChecksumSHA256=base64.b64encode(digest).decode())
    return digest.hex()


def require_retention(aws, bucket):
    if aws.get_bucket_versioning(Bucket=bucket).get("Status"):
        raise ValueError("Bucket must never have been versioned")
    rules = aws.get_bucket_lifecycle_configuration(Bucket=bucket)["Rules"]
    if not any(rule["Status"] == "Enabled" and rule.get("Filter") == {"Prefix": PREFIX}
               and rule.get("Expiration", {}).get("Days") == RETENTION_DAYS for rule in rules):
        raise ValueError("Missing 30-day artifact expiration")


def scope_for(key):
    # Keep in sync with account deletion in packages/shared/src/files.ts.
    match = re.match(r"(?:resumes|applications)/([^/]+)/", key)
    identity = "user:" + match[1] if match else "file:" + key
    return hashlib.sha256(identity.encode()).hexdigest()


def deleted(aws, bucket, scope):
    try:
        aws.head_object(Bucket=bucket, Key=MARKERS + "deleted/" + scope)
    except ClientError as error:
        if error.response["ResponseMetadata"]["HTTPStatusCode"] == 404:
            return False
        raise
    return True


def claim_writer(aws, bucket, marker, snapshot):
    # The scheduled runner is killed after 45 minutes. Only replace an older
    # abandoned marker, conditionally so another run can't lose its claim.
    kwargs = dict(Bucket=bucket, Key=marker, Body=snapshot.encode(), ServerSideEncryption="AES256")
    try:
        return aws.put_object(**kwargs, IfNoneMatch="*")["ETag"]
    except ClientError as error:
        if error.response["ResponseMetadata"]["HTTPStatusCode"] != 412:
            raise
        previous = aws.head_object(Bucket=bucket, Key=marker)
        if datetime.now(timezone.utc) - previous["LastModified"] < timedelta(hours=1):
            raise
        return aws.put_object(**kwargs, IfMatch=previous["ETag"])["ETag"]


def backup_scope(source, aws, bucket, snapshot, scope, keys):
    # Announce writes before checking the deletion fence. The API installs the
    # fence first and refuses to finish deletion while a writer is active.
    marker = MARKERS + "writing/" + scope
    etag = claim_writer(aws, bucket, marker, snapshot)
    try:
        if deleted(aws, bucket, scope):
            return 0
        root = PREFIX + scope + "/" + snapshot + "/"
        files = []
        for key in keys:
            response = source.get_object(Bucket=SOURCE, Key=key)
            data = response["Body"].read()
            if len(data) != response["ContentLength"]:
                raise ValueError("Incomplete download")
            digest = write(aws, bucket, root + str(len(files)), data)
            files.append({"key": key, "sha256": digest, "type": response["ContentType"]})
        write(aws, bucket, root + "manifest.json", json.dumps(files).encode())
        return len(files)
    finally:
        aws.delete_object(Bucket=bucket, Key=marker, IfMatch=etag)


def backup(source, aws, bucket):
    require_private(aws, bucket)
    require_retention(aws, bucket)
    snapshot = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ-") + uuid4().hex
    groups = {}
    pages = source.get_paginator("list_objects_v2").paginate(Bucket=SOURCE)
    for page in pages:
        for obj in page.get("Contents", []):
            key = obj["Key"]
            if not re.fullmatch(r"applications/[^/]+/live/[^/]+\.jpg", key):
                groups.setdefault(scope_for(key), []).append(key)
    completed = {}
    for scope, keys in groups.items():
        count = backup_scope(source, aws, bucket, snapshot, scope, keys)
        if count:
            completed[scope] = count
    if not completed:
        raise ValueError("Empty source")
    # No file keys or content hashes survive outside the deletable scope.
    write(aws, bucket, PREFIX + "complete/" + snapshot, json.dumps(completed).encode())
    print(f"Backed up {sum(completed.values())} objects: {snapshot}")
    return snapshot


def restore(aws, bucket, snapshot, target, destination):
    if not re.fullmatch(SNAPSHOT, snapshot) or not re.fullmatch(r"recovery-[a-z0-9-]+", destination):
        raise ValueError("Invalid snapshot or recovery bucket")
    if target.list_objects_v2(Bucket=destination, MaxKeys=1).get("Contents"):
        raise ValueError("Recovery bucket must be empty")
    index = aws.get_object(Bucket=bucket, Key=PREFIX + "complete/" + snapshot)
    scopes = json.loads(index["Body"].read())
    restored = 0
    for scope, count in scopes.items():
        if deleted(aws, bucket, scope):
            continue
        root = PREFIX + scope + "/" + snapshot + "/"
        files = json.loads(aws.get_object(Bucket=bucket, Key=root + "manifest.json")["Body"].read())
        if not files or len(files) != count or len({f["key"] for f in files}) != count:
            raise ValueError("Invalid manifest")
        for i, entry in enumerate(files):
            if scope_for(entry["key"]) != scope:
                raise ValueError("Mismatched owner")
            data = aws.get_object(Bucket=bucket, Key=root + str(i))["Body"].read()
            if hashlib.sha256(data).hexdigest() != entry["sha256"]:
                raise ValueError("Backup checksum mismatch")
            address = dict(Bucket=destination, Key=entry["key"])
            target.put_object(**address, Body=data, ContentType=entry["type"])
            if target.get_object(**address)["Body"].read() != data:
                raise ValueError("Restore verification failed")
            restored += 1
    print(f"Restored and verified {restored} objects")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("operation", choices=["backup", "restore"])
    parser.add_argument("--snapshot")
    args = parser.parse_args()
    bucket = os.environ["BACKUP_BUCKET"]
    aws = boto3.client("s3", region_name=os.environ["AWS_REGION"])
    if args.operation == "backup":
        backup(supabase("S3_"), aws, bucket)
    else:
        restore(aws, bucket, args.snapshot or "", supabase("RESTORE_"), os.environ["RESTORE_BUCKET"])


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # Provider messages can include filenames, URLs or credentials.
        code = error.response["ResponseMetadata"]["HTTPStatusCode"] if isinstance(error, ClientError) else ""
        sys.exit(f"Artifact operation failed: {type(error).__name__} {code}")
