import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { boards, render } from "./render.mjs";

const applicationId = "00000000-0000-4000-8000-000000000001";
const file = name => JSON.parse(readFileSync(new URL(name + ".json", import.meta.url), "utf8"));
test("shared import matches generator", () => assert.deepEqual(file("all"), render()));

test("multiple accounts can activate distinct webhook routes", () => {
  const hook = suffix => render("all", suffix).nodes[0];
  assert.equal(hook().webhookId, "nori-apply-all");
  assert.notEqual(hook("a").parameters.path, hook("b").parameters.path);
});

for (const ats of boards) test(ats + " synthetic apply, pause, resume and receipt", () => {
  const { nodes } = file(ats);
  assert.deepEqual(file(ats), render(ats));
  const store = {};
  const params = name => nodes.find(n => n.name === name).parameters;
  const input = { applicationId, ats };
  const run = (name, json) => new Function("$json", "$", "$getWorkflowStaticData", params(name).jsCode)(
    json, () => ({ item: { json: input } }), () => store);
  assert.deepEqual(run("Validate", { body: input }).json, input);
  assert.throws(() => run("Validate", { body: { ...input, send: true } }));
  assert.throws(() => run("Validate", { body: { ...input, applicationId: "../" } }));
  assert.throws(() => run("Validate", { body: { ...input, ats: "other" } }));
  assert.equal(params("Read Nori runner").method, "GET");
  const observe = (status, receipt = {}, extra = {}) => run("Verify and persist redacted status", {
    application: { id: applicationId, status, receipt, answers: { private: "do-not-store" }, ...extra }, job: { atsType: ats },
  }).json.next;
  for (const status of ["queued", "preparing", "applying"]) assert.equal(observe(status), "poll");
  assert.deepEqual(run("Active runs"), [{ json: { body: input } }]);
  assert.equal(observe("prepared"), "approve_in_nori");
  assert.equal(observe("prepared", { dryRun: true }), "dry_run");
  assert.equal(observe("needs_user", {}, { pendingQuestions: [{}] }), "answer_in_nori");
  assert.equal(observe("needs_user", { submitClicked: true }), "check_receipt");
  for (const submitClicked of [true, false]) {
    assert.equal(observe("needs_user", { submitClicked, needsUser: { kind: "blocked" } }),
      ["ashby", "workday"].includes(ats) ? "chrome_in_nori" : "manual_in_nori");
  }
  assert.deepEqual(run("Active runs"), []);
  assert.equal(observe("ready_to_finish"), "finish_in_nori");
  assert.equal(observe("applying", { handoff: { kind: "captcha" } }), "live_in_nori");
  assert.equal(run("Active runs").length, 1);
  assert.equal(observe("awaiting_code"), "verify_in_nori");
  assert.equal(run("Active runs").length, 1);
  assert.equal(observe("applying"), "poll");
  assert.equal(observe("submitted", { markedSent: true }, { submittedAt: "now" }), "marked_sent");
  const receipt = { submitted: true, submitClicked: true, dryRun: false };
  for (const held of ["captchaHeld", "awaitingCode", "codeMissing"]) {
    assert.equal(observe("failed", { submitClicked: true, [held]: true }), "failed");
  }
  assert.equal(observe("failed", receipt), "check_receipt");
  assert.equal(observe("submitted", receipt, { submittedAt: "now" }), "check_receipt");
  assert.equal(observe("submitted", { ...receipt, confirmationText: "do-not-store" }, { submittedAt: "now" }), "confirmed");
  assert.equal(observe("submitted", { ...receipt, submitClicked: false, extensionConfirmed: true, confirmationText: "do-not-store" }, { submittedAt: "now" }), "confirmed");
  assert.ok(!JSON.stringify(store).includes("do-not-store"));
  assert.deepEqual(run("Active runs"), []);
});
