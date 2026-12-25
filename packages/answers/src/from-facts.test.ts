import { describe, expect, it } from "vitest";
import type { CareerPoint } from "@norinote/shared";
import { choiceProblem, generalDraft, quotedFact, sentenceProblem } from "./from-facts.js";
import { aboutThisEmployer, aboutThisJob, generalQuestion, onlyTheirsToSay } from "./kinds.js";

const NOW = new Date("2026-06-15T00:00:00Z");
const point = (id: string, p: Partial<CareerPoint>): CareerPoint => ({ id, kind: "role", title: "Engineer", org: null, startDate: null, endDate: null, text: "", skills: [], scope: {}, metrics: {}, sourceQuote: null, ...p });
const ml = point("1", { title: "ML Engineer", org: "Bluefin", startDate: "2024-01", text: "Trained and deployed a triage model in PyTorch to production, scoring 30000 messages a day.", skills: ["PyTorch", "Python"] });
const old = point("2", { title: "Data Analyst", org: "Cedar", startDate: "2019", endDate: "2022", text: "Built Tableau dashboards for 60 store managers.", skills: ["Tableau"] });
const school = point("3", { kind: "education", title: "B.S. Statistics", org: "Lakeside", startDate: "2024", endDate: "2028-05", text: "B.S. in Statistics" });
const points = [ml, old, school];

describe("what a question asks for", () => {
  it("knows a general question about their work from one about the employer", () => {
    for (const l of ["What did you build?", "Tell me about yourself.", "Describe a project you worked on.", "Tell us about your experience with PyTorch.", "What is the most impressive thing you've built?", "Do you have experience with React? If so, please describe."]) expect([l, generalQuestion(l) !== null]).toEqual([l, true]);
    for (const l of ["Why do you want to work here?", "Tell us about your background and why you want to join us.", "Describe your salary expectations.", "Please list references.", "Share a link to a project you built.", "Describe your ideal manager.", "Tell us about your visa history and experience."]) expect([l, generalQuestion(l)]).toEqual([l, null]);
  });
  it("knows what a résumé cannot say", () => {
    expect(generalQuestion("Describe a project you built and what you would do differently.")).toMatchObject({ beyond: true });
    expect(generalQuestion("Tell us about a time you disagreed with your manager.")).toMatchObject({ beyond: true });
    expect(generalQuestion("Describe your machine learning experience.")).toMatchObject({ beyond: false });
  });
  it("knows what is good for one employer or one job only", () => {
    for (const l of ["Have you worked here before?", "Do you know anyone at our company?", "Why us?", "Have you applied for this role in the last 12 months?"]) expect([l, aboutThisEmployer(l)]).toEqual([l, true]);
    for (const l of ["Tell us about yourself.", "Do you have a car?", "What hours suit you best?"]) expect([l, aboutThisEmployer(l)]).toEqual([l, false]);
    expect([aboutThisJob("Why this role?"), aboutThisJob("Why us?")]).toEqual([true, false]);
  });
  it("leaves law, money, papers and people to the person", () => {
    for (const l of ["Do you have a valid nursing license?", "Are you bound by a non-compete?", "Please provide a reference.", "Have you ever been convicted?", "Are you available on weekends?", "Do you hold a clearance?"]) expect([l, onlyTheirsToSay(l)]).toEqual([l, true]);
  });
});

describe("a sentence stays with the fact it quotes", () => {
  const quote = "Trained and deployed a triage model in PyTorch to production";
  it("allows the title, employer and dates of that fact, and nothing more", () => {
    expect(sentenceProblem("At Bluefin, where I have been an ML Engineer since 2024, I trained and deployed a triage model in PyTorch to production.", quote, ml, NOW)).toBeNull();
    expect(sentenceProblem("At Cedar, I trained and deployed a triage model in PyTorch to production.", quote, ml, NOW)).toBe("cedar");
    expect(sentenceProblem("I trained and deployed a triage model in TensorFlow to production.", quote, ml, NOW)).toBe("tensorflow");
    expect(sentenceProblem("I trained and deployed 3 triage models in PyTorch to production.", quote, ml, NOW)).toBe("3");
  });
  it("does not let a sentence make more of the fact", () => {
    expect(sentenceProblem("I led the team that trained and deployed a triage model in PyTorch to production.", quote, ml, NOW)).toBe("led");
    expect(sentenceProblem("I successfully trained and deployed a triage model in PyTorch to production.", quote, ml, NOW)).toBe("successfully");
    // Python is a skill of that job, but the quote does not say the model was written in it.
    expect(sentenceProblem("I trained and deployed a triage model in Python to production.", quote, ml, NOW)).toBe("python");
  });
  it("does not say a past job goes on, or an unfinished degree is done", () => {
    expect(sentenceProblem("I currently build Tableau dashboards for store managers.", "Built Tableau dashboards for 60 store managers", old, NOW)).toMatch(/still/);
    expect(sentenceProblem("I earned a B.S. in Statistics at Lakeside.", "B.S. in Statistics", school, NOW)).toMatch(/finished/);
  });
  it("finds the one fact a quote is from", () => {
    expect(quotedFact("tableau dashboards for 60 store", points)?.id).toBe("2");
    expect(quotedFact("Built Kafka pipelines for a bank", points)).toBeNull();
  });
});

