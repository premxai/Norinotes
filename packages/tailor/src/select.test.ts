import { describe, expect, it } from "vitest";
import type { CareerPoint, FitMapEntry } from "@norinote/shared";
import { coverageScore } from "./evidence.js";
import { SPEC } from "./test-fixtures.js";
import { baselineContent, bulletCount, certificationLines, entryWeight, functionWords, orderSkills, selectContent, splitBullets, targetYears, yearsOfExperience } from "./select.js";

const pt = (id: string, p: Partial<CareerPoint> & Pick<CareerPoint, "kind" | "title">): CareerPoint => ({
  id, org: null, startDate: null, endDate: null, text: "", skills: [], scope: {}, metrics: {}, sourceQuote: null, ...p,
});
const fit = (requirement: string, ids: string[], score = 0.8, mustHave = false): FitMapEntry => ({ requirement, mustHave, score, careerPointIds: ids });
const contact = { name: "Ada Lovelace", email: "ada@example.test" };
const NOW = new Date("2026-06-01");

describe("selectContent", () => {
  const points: CareerPoint[] = [
    pt("acme", { kind: "role", title: "Backend Engineer", org: "Acme", startDate: "2021-03", text: "Built REST APIs in TypeScript serving 2M requests per day\nMigrated the billing service to PostgreSQL, cutting query time by 40%\nWrote onboarding docs for new engineers", skills: ["TypeScript", "PostgreSQL"] }),
    pt("redis", { kind: "achievement", title: "Caching", org: "Acme", startDate: "2022-06", text: "Reduced p95 latency from 800ms to 200ms by adding Redis caching", skills: ["Redis"] }),
    pt("globex", { kind: "role", title: "Intern", org: "Globex", startDate: "2020-06", endDate: "2020-09", text: "Built dashboards in React", skills: ["React"] }),
    pt("cafe", { kind: "role", title: "Barista", org: "Cafe", startDate: "2018-05", endDate: "2019-08", text: "Served customers and managed the till" }),
    pt("router", { kind: "project", title: "Pocket Router", text: "Built a Rust load balancer for 10000 connections", skills: ["Rust"] }),
    pt("recipes", { kind: "project", title: "Recipe App", text: "Built a recipe sharing app", skills: ["Flutter"] }),
    pt("school", { kind: "education", title: "BS Computer Science", org: "State University", startDate: "2017", endDate: "2021" }),
    pt("docker", { kind: "skill", title: "Docker" }),
  ];
  const fitMap = [
    fit("Build REST APIs in TypeScript", ["acme"], 0.9, true),
    fit("PostgreSQL experience", ["acme"], 0.8, true),
    fit("Redis caching", ["redis"], 0.7),
    fit("Rust systems work", ["router"], 0.6),
    fit("Kubernetes", [], 0),
  ];

  it("weights must-haves double and scales by score", () => {
    expect(entryWeight(fit("a", [], 0.9, true))).toBeCloseTo(1.8);
    expect(entryWeight(fit("a", [], 0.5, false))).toBeCloseTo(0.5);
  });

  it("orders bullets in a role by the requirements their own text supports, must-haves first, ties in written order", () => {
    const { content } = selectContent({ points, fitMap, spec: SPEC, contact, now: NOW });
    const acme = content.experience.find((r) => r.careerPointId === "acme")!;
    // The two lines that show must-haves (TypeScript REST APIs, PostgreSQL) lead; the Redis achievement shows a
    // nice-to-have; the onboarding line supports nothing but still shows: the latest role shows every bullet (up to 5).
    expect(acme.bullets.map((b) => b.id)).toEqual(["acme#0", "acme#1", "redis", "acme#2"]);
    expect(acme.bullets[2]!.careerPointIds).toEqual(["redis", "acme"]);
    expect(acme.bullets[0]!.weight).toBeGreaterThan(acme.bullets[2]!.weight);
  });

  it("shows roles most recent first and keeps zero-weight roles only if room remains", () => {
    const { content } = selectContent({ points, fitMap, spec: SPEC, contact, now: NOW });
    expect(content.experience.map((r) => r.company)).toEqual(["Acme", "Globex", "Cafe"]);
  });

  it("picks roles by coverage but always keeps the latest", () => {
    const many: CareerPoint[] = [
      pt("r1", { kind: "role", title: "Dev", org: "A", startDate: "2025-01", text: "Did unrelated support work for customers" }),
      pt("r2", { kind: "role", title: "Dev", org: "B", startDate: "2023-01", endDate: "2024-12", text: "Built TypeScript services" }),
      pt("r3", { kind: "role", title: "Dev", org: "C", startDate: "2021-01", endDate: "2022-12", text: "Built PostgreSQL schemas" }),
      pt("r4", { kind: "role", title: "Dev", org: "D", startDate: "2019-01", endDate: "2020-12", text: "Built Redis caches" }),
      pt("r5", { kind: "role", title: "Dev", org: "E", startDate: "2017-01", endDate: "2018-12", text: "Answered phones" }),
      pt("r6", { kind: "role", title: "Dev", org: "F", startDate: "2015-01", endDate: "2016-12", text: "Filed paperwork" }),
    ];
    const f = [fit("TypeScript", ["r2"], 0.9, true), fit("PostgreSQL", ["r3"], 0.8, true), fit("Redis", ["r4"], 0.7)];
    const { content, fill } = selectContent({ points: many, fitMap: f, spec: SPEC, contact, now: NOW });
    // r1 is the latest (kept despite covering nothing); the three covering roles show their work. E and F are listed by
    // employer, title and dates alone: a job that is simply missing reads as a gap in the career.
    expect(content.experience.map((r) => [r.company, r.bullets.length])).toEqual([["A", 1], ["B", 1], ["C", 1], ["D", 1], ["E", 0], ["F", 0]]);
    expect(fill.map((f) => f.bullet.text)).toEqual(["Answered phones", "Filed paperwork"]);
  });

  it("caps bullets by role position and includes only projects that cover a requirement", () => {
    const { content } = selectContent({ points, fitMap, spec: SPEC, contact, now: NOW });
    expect(content.projects.map((p) => p.name)).toEqual(["Pocket Router"]);
    expect(content.experience[0]!.bullets.length).toBeLessThanOrEqual(5);
    expect(content.experience[1]!.bullets.length).toBeLessThanOrEqual(4);
  });

  it("lists every skill the job names that the user really has first, in the job's order, then the rest by use", () => {
    const { content } = selectContent({ points, fitMap, spec: SPEC, contact, now: NOW });
    const core = content.skills.find((g) => g.group === "Core")!;
    // Must-have terms first (REST APIs, TypeScript, PostgreSQL), then nice-to-haves; Kubernetes is asked for, but the user
    // has none, so it is not listed. "REST APIs" is shown because the Acme text says so, not because a skills list does.
    expect(core.items).toEqual(["REST APIs", "TypeScript", "PostgreSQL", "Redis", "Rust", "Docker"]);
    const extra = content.skills.find((g) => g.group === "Additional")!;
    expect(extra.items).toEqual(expect.arrayContaining(["React", "Flutter"]));
    expect(extra.items).not.toContain("Kubernetes");
  });

  it("counts years from covering roles only", () => {
    const sel = selectContent({ points, fitMap, spec: SPEC, contact, now: NOW });
    // Acme (2021-03 to now) + the Globex internship are covered... Globex is not in the fit map, so only Acme counts: 5 years.
    expect(sel.years).toBe(5);
    expect(yearsOfExperience(points.filter((p) => p.kind === "role"), NOW)).toBe(6);
  });

  it("records the requirements each bullet supports", () => {
    const { covers } = selectContent({ points, fitMap, spec: SPEC, contact, now: NOW });
    expect(covers.get("redis")).toEqual(["Redis caching"]);
    expect(covers.get("acme#0")).toEqual(["Build REST APIs in TypeScript"]);
    expect(covers.get("acme#1")).toEqual(["PostgreSQL experience"]);
  });

  it("falls back to skill mentions when there is no fit map", () => {
    const { content } = selectContent({ points, fitMap: [], spec: SPEC, contact, now: NOW });
    const acme = content.experience.find((r) => r.careerPointId === "acme")!;
    expect(acme.bullets[0]!.text).toMatch(/TypeScript|PostgreSQL|Redis/);
    expect(content.projects).toEqual([]);
  });

  it("uses the job's exact spelling of a skill the user writes differently", () => {
    const groups = orderSkills([pt("a", { kind: "role", title: "x", skills: ["Postgres", "JS"] })], ["JavaScript", "PostgreSQL"]);
    expect(groups[0]!.items).toEqual(["JavaScript", "PostgreSQL"]);
    expect(groups.flatMap((g) => g.items)).not.toContain("Postgres");
  });

  it("adds the long form or acronym once when the user writes the other one", () => {
    const groups = orderSkills([pt("a", { kind: "role", title: "x", skills: ["Amazon Web Services", "machine learning"] })], ["AWS", "Machine Learning", "ML"]);
    expect(groups[0]!.items).toEqual(["Amazon Web Services (AWS)", "Machine Learning"]);
  });

  it("finds a job's skill in the user's text, not only in skills lists, and never lists one the user lacks", () => {
    const groups = orderSkills([pt("a", { kind: "role", title: "Analyst", text: "Built weekly dashboards in Tableau for the sales team" })], ["Tableau", "Looker"]);
    expect(groups[0]!.items).toEqual(["Tableau"]);
  });
});

