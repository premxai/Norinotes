import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createFakeProvider, setProvider, type ChatRequest } from "@norinote/ai";
import { answerBank, careerPoints, eq, profiles } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { loadBank, planForm, rememberAnswers, rememberCorrection, saveAnswer, type PlanField } from "./index.js";
import { addApplication, q, seedJob, seedUser } from "./test-fixtures.js";

/* Asked once, used where it is true: an answer about one employer or one job stays there. And every answer says where it
   is from. */

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(() => t.close());
afterEach(() => setProvider(null));

const YN = ["Yes", "No"];
const f = (key: string, label: string, options: string[] = [], type: PlanField["type"] = options.length ? "select" : "text"): PlanField => ({ key, label, type, options, required: true });
const start = async (tag: string) => {
  const { userId } = await seedUser(t.db, tag);
  const acme = await seedJob(t.db, `${tag}-a`, "Oldfield"), here = await seedJob(t.db, `${tag}-b`, "Initech");
  const told = (label: string, answer: string, options: string[] = []) => rememberAnswers(t.db, userId, acme.jobId, [q("field:x", label, options.length ? "select" : "text", options)], { "field:x": answer });
  const plan = async (fields: PlanField[], jobId = here.jobId, over = {}) => (await planForm(t.db, { userId, jobId, fields, noModel: true, ...over })).entries;
  return { userId, acme, here, told, plan };
};

describe("an answer the person gave once", () => {
  it("about one employer is used there again and nowhere else", async () => {
    const s = await start("one-employer");
    await s.told("Why do you want to work here?", "Your billing tools are the best I have used.");
    await s.told("Do you know anyone who works at our company?", "No", YN);
    const form = [f("why", "Why do you want to work here?", [], "textarea"), f("know", "Do you know anyone who works at our company?", YN)];
    expect((await s.plan(form)).map((e) => e.status)).toEqual(["pending", "pending"]);
    expect((await s.plan(form, s.acme.jobId)).map((e) => [e.value, e.group])).toEqual([["Your billing tools are the best I have used.", "known"], ["No", "known"]]);
  });

  it("about one job is asked again even at the same employer", async () => {
    const s = await start("one-job");
    await s.told("What makes you right for this role?", "I ran the same systems before.");
    expect((await s.plan([f("r", "What makes you right for this role?")], s.acme.jobId))[0]).toMatchObject({ status: "pending" });
  });

  it("that names another employer is not sent to this one, however it was saved", async () => {
    const s = await start("names-other");
    await addApplication(t.db, s.userId, s.acme.jobId, [], "submitted");
    await saveAnswer(t.db, s.userId, "What are you looking for in a team?", "People like the ones at Oldfield.", "user");
    const ask = [f("team", "What are you looking for in a team?")];
    expect((await s.plan(ask))[0]).toMatchObject({ status: "pending" });
    expect((await s.plan(ask, s.acme.jobId))[0]).toMatchObject({ status: "ready" });
  });

  it("about years or a skill answers the same question in other words, and no other", async () => {
    const s = await start("same-ask");
    await s.told("How many years of experience do you have with Terraform?", "3");
    await s.told("Do you have experience with inside sales?", "Yes", YN);
    const [text, range, edge, other, sales] = await s.plan([
      f("a", "Years of Terraform experience"), f("b", "How many years of Terraform experience do you have?", ["0-2", "3-5", "6+"]),
      f("c", "How many years of Terraform experience do you have?", ["1-3", "3-5", "5+"]), f("d", "Years of Ansible experience"), f("e", "Do you have experience with outside sales?", YN),
    ]);
    expect(text).toMatchObject({ value: "3", group: "known", source: "bank" });
    expect(range).toMatchObject({ value: "3-5", group: "known" });
    for (const e of [edge, other, sales]) expect(e).toMatchObject({ status: "pending", group: "ask" });
  });

  it("wins over what the dates say", async () => {
    const s = await start("person-first");
    const label = "How many years of TypeScript experience do you have?";
    expect((await s.plan([f("ts", label)]))[0]).toMatchObject({ group: "resume", source: "resume", basis: [expect.stringMatching(/^Backend Engineer at Acme \(Mar 2021 to now\)/)] });
    await s.told(label, "9");
    expect((await s.plan([f("ts", label)]))[0]).toMatchObject({ value: "9", group: "known" });
  });

  it("as a rewritten text about their own work is their answer next time; one about the employer only shows their voice", async () => {
    const s = await start("rewrote");
    await rememberCorrection(t.db, s.userId, "Tell us about yourself.", "I build payment systems and like small teams.");
    await rememberCorrection(t.db, s.userId, "Why do you want to work here?", "I like tiny teams.");
    expect((await loadBank(t.db, s.userId)).map((r) => r.questionText)).toEqual(["Tell us about yourself."]);
    expect((await s.plan([f("me", "Tell us about yourself", [], "textarea")]))[0]).toMatchObject({ value: "I build payment systems and like small teams.", group: "known" });
  });
});

