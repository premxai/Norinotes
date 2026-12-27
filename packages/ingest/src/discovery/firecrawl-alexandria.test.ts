import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { boardCandidates, firecrawlUsage, jobs, savedJobs, users } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { JobNotFoundError } from "../add-job.js";
import { RobotsDisallowedError } from "../robots.js";
import { UnsafeUrlError } from "../ssrf.js";
import { addFirecrawlJob, addPageJob, CreditLimitError, discoverHirebase, enrichLinkedIn } from "./firecrawl-alexandria.js";

let t: TestDb;
let userId: string;
const now = new Date("2026-12-04T12:00:00Z");
const lookup = async () => ["93.184.216.34"];
const page = "https://employer.test/jobs/42";
const endpoint = "https://api.firecrawl.dev/v2/scrape";
const json = { company: "Example", title: "Engineer", description: "Build things", location: "Austin, TX", pay: "$120k", applyUrl: "/apply" };

beforeAll(async () => { t = await createTestDb(); });
afterAll(() => t.close());
beforeEach(async () => {
  vi.stubEnv("FIRECRAWL_API_KEY", "fixture");
  vi.stubEnv("ALEXANDRIA_THIN_LANE_ENABLED", "true");
  vi.stubEnv("ALEXANDRIA_DAILY_CREDIT_CAP", "20");
  await t.db.delete(users);
  const [u] = await t.db.insert(users).values({ email: "reader@example.test", passwordHash: "x" }).returning();
  userId = u!.id;
});
afterEach(() => vi.unstubAllEnvs());

it("checks public addresses, robots redirects and disallowed paths before spending", async () => {
  const read = vi.fn(async () => new Response("User-agent: *\nDisallow: /jobs"));
  const add = (raw: string) => addFirecrawlJob(t.db, userId, raw, { now, fetch: read, lookup });
  await expect(add("http://127.0.0.1/")).rejects.toThrow(UnsafeUrlError);
  await expect(add("http://[::ffff:127.0.0.1]/")).rejects.toThrow(UnsafeUrlError);
  await expect(add("https://jobs.lever.co/acme")).rejects.toThrow(/specific posting/);
  expect(read).not.toHaveBeenCalled();
  await expect(add(page)).rejects.toThrow(RobotsDisallowedError);
  read.mockResolvedValueOnce(Response.redirect("http://169.254.169.254/", 302));
  await expect(add(page)).rejects.toThrow(UnsafeUrlError);
  expect(read).toHaveBeenCalledTimes(2);
  expect(await t.db.select().from(firecrawlUsage)).toEqual([]);
});

it("extracts pay and relative links, deduplicates and refuses internal apply links", async () => {
  const read = vi.fn(async (input: string | Request | URL) => String(input) === endpoint
    ? Response.json({ success: true, data: { json } }) : new Response("", { status: 404 }));
  const add = () => addFirecrawlJob(t.db, userId, page, { now, fetch: read, lookup });
  expect(await add()).toMatchObject({ created: true, job: {
    title: json.title, location: json.location, descriptionText: "Build things\nPay: $120k", applyUrl: "https://employer.test/apply",
  } });
  expect(await add()).toMatchObject({ created: false });
  read.mockResolvedValueOnce(new Response("")).mockResolvedValueOnce(Response.json({
    success: true, data: { json: { ...json, applyUrl: "http://10.0.0.1/" } },
  }));
  await expect(add()).rejects.toThrow(UnsafeUrlError);
  read.mockResolvedValueOnce(new Response("")).mockResolvedValueOnce(Response.json({
    success: true, data: { json, metadata: { url: "http://10.0.0.1/redirect" } },
  }));
  await expect(add()).rejects.toThrow(UnsafeUrlError);
});

