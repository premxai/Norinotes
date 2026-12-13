import { describe, expect, it } from "vitest";
import { errorRetryMs, pollIntervalMs } from "./schedule.js";
import { hostKey } from "./hosts.js";

const HOUR = 3_600_000;

describe("pollIntervalMs", () => {
  it("is 24h / (1 + new_jobs_7d / 7), clamped to 1h..48h", () => {
    expect(pollIntervalMs({ atsType: "greenhouse", newJobs7d: 0 })).toBe(24 * HOUR);
    expect(pollIntervalMs({ atsType: "greenhouse", newJobs7d: 7 })).toBe(12 * HOUR);
    expect(pollIntervalMs({ atsType: "greenhouse", newJobs7d: 21 })).toBe(6 * HOUR);
    expect(pollIntervalMs({ atsType: "greenhouse", newJobs7d: 100000 })).toBe(HOUR);
  });

  it("uses fast-lane polling on lightweight JSON ATS boards (45m lane demand, 15m hot, 10m boosted)", () => {
    const MIN = 60_000;
    expect(pollIntervalMs({ atsType: "greenhouse", newJobs7d: 0, demand: 1 })).toBe(45 * MIN);
    expect(pollIntervalMs({ atsType: "ashby", newJobs7d: 0, demand: 5, matching7d: 2 })).toBe(45 * MIN);
    expect(pollIntervalMs({ atsType: "lever", newJobs7d: 3, demand: 1, matching7d: 3 })).toBe(15 * MIN);
    expect(pollIntervalMs({ atsType: "greenhouse", newJobs7d: 0, boosted: true })).toBe(10 * MIN);
    // Matching jobs without an enabled lane (demand 0) change nothing.
    expect(pollIntervalMs({ atsType: "greenhouse", newJobs7d: 0, matching7d: 10 })).toBe(24 * HOUR);
    // A busy board with demand still respects the faster interval.
    expect(pollIntervalMs({ atsType: "greenhouse", newJobs7d: 100000, demand: 1 })).toBe(45 * MIN);
  });

  it("never goes below the job system's minimum", () => {
    expect(pollIntervalMs({ atsType: "workday", newJobs7d: 100000, demand: 100, matching7d: 50 })).toBe(6 * HOUR);
    expect(pollIntervalMs({ atsType: "workable", newJobs7d: 0, demand: 1, matching7d: 50 })).toBe(3 * HOUR);
    expect(pollIntervalMs({ atsType: "workable", newJobs7d: 100000 })).toBe(3 * HOUR);
    // A careers site is a whole listing crawl with a detail page per job: 6 h whatever the demand.
    expect(pollIntervalMs({ atsType: "careers-site", newJobs7d: 100000, demand: 100, matching7d: 50 })).toBe(6 * HOUR);
  });
});

describe("hostKey", () => {
  it("groups careers sites by the site's own host, and every other system by its feed host", () => {
    expect(hostKey("careers-site", "https://careers.initech.example/jobs")).toBe("careers.initech.example");
    expect(hostKey("careers-site", "https://www.acmeo.example/careers")).toBe("www.acmeo.example");
    expect(hostKey("careers-site", "greenhouse")).toBe("greenhouse"); // unusable token: the system's own group
    expect(hostKey("greenhouse", "acme")).toBe("boards-api.greenhouse.io");
  });
});

describe("errorRetryMs", () => {
  it("doubles from 30 minutes up to 6 hours", () => {
    expect([1, 2, 3, 4, 5, 9].map(errorRetryMs)).toEqual([30 * 60_000, HOUR, 2 * HOUR, 4 * HOUR, 6 * HOUR, 6 * HOUR]);
  });
});

describe("hostKey", () => {
  it("groups Workday by cluster, Oracle by tenant host, the rest by feed host", () => {
    expect(hostKey("workday", "nvidia|wd5|NVIDIAExternalCareerSite")).toBe("wd5.myworkdayjobs.com");
    expect(hostKey("workday", "other|wd5|Site")).toBe("wd5.myworkdayjobs.com");
    expect(hostKey("workday", "x|wd1|S")).toBe("wd1.myworkdayjobs.com");
    expect(hostKey("workday")).toBe("workday");
    expect(hostKey("oracle", "ehtf|us2|CX_1")).toBe("ehtf.fa.us2.oraclecloud.com");
    expect(hostKey("greenhouse", "acme")).toBe("boards-api.greenhouse.io");
    expect(hostKey("workable", "acme")).toBe("apply.workable.com");
    expect(hostKey("recruitee", "acme")).toBe("recruitee.com");
  });
});
