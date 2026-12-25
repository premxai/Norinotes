import { describe, expect, it } from "vitest";
import { heuristicPoints, listedSkills, resultTitle } from "./heuristic.js";

describe("resultTitle", () => {
  const LONG = "Cut parcel sorting time from 9 minutes to 2 minutes by owning the routing service for three regional depots: 40,000 parcels a day across 12 conveyor lines, with a manual fallback that staff can start in under a minute.";

  it("keeps a result that fits, and ends a long one at a clause in its own words", () => {
    expect(resultTitle("Cut costs 40%.")).toBe("Cut costs 40%.");
    expect(resultTitle(LONG)).toBe("Cut parcel sorting time from 9 minutes to 2 minutes by owning the routing service for three regional depots…");
  });

  it("ends at a whole word when there is no clause, and never inside a number or brackets", () => {
    const plain = resultTitle("Rebuilt the reporting tool used by " + "many regional warehouse teams and ".repeat(8));
    expect(plain).toMatch(/^Rebuilt .*(?:many|regional|warehouse|teams|and)…$/);
    expect(plain.length).toBeLessThanOrEqual(141);
    expect(resultTitle("Moved the booking service for 14 clinics (rota, billing, " + "reminders, stock, ".repeat(10) + "1,200,000 records) to one database.")).toBe("Moved the booking service for 14 clinics…");
    expect(resultTitle("x".repeat(300))).toBe("x".repeat(140) + "…");
  });

  it("titles a long parsed result and keeps its full text", () => {
    const found = heuristicPoints(`EXPERIENCE\nOperations Engineer | Larkfield Post | Jan 2022 - Present\n• ${LONG}`).find((p) => p.kind === "achievement");
    expect(found).toMatchObject({ text: LONG, sourceQuote: `• ${LONG}`, title: resultTitle(LONG) });
  });
});
import { SAMPLE_RESUME } from "./testkit.js";
import { extractMetrics, extractScope, normalizeDate, sectionOf } from "./text.js";