describe("a general answer", () => {
  const good = { text: "I trained and deployed a triage model in PyTorch to production.", support: "Trained and deployed a triage model in PyTorch to production" };
  const older = { text: "I built Tableau dashboards for 60 store managers.", support: "Built Tableau dashboards for 60 store managers" };
  it("keeps the sentences the facts carry and drops the others", () => {
    const made = generalDraft([good, { text: "I love solving hard problems.", support: good.support }, older], points, generalQuestion("Tell us about yourself.")!, 110, NOW);
    expect(made).toEqual({ text: `${good.text} ${older.text}`, basis: ["ML Engineer at Bluefin (Jan 2024 to now): Trained and deployed a triage model in PyTorch to production", "Data Analyst at Cedar (2019 to 2022): Built Tableau dashboards for 60 store managers"] });
  });
  it("speaks of the last job when that is the question, and of the tool asked about", () => {
    expect(generalDraft([older, good], points, generalQuestion("What did you build in your last job?")!, 110, NOW)).toMatchObject({ text: good.text });
    expect(generalDraft([older], points, generalQuestion("Describe your experience with PyTorch.")!, 110, NOW)).toEqual({ problem: "Your résumé does not say what you did with PyTorch" });
  });
  it("is only a start when the question asks for more than a résumé says", () => {
    expect(generalDraft([good], points, generalQuestion("Describe a project you built and what you would do differently.")!, 110, NOW)).toMatchObject({ text: good.text, incomplete: expect.stringMatching(/finish/) });
    expect(generalDraft([older], points, generalQuestion("Tell us about a time you negotiated with a supplier.")!, 110, NOW)).toMatchObject({ incomplete: expect.stringMatching(/negotiated|supplier/) });
  });
});

describe("a pick among options", () => {
  const LEVELS = ["I have trained and deployed models to production", "I have trained models but not deployed them", "I have only studied ML in courses", "I have no ML experience"];
  const quote = "Trained and deployed a triage model in PyTorch to production";
  const pick = (label: string, options: string[], option: string, q: string | null = quote, multi = false) => choiceProblem({ label, options }, [option], multi, q, points);
  it("stands when the quoted fact carries that option and no other", () => {
    expect(pick("Which best describes your experience with ML systems?", LEVELS, LEVELS[0]!)).toHaveProperty("basis");
    expect(pick("Which best describes your experience with ML systems?", LEVELS, LEVELS[2]!)).toHaveProperty("reason");
    expect(pick("Which best describes your experience with ML systems?", LEVELS, LEVELS[0]!, "Trained large language models for years")).toHaveProperty("reason");
    // Both are in the résumé: which one is "the most" is theirs to say.
    expect(pick("Which tool do you have the most experience with?", ["Tableau", "PyTorch"], "PyTorch")).toEqual({ reason: "Your résumé fits both \"PyTorch\" and \"Tableau\"" });
  });
  it("is asked for self-ratings, wishes, numbers, lists and every no", () => {
    expect(pick("How would you rate your PyTorch skills?", ["Beginner", "Advanced"], "Advanced")).toHaveProperty("reason");
    expect(pick("Which team would you like to join?", ["PyTorch", "Design"], "PyTorch")).toHaveProperty("reason");
    expect(pick("How many models have you deployed?", ["1-2", "3+"], "1-2")).toHaveProperty("reason");
    expect(pick("Which of these have you used?", ["PyTorch", "Spark"], "PyTorch", quote, true)).toHaveProperty("reason");
    expect(pick("Have you deployed a model?", ["Yes", "No"], "No")).toHaveProperty("reason");
  });
  it("takes a yes only when one fact holds every word of the question", () => {
    expect(pick("Have you deployed a model to production?", ["Yes", "No"], "Yes")).toHaveProperty("basis");
    expect(pick("Have you managed a team of engineers?", ["Yes", "No"], "Yes")).toHaveProperty("reason");
  });
});
