/** The extension's Apply on any job page (docs/one-click.md). */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createFakeProvider, setProvider, type ChatRequest } from "@norinote/ai";
import { applications, applicationSends, careerPoints, eq, jobs, profiles, savedJobs } from "@norinote/db";
import { reviewAnswers } from "@norinote/apply";
import { PRIVATE_JOB, UnsupportedJobUrlError } from "@norinote/ingest";
import { postingOf, sameJob } from "./routes/extension.js";
import { makeApi, seedApplication, seedJob, type Api } from "./testkit.js";

const ID = "33333333-3333-4333-8333-333333333333", LEVER = `https://jobs.lever.co/acme/${ID}`;
let api: Api, cookie: string, userId: string, n = 0;
let read: string[], seenBy: unknown[];

beforeAll(async () => {
  api = await makeApi({
    config: { allowRealSubmit: true },
    addPage: async (db, _user, url, seen) => {
      seenBy.push(seen);
      if (!seen) throw new UnsupportedJobUrlError("Nori could not find a job on this page.");
      const { job } = await seedJob(db, { title: seen.title, company: seen.company });
      await db.update(jobs).set({ atsType: "careers-site", externalId: PRIVATE_JOB + url, applyUrl: url }).where(eq(jobs.id, job.id));
      return { job: { ...job, atsType: "careers-site" as const, applyUrl: url }, created: true };
    },
    addJob: async (db, url) => {
      read.push(url);
      if (url.includes("unknown")) throw new UnsupportedJobUrlError("That link is not a job posting Nori can read.");
      const atsType = url.includes("lever") ? "lever" as const : "workable" as const;
      const [known] = await db.select().from(jobs).where(eq(jobs.applyUrl, url));
      if (known) return { job: known, created: false };
      const { job } = await seedJob(db, { title: "Backend Engineer", company: "Acme" });
      await db.update(jobs).set({ atsType, applyUrl: url }).where(eq(jobs.id, job.id));
      return { job: { ...job, atsType, applyUrl: url }, created: true };
    },
  });
});
afterAll(() => api.close());
beforeEach(async () => {
  [read, seenBy] = [[], []];
  const person = await api.signup(`extension-${++n}@example.com`);
  [cookie, userId] = [person.cookie, person.user.id];
});
const apply = (body: object) => api.call("POST", "/api/extension/apply", { cookie, body });
const mine = () => api.db.select().from(applications).where(eq(applications.userId, userId));

describe("which job a page is about", () => {
  const gh = "https://boards.greenhouse.io/embed/job_app?for=acme&token=4012345";
  it("is its own address, or the one job it leads to", () => {
    expect(postingOf(`${LEVER}/apply?utm=x`, [gh])).toMatchObject({ ats: "lever" });
    expect(postingOf("https://acme.example/careers/engineer", [gh, gh + "&x=1", "https://acme.example/about"])).toMatchObject({ ats: "greenhouse", id: "4012345" });
    expect(postingOf("https://acme.example/careers/engineer", ["https://boards.greenhouse.io/acme"])).toBeNull();
  });
  it("is never picked from a list, unless the address names it", () => {
    const other = gh.replace("4012345", "4099999");
    expect(() => postingOf("https://acme.example/careers", [gh, other])).toThrow("several jobs");
    expect(postingOf("https://acme.example/careers?gh_jid=4099999", [gh, other])).toMatchObject({ url: other });
  });
});

describe("the page and the link name the same job", () => {
  it.each([
    ["Backend Engineer at Acme (Remote)", "Backend Engineer"], ["Sr. Backend Engineer", "Senior Backend Engineer, Payments"], ["Head of People", "Head of People"],
  ])("%s / %s", (page, title) => expect(sameJob(page, title)).toBe(true));
  it.each([
    ["Senior Software Engineer, Payments", "Software Engineer, Android"], ["Software Engineer, Payments", "Software Engineer, Android"], ["Software Engineer", "Senior Software Engineer"],
    ["How we hire engineers: the interview guide", "Head of the People team"], ["", "Backend Engineer"], ["Senior", "Senior Backend Engineer"], ["Join us", "Backend Engineer"],
  ])("not %s / %s", (page, title) => expect(sameJob(page, title)).toBe(false));
});

