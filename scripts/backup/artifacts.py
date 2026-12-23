"""Daily Supabase artifacts snapshots. See docs/artifact-backups.md."""
import argparse
import base64
import hashlib
import json
import os
import re
import sys
from datetime import datetime, timezone
from uuid import uuid4

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

SOURCE = "artifacts"
PREFIX = "norinote/artifacts/"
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


def backup(source, aws, bucket):
    require_private(aws, bucket)
    snapshot = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ-") + uuid4().hex
    root = PREFIX + snapshot + "/"
    files = []
    pages = source.get_paginator("list_objects_v2").paginate(Bucket=SOURCE)
    for page in pages:
        for obj in page.get("Contents", []):
            key = obj["Key"]
            # Live previews are overwritten continuously and expire after 15 minutes.
            if re.fullmatch(r"applications/[^/]+/live/[^/]+\.jpg", key):
                continue
            response = source.get_object(Bucket=SOURCE, Key=key)
            data = response["Body"].read()
            if len(data) != response["ContentLength"]:
                raise ValueError("Incomplete download")
            digest = write(aws, bucket, root + str(len(files)), data)
            files.append({"key": key, "sha256": digest, "type": response["ContentType"]})
    if not files:
        raise ValueError("Empty source")
    # Only snapshots with a manifest are recoverable.
    write(aws, bucket, root + "manifest.json", json.dumps(files).encode())
    print(f"Backed up {len(files)} objects: {snapshot}")


def restore(aws, bucket, snapshot, target, destination):
    if not re.fullmatch(SNAPSHOT, snapshot) or not re.fullmatch(r"recovery-[a-z0-9-]+", destination):
        raise ValueError("Invalid snapshot or recovery bucket")
    if target.list_objects_v2(Bucket=destination, MaxKeys=1).get("Contents"):
        raise ValueError("Recovery bucket must be empty")
    root = PREFIX + snapshot + "/"
    files = json.loads(aws.get_object(Bucket=bucket, Key=root + "manifest.json")["Body"].read())
    if not files or len({f["key"] for f in files}) != len(files):
        raise ValueError("Invalid manifest")
    for i, entry in enumerate(files):
        data = aws.get_object(Bucket=bucket, Key=root + str(i))["Body"].read()
        if hashlib.sha256(data).hexdigest() != entry["sha256"]:
            raise ValueError("Backup checksum mismatch")
        address = dict(Bucket=destination, Key=entry["key"])
        target.put_object(**address, Body=data, ContentType=entry["type"])
        if target.get_object(**address)["Body"].read() != data:
            raise ValueError("Restore verification failed")
    print(f"Restored and verified {len(files)} objects")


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
