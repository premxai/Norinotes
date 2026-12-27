import unittest
from datetime import timedelta
from botocore.exceptions import ClientError
from unittest.mock import patch

import boto3
from moto import mock_aws

from artifacts import MARKERS, PREFIX, backup, restore, scope_for


class BackupTest(unittest.TestCase):
    def setUp(self):
        mock = mock_aws()
        mock.start()
        self.addCleanup(mock.stop)
        self.s3 = boto3.client("s3", region_name="us-east-1")
        for bucket in ["artifacts", "vault", "recovery-test"]:
            self.s3.create_bucket(Bucket=bucket)
        self.s3.put_public_access_block(
            Bucket="vault", PublicAccessBlockConfiguration=dict(
                BlockPublicAcls=True, IgnorePublicAcls=True,
                BlockPublicPolicy=True, RestrictPublicBuckets=True))
        self.s3.put_bucket_lifecycle_configuration(
            Bucket="vault", LifecycleConfiguration={"Rules": [
                dict(ID="expire", Filter={"Prefix": PREFIX}, Status="Enabled", Expiration={"Days": 30})]})
        self.files = {"resumes/user/originals/v1/a & b+%.pdf": (b"%PDF\x00\xff", "application/pdf"),
                      "applications/other/file.txt": (b"hello", "text/plain")}
        for key, (body, mime) in self.files.items():
            self.s3.put_object(Bucket="artifacts", Key=key, Body=body, ContentType=mime)

    def snapshot(self):
        return backup(self.s3, self.s3, "vault")

    def test_deletion_fence(self):
        old = self.snapshot()
        scope = scope_for("resumes/user/r.pdf")
        self.s3.put_object(Bucket="vault", Key=MARKERS + "deleted/" + scope, Body=b"1")
        new = self.snapshot()
        prefix = PREFIX + scope + "/" + new
        self.assertEqual(self.s3.list_objects_v2(Bucket="vault", Prefix=prefix)["KeyCount"], 0)
        restore(self.s3, "vault", old, self.s3, "recovery-test")
        keys = self.s3.list_objects_v2(Bucket="recovery-test")["Contents"]
        self.assertEqual([obj["Key"] for obj in keys], ["applications/other/file.txt"])

    def test_interrupted_writer(self):
        marker = MARKERS + "writing/" + scope_for("resumes/user/r.pdf")
        self.s3.put_object(Bucket="vault", Key=marker, Body=b"previous")
        with self.assertRaises(ClientError):
            self.snapshot()
        head = self.s3.head_object

        def abandoned(**address):
            response = head(**address)
            if address["Key"] == marker:
                response["LastModified"] -= timedelta(hours=2)
            return response

        with patch.object(self.s3, "head_object", side_effect=abandoned):
            name = self.snapshot()
        restore(self.s3, "vault", name, self.s3, "recovery-test")
        self.assertEqual(self.s3.list_objects_v2(Bucket="vault", Prefix=marker)["KeyCount"], 0)

    def test_retention(self):
        self.s3.put_bucket_lifecycle_configuration(
            Bucket="vault", LifecycleConfiguration={"Rules": [
                dict(ID="expire", Filter={"Prefix": PREFIX}, Status="Enabled", Expiration={"Days": 90})]})
        with self.assertRaisesRegex(ValueError, "30-day"):
            self.snapshot()
        self.s3.put_bucket_versioning(Bucket="vault", VersioningConfiguration={"Status": "Enabled"})
        with self.assertRaisesRegex(ValueError, "versioned"):
            self.snapshot()

    def test_roundtrip(self):
        with patch.dict("os.environ", {"MOTO_S3_DEFAULT_MAX_KEYS": "1"}):
            name = self.snapshot()
        for key in self.files:
            self.s3.delete_object(Bucket="artifacts", Key=key)
        restore(self.s3, "vault", name, self.s3, "recovery-test")
        for key, expected in self.files.items():
            obj = self.s3.get_object(Bucket="recovery-test", Key=key)
            self.assertEqual((obj["Body"].read(), obj["ContentType"]), expected)
        for bucket in ("artifacts", "recovery-test"):
            with self.assertRaises(ValueError):
                restore(self.s3, "vault", name, self.s3, bucket)

    def test_live_frames_and_stale_listing(self):
        live = "applications/user/live/123.jpg"
        self.s3.put_object(Bucket="artifacts", Key=live, Body=b"ephemeral")
        key = "applications/other/file.txt"
        get = self.s3.get_object

        def replace_before_read(**address):
            if address["Key"] == key:
                self.s3.put_object(**address, Body=b"updated")
            return get(**address)

        with patch.object(self.s3, "get_object", side_effect=replace_before_read):
            name = self.snapshot()
        restore(self.s3, "vault", name, self.s3, "recovery-test")
        self.assertEqual(get(Bucket="recovery-test", Key=key)["Body"].read(), b"updated")
        self.assertEqual(self.s3.list_objects_v2(Bucket="recovery-test", Prefix=live)["KeyCount"], 0)

    def test_corruption(self):
        name = self.snapshot()
        self.s3.put_object(Bucket="vault", Key=PREFIX + scope_for("resumes/user/r.pdf") + "/" + name + "/0", Body=b"bad")
        with self.assertRaisesRegex(ValueError, "checksum"):
            restore(self.s3, "vault", name, self.s3, "recovery-test")

    def test_incomplete(self):
        with patch.object(self.s3, "get_object", side_effect=RuntimeError):
            with self.assertRaises(RuntimeError):
                self.snapshot()
        self.assertEqual(self.s3.list_objects_v2(Bucket="vault")["KeyCount"], 0)

    def test_public_access(self):
        self.s3.put_public_access_block(
            Bucket="vault", PublicAccessBlockConfiguration={"BlockPublicAcls": False})
        with self.assertRaisesRegex(ValueError, "public access"):
            self.snapshot()
