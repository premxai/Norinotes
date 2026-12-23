import unittest
from unittest.mock import patch

import boto3
from moto import mock_aws

from artifacts import PREFIX, backup, restore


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
        self.files = {"user/a & b+%.pdf": (b"%PDF\x00\xff", "application/pdf"),
                      "nested/test/file.txt": (b"hello", "text/plain")}
        for key, (body, mime) in self.files.items():
            self.s3.put_object(Bucket="artifacts", Key=key, Body=body, ContentType=mime)

    def snapshot(self):
        backup(self.s3, self.s3, "vault")
        objects = self.s3.list_objects_v2(Bucket="vault")["Contents"]
        return objects[0]["Key"].removeprefix(PREFIX).split("/")[0]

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
        key = "nested/test/file.txt"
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
        self.s3.put_object(Bucket="vault", Key=PREFIX + name + "/0", Body=b"bad")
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
