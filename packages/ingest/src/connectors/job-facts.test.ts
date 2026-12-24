import { describe, expect, it } from "vitest";
import { isUsPlace } from "@norinote/shared";
import { json, routeFetch } from "../__fixtures__/helpers.js";
import type { ListResult, NormalizedJob } from "../types.js";
import { ashby, greenhouse, lever } from "./index.js";

const ASHBY = "https://api.ashbyhq.com/posting-api/job-board/initech?includeCompensation=true";
const LEVER = "https://api.lever.co/v0/postings/globex";
const GREENHOUSE = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";

async function ashbyJob(over: Record<string, unknown>): Promise<NormalizedJob> {
  const fetch = routeFetch({ [ASHBY]: () => json({ jobs: [{ id: "a1", title: "Engineer", location: "Austin, TX", descriptionPlain: "Build.", ...over }] }) });
  const [listed] = (await ashby.listJobs("initech", { fetch }) as ListResult).jobs;
  expect(await ashby.fetchJob!("initech", "a1", { fetch })).toEqual(listed);
  return listed!;
}
async function leverJob(over: Record<string, unknown>): Promise<NormalizedJob> {
  const post = { id: "l1", text: "Engineer", descriptionPlain: "Build.", categories: { location: "Austin, TX" }, ...over };
  const [listed] = (await lever.listJobs("globex", { fetch: routeFetch({ [LEVER]: () => json([post]) }) }) as ListResult).jobs;
  expect(await lever.fetchJob!("globex", "l1", { fetch: routeFetch({ [`${LEVER}/l1`]: () => json(post) }) })).toEqual(listed);
  return listed!;
}
async function greenhouseJob(ranges: unknown): Promise<NormalizedJob> {
  const post = { id: 7, title: "Engineer", absolute_url: "https://x.test/7", content: "Build.", location: { name: "Austin, TX" }, pay_input_ranges: ranges };
  const query = "?content=true&pay_transparency=true";
  const [listed] = (await greenhouse.listJobs("acme", { fetch: routeFetch({ [GREENHOUSE + query]: () => json({ jobs: [post] }) }) }) as ListResult).jobs;
  expect(await greenhouse.fetchJob!("acme", "7", { fetch: routeFetch({ [`${GREENHOUSE}/7${query}`]: () => json(post) }) })).toEqual(listed);
  return listed!;
}

describe("workplace", () => {
  it("ashby: workplaceType decides, and isRemote counts only without it", async () => {
    expect(await ashbyJob({ isRemote: true, workplaceType: "Hybrid" })).toMatchObject({ remote: false, workplace: "hybrid", descriptionText: "Workplace: Hybrid\n\nBuild." });
    expect(await ashbyJob({ isRemote: true, workplaceType: "Remote" })).toMatchObject({ remote: true, workplace: "remote" });
    expect(await ashbyJob({ isRemote: false, workplaceType: "OnSite" })).toMatchObject({ remote: false, workplace: "onsite" });
    expect(await ashbyJob({ isRemote: true, workplaceType: null })).toMatchObject({ remote: true, workplace: null, descriptionText: "Build." });
  });

  it("a hybrid job that names a remote place in the US is remote, and is not labelled hybrid", async () => {
    const remote = [{ location: "Remote - US" }];
    expect(await ashbyJob({ isRemote: true, workplaceType: "Hybrid", secondaryLocations: remote })).toMatchObject({ remote: true, workplace: null, descriptionText: "Build." });
    expect(await ashbyJob({ isRemote: true, workplaceType: "Hybrid", secondaryLocations: [{ location: "Remote - Canada" }] })).toMatchObject({ remote: false, workplace: "hybrid" });
  });

  it("lever: hybrid and on-site are stated, unspecified is not", async () => {
    expect(await leverJob({ workplaceType: "hybrid" })).toMatchObject({ remote: false, workplace: "hybrid" });
    expect(await leverJob({ workplaceType: "onsite" })).toMatchObject({ workplace: "onsite" });
    expect(await leverJob({ workplaceType: "unspecified" })).toMatchObject({ workplace: null, descriptionText: "Build." });
  });
});

