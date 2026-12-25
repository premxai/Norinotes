import { describe, expect, it } from "vitest";
import { LEAVE_BLANK, type FormPlan, type PlanField } from "@norinote/answers";
import { answerNotes, answersRead, leftBlank, preparedQuestions, reviewAnswers, storedCorrections } from "./review.js";

const field = (key: string, over: Partial<PlanField> = {}): PlanField => ({ key, label: key, type: "text", required: true, options: [], ...over });
const fields = [
  field("first_name", { label: "First Name" }), field("email", { label: "Email" }), field("resume", { type: "file" }),
  field("sponsor", { label: "Need sponsorship?", type: "select", options: ["Yes", "No"] }),
  field("why", { label: "Why us?", type: "textarea" }), field("gender", { type: "select", options: ["Woman", "Man"], required: false }),
  field("more1", { label: "Please explain", required: false }), field("more2", { label: "Please explain", required: false }),
  field("country", { type: "select", options: Array.from({ length: 400 }, (_, i) => `C${i}`) }),
];
const slots: Record<string, string> = { first_name: "first_name", email: "email", resume: "resume", sponsor: "sponsorship", gender: "eeo_gender" };
const plan = { entries: fields.map((f) => ({ key: f.key, label: f.label, type: f.type, required: f.required, slot: slots[f.key] ?? "custom", status: "ready" })) } as unknown as FormPlan;
const receipt = { prepared: { questions: preparedQuestions(fields, plan), drafted: [{ key: "why", label: "Why us?", value: "Because." }] } };

describe("answers to check before sending", () => {
  it("lists every question in the form's order with the answer the form will get", () => {
    const list = reviewAnswers({ receipt, answers: { "field:first_name": "Ada", "field:sponsor": "No", "field:why": "Because.", "field:more1": LEAVE_BLANK } })!;
    expect(list.map((q) => q.id)).toEqual(fields.map((f) => `field:${f.key}`));
    expect(list[0]).toMatchObject({ text: "First Name", value: "Ada" });
    expect(list[3]).toMatchObject({ type: "select", options: ["Yes", "No"], value: "No" });
    expect(list[4]).toMatchObject({ type: "textarea", noriWrote: true });
    expect(list[6]!.value).toBe("");
    expect(list.map((q) => q.locked)).toEqual([undefined, "email", "file", undefined, undefined, "profile", undefined, undefined, undefined]);
    expect(list[8]).toMatchObject({ type: "text", options: [] });
  });

  it("no longer calls an answer Nori's once the person rewrote it", () => {
    expect(reviewAnswers({ receipt, answers: { "field:why": "My own words." } })![4]!.noriWrote).toBeUndefined();
  });

  it("says where each answer is from, and calls it the person's once they changed it", () => {
    const entry = (key: string, over: object) => ({ key, label: key, type: "text", required: true, slot: "custom", status: "ready", ...over });
    const made = { entries: [
      entry("why", { source: "large", group: "drafted", value: "Because.", basis: ["Engineer at Acme"] }), entry("sponsor", { source: "resume", group: "resume", value: "No", basis: ["B"] }),
      entry("more1", { status: "pending", group: "ask", suggestion: "3", reason: "Close to the edge" }), entry("gender", { slot: "eeo_gender", source: "eeo", group: "known", value: "Woman" }),
    ] } as unknown as FormPlan;
    const notes = answerNotes(made);
    expect(notes["field:gender"]).toBeUndefined();
    const list = (answers: Record<string, string>) => Object.fromEntries(reviewAnswers({ receipt: { prepared: { ...receipt.prepared, notes } }, answers })!.map((x) => [x.id, x]));
    expect(list({ "field:why": "Because." })["field:why"]).toMatchObject({ group: "drafted", basis: ["Engineer at Acme"] });
    expect(list({ "field:why": "My own words." })["field:why"]).toMatchObject({ group: "known" });
    expect(list({ "field:why": "My own words." })["field:why"]!.basis).toBeUndefined();
    expect(list({})["field:more1"]).toMatchObject({ group: "ask", suggestion: "3", reason: "Close to the edge", value: "" });
    // Prepared again, the same text comes back as an answer on the application: still Nori's.
    const again = (value: string) => answerNotes({ entries: [entry("why", { source: "answers", group: "known", value })] } as unknown as FormPlan, notes)["field:why"];
    expect([again("Because.")!.group, again("Mine.")!.group]).toEqual(["drafted", "known"]);
    // The same, on a form that renamed its field in between.
    expect(answerNotes({ entries: [entry("why_2", { source: "answers", group: "known", value: "Because." })] } as unknown as FormPlan, notes)["field:why_2"]!.group).toBe("drafted");
  });

  it("makes a draft the person read theirs for this application, and only that one", () => {
    const answers = { "field:why": "Because.", "field:sponsor": "No" };
    const noted = { prepared: { ...receipt.prepared, notes: { "field:why": { group: "drafted", value: "Because.", basis: ["B"] }, "field:sponsor": { group: "resume", value: "No" } } } };
    const groups = (r: Record<string, unknown> | null, a: Record<string, string> = answers) => reviewAnswers({ receipt: r, answers: a })!.filter((x) => x.group).map((x) => [x.id, x.group]);
    expect(groups(noted)).toEqual([["field:sponsor", "resume"], ["field:why", "drafted"]]);
    const read = answersRead({ receipt: noted, answers }, ["field:why"]);
    expect(groups(read)).toEqual([["field:sponsor", "resume"], ["field:why", "known"]]);
    // It holds when the form is prepared again with that text; a new text of Nori's is a draft again.
    const notes = (read!.prepared as { notes: Parameters<typeof answerNotes>[1] }).notes;
    const next = (over: object) => answerNotes({ entries: [{ key: "why", slot: "custom", status: "ready", ...over }] } as unknown as FormPlan, notes)["field:why"]!;
    expect(next({ source: "answers", group: "known", value: "Because." })).toMatchObject({ group: "known", read: true });
    expect(next({ source: "large", group: "drafted", value: "Other." })).toEqual({ group: "drafted", value: "Other." });
    // Prepared before groups were kept: what is on the list of drafts still counts as one.
    expect(groups(receipt)).toEqual([["field:why", "drafted"]]);
    expect(groups(answersRead({ receipt, answers }))).toEqual([["field:why", "known"]]);
  });

  it("has nothing to show when the form was not read ahead of time", () => {
    expect(reviewAnswers({ receipt: null, answers: { "q-salary": "1" } })).toBeNull();
  });

  it("marks every optional question shown as left blank, and no required, locked or answered one", () => {
    expect(leftBlank({ receipt, answers: { "field:more2": "Because" } })).toEqual({ "field:more1": LEAVE_BLANK });
    // Answered under its question's words instead of its field.
    expect(leftBlank({ receipt, answers: { "Please explain": "Because" } })).toEqual({});
    expect(leftBlank({ receipt: null, answers: {} })).toEqual({});
  });

  it("stores a correction by field and by question, keeps an emptied one blank, and drops a locked one", () => {
    expect(storedCorrections(receipt, { "field:sponsor": "Yes", "field:more1": " ", "field:email": "other@example.test", "field:gender": "Man", "q-extra": "kept" })).toEqual({
      "field:sponsor": "Yes", "Need sponsorship?": "Yes",
      "field:more1": LEAVE_BLANK, // two questions say "Please explain": never stored under that text
      "q-extra": "kept",
    });
  });
});