describe("the posting's exact words", () => {
  const spec = {
    ...SPEC, skills: [], responsibilities: ["Lead audit prep and cash forecasting"],
    mustHaves: ["JavaScript and Kubernetes", "Continuous integration", "Own month-end close", "Experience with continuous renal replacement therapy (CRRT)", "BSN required", "Rust"], niceToHaves: [],
  };
  const person: CareerPoint[] = [
    pt("job", { kind: "role", title: "Engineer", org: "Acme", startDate: "2021-03", text: "Moved 12 services to K8s\nBuilt CI/CD for the JS client", skills: ["JS", "K8s", "CI/CD", "Yoga", "Month-end close", "CRRT", "Audit prep"] }),
    pt("school", { kind: "education", title: "Bachelor of Science in Nursing", org: "Example University" }),
  ];
  const { content, evidence } = selectContent({ points: person, fitMap: [], spec, contact, now: NOW });

  it("puts the person's skills in the posting's spelling and order, also those only its sentences name", () => {
    expect(content.skills).toEqual([
      { group: "Core", items: ["JavaScript", "Kubernetes", "Continuous integration", "Month-end close", "CRRT", "Audit prep"] },
      { group: "Additional", items: ["Yoga"] },
    ]);
    expect(content.education[0]!.degree).toBe("Bachelor of Science in Nursing (BSN)");
    const exact = coverageScore(evidence, content, "exact");
    expect(exact).toMatchObject({ shown: exact.total, missing: [] });
    expect(coverageScore(evidence, baselineContent(person, contact), "exact").shown).toBeLessThan(exact.shown);
  });

  it("never lists what the person does not have", () => {
    expect(evidence.gaps.map((g) => g.text)).toEqual(["Rust"]);
    expect(JSON.stringify(content)).not.toMatch(/rust|forecasting/i);
  });
});

