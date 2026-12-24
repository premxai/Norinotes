/**
 * Stands in for the file storage application forms upload to, on this computer. The browser is told to look for the
 * storage host here (`args`), so a form behaves as it does for a person and the file never leaves. `check` proves the
 * redirect works before anything is uploaded.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { Page } from "playwright";

const HERE = "upload-sink-on-this-computer";

export async function startUploadSink() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "upload-sink-"));
  // MSYS_NO_PATHCONV: Git Bash's openssl would read "/CN=" as a folder.
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-keyout", "key.pem", "-out", "cert.pem"], { cwd: dir, stdio: "ignore", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
  const state = { files: 0 };
  const server = createServer({ key: readFileSync(path.join(dir, "key.pem")), cert: readFileSync(path.join(dir, "cert.pem")) }, (req, res) => {
    const cors = { "access-control-allow-origin": req.headers.origin ?? "*", "access-control-allow-credentials": "true", "access-control-allow-headers": "*" };
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c)).on("end", () => {
      if (req.method !== "POST") { res.writeHead(200, cors).end(HERE); return; }
      state.files++;
      const body = Buffer.concat(chunks).toString("latin1");
      const field = (name: string) => new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r\\n]+)`).exec(body)?.[1];
      const key = field("key") ?? "file";
      res.writeHead(Number(field("success_action_status") ?? 204), { ...cors, "content-type": "application/xml" })
        .end(`<?xml version="1.0" encoding="UTF-8"?>\n<PostResponse><Location>https://${req.headers.host}/${encodeURIComponent(key)}</Location><Bucket>${String(req.headers.host).split(".")[0]}</Bucket><Key>${key}</Key><ETag>"0"</ETag></PostResponse>`);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    state,
    args: [`--host-resolver-rules=MAP *.amazonaws.com 127.0.0.1:${port}`, "--ignore-certificate-errors", "--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests"],
    isStorage: (host: string) => /\.amazonaws\.com$/i.test(host),
    async check(page: Page) {
      const said = await page.goto("https://check.s3.amazonaws.com/", { timeout: 10_000 }).then((r) => r?.text());
      if (said !== HERE) throw new Error("uploads would leave this computer: the storage address is not redirected");
    },
    async close() { server.closeAllConnections(); await new Promise((r) => server.close(r)); rmSync(dir, { recursive: true, force: true }); },
  };
}
