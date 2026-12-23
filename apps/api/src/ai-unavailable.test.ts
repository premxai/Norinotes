import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createFakeProvider, recordUsage, setAiLogger, setProvider } from "@norinote/ai";
import { careerPointEmbeddings, careerPoints, eq, profiles } from "@norinote/db";
import { RESUME_READ_BASIC } from "@norinote/graph";
import { makeApi, RESUME as FULL_RESUME, type Api } from "./testkit.js";

let api: Api;
beforeAll(async () => {
  setAiLogger(() => undefined);
  api = await makeApi();
});
afterAll(() => api.close());
afterEach(() => setProvider(null));

const RESUME = FULL_RESUME;
const KEYWORDS = "SKILLS\nKubernetes, Terraform, Python";

it("refuses context-free or unreadable replacements without model calls or losing the prior graph", async () => {
  const provider = createFakeProvider();
  const chat = vi.spyOn(provider, "chat");
  setProvider(provider);
  const { cookie, user } = await api.signup("context@example.com");
  const paste = (text: string) => api.call("POST", "/api/profile/resume", { cookie, body: { text } });
  const licence = "LICENSES\nRegistered Nurse (RN), Minnesota expires 2028";
  expect((await paste(licence)).status).toBe(200);
  const saved = () => api.db.select().from(careerPoints).where(eq(careerPoints.userId, user.id));
  const before = await saved();
  expect(before.some((p) => p.kind === "certification")).toBe(true);
  expect((await paste(" ".repeat(30))).status).toBe(400);
  expect((await paste(KEYWORDS)).status).toBe(422);
  expect((await paste("EXPERIENCE\nKubernetes")).status).toBe(422);
  expect((await paste("EXPERIENCE\nPython | Kubernetes | Docker")).status).toBe(422);
  expect((await paste("PROJECTS\nPython | Kubernetes | Docker")).status).toBe(422);
  for (const text of ["\0" + RESUME, RESUME + "a".repeat(200_000)]) {
    const form = new FormData();
    form.append("file", new File([text], "resume.txt", { type: "text/plain" }));
    expect((await api.call("POST", "/api/profile/resume-file", { cookie, form })).status).toBe(422);
  }
  expect(await saved()).toEqual(before);
  expect((await api.call("GET", "/api/me", { cookie })).json.profile.rawResumeText).toBe(licence);
  expect((await paste("PROJECTS\nPython | Kubernetes\n- Built a tracker for the city bus system.")).status).toBe(200);
  expect((await paste("PROJECTS\nTransit Map: Built a live tracker for city buses")).status).toBe(200);
  expect((await saved()).some((p) => p.kind === "project" && p.title === "Transit Map")).toBe(true);
  expect((await paste(RESUME + "\nTerraform")).status).toBe(200);
  expect((await saved()).some((p) => p.skills.includes("Terraform"))).toBe(false);
  expect(chat).not.toHaveBeenCalled();
});

it("saves a structured resume and queues refinement without waiting on either provider endpoint", async () => {
  const provider = createFakeProvider();
  const chat = vi.spyOn(provider, "chat");
  const embed = vi.spyOn(provider, "embed");
  setProvider(provider);
  const { cookie, user } = await api.signup("fast@example.com");
  const form = new FormData();
  form.append("file", new File([FULL_RESUME], "resume.txt", { type: "text/plain" }));
  for (const res of [
    await api.call("POST", "/api/profile/resume", { cookie, body: { text: FULL_RESUME } }),
    await api.call("POST", "/api/profile/resume-file", { cookie, form }),
    await api.call("PUT", "/api/onboarding", { cookie, body: { step: "resume", data: { text: FULL_RESUME } } }),
  ]) {
    expect(res.status).toBe(200);
    expect(res.json.note).toContain("background");
    expect((res.json.resume ?? res.json).nodesCreated).toBeGreaterThan(0);
  }
  expect(chat).not.toHaveBeenCalled();
  expect(embed).not.toHaveBeenCalled();
  expect(api.queuedOf("match.user").filter((q) => q.payload.userId === user.id && q.payload.refineResume)).toHaveLength(3);
  const [profile] = await api.db.select().from(profiles).where(eq(profiles.userId, user.id));
  expect(profile!.preferences[RESUME_READ_BASIC]).toBe(true);
});

it("does not replace the graph when today's AI allowance is exhausted", async () => {
  const { cookie, user } = await api.signup("over-budget@example.com");
  await recordUsage(api.db, user.id, "gpt-4.1-mini", { promptTokens: 300_000, completionTokens: 0 });
  const res = await api.call("POST", "/api/profile/resume", { cookie, body: { text: FULL_RESUME } });
  expect(res.status).toBe(429);
  expect(await pointCount(user.id)).toBe(0);
});

const NOTE = "Saved. Nori will read the details in the background.";

/** The vendor rejects the key: a 401 on every chat and embeddings call, as seen in the local smoke run. */
function rejectedKey() {
  const fail = () => Promise.reject(Object.assign(new Error("401 Incorrect API key provided: sk-proj-SECRET"), { status: 401 }));
  setProvider({ name: "rejected-key", chat: fail, embed: fail });
}

const embeddedCount = async (userId: string) => (await api.db.select().from(careerPointEmbeddings).where(eq(careerPointEmbeddings.userId, userId))).length;
const pointCount = async (userId: string) => (await api.db.select().from(careerPoints).where(eq(careerPoints.userId, userId))).length;