describe("salary", () => {
  const part = (compensationType: string, minValue: number | null, maxValue: number | null, currencyCode: string | null = "USD", interval = "1 YEAR") => ({ compensationType, interval, currencyCode, minValue, maxValue });

  it("ashby: base salary only, never equity, bonus or commission", async () => {
    const summaryComponents = [part("EquityCashValue", 10000, 20000), part("Bonus", 5000, 9000), part("Commission", 50000, 90000), part("Salary", 135000, 200000)];
    const job = await ashbyJob({ compensation: { summaryComponents } });
    expect(job.pay).toEqual([{ min: 135000, max: 200000, currency: "USD", period: "year" }]);
    expect(job.descriptionText).toBe("Salary: $135,000 - $200,000 per year\n\nBuild.");
    expect((await ashbyJob({ compensation: { summaryComponents: summaryComponents.slice(0, 3) } })).descriptionText).toBe("Build.");
  });

  it("ashby: hidden, one-sided or oddly timed pay is left out", async () => {
    const pay = async (c: unknown, over = {}) => (await ashbyJob({ compensation: { summaryComponents: [c] }, ...over })).pay;
    expect(await pay(part("Salary", 1, 2), { shouldDisplayCompensationOnJobPostings: false })).toEqual([]);
    expect(await pay(part("Salary", 100000, null))).toEqual([]);
    expect(await pay(part("Salary", 4000, 5000, "USD", "2 WEEKS"))).toEqual([]);
  });

  it("lever: reads the interval and currency", async () => {
    const line = async (salaryRange: unknown) => (await leverJob({ salaryRange })).descriptionText.split("\n")[0];
    expect(await line({ currency: "USD", interval: "per-hour-wage", min: 40, max: 55 })).toBe("Salary: $40 - $55 per hour");
    expect(await line({ currency: "CAD", interval: "per-year-salary", min: 90000, max: 110000 })).toBe("Salary: CAD 90,000 - CAD 110,000 per year");
    expect(await line({ currency: "USD", interval: "one-time", min: 500, max: 900 })).toBe("Build.");
  });

  it("greenhouse: names a period only when the title does, and leaves other kinds of pay out", async () => {
    const range = (title: string, min = 12500000, max = 15000000) => ({ min_cents: min, max_cents: max, currency_type: "USD", title });
    expect((await greenhouseJob([range("Wage Notice")])).descriptionText).toBe("Salary: $125,000 - $150,000\n\nBuild.");
    expect((await greenhouseJob([range("Annual base salary"), range("On-target earnings"), range("Equity")])).pay).toMatchObject([{ min: 125000, max: 150000, period: "year" }]);
    expect((await greenhouseJob([range("Hourly rate", 2550, 3000)])).pay).toMatchObject([{ min: 25.5, max: 30, period: "hour" }]);
    expect((await greenhouseJob([range("New York"), range("Texas", 11000000, 13000000)])).descriptionText)
      .toBe("Salary: $125,000 - $150,000 (New York); $110,000 - $130,000 (Texas)\n\nBuild.");
    expect((await greenhouseJob(null)).descriptionText).toBe("Build.");
  });
});

describe("places", () => {
  it("ashby: joins the extra places, US ones first, and keeps the feed's first for the dedupe key", async () => {
    const job = await ashbyJob({ location: "Toronto", secondaryLocations: [{ location: "London" }, { location: "New York" }, { location: "Toronto" }] });
    expect(job).toMatchObject({ location: "New York | Toronto | London", mainLocation: "Toronto" });
    expect(isUsPlace(job.location, job.remote)).toBe(true);
  });

  it("lever: joins allLocations without repeating the main one", async () => {
    expect(await leverJob({ categories: { location: "Berlin", allLocations: ["Berlin", "Austin, TX"] } })).toMatchObject({ location: "Austin, TX | Berlin", mainLocation: "Berlin" });
    expect(await leverJob({ categories: {} })).toMatchObject({ location: null, mainLocation: null });
  });
});
