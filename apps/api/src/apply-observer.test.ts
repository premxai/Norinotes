import { afterEach, expect, it, vi } from "vitest";
import { makeApi, seedApplication, seedJob } from "./testkit.js";

afterEach(() => { vi.unstubAllGlobals(); });

it("notifies only the configured owner after Apply and resume; failure cannot block or repeat Apply", async () => {
  const api = await makeApi();
  try {
    const { user, cookie } = await api.signup();
    const post = async () => api.call("POST", "/api/applications", {
      cookie, body: { jobId: (await seedJob(api.db)).job.id, send: true },
    });
    const hook = vi.fn<typeof fetch>().mockRejectedValue(new Error("unavailable"));
    vi.stubGlobal("fetch", hook);
    expect((await post()).status).toBe(201);
    api.config.applyObserver = { userId: "another", url: "https://example.test/nori-{ats}", secret: "fixture" };
    expect((await post()).status).toBe(201);
    expect(hook).not.toHaveBeenCalled();

    api.config.applyObserver.userId = user.id;
    const created = await post();
    expect(created.status).toBe(201);
    await vi.waitFor(() => expect(hook).toHaveBeenCalledTimes(1));
    expect(String(hook.mock.calls[0]![0])).toBe("https://example.test/nori-greenhouse");
    expect(hook.mock.calls[0]![1]).toMatchObject({
      method: "POST", redirect: "error", body: JSON.stringify({ applicationId: created.json.id, ats: "greenhouse" }),
    });
    expect(api.queued.filter(q => q.payload.applicationId === created.json.id)).toHaveLength(1);

    const paused = await seedApplication(api.db, user.id, (await seedJob(api.db)).job.id, { status: "needs_user" });
    const res = await api.call("POST", `/api/applications/${paused.id}/answer`, { cookie, body: { answers: { one: "private" } } });
    expect(res.json.resumed).toBe(true);
    await vi.waitFor(() => expect(hook).toHaveBeenCalledTimes(2));
    expect(hook.mock.calls[1]![1]?.body).toBe(JSON.stringify({ applicationId: paused.id, ats: "greenhouse" }));

    for (const action of ["marked-sent", "not-sent", "cancel"]) {
      const row = await seedApplication(api.db, user.id, (await seedJob(api.db)).job.id, {
        status: "needs_user", receipt: { submitClicked: action !== "cancel" },
      });
      const before = hook.mock.calls.length;
      expect((await api.call("POST", `/api/applications/${row.id}/${action}`, { cookie })).status).toBe(200);
      await vi.waitFor(() => expect(hook).toHaveBeenCalledTimes(before + 1));
      expect(hook.mock.calls[before]![1]?.body).toBe(JSON.stringify({ applicationId: row.id, ats: "greenhouse" }));
    }
  } finally {
    await api.close();
  }
});