describe("heuristicPoints", () => {
  it("keeps technology names that resemble rates in role descriptions", () => {
    const points = heuristicPoints("Experience\nAnalyst at Acme\n• 5G/LTE\n• 4h/week");
    expect(points[0]?.text).toBe("• 5G/LTE");
  });

  it("keeps compact hourly rates in wrapped bullets and edited results", () => {
    const points = heuristicPoints("Experience\nAnalyst at Acme\n• Automated\nDeveloper onboarding flow (2h per hire)\n• Audited 5 accounts\n• 4h/week\n• 2 hours per hire");
    expect(points[0]?.metrics.map((m) => m.value)).toEqual([2, 5]);
    expect(points.filter((p) => p.kind === "achievement")).toMatchObject([
      { org: "Acme", metrics: [{ value: 2, unit: "h" }] },
      { org: "Acme", text: "Audited 5 accounts" },
    ]);
    expect(extractMetrics("Automated reporting, saving 4h/week")).toMatchObject([{ value: 4, unit: "h" }]);
  });

  it("does not turn 5S or decades into quantified results", () => {
    expect(extractMetrics("Introduced Lean 5S in the 1990s")).toEqual([]);
    expect(extractMetrics("Taught Lean 5s and tested iPhone 6s")).toEqual([]);
    expect(extractMetrics("Reduced latency from 6s to 5s").map((m) => m.value)).toEqual([6, 5]);
    expect(extractMetrics("Reduced startup by 5sec")).toMatchObject([{ value: 5, unit: "sec" }]);
  });

  it("keeps thousands separators in compact durations", () => {
    expect(extractMetrics("Reduced latency by 1,200ms")).toMatchObject([{ value: 1200, unit: "ms" }]);
    expect(extractMetrics("Recorded 80ms,120ms").map((m) => m.value)).toEqual([80, 120]);
  });

  it.each(["10hrs", "10h", "30min", "1.5hours", "5s"])("keeps wrapped compact durations (%s) under the same role", (duration) => {
    const points = heuristicPoints(`Experience\nAnalyst at Acme\n• Onboarded\nPlatform Engineering in ${duration}\n• Audited 5 accounts`);
    expect(points.filter((p) => p.kind === "role")).toHaveLength(1);
    expect(points.filter((p) => p.kind === "achievement")).toMatchObject([
      { text: `Onboarded Platform Engineering in ${duration}`, org: "Acme" },
      { text: "Audited 5 accounts", org: "Acme" },
    ]);
  });

  it("keeps later results under the real job after a wrapped team and region count", () => {
    const points = heuristicPoints("Experience\nAnalyst at Acme\n• Supported\nPlatform Engineering across 12 regions\n• Audited 5 accounts");
    expect(points.filter((p) => p.kind === "role")).toHaveLength(1);
    expect(points.filter((p) => p.kind === "achievement")).toMatchObject([
      { text: "Supported Platform Engineering across 12 regions", org: "Acme" },
      { text: "Audited 5 accounts", org: "Acme" },
    ]);
  });

  it("starts a new role at a numeric employer after a bullet", () => {
    const points = heuristicPoints("Experience\nAnalyst at Acme\n• Built dashboards\nProduct Manager at 10x Genomics\n• Launched 3 products");
    expect(points.find((p) => p.text === "Launched 3 products")?.org).toBe("10x Genomics");
  });

  it("keeps long wrapped results distinct even when their durations match", () => {
    const first = "Completed the payroll migration for the international accounting department including archived invoices and reconciliation records in 10 hours";
    const second = "Validated customer balances in 10 hours";
    const parsed = heuristicPoints(`Experience\nEngineer | Acme | 2021 - Present\n• ${first.replace("in 10", "\nin 10")}\n• ${second}\n• 10 hours`);
    const results = parsed.filter((p) => p.kind === "achievement");
    expect(results.map((p) => p.title)).toEqual([first, second]);
    expect(results.map((p) => p.metrics[0]?.measures)).toEqual([first, second]);
    const role = parsed.find((p) => p.kind === "role")!;
    expect(role.metrics.map((m) => m.measures)).toEqual([first, second]);
    expect(role.text).toBe(`• ${first}\n• ${second}`);
  });

  const points = heuristicPoints(SAMPLE_RESUME);
  const find = (kind: string, title: string) => points.find((p) => p.kind === kind && p.title.startsWith(title));

  it("finds roles with organisation, dates, skills, scope and metrics", () => {
    const role = find("role", "Senior Software Engineer")!;
    expect(role).toMatchObject({ org: "Acme Cloud", startDate: "2021-01", endDate: null, sourceQuote: "Senior Software Engineer | Acme Cloud | Jan 2021 - Present" });
    expect(role.skills).toEqual(expect.arrayContaining(["Kubernetes", "Kafka", "Microservices"]));
    expect(role.scope).toMatchObject({ teamSize: 5, users: 2_000_000 });
    expect(role.metrics.map((m) => m.unit)).toContain("%");
    expect(find("role", "Software Engineer")).toMatchObject({ org: "Beta Labs", startDate: "2018-06", endDate: "2020-12" });
  });

  it("makes an achievement of each bullet that carries a number, quoting the bullet", () => {
    const a = points.filter((p) => p.kind === "achievement");
    expect(a.map((p) => p.sourceQuote)).toEqual(expect.arrayContaining(["• Reduced cloud spend by $120K per year"]));
    expect(a.find((p) => p.text.startsWith("Reduced"))!.metrics[0]).toMatchObject({ value: 120_000, unit: "USD" });
  });

  it("reads projects, education and skill lists", () => {
    expect(find("project", "Resume Graph")).toMatchObject({ startDate: "2023", skills: ["TypeScript", "PostgreSQL"] });
    expect(find("education", "B.S. Computer Science")).toMatchObject({ org: "State University", startDate: "2014", endDate: "2018" });
    expect(find("skill", "Languages")!.skills).toEqual(["Python", "TypeScript", "Go", "JavaScript"]);
    expect(find("skill", "Infrastructure")!.skills).toEqual(["Kubernetes", "Docker", "Terraform", "AWS"]);
  });

  it("recovers points from a resume with prose descriptions and a different header style", () => {
    const p = heuristicPoints(`Work History\nData Analyst at Globex Corporation (March 2019 to August 2021)\nBuilt weekly dashboards in Tableau and SQL that executives used to track revenue across 14 regions every Monday morning.\n\nTechnical Skills\nSQL, Tableau, Excel`);
    expect(p[0]).toMatchObject({ kind: "role", title: "Data Analyst", org: "Globex Corporation", startDate: "2019-03", endDate: "2021-08" });
    expect(p[0]!.skills).toEqual(expect.arrayContaining(["Tableau", "SQL"]));
    expect(p.at(-1)).toMatchObject({ kind: "skill", skills: ["SQL", "Tableau", "Excel"] });
  });

  it("returns nothing for text with no structure at all", () => {
    expect(heuristicPoints("hello world")).toEqual([]);
  });
});