describe("resume routes when the AI service rejects our key (401)", () => {
  it("PUT /api/onboarding step resume saves the points and answers 200 with a note, not 500", async () => {
    rejectedKey();
    const { cookie, user } = await api.signup("onboard-401@example.com");
    const res = await api.call("PUT", "/api/onboarding", { cookie, body: { step: "resume", data: { text: RESUME } } });
    expect(res.status).toBe(200);
    expect(res.json.step).toBe("contact");
    expect(res.json.note).toBe(NOTE);
    expect(res.json.resume).toMatchObject({ usedLLM: false });
    expect(res.json.resume.nodesCreated).toBeGreaterThan(0);
    expect(await pointCount(user.id)).toBeGreaterThan(3);
    expect(await embeddedCount(user.id)).toBe(0);
    // The shortlist rebuild is still queued; embedding is retried there.
    expect(api.queuedOf("match.user").some((q) => q.payload.userId === user.id)).toBe(true);
    // The profile still got the contact details from the resume.
    const me = await api.call("GET", "/api/me", { cookie });
    expect(me.json.profile.email).toBe("ada@example.com");
  });

  it("records that the resume was read with basic parsing, so the worker reads it again, including a subsequent upload with a healthy provider", async () => {
    rejectedKey();
    const { cookie, user } = await api.signup("basic-flag@example.com");
    await api.call("POST", "/api/profile/resume", { cookie, body: { text: RESUME } });
    const prefs = async () => (await api.db.select({ p: profiles.preferences }).from(profiles).where(eq(profiles.userId, user.id)))[0]!.p;
    expect(await prefs()).toMatchObject({ [RESUME_READ_BASIC]: true });

    setProvider(createFakeProvider());
    await api.call("POST", "/api/profile/resume", { cookie, body: { text: RESUME } });
    expect(await prefs()).toMatchObject({ [RESUME_READ_BASIC]: true });
  });

  it("without OPENAI_API_KEY outside tests: basic parsing with the note and the re-read flag, no embeddings", async () => {
    const { cookie, user } = await api.signup("no-key@example.com");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VITEST", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    try {
      const res = await api.call("POST", "/api/profile/resume", { cookie, body: { text: RESUME } });
      expect(res.status).toBe(200);
      expect(res.json.note).toBe(NOTE);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(await pointCount(user.id)).toBeGreaterThan(3);
    expect(await embeddedCount(user.id)).toBe(0);
    const [row] = await api.db.select({ p: profiles.preferences }).from(profiles).where(eq(profiles.userId, user.id));
    expect(row!.p).toMatchObject({ [RESUME_READ_BASIC]: true });
  });

  it("POST /api/profile/resume and /resume-file answer 200 with the same note", async () => {
    rejectedKey();
    const { cookie, user } = await api.signup("paste-401@example.com");
    const res = await api.call("POST", "/api/profile/resume", { cookie, body: { text: RESUME } });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ usedLLM: false, note: NOTE });
    expect(res.json.nodesCreated).toBeGreaterThan(0);
    expect(await embeddedCount(user.id)).toBe(0);

    const form = new FormData();
    form.append("file", new File([RESUME], "resume.txt", { type: "text/plain" }));
    const file = await api.call("POST", "/api/profile/resume-file", { cookie, form });
    expect(file.status).toBe(200);
    expect(file.json.note).toBe(NOTE);
  });

  it("other AI failures (server error, rate limit, network) are not a 500 either", async () => {
    for (const [i, make] of [
      () => Object.assign(new Error("boom"), { status: 503 }),
      () => Object.assign(new Error("slow down"), { status: 429 }),
      () => Object.assign(new Error("socket"), { code: "ECONNRESET" }),
    ].entries()) {
      const fail = () => Promise.reject(make());
      setProvider({ name: "down", chat: fail, embed: fail });
      const { cookie } = await api.signup(`down-${i}@example.com`);
      const res = await api.call("POST", "/api/profile/resume", { cookie, body: { text: RESUME } });
      expect(res.status).toBe(200);
      expect(res.json.note).toBe(NOTE);
    }
  });

  it("POST /api/graph/facts records the fact with a note instead of failing", async () => {
    rejectedKey();
    const { cookie, user } = await api.signup("fact-401@example.com");
    const res = await api.call("POST", "/api/graph/facts", { cookie, body: { text: "I mentored four interns and cut build times by 40%." } });
    expect(res.status).toBe(200);
    expect(res.json.nodesCreated).toBeGreaterThan(0);
    expect(res.json.note).toMatch(/AI service is available/);
    expect(await pointCount(user.id)).toBe(1);
    expect(api.queuedOf("match.user").some((q) => q.payload.userId === user.id)).toBe(true);
  });

  it("even with a healthy provider, detailed reading is pending", async () => {
    setProvider(createFakeProvider());
    const { cookie } = await api.signup("healthy@example.com");
    const res = await api.call("POST", "/api/profile/resume", { cookie, body: { text: RESUME } });
    expect(res.status).toBe(200);
    expect(res.json.note).toBe(NOTE);
    const step = await api.call("PUT", "/api/onboarding", { cookie, body: { step: "resume", data: { text: RESUME } } });
    expect(step.status).toBe(200);
    expect(step.json.note).toBe(NOTE);
  });
});