describe("splitBullets", () => {
  it("splits lines, strips bullet marks, and breaks one long paragraph into sentences", () => {
    expect(splitBullets("- Built a thing\n* Shipped another thing")).toEqual(["Built a thing", "Shipped another thing"]);
    const long = `${"Built the ingest pipeline for the data team and ".repeat(3)}shipped it to production. Cut the cost of the nightly job by half after profiling it. Wrote runbooks for the on-call rotation and trained the team to use them well in practice.`;
    expect(splitBullets(long).length).toBeGreaterThan(1);
    expect(splitBullets("")).toEqual([]);
  });
});

describe("selection rules", () => {
  const line = (n: number, what: string) => `${what} number ${n} with TypeScript for the platform team`;
  const roles: CareerPoint[] = [
    pt("now", { kind: "role", title: "Engineer", org: "Now Co", startDate: "2023-01", text: [1, 2, 3, 4, 5, 6].map((n) => line(n, "Built service")).join("\n") }),
    pt("mid", { kind: "role", title: "Engineer", org: "Mid Co", startDate: "2020-01", endDate: "2022-12", text: "Answered support tickets\nBuilt TypeScript tools for support\nWrote PostgreSQL reports" }),
    pt("old", { kind: "role", title: "Engineer", org: "Old Co", startDate: "2012-01", endDate: "2015-12", text: "Built TypeScript prototypes\nFiled reports\nUsed TypeScript for internal demos\nRan meetings" }),
  ];
  const f = [fit("TypeScript", ["now", "mid", "old"], 0.9, true), fit("PostgreSQL", ["mid", "old"], 0.8, true)];

  it("gives the latest and recent roles 3 to 5 bullets and older ones 1 to 2", () => {
    const { content } = selectContent({ points: roles, fitMap: f, spec: SPEC, contact, now: NOW });
    const n = Object.fromEntries(content.experience.map((r) => [r.company, r.bullets.length]));
    expect(n["Now Co"]).toBe(5);
    expect(n["Mid Co"]).toBe(3);
    expect(n["Old Co"]).toBe(2);
  });

  it("puts each role's best-supported bullet first, so the one-page fitter (which keeps the heaviest) never drops it", () => {
    const { content } = selectContent({ points: roles, fitMap: f, spec: SPEC, contact, now: NOW });
    const old = content.experience.find((r) => r.company === "Old Co")!;
    expect(old.bullets.map((b) => b.text)).toEqual(["Built TypeScript prototypes", "Used TypeScript for internal demos"]);
    const mid = content.experience.find((r) => r.company === "Mid Co")!;
    expect(mid.bullets[0]!.weight).toBe(Math.max(...mid.bullets.map((b) => b.weight)));
  });

  it("bulletCount: at least 3 for recent or relevant roles even without support, at most 5; 1 or 2 for older ones", () => {
    expect(bulletCount([0, 0, 0, 0], true)).toBe(3);
    expect(bulletCount([2, 2, 2, 2, 2, 2, 2], true)).toBe(5);
    expect(bulletCount([2, 1], true)).toBe(2);
    expect(bulletCount([2, 1, 0], false)).toBe(2);
    expect(bulletCount([2, 0, 0], false)).toBe(1);
    expect(bulletCount([0, 0], false)).toBe(1);
  });

  it("baselineContent keeps the user's own order and wording, the before side of the report", () => {
    const base = baselineContent(roles, contact);
    expect(base.experience[0]!.bullets.map((b) => b.text)).toEqual([1, 2, 3, 4, 5].map((n) => line(n, "Built service")));
    expect(base.summary).toBeUndefined();
  });
});