describe("text helpers", () => {
  it("normalises dates", () => {
    expect(normalizeDate("Jan 2022")).toBe("2022-01");
    expect(normalizeDate("September, 2019")).toBe("2019-09");
    expect(normalizeDate("03/2020")).toBe("2020-03");
    expect(normalizeDate("2021-7")).toBe("2021-07");
    expect(normalizeDate("2018")).toBe("2018");
    expect(normalizeDate("Present")).toBeNull();
    expect(normalizeDate("sometime")).toBeNull();
  });

  it("recognises section headings, including spaced-out ones", () => {
    expect(sectionOf("PROFESSIONAL EXPERIENCE")).toBe("experience");
    expect(sectionOf("S K I L L S")).toBe("skills");
    expect(sectionOf("Education:")).toBe("education");
    expect(sectionOf("Led a team of 5 engineers")).toBeNull();
  });

  it("extracts metrics and scope from a line", () => {
    expect(extractMetrics("Grew ARR 3x to $4.5M and cut churn 12%").map((m) => [m.value, m.unit])).toEqual([[12, "%"], [4_500_000, "USD"], [3, "x"]]);
    expect(extractScope("Managed a team of 8 designers with a $2M budget for 50K users")).toEqual({ teamSize: 8, users: 50_000, budget: "$2M" });
  });
});

