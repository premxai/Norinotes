import { describe, expect, it } from "vitest";
import { LEAVE_BLANK, type FormPlan, type PlanField } from "@norinote/answers";
import { leftBlank, preparedQuestions, reviewAnswers, storedCorrections } from "./review.js";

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