describe("Apply on a job page", () => {
  it("asks once, makes nothing before the yes, and is then one press", async () => {
    expect((await apply({ url: LEVER, title: "Backend Engineer" })).json).toEqual({ state: "agree" });
    expect([read, await mine()]).toEqual([[], []]);
    const res = await apply({ url: LEVER, title: "Backend Engineer", agreed: true });
    expect(res).toMatchObject({ status: 200, json: { state: "added", auto: true, title: "Backend Engineer", company: "Acme" } });
    const [app] = await mine();
    expect(app).toMatchObject({ id: res.json.id, approvedAt: expect.any(Date) });
    expect(await api.db.select().from(applicationSends).where(eq(applicationSends.applicationId, app!.id))).toHaveLength(1);
    expect(await api.db.select().from(savedJobs).where(eq(savedJobs.userId, userId))).toHaveLength(1);
    // Again, by a second press or from another tab: the same application.
    expect((await apply({ url: LEVER, title: "Backend Engineer" })).json).toMatchObject({ state: "already", id: app!.id });
    expect(await mine()).toHaveLength(1);
  });

  it("paused is the person's own no: Apply does not turn it on again", async () => {
    await api.call("PUT", "/api/sending", { cookie, body: { mode: "paused" } });
    expect((await apply({ url: LEVER, agreed: true })).status).toBe(200);
    expect((await api.call("GET", "/api/sending", { cookie })).json.mode).toBe("paused");
  });

  it("on another job system the person sends it themselves: nothing to agree to, nothing in line", async () => {
    const res = await apply({ url: "https://apply.workable.com/acme/j/ABCDEF1234/", title: "Backend Engineer" });
    expect(res).toMatchObject({ status: 200, json: { state: "added", auto: false } });
    expect(await api.db.select().from(applicationSends).where(eq(applicationSends.applicationId, res.json.id))).toEqual([]);
    expect((await api.call("GET", "/api/sending", { cookie })).json.mode).toBe("off");
  });

  it("a link to a job with another name is not what the person reads", async () => {
    await api.call("PUT", "/api/sending", { cookie, body: { mode: "on" } });
    const res = await apply({ url: "https://acme.example/careers/chef", links: [LEVER], title: "Pastry Chef" });
    expect(res).toMatchObject({ status: 422, json: { error: expect.stringContaining("which job") } });
    expect(await mine()).toEqual([]);
    expect((await apply({ url: "https://acme.example/careers/backend", links: [LEVER], title: "Backend Engineer (Remote) at Acme" })).status).toBe(200);
  });

  it("does not read LinkedIn, Indeed or Glassdoor, and says so for a page that is no job", async () => {
    for (const url of ["https://www.linkedin.com/jobs/view/1", "https://uk.indeed.com/viewjob?jk=1", "https://www.glassdoor.co.uk/job/1"]) {
      expect(await apply({ url, links: [LEVER], agreed: true })).toMatchObject({ status: 422, json: { error: "Nori does not read this site" } });
    }
    expect(read).toEqual([]);
    expect((await apply({ url: "https://acme.example/unknown" })).status).toBe(422);
  });

  it("a page only the person can read: Nori takes the job from what they see, and nobody else can open it", async () => {
    const posting = { title: "Pastry Chef", company: "Old Bakery", description: "Bake bread." };
    const res = await apply({ url: "https://bakery.example/unknown/7", title: "Pastry Chef", posting });
    expect(res).toMatchObject({ status: 200, json: { state: "added", auto: false, title: "Pastry Chef", company: "Old Bakery" } });
    expect(seenBy).toEqual([posting]);
    const [app] = await mine();
    expect((await api.call("GET", `/api/jobs/${app!.jobId}`, { cookie })).status).toBe(200);
    const other = await api.signup(`extension-other-${n}@example.com`);
    expect((await api.call("GET", `/api/jobs/${app!.jobId}/preview`, { cookie: other.cookie })).status).toBe(404);
    expect((await api.call("POST", `/api/jobs/${app!.jobId}/save`, { cookie: other.cookie })).status).toBe(404);
    expect((await api.call("POST", `/api/jobs/${app!.jobId}/description`, { cookie: other.cookie })).status).toBe(404);
    expect((await api.call("GET", `/api/jobs/${app!.jobId}`, { cookie: other.cookie })).status).toBe(404);
  });

  it("is only for someone signed in", async () => {
    expect((await api.call("POST", "/api/extension/apply", { body: { url: LEVER } })).status).toBe(401);
  });
});