describe("header parsing from the benchmark failures", () => {
  const roles = (text: string) => heuristicPoints(text).filter((p) => p.kind === "role");

  it("keeps a title with a comma instead of dropping it as a location", () => {
    const [r] = roles("EXPERIENCE\nDepartment Supervisor, Home Improvement | Copperline Hardware | Aug 2013 - May 2017\n- Ran the paint department.\n");
    expect(r).toMatchObject({ title: "Department Supervisor, Home Improvement", org: "Copperline Hardware", startDate: "2013-08", endDate: "2017-05" });
  });

  it("keeps a multi-word employer with a comma after the title", () => {
    const [r] = roles("EXPERIENCE\nResearch Assistant | UC San Diego, Rady School | Fall 2021 - Spring 2023\n- Analyzed survey data.\n");
    expect(r).toMatchObject({ title: "Research Assistant", org: "UC San Diego, Rady School", startDate: "2021", endDate: "2023" });
  });

  it("reads a lone date as an open-ended start", () => {
    const [r] = roles("EXPERIENCE\nProduct Analytics Intern | Fernwood Software | Summer 2023\n- Ran A/B tests.\n");
    expect(r).toMatchObject({ title: "Product Analytics Intern", org: "Fernwood Software", startDate: "2023", endDate: null });
  });

  it("splits \"Title, Employer — Location (date)\" without leaving a stray bracket", () => {
    const [r] = roles("EXPERIENCE\nSoftware Engineer Intern, Lumen Health — Remote (Summer 2020)\n- Wrote React screens.\n");
    expect(r).toMatchObject({ title: "Software Engineer Intern", org: "Lumen Health", startDate: "2020" });
  });

  it("strips a product tag from the title and keeps the employer", () => {
    const [r] = roles("EXPERIENCE\nCloud Infrastructure Engineer, Google Cloud | Google | Feb 2022 - Present\n- Built alerting rules.\n");
    expect(r).toMatchObject({ title: "Cloud Infrastructure Engineer", org: "Google" });
  });

  it("reads roles from glued text-layer output", () => {
    const [r] = roles("EXPERIENCE\nDataEngineer|PeachtreeLogistics|Mar2022-Present\n- Builtthedbtmodels.\n");
    expect(r).toMatchObject({ title: "Data Engineer", org: "Peachtree Logistics", startDate: "2022-03", endDate: null });
  });

  it("reads contract work and appointments sections", () => {
    const a = roles("CONTRACT WORK\nData Engineering Contractor | Vantage Health | Feb 2025 - Present\n- Rebuilt the ETL.\n");
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ org: "Vantage Health" });
    const b = roles("APPOINTMENTS\nPostdoctoral Research Fellow | University of Michigan, EECS | Sep 2024 - Present\n- Systems research.\n");
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ org: "University of Michigan, EECS" });
  });

  it("splits a flat one-paragraph export at inline entry boundaries", () => {
    const line = "Caleb caleb@example.com (919) 555-0122 Durham, NC. EXPERIENCE: Principal Engineer | Quillon Pay | Mar 2021 - Present | own the settlement platform; cut errors 95%. Senior Software Engineer | Quillon Pay | Jun 2018 - Mar 2021 | built the tokenization service.";
    const found = roles(`${line}\n`);
    expect(found.map((r) => [r.title, r.org, r.startDate])).toEqual([
      ["Principal Engineer", "Quillon Pay", "2021-03"],
      ["Senior Software Engineer", "Quillon Pay", "2018-06"],
    ]);
  });

  it("falls back to the head when no section holds the roles, and only takes entries with an employer or dates", () => {
    const found = heuristicPoints("Walter Briggs, (713) 555-0157, walter.briggs@example.com\n\nOperations Manager | Sabine Field Services | 2018 - Present\n- Run daily operations.\n");
    expect(found.filter((p) => p.kind === "role").map((r) => [r.title, r.org])).toEqual([["Operations Manager", "Sabine Field Services"]]);
    expect(heuristicPoints("hello world").filter((p) => p.kind === "role")).toEqual([]);
  });

  it("does not read certificates in the education section as degrees", () => {
    const edu = heuristicPoints("EDUCATION AND CERTIFICATIONS\nAWS Certified Cloud Practitioner, 2022\nB.A. in Economics, Georgia State University, 2014 - 2018\n").filter((p) => p.kind === "education");
    expect(edu.map((p) => p.title)).toEqual(["B.A. in Economics"]);
    expect(edu[0]).toMatchObject({ org: "Georgia State University", startDate: "2014", endDate: "2018" });
  });

  it("splits glued school and degree, and takes the trailing school without a keyword", () => {
    const edu = heuristicPoints("EDUCATION\nB.S.inStatistics,GeorgiaInstituteofTechnology,2015-2019\n").filter((p) => p.kind === "education");
    expect(edu[0]).toMatchObject({ title: "B.S. in Statistics", org: "Georgia Institute of Technology", startDate: "2015", endDate: "2019" });
    const noKeyword = heuristicPoints("EDUCATION\nB.A. in Economics, UC San Diego, 2018 - 2022\n").filter((p) => p.kind === "education");
    expect(noKeyword[0]).toMatchObject({ title: "B.A. in Economics", org: "UC San Diego" });
  });
});

describe("listedSkills", () => {
  it("reads the resume's own skills list, brackets opened, and nothing from the jobs", () => {
    const text = "EXPERIENCE\nAccountant, Acme, 2020 - Present\n- Closed the books in Oracle\n\nSKILLS\nNetSuite, QuickBooks, Excel (Power Query), GAAP\n\nEDUCATION\nB.S. Accounting, Example College, 2020\n";
    const found = listedSkills(text);
    expect(found).toEqual(expect.arrayContaining(["NetSuite", "QuickBooks", "Excel", "Power Query", "GAAP"]));
    expect(found.join()).not.toMatch(/Oracle|[()]/);
    // The person's own name for it, not the one the skill table files it under.
    expect(listedSkills("SKILLS\nTesting: Selenium, Dagster, pivot tables, Java (5 years)\n")).toEqual(["Selenium", "Dagster", "pivot tables", "Java"]);
    expect(listedSkills("EXPERIENCE\nAccountant, Acme, 2020 - Present\n")).toEqual([]);
  });
});