describe("years of experience for the summary", () => {
  it("counts only roles in the person's own function, never earlier analyst or assistant years", () => {
    const pm: CareerPoint[] = [
      pt("a", { kind: "role", title: "Senior Product Manager", org: "Ledgerline", startDate: "2023-05", text: "Own the invoicing roadmap with TypeScript teams" }),
      pt("b", { kind: "role", title: "Product Manager", org: "Meridian", startDate: "2020-06", endDate: "2023-04", text: "Managed the reporting module" }),
      pt("c", { kind: "role", title: "Business Analyst", org: "Deloitte", startDate: "2017-01", endDate: "2019-06", text: "Wrote TypeScript reports for clients" }),
    ];
    const sel = selectContent({ points: pm, fitMap: [fit("TypeScript", ["a", "c"], 0.9, true)], spec: SPEC, contact, now: NOW });
    expect(sel.years).toBe(5);
    expect(yearsOfExperience(pm, NOW)).toBe(8);
    expect([...functionWords("Registered Nurse, Telemetry Unit (Charge Nurse)")]).toEqual(["registered", "nurse", "telemetry", "charge"]);
    expect([...functionWords("Nursing Assistant (CNA)")]).toEqual(["nursing", "cna"]);
  });
});

describe("job mirroring in selection", () => {
  it("makes the latest role's first three bullets each address a different supported must-have", () => {
    const pts: CareerPoint[] = [pt("now", {
      kind: "role", title: "Backend Engineer", org: "Now Co", startDate: "2022-01",
      text: [
        "Built TypeScript services for billing with 99.9% uptime",
        "Built TypeScript services for payouts with typed clients",
        "Tuned PostgreSQL queries for the reporting team",
        "Ran Redis caches in front of the slowest endpoints",
        "Wrote TypeScript tooling for local development",
      ].join("\n"),
    })];
    const spec = { ...SPEC, mustHaves: ["TypeScript", "PostgreSQL", "Redis"], niceToHaves: [], skills: [] };
    const sel = selectContent({ points: pts, fitMap: [], spec, contact, now: NOW });
    const top = sel.content.experience[0]!.bullets.slice(0, 3);
    expect(top.map((b) => sel.focus.get(b.id))).toEqual(["TypeScript", "PostgreSQL", "Redis"]);
    expect(top.map((b) => b.text)).toEqual([
      "Built TypeScript services for billing with 99.9% uptime", "Tuned PostgreSQL queries for the reporting team", "Ran Redis caches in front of the slowest endpoints",
    ]);
  });

  it("counts summary years in the target function from the person's own dates, none below 2", () => {
    const roles: CareerPoint[] = [
      pt("a", { kind: "role", title: "Senior Data Scientist", startDate: "2022-01", text: "x" }),
      pt("b", { kind: "role", title: "Data Analyst", startDate: "2019-01", endDate: "2021-12", text: "x" }),
      pt("c", { kind: "role", title: "Barista", startDate: "2015-01", endDate: "2018-12", text: "x" }),
    ];
    expect(targetYears(roles, "Data Scientist II", NOW)).toBe(7);
    expect(targetYears(roles, "Machine Learning Scientist", NOW)).toBe(4);
    expect(targetYears(roles, "Registered Nurse", NOW)).toBeNull();
    expect(targetYears([pt("n", { kind: "role", title: "Software Engineer", startDate: "2025-09", text: "x" })], "Software Engineer", NOW)).toBeNull();
  });
});

