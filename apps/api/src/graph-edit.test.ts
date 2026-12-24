import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { careerEdges, careerPoints, eq } from "@norinote/db";
import { replaceResumePoints } from "@norinote/graph";
import { loadMatchProfile } from "@norinote/match";
import { makeApi, RESUME, type Api } from "./testkit.js";

let api: Api;
beforeAll(async () => { api = await makeApi(); });
afterAll(() => api.close());

type Node = { id: string; type: string; label: string; props: Record<string, unknown>; startDate: string | null; endDate: string | null; source: string };

async function graphOf(cookie: string): Promise<Node[]> {
  return (await api.call("GET", "/api/graph", { cookie })).json.nodes;
}

describe("editing a graph card", () => {
  it("changes only the fields sent, re-reads metrics, keeps the source and re-runs matching", async () => {
    const { cookie } = await api.signup("edit-card@example.com");
    await api.call("POST", "/api/profile/resume", { cookie, body: { text: RESUME } });
    const role = (await graphOf(cookie)).find((n) => n.type === "role")!;
    const before = api.queuedOf("match.user").length;

    const res = await api.call("PATCH", `/api/graph/nodes/${role.id}`, {
      cookie,
      body: { title: "Staff Engineer", statement: "Cut page load time by 40%.", skills: ["typescript", "Postgres"], startDate: "2019-03", endDate: null },
    });
    expect(res.status).toBe(200);
    expect(res.json.node).toMatchObject({
      id: role.id, type: "role", startDate: "2019-03", endDate: null, source: "your resume",
      props: { title: "Staff Engineer", statement: "Cut page load time by 40%." },
    });
    expect(res.json.node.props.skills).toEqual(expect.arrayContaining(["TypeScript"]));
    expect(api.queuedOf("match.user").length).toBe(before + 1);

    const [row] = await api.db.select().from(careerPoints).where(eq(careerPoints.id, role.id));
    expect(row?.org).toBe(role.props.org ?? null);
    expect((row?.metrics as { items?: unknown[] }).items?.length).toBeGreaterThan(0);
    expect((await graphOf(cookie)).find((n) => n.id === role.id)?.props.title).toBe("Staff Engineer");

    // Clearing the company.
    expect((await api.call("PATCH", `/api/graph/nodes/${role.id}`, { cookie, body: { org: null } })).json.node.props.org).toBeUndefined();
  });

  it("refuses bad edits, skills and other users' cards", async () => {
    const a = await api.signup("edit-a@example.com");
    const b = await api.signup("edit-b@example.com");
    await api.call("POST", "/api/profile/resume", { cookie: a.cookie, body: { text: RESUME } });
    const nodes = await graphOf(a.cookie);
    const role = nodes.find((n) => n.type === "role")!;
    const skill = nodes.find((n) => n.type === "skill")!;
    const patch = (id: string, body: unknown, cookie = a.cookie) => api.call("PATCH", `/api/graph/nodes/${id}`, { cookie, body });

    expect((await patch(role.id, {})).status).toBe(400);
    expect((await patch(role.id, { title: "" })).status).toBe(400);
    expect((await patch(role.id, { startDate: "May 2020" })).status).toBe(400);
    expect((await patch(role.id, { kind: "project" })).status).toBe(400);
    expect((await patch(role.id, { startDate: "2022-01", endDate: "2021" })).status).toBe(400);
    expect((await patch(skill.id, { title: "Rust" })).status).toBe(422);
    expect((await patch(role.id, { title: "Mine now" }, b.cookie)).status).toBe(404);
    expect((await patch("not-a-uuid", { title: "x" })).status).toBe(404);
    expect((await graphOf(a.cookie)).find((n) => n.id === role.id)?.props.title).toBe(role.props.title);
  });
});