describe("questions Nori first sees on the employer's page", () => {
  const FACT = "Built payment APIs in TypeScript serving 2 million requests per day", SAID = "I built payment APIs in TypeScript serving 2 million requests per day.";
  const q = (text: string, type = "textarea", options: string[] = []) => ({ text, type, options });
  const BUILT = q("What did you build most recently?"), VISA = q("What is your visa status?", "text"), PAY = q("What are your salary expectations?", "text");
  let written = 0;
  beforeEach(() => {
    written = 0;
    setProvider(createFakeProvider({ chat: (req: ChatRequest) => {
      if (req.jsonSchema?.name !== "long_answers") return { fields: [] };
      written++;
      const { questions } = JSON.parse(req.messages.at(-1)!.content) as { questions: { key: string }[] };
      return { answers: questions.map(({ key }) => ({ key, answerable: true, need: { text: "", support: "" }, examples: [{ text: SAID, support: FACT }], tie: { text: "", support: "" } })) };
    } }));
  });
  afterAll(() => setProvider(null));

  async function open(preferences: Record<string, unknown> = {}) {
    const { job } = await seedJob(api.db, { title: "Backend Engineer", company: "Acme" });
    await api.db.update(jobs).set({ atsType: "careers-site", externalId: `page:${n}`, applyUrl: `https://acme.example/jobs/${n}` }).where(eq(jobs.id, job.id));
    await api.db.insert(careerPoints).values({ userId, kind: "role", title: "Engineer", org: "Globex", text: FACT, startDate: "2022-01" });
    await api.db.insert(profiles).values({ userId, preferences }).onConflictDoUpdate({ target: profiles.userId, set: { preferences } });
    return (await seedApplication(api.db, userId, job.id, { status: "needs_user", answers: {} })).id;
  }
  const answers = (id: string, questions: object[], more: object = {}, as = cookie) => api.call("POST", "/api/extension/answers", { cookie: as, body: { id, questions, ...more } });
  const app = async (id: string) => (await api.db.select().from(applications).where(eq(applications.id, id)))[0]!;

  it("are answered once, kept on the application, and what is the person's stays theirs", async () => {
    const id = await open();
    const res = await answers(id, [BUILT, VISA, PAY, q("Enter your password", "text")]);
    expect(res).toMatchObject({ status: 200, json: { answers: { [`field:${BUILT.text}`]: SAID, [`field:${PAY.text}`]: "Negotiable" } } });
    expect(Object.keys(res.json.answers)).toHaveLength(2);
    const kept = await app(id);
    expect(kept.answers).toMatchObject(res.json.answers);
    expect(reviewAnswers(kept)).toEqual([
      expect.objectContaining({ text: BUILT.text, value: SAID, group: "drafted", noriWrote: true }),
      expect.objectContaining({ text: VISA.text, value: "", group: "ask" }), expect.objectContaining({ text: PAY.text, value: "Negotiable" }),
    ]);
    expect(kept.status).toBe("needs_user");
    // The page loads again: the same words, and nothing is written twice.
    expect((await answers(id, [BUILT])).json.answers).toEqual({ [`field:${BUILT.text}`]: SAID });
    expect(written).toBe(1);
  });

  it("someone who reads what Nori writes first gets no text here", async () => {
    const id = await open({ sending: { mode: "on", showWritten: true } });
    expect((await answers(id, [BUILT, PAY])).json.answers).toEqual({ [`field:${PAY.text}`]: "Negotiable" });
    expect(written).toBe(0);
  });

  it("no text where the employer wants none from an AI, nor for what the preparation left to the person", async () => {
    const onPage = await open();
    expect((await answers(onPage, [BUILT, PAY], { noAi: true })).json.answers).toEqual({ [`field:${PAY.text}`]: "Negotiable" });
    for (const receipt of [{ prepared: { noAi: true } }, { leftForPage: [BUILT.text + "*"] }]) {
      const [app] = await api.db.update(applications).set({ receipt, answers: {} }).where(eq(applications.id, onPage)).returning();
      expect((await answers(app!.id, [BUILT, PAY])).json.answers).toEqual({ [`field:${PAY.text}`]: "Negotiable" });
    }
    expect(written).toBe(0);
  });

  it("only for the person's own application, and for the tab that sends it", async () => {
    const id = await open(), other = await api.signup(`extension-asks-${n}@example.com`);
    expect((await answers(id, [BUILT], {}, other.cookie)).status).toBe(404);
    expect((await answers(id, [BUILT], { lease: "44444444-4444-4444-8444-444444444444" })).status).toBe(409);
    await api.db.update(applications).set({ status: "ready_to_finish", approvedAt: new Date() }).where(eq(applications.id, id));
    await api.db.insert(applicationSends).values({ applicationId: id, userId });
    expect((await answers(id, [BUILT])).status).toBe(409);
    expect(written).toBe(0);
  });
});