describe("duplicate lines", () => {
  it("shows a line once when a role and an achievement repeat the same words", () => {
    const pts: CareerPoint[] = [
      pt("r", { kind: "role", title: "Engineer", org: "Acme", startDate: "2022-01", text: "Built a TypeScript endpoint for exports\nWrote TypeScript docs" }),
      pt("a", { kind: "achievement", title: "Exports", org: "Acme", startDate: "2023-01", text: "Built a TypeScript endpoint for exports" }),
    ];
    const { content } = selectContent({ points: pts, fitMap: [], spec: SPEC, contact, now: NOW });
    const texts = content.experience[0]!.bullets.map((b) => b.text);
    expect(texts.filter((t) => t === "Built a TypeScript endpoint for exports")).toHaveLength(1);
  });
});

describe("round 4 selection rules", () => {
  it("shows every bullet of the two most recent roles (up to 5) when there is room", () => {
    const pts: CareerPoint[] = [
      pt("a", { kind: "role", title: "Frontend Engineer", org: "A", startDate: "2022-01", text: ["Built TypeScript UI", "Drove WCAG 2.1 AA conformance across 40 screens", "Wrote docs", "Ran demos", "Hosted lunches", "Fixed bugs"].join("\n") }),
      pt("b", { kind: "role", title: "Frontend Engineer", org: "B", startDate: "2019-01", endDate: "2021-12", text: ["Built React pages", "Planned sprints"].join("\n") }),
    ];
    const { content } = selectContent({ points: pts, fitMap: [], spec: SPEC, contact, now: NOW });
    expect(content.experience[0]!.bullets).toHaveLength(5);
    expect(content.experience[0]!.bullets.map((b) => b.text)).toContain("Drove WCAG 2.1 AA conformance across 40 screens");
    expect(content.experience[1]!.bullets).toHaveLength(2);
  });

  it("shows no bullets for a role whose only line is parser filler", () => {
    const pts: CareerPoint[] = [
      pt("rn", { kind: "role", title: "Registered Nurse", org: "Valley Medical Center", startDate: "2023-01", text: "Provided care for 4 to 5 patients per shift on a telemetry unit" }),
      pt("cna", { kind: "role", title: "Nursing Assistant (CNA)", org: "Lakeshore Regional Hospital", startDate: "2018-01", endDate: "2020-01", text: "Provided nursing assistant support at Lakeshore Regional Hospital." }),
    ];
    const { content } = selectContent({ points: pts, fitMap: [], spec: SPEC, contact, now: NOW });
    expect(content.experience[1]!.company).toBe("Lakeshore Regional Hospital");
    expect(content.experience[1]!.bullets).toEqual([]);
  });

  it("does not repeat a fact in two bullets", () => {
    const pts: CareerPoint[] = [
      pt("rn", { kind: "role", title: "Registered Nurse", org: "Valley", startDate: "2023-01", text: "Precept new graduate nurses; led a unit project that reduced falls by 28% with hourly rounding\nInterpret rhythms and titrate drips" }),
      pt("ach", { kind: "achievement", title: "Falls project", org: "Valley", startDate: "2024-01", text: "Led a unit project that reduced patient falls by 28%" }),
    ];
    const { content } = selectContent({ points: pts, fitMap: [], spec: SPEC, contact, now: NOW });
    const texts = content.experience[0]!.bullets.map((b) => b.text);
    expect(texts.filter((t) => /28%/.test(t))).toHaveLength(1);
  });

  it("drops category headings and degrees from skills, and capitalises lower-case names", () => {
    const groups = orderSkills([pt("s", { kind: "role", title: "x", skills: ["Build and Test Tools", "Frontend Frameworks and Libraries", "Patient Care Skills", "BSN", "nursing", "React", "ios"] })], ["nursing", "BSN"]);
    expect(groups.flatMap((g) => g.items)).toEqual(["Nursing", "iOS", "React"]);
  });

  it("lists certification points in the Certifications section", () => {
    const pts = [pt("c", { kind: "certification" as CareerPoint["kind"], title: "Registered Nurse (RN), Minnesota", org: "Minnesota Board of Nursing", startDate: "2020", endDate: "2027" })];
    expect(certificationLines(pts)).toEqual(["Registered Nurse (RN), Minnesota, Minnesota Board of Nursing, 2020 to 2027"]);
  });
});

