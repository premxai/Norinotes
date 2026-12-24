import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { eq, jobs } from "@norinote/db";
import type { fillJobDescription } from "@norinote/ingest";
import { makeApi, seedJob, type Api } from "./testkit.js";

/** Opening a job that was stored without its text (POST /api/jobs/:id/description). */
const fill = vi.fn<typeof fillJobDescription>();
let api: Api;
let cookie: string;
beforeAll(async () => {
  api = await makeApi({ fillDescription: fill });
  cookie = (await api.signup("reader@example.com")).cookie;
});
afterAll(() => api.close());
beforeEach(() => { fill.mockReset(); });

async function bare() {
  const { job } = await seedJob(api.db, { title: "Engineer", company: `Bare ${Math.random()}` });
  await api.db.update(jobs).set({ descriptionText: "" }).where(eq(jobs.id, job.id));
  return job.id;
}
const open = (id: string) => api.call("POST", `/api/jobs/${id}/description`, { cookie, body: {} });

it("reads the text once for everybody who opens the job, and keeps it", async () => {
  const id = await bare();
  fill.mockImplementation(async (db) => {
    await new Promise((r) => setTimeout(r, 30));
    await db.update(jobs).set({ descriptionText: "The whole text." }).where(eq(jobs.id, id));
    return "filled";
  });
  const both = await Promise.all([open(id), open(id)]);
  expect(both.map((r) => r.json)).toEqual([{ state: "ready", descriptionText: "The whole text." }, { state: "ready", descriptionText: "The whole text." }]);
  expect((await open(id)).json.state).toBe("ready");
  expect(fill).toHaveBeenCalledTimes(1);
});

it("says so when the posting is gone or cannot be read, and tries again the next time", async () => {
  const id = await bare();
  fill.mockResolvedValueOnce("gone").mockResolvedValueOnce("unsupported").mockRejectedValueOnce(new Error("403"));
  expect((await open(id)).json).toEqual({ state: "gone" });
  expect((await open(id)).json).toEqual({ state: "unavailable" });
  expect(await open(id)).toMatchObject({ status: 200, json: { state: "unavailable" } });
  expect(fill).toHaveBeenCalledTimes(3);
});

it("needs a signed-in person and a job that exists", async () => {
  const id = await bare();
  expect((await api.call("POST", `/api/jobs/${id}/description`, { body: {} })).status).toBe(401);
  expect((await open("00000000-0000-4000-8000-000000000000")).status).toBe(404);
  expect(fill).not.toHaveBeenCalled();
});
