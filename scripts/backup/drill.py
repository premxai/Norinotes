"""Cross-runtime deletion drill against a disposable loopback S3 emulator."""
import logging
import os
import subprocess

import boto3
from moto.server import ThreadedMotoServer

from artifacts import PREFIX, backup, restore, scope_for


def drill(endpoint):
    s3 = boto3.client("s3", endpoint_url=endpoint, region_name="us-east-1",
                      aws_access_key_id="test", aws_secret_access_key="test")
    for bucket in ("artifacts", "vault", "recovery-test"):
        s3.create_bucket(Bucket=bucket)
    s3.put_public_access_block(
        Bucket="vault", PublicAccessBlockConfiguration=dict(
            BlockPublicAcls=True, IgnorePublicAcls=True,
            BlockPublicPolicy=True, RestrictPublicBuckets=True))
    s3.put_bucket_lifecycle_configuration(
        Bucket="vault", LifecycleConfiguration={"Rules": [
            dict(ID="expire", Filter={"Prefix": PREFIX}, Status="Enabled", Expiration={"Days": 30})]})
    for key in ("resumes/gone/originals/v1/file.pdf", "resumes/gone/tailored.pdf",
                "applications/gone/file.png", "old.zip", "resumes/stays/r.pdf"):
        s3.put_object(Bucket="artifacts", Key=key, Body=b"synthetic", ContentType="application/pdf")
    first = backup(s3, s3, "vault")
    backup(s3, s3, "vault")
    subprocess.run(["node", "--import", "tsx", "--input-type=module", "-e", """
        import { purgeArtifactBackups } from "./packages/shared/src/files.ts";
        const send = globalThis.fetch;
        globalThis.fetch = async (req) => {
          const url = new URL(req.url);
          return send(process.env.LOOPBACK + url.pathname + url.search, {
            method: req.method, headers: req.headers, body: req.body && await req.arrayBuffer(),
            redirect: "error",
          });
        };
        await purgeArtifactBackups("gone", ["old.zip"], {
          BACKUP_BUCKET: "vault", BACKUP_REGION: "us-east-1",
          BACKUP_ACCESS_KEY_ID: "test", BACKUP_SECRET_ACCESS_KEY: "test",
        });
    """], check=True, env={**os.environ, "LOOPBACK": endpoint})
    # Even an orphaned source object must not be copied again.
    backup(s3, s3, "vault")
    for key in ("resumes/gone/r.pdf", "old.zip"):
        assert not s3.list_objects_v2(Bucket="vault", Prefix=PREFIX + scope_for(key) + "/")["KeyCount"]
    restore(s3, "vault", first, s3, "recovery-test")
    assert [o["Key"] for o in s3.list_objects_v2(Bucket="recovery-test")["Contents"]] == ["resumes/stays/r.pdf"]


if __name__ == "__main__":
    logging.getLogger("werkzeug").setLevel(logging.ERROR)
    server = ThreadedMotoServer(ip_address="127.0.0.1", port=0, verbose=False)
    server.start()
    try:
        drill("http://127.0.0.1:" + str(server.get_host_and_port()[1]))
    finally:
        server.stop()