it("prefers a new nice-to-have over repeating a must-have across roles and projects", () => {
  const points = [
    pt("current", { kind: "role", title: "Developer", org: "A", startDate: "2024", text: "Built services in TypeScript" }),
    pt("prior", { kind: "role", title: "Engineer", org: "B", endDate: "2023",
      text: "Built TypeScript apps for 50 clients\nOperated Redis clusters for analytics" }),
    pt("oss", { kind: "project", title: "Toolkit", source: "github", reviewStatus: "verified",
      text: "Built TypeScript developer tools\nDeployed Kubernetes clusters for testing" }),
    pt("unapproved", { kind: "role", title: "Not mine", source: "linkedin_api", reviewStatus: "pending_review" }),
  ];
  const spec = { ...SPEC, mustHaves: ["TypeScript"], niceToHaves: ["Redis", "Kubernetes"], skills: [] };
  const { content } = selectContent({ points, fitMap: [], spec, contact, now: NOW });
  expect(content.experience.map((r) => r.title)).toEqual(["Developer", "Engineer"]);
  expect(content.experience[1]!.bullets[0]!.id).toBe("prior#1");
  expect(content.projects[0]!.bullets[0]!.id).toBe("oss#1");
});

describe("certificationLines issuer", () => {
  it("prints only an issuer the person wrote, not one the reader filled in", () => {
    const cert = (sourceQuote: string) => certificationLines([pt("c", { kind: "certification", title: "Certified Public Accountant (CPA)", org: "AICPA", startDate: "2023", sourceQuote })]);
    expect(cert("Certified Public Accountant (CPA), 2023")).toEqual(["Certified Public Accountant (CPA), 2023"]);
    expect(cert("Certified Public Accountant (CPA), AICPA, 2023")).toEqual(["Certified Public Accountant (CPA), AICPA, 2023"]);
  });
});