it("reserves worst-case credits across concurrent calls, failures, users and UTC days", async () => {
  const read = vi.fn(async () => new Response("", { status: 503 }));
  const opts = { now, fetch: read };
  const search = () => discoverHirebase(t.db, userId, ["Engineer"], opts);
  await Promise.allSettled([search(), search()]);
  expect(read).toHaveBeenCalledTimes(1);
  await expect(enrichLinkedIn(t.db, userId, page, opts)).rejects.toThrow(CreditLimitError);
  const [other] = await t.db.insert(users).values({ email: "other@example.test", passwordHash: "x" }).returning();
  await expect(enrichLinkedIn(t.db, other!.id, page, opts)).rejects.toThrow("unavailable");
  await expect(search()).rejects.toThrow(CreditLimitError);
  opts.now = new Date("2026-12-05T00:00:00Z");
  await expect(search()).rejects.toThrow("unavailable");
  expect(read).toHaveBeenCalledTimes(3);
});

it("hands all six core boards to verification and stores only fresh long-tail jobs", async () => {
  const links = [
    "boards.greenhouse.io/acme/jobs/1", "jobs.lever.co/acme/2", "jobs.ashbyhq.com/acme/3",
    "apply.workable.com/acme/j/4", "ats.rippling.com/acme/jobs/5", "acme.wd5.myworkdayjobs.com/en-US/External/job/6",
    "custom.test/jobs/7", "127.0.0.1/jobs/8",
  ];
  const rows = links.map((link) => ({
    company_name: "Acme", job_title: "Engineer", application_link: "https://" + link,
    date_posted: now.toISOString(), description: "A job", locations: ["Austin, TX"],
  }));
  rows.push({ ...rows[0]!, application_link: "https://custom.test/old", date_posted: "2025-01-01" });
  rows.push({ ...rows[0]!, application_link: "https://jobs.lever.co/jobgether/blocked" });
  const read: typeof fetch = async (input, init) => {
    expect(input).toBe(endpoint);
    expect(JSON.parse(String(init?.body))).toMatchObject({ alexandria: {
      provider: "hirebase", capability: "jobs/search", options: { limit: 10, job_titles: ["Engineer"] },
    } });
    return Response.json({ success: true, data: { alexandria: [{ data: { jobs: rows } }] } });
  };
  await discoverHirebase(t.db, userId, ["Engineer"], { now, fetch: read, lookup });
  const boards = await t.db.select().from(boardCandidates);
  expect(boards.map((b) => b.atsType).sort()).toEqual(["ashby", "greenhouse", "lever", "rippling", "workable", "workday"]);
  expect(boards.find((b) => b.atsType === "workday")).toMatchObject({ atsToken: "acme|wd5|External", status: "new" });
  const stored = await t.db.select().from(jobs);
  expect(stored.filter((j) => j.postedAt)).toMatchObject([{ applyUrl: "https://custom.test/jobs/7" }]);
});

it("keeps the extracted application link and pay when discovery sees the same posting", async () => {
  vi.stubEnv("ALEXANDRIA_DAILY_CREDIT_CAP", "25");
  const url = "https://employer.test/jobs/99";
  const read: typeof fetch = async (input) => String(input) === endpoint
    ? Response.json({ success: true, data: { json } }) : new Response("", { status: 404 });
  const added = await addFirecrawlJob(t.db, userId, url, { now, lookup, fetch: read });
  expect(await t.db.select().from(savedJobs)).toContainEqual(expect.objectContaining({ userId, jobId: added.job.id }));
  await discoverHirebase(t.db, userId, ["Engineer"], {
    now, lookup, fetch: async () => Response.json({ success: true, data: { alexandria: [{ data: { jobs: [{
      application_link: url, company_name: json.company, job_title: json.title, description: "Short", date_posted: now.toISOString(),
    }] } }] } }),
  });
  const stored = (await t.db.select().from(jobs)).find((j) => j.id === added.job.id);
  expect(stored).toMatchObject({ postedAt: now, applyUrl: "https://employer.test/apply", descriptionText: "Build things\nPay: $120k" });
});