describe("where an answer is from", () => {
  it("is said for every entry, with the facts or one reason", async () => {
    const s = await start("groups");
    const requests: ChatRequest[] = [];
    setProvider(createFakeProvider({ chat: (req) => {
      requests.push(req);
      return req.jsonSchema?.name === "form_fields"
        ? { fields: [{ key: "rate", slot: "custom", decision: "answer", options: ["Expert"], text: null, evidence: "Built payment APIs in TypeScript" }] }
        : { answers: [{ key: "built", answerable: true, need: { text: "", support: "" }, tie: { text: "", support: "" }, examples: [
          { text: "At Acme, I built payment APIs in TypeScript serving 2 million requests per day.", support: "Built payment APIs in TypeScript serving 2 million requests per day" },
          { text: "I led a team of 12 engineers.", support: "Built payment APIs in TypeScript" },
        ] }] };
    } }));
    const by = Object.fromEntries((await s.plan([
      f("first_name", "First name"), f("org", "Current company"), f("have", "Do you have experience with TypeScript?", YN), f("built", "What did you build?", [], "textarea"),
      f("rate", "How would you rate your TypeScript?", ["Beginner", "Expert"]), f("go", "Do you have experience with Go?", YN),
    ], s.here.jobId, { noModel: false })).map((e) => [e.key, e]));
    expect(by.first_name).toMatchObject({ group: "known" });
    expect(by.org).toMatchObject({ value: "Acme", group: "resume", basis: ["Backend Engineer at Acme (Mar 2021 to now)"] });
    expect(by.have).toMatchObject({ value: "Yes", group: "resume" });
    // The sentence no fact carries is gone; the posting had no part in the answer.
    expect(by.built).toMatchObject({ value: "At Acme, I built payment APIs in TypeScript serving 2 million requests per day.", group: "drafted", basis: [expect.stringMatching(/^Backend Engineer at Acme/)] });
    expect(by.rate).toMatchObject({ group: "ask", reason: "How good you are at it is yours to say" });
    expect(by.rate!.suggestion).toBeUndefined();
    expect(by.go).toMatchObject({ group: "ask", reason: "Your résumé does not show Go" });
    expect(requests).toHaveLength(2);
  });

  it("is a draft for every sentence Nori wrote, by model or by code, and the résumé for a bare yes, number or option", async () => {
    const s = await start("sentences");
    const quote = "Built payment APIs in TypeScript serving 2 million requests per day";
    setProvider(createFakeProvider({ chat: (req) => req.jsonSchema?.name === "form_fields"
      ? { fields: [{ key: "tools", slot: "custom", decision: "answer", options: [], text: "Payment APIs in TypeScript", evidence: quote }] }
      : { answers: [{ key: "tell", answerable: true, need: { text: "", support: "" }, tie: { text: "", support: "" }, examples: [{ text: "I built payment APIs in TypeScript.", support: quote }] }] } }));
    const label = "Do you have experience with TypeScript?", many = "How many years of TypeScript experience do you have?";
    const by = Object.fromEntries((await s.plan([
      f("pick", label, YN), f("range", many, ["0-2", "3-20"]), f("number", many), f("tell", label), f("long", `${many} Please explain.`, [], "textarea"), f("tools", "Which systems have you built?"),
    ], s.here.jobId, { noModel: false })).map((e) => [e.key, e]));
    expect(["pick", "range", "number", "tell", "long", "tools"].map((k) => [k, by[k]!.status, by[k]!.group])).toEqual([
      ["pick", "ready", "resume"], ["range", "ready", "resume"], ["number", "ready", "resume"], ["tell", "ready", "drafted"], ["long", "ready", "drafted"], ["tools", "ready", "drafted"],
    ]);
  });

  it("puts the suggestion and the reason on the question the person sees", async () => {
    const s = await start("pending");
    const plan = await planForm(t.db, { userId: s.userId, jobId: s.here.jobId, noModel: true, fields: [f("rust", "Do you have experience with Rust?", YN)] });
    expect(plan.pending).toEqual([{ id: "field:rust", text: "Do you have experience with Rust?", type: "select", required: true, options: YN, group: "ask", basis: ["Pocket Router"], suggestion: "Yes", reason: "Your résumé names Rust, but not in a job or project with dates" }]);
  });

  it("is what code reads from their own data at the click, and an employer that wants no AI gets no sentence of Nori's", async () => {
    const s = await start("own-data");
    const label = "Do you have experience with TypeScript?";
    expect((await s.plan([f("a", label, YN)], s.here.jobId, { ownDataOnly: true }))[0]).toMatchObject({ status: "ready", value: "Yes", source: "resume" });
    const [pledge, text, pick, long] = await s.plan([f("p", "I confirm I will not use AI to write my answers", YN), f("a", label), f("b", label, YN), f("c", "How many years of TypeScript experience do you have? Please explain.", [], "textarea")]);
    expect([pledge!.status, text!.status, pick!.value, long!.status]).toEqual(["pending", "pending", "Yes", "pending"]);
  });

  it("uses the total years the person set in Settings before counting", async () => {
    const s = await start("total-years");
    const total = [f("y", "How many years of professional experience do you have?")];
    expect((await s.plan(total))[0]).toMatchObject({ group: "resume" });
    await t.db.update(profiles).set({ preferences: { yearsExperience: 12 } }).where(eq(profiles.userId, s.userId));
    expect((await s.plan(total))[0]).toMatchObject({ value: "12", group: "known", source: "profile" });
    expect((await s.plan([f("r", "How many years of relevant professional experience do you have?")]))[0]).toMatchObject({ status: "pending" });
  });

  it("reads a finished degree, never one still going on", async () => {
    const s = await start("degree");
    const ask = [f("d", "Do you have a Bachelor's degree?", YN)];
    await t.db.insert(careerPoints).values({ userId: s.userId, kind: "education", title: "B.S. Computer Science", org: "State University", startDate: "2016", endDate: "2099-05", text: "B.S. in Computer Science" });
    expect((await s.plan(ask))[0]).toMatchObject({ status: "pending" });
    await t.db.update(careerPoints).set({ endDate: "2020-05" }).where(eq(careerPoints.title, "B.S. Computer Science"));
    expect((await s.plan(ask))[0]).toMatchObject({ value: "Yes", group: "resume" });
    expect(await t.db.select().from(answerBank).where(eq(answerBank.userId, s.userId))).toEqual([]);
  });
});
