import { createHash } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { careerPoints, eq, resumeOriginals } from "@norinote/db";
import { makeApi, RESUME, type Api } from "./testkit.js";

const objects = new Map<string, Uint8Array>();
let api: Api;
let offline = false;
beforeAll(async () => {
  api = await makeApi({ files: {
    async put(key, bytes) {
      if (offline) throw new Error("Offline");
      objects.set(key, bytes);
    },
    async get(key) { return objects.get(key) ?? null; },
    async deleteObject(key) { objects.delete(key); },
    async deletePrefix(prefix) {
      if (offline) throw new Error("Offline");
      const before = objects.size;
      for (const key of objects.keys()) if (key.startsWith(prefix)) objects.delete(key);
      return before - objects.size;
    },
  } });
});
afterAll(() => api.close());

const base = "/api/profile/originals";
function upload(cookie: string, text: string) {
  const form = new FormData();
  form.append("file", new File([text], "Ada's CV.txt", { type: "text/plain" }));
  return api.call("POST", "/api/profile/resume-file", { cookie, form });
}

it("isolates encrypted originals, preserves exact bytes and removes only the requested versions", async () => {
  const { cookie, user } = await api.signup("originals@example.com");
  const other = await api.signup("separate@example.com");
  const first = "\uFEFF" + RESUME.replaceAll("\n", "\r\n") + "  ";
  expect((await upload(cookie, first)).status).toBe(200);
  expect((await upload(cookie, RESUME)).status).toBe(200);
  const list = async () => (await api.call("GET", base, { cookie })).json;
  const versions = await list();
  expect(versions).toMatchObject([{ version: 2 }, { version: 1, byteSize: Buffer.byteLength(first) }]);
  expect(versions[1]).not.toHaveProperty("fileKey");
  const id = versions[1].id;
  const url = base + "/" + id;
  const key = `resumes/${user.id}/originals/${id}/original.enc`;
  const encrypted = objects.get(key)!;
  expect(Buffer.from(encrypted).includes(Buffer.from("Analytical Engines"))).toBe(false);
  const [row] = await api.db.select().from(resumeOriginals).where(eq(resumeOriginals.id, id));
  expect(row?.sha256).toBe(createHash("sha256").update(first).digest("hex"));
  const points = await api.db.select().from(careerPoints).where(eq(careerPoints.userId, user.id));
  expect(points.some((p) => p.sourceRef === "Resume v2")).toBe(true);

  expect((await api.call("GET", base, { cookie: other.cookie })).json).toEqual([]);
  for (const method of ["GET", "DELETE"]) {
    expect((await api.call(method, url)).status).toBe(401);
    expect((await api.call(method, url, { cookie: other.cookie })).status).toBe(404);
  }
  const download = await api.app.request(url, { headers: { cookie } });
  expect(download.headers.get("cache-control")).toContain("no-store");
  expect(download.headers.get("content-disposition")).toContain("attachment");
  expect(Buffer.from(await download.arrayBuffer())).toEqual(Buffer.from(first));
  objects.set(key, encrypted.slice(1));
  expect((await api.call("GET", url, { cookie })).status).toBe(500);
  objects.set(key, encrypted);

  expect((await api.call("DELETE", base + "/" + versions[0].id, { cookie })).status).toBe(200);
  expect(objects.size).toBe(1);
  expect((await api.call("GET", base + "/" + versions[0].id, { cookie })).status).toBe(404);
  expect((await upload(cookie, RESUME)).status).toBe(200);
  expect(await list()).toMatchObject([{ version: 3 }, { version: 1 }]);
  expect((await upload(other.cookie, RESUME)).status).toBe(200);
  expect((await api.call("DELETE", "/api/auth/account", { cookie, body: { confirm: user.email } })).status).toBe(200);
  expect([...objects.keys()]).toEqual([expect.stringContaining(`resumes/${other.user.id}/originals/`)]);
  expect(await api.db.select().from(resumeOriginals).where(eq(resumeOriginals.userId, user.id))).toEqual([]);
});

it("does not create a version on paste, invalid input or storage failure and allows a failed delete to be retried", async () => {
  const { cookie } = await api.signup("retry-original@example.com");
  expect((await api.call("POST", "/api/profile/resume", { cookie, body: { text: RESUME } })).status).toBe(200);
  expect((await upload(cookie, "junk")).status).toBe(422);
  offline = true;
  expect((await upload(cookie, RESUME)).status).toBe(500);
  expect((await api.call("GET", base, { cookie })).json).toEqual([]);
  offline = false;
  expect((await upload(cookie, RESUME)).status).toBe(200);
  const [file] = (await api.call("GET", base, { cookie })).json;
  expect(file.version).toBe(1);
  const url = base + "/" + file.id;
  offline = true;
  expect((await api.call("DELETE", url, { cookie })).status).toBe(500);
  offline = false;
  expect((await api.call("GET", url, { cookie })).status).toBe(200);
  expect((await api.call("DELETE", url, { cookie })).status).toBe(200);
});