it("refreshes corrected Hirebase details and dates when nobody imported the posting", async () => {
  vi.stubEnv("ALEXANDRIA_DAILY_CREDIT_CAP", "40");
  const url = "https://employer.test/jobs/100";
  const discover = (title: string, location: string, date: Date) => discoverHirebase(t.db, userId, ["Engineer"], {
    now, lookup, fetch: async () => Response.json({ success: true, data: { alexandria: [{ data: { jobs: [{
      application_link: url, company_name: json.company, job_title: title, description: "Work in " + location,
      locations: [location], date_posted: date.toISOString(),
    }] } }] } }),
  });
  await discover("Engineer", "Austin, TX", new Date(now.getTime() - 86400000));
  await discover("Senior Engineer", "Dallas, TX", now);
  expect((await t.db.select().from(jobs)).filter((j) => j.applyUrl === url)).toMatchObject([{
    title: "Senior Engineer", location: "Dallas, TX", descriptionText: "Work in Dallas, TX", postedAt: now,
  }]);
});

const ld = (over: object = {}) => `<script type="application/ld+json">${JSON.stringify({ "@type": "JobPosting", title: "Cook", description: "<p>Bake bread.</p>", hiringOrganization: { name: "Old Bakery" }, ...over })}</script>`;
const web = (body: string, robots = "") => vi.fn(async (input: string | Request | URL) => String(input).endsWith("/robots.txt")
  ? new Response(robots, { status: robots ? 200 : 404 }) : new Response(body, { headers: { "content-type": "text/html" } })) as unknown as typeof fetch;
const seen = { title: "Cook at home", company: "Old Bakery", description: "What the person sees." };

it("reads a company's own page itself, for nothing, and prefers that to what somebody sends in", async () => {
  vi.stubEnv("FIRECRAWL_API_KEY", "");
  const url = "https://bakery.test/jobs/1#top";
  const { job, created } = await addPageJob(t.db, userId, url, seen, { now, lookup, fetch: web(ld()) });
  expect({ job, created }).toMatchObject({ created: true, job: { title: "Cook", descriptionText: "Bake bread.", applyUrl: "https://bakery.test/jobs/1", postedAt: null } });
  expect(job.externalId).not.toContain("page:");
  expect(await addPageJob(t.db, userId, url, undefined, { now, lookup, fetch: web(ld()) })).toMatchObject({ created: false, job: { id: job.id } });
  await expect(addPageJob(t.db, userId, "https://bakery.test/jobs/2", seen, { now, lookup, fetch: web(ld({ validThrough: "2026-01-01" })) })).rejects.toThrow(JobNotFoundError);
});

it("takes what the person sees when it may not read the page or finds no job there, for that person alone", async () => {
  const [other] = await t.db.insert(users).values({ email: "second@example.test", passwordHash: "x" }).returning();
  const forbidden = web(ld(), "User-agent: *\nDisallow: /jobs");
  const mine = await addPageJob(t.db, userId, "https://closed.test/jobs/1", seen, { now, lookup, fetch: forbidden });
  expect(forbidden).toHaveBeenCalledTimes(1);
  expect(mine.job).toMatchObject({ title: "Cook at home", postedAt: null, externalId: expect.stringMatching(/^page:/) });
  const theirs = await addPageJob(t.db, other!.id, "https://closed.test/jobs/1", { ...seen, title: "Something else" }, { now, lookup, fetch: web("<p>No job</p>") });
  expect(theirs.job.id).not.toBe(mine.job.id);
  expect(theirs.job.companyId).not.toBe(mine.job.companyId);
  await expect(addPageJob(t.db, userId, "https://closed.test/jobs/3", undefined, { now, lookup, fetch: web(ld() + ld()) })).rejects.toThrow(/could not find a job/);
  await expect(addPageJob(t.db, userId, "http://127.0.0.1/jobs/1", seen, { now, fetch: web(ld()) })).rejects.toThrow(UnsafeUrlError);
  await expect(addPageJob(t.db, userId, "https://www.linkedin.com/jobs/view/1", seen, { now, lookup, fetch: web(ld()) })).rejects.toThrow(/own site/);
});