it("keeps owner corrections, history and skill edges across replacement and refinement, not other users' edits", async () => {
  const { cookie, user } = await api.signup("corrected@example.com");
  const other = await api.signup("separate@example.com");
  const header = "Software Engineer | Initech | Jan 2020 - Present";
  const resume = "EXPERIENCE\n" + header + "\n- Built Python services.";
  const fresh = "EXPERIENCE\nBackend Developer | New Company | 2015 - 2018";
  const upload = (text: string, session = cookie) => api.call("POST", "/api/profile/resume", { cookie: session, body: { text } });
  expect((await upload(resume)).status).toBe(200);
  const role = (await graphOf(cookie)).find((p) => p.type === "role")!;
  const patch = await api.call("PATCH", `/api/graph/nodes/${role.id}`, {
    cookie, body: { title: "Staff Engineer", org: "Correct Corp", startDate: "2019-01", skills: ["Rust"], statement: "Built Rust services." },
  });
  expect(patch.status).toBe(200);
  const history = () => api.call("GET", `/api/graph/nodes/${role.id}/history`, { cookie });
  const before = (await history()).json.revisions;
  expect(before).toHaveLength(2);
  const reupload = await upload(resume);
  expect(reupload.json.nodes).toContainEqual(expect.objectContaining({ id: role.id, props: expect.objectContaining({ title: "Staff Engineer" }) }));
  expect((await upload(fresh)).status).toBe(200);
  expect((await graphOf(cookie)).filter((p) => p.type === "role")).toHaveLength(2);
  expect((await upload(resume.replace(" | Initech | ", ", Initech | "))).status).toBe(200);
  await replaceResumePoints(api.db, user.id, [{
    kind: "role", title: "Software Engineer", org: "Initech", startDate: "2020-01", endDate: null,
    text: "Built Python services.", sourceQuote: header, skills: ["Python"], scope: {}, metrics: [],
  }], { refine: true });
  // The AI pass may quote more than the header and round the date; the old claim must not come back beside the correction.
  await replaceResumePoints(api.db, user.id, [{
    kind: "role", title: "Software Engineer", org: "Initech Inc", startDate: "2020", endDate: null,
    text: "Built Python services.", sourceQuote: header + "\n- Built Python services.", skills: ["Python"], scope: {}, metrics: [],
  }], { refine: true });
  expect((await graphOf(cookie)).filter((p) => p.type === "role")).toMatchObject([
    { id: role.id, startDate: "2019-01", props: { title: "Staff Engineer", org: "Correct Corp", skills: ["Rust"], statement: "Built Rust services." } },
  ]);
  expect((await history()).json.revisions).toEqual(before);
  expect(await api.db.select().from(careerEdges).where(eq(careerEdges.toPointId, role.id))).toHaveLength(1);
  const profile = await loadMatchProfile(api.db, user.id, new Date());
  expect(profile.resumeText).toBeNull();
  expect(profile.points).toMatchObject([{ title: "Staff Engineer", skills: ["rust"] }]);
  expect((await upload(resume, other.cookie)).status).toBe(200);
  expect((await graphOf(other.cookie)).filter((p) => p.type === "role")).toMatchObject([{ props: { title: "Software Engineer" } }]);
});

it("titles a corrected result from its new statement, and keeps it under its job", async () => {
  const { cookie } = await api.signup("retitled@example.com");
  await api.call("POST", "/api/profile/resume", { cookie, body: { text: "EXPERIENCE\nOperations Engineer | Larkfield Post | Jan 2022 - Present\n- Cut parcel sorting time 40%." } });
  const result = (await graphOf(cookie)).find((n) => n.type === "metric")!;
  const statement = "Cut parcel sorting time 45% by owning the routing service for three regional depots, " + "with a manual fallback that staff can start quickly and safely ".repeat(3).trim() + ".";
  expect((await api.call("PATCH", `/api/graph/nodes/${result.id}`, { cookie, body: { statement } })).status).toBe(200);
  const g = (await api.call("GET", "/api/graph", { cookie })).json;
  expect(g.nodes.find((n: { id: string }) => n.id === result.id).props).toMatchObject({
    title: "Cut parcel sorting time 45% by owning the routing service for three regional depots…", statement,
  });
  expect(g.edges.filter((e: { type: string; src: string }) => e.type === "part_of" && e.src === result.id)).toHaveLength(1);
});

it("shows a job's corrected employer on its results, without counting that as a correction of the result", async () => {
  const { cookie } = await api.signup("employer@example.com");
  const text = "EXPERIENCE\nOperations Engineer | Larkfield Post | Jan 2022 - Present\n- Cut parcel sorting time 40%.\n- Moved 30 services to Kafka in 6 weeks.\n\nData Analyst | Finch Grocers | Mar 2019 - Dec 2021\n- Cut report time 50%.";
  const upload = () => api.call("POST", "/api/profile/resume", { cookie, body: { text } });
  const patch = (id: string, body: object) => api.call("PATCH", `/api/graph/nodes/${id}`, { cookie, body });
  const orgs = async () => Object.fromEntries((await graphOf(cookie)).filter((n) => n.type === "metric").map((n) => [n.props.title, n.props.org]));
  const [sorting, moved, report] = ["Cut parcel sorting time 40%.", "Moved 30 services to Kafka in 6 weeks.", "Cut report time 50%."] as const;
  await upload();
  expect(await orgs()).toEqual({ [sorting]: "Larkfield Post", [moved]: "Larkfield Post", [report]: "Finch Grocers" });

  const nodes = await graphOf(cookie);
  const job = nodes.find((n) => n.props.org === "Larkfield Post" && n.type === "role")!;
  const result = nodes.find((n) => n.props.title === sorting)!;
  // The form sends the employer with every save, so editing the words must not pin the old name.
  await patch(result.id, { org: "Larkfield Post", statement: sorting.replace("40", "45") });
  const history = async () => (await api.call("GET", `/api/graph/nodes/${result.id}/history`, { cookie })).json.revisions.length;
  const revisions = await history();
  for (const org of ["Larkfield Postal", "Larkfield Postal Group"]) {
    expect((await patch(job.id, { org })).status).toBe(200);
    expect(await orgs()).toEqual({ [sorting.replace("40", "45")]: org, [moved]: org, [report]: "Finch Grocers" });
  }
  expect(await history()).toBe(revisions);
  await upload();
  expect(await orgs()).toEqual({ [sorting.replace("40", "45")]: "Larkfield Postal Group", [moved]: "Larkfield Postal Group", [report]: "Finch Grocers" });

  // An employer the owner gives the result itself wins.
  await patch(result.id, { org: "Finch Grocers" });
  expect((await orgs())[sorting.replace("40", "45")]).toBe("Finch Grocers");
});
