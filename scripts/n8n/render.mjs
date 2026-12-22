// Run directly to export the shared workflow or a single-board variant.
import { writeFileSync } from "node:fs";
import { URL, pathToFileURL } from "node:url";

export const boards = ["greenhouse", "lever", "ashby", "workable", "rippling", "workday"];

function validate($json, allowed) {
  const body = $json.body;
  if (!body || Object.keys(body).length !== 2 || !allowed.includes(body.ats)
    || typeof body.applicationId !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(body.applicationId)) {
    throw new Error("Expected applicationId (UUID) and supported ats only");
  }
  return { json: { applicationId: body.applicationId.toLowerCase(), ats: body.ats } };
}

function refresh(store) {
  const recent = store.latest ?? {};
  return Object.values(recent).filter(row => row.polls > 0 && row.polls < 30)
    .map(({ applicationId, ats }) => ({ json: { body: { applicationId, ats } } }));
}

function observe({ application: app, job }, { applicationId, ats }, store) {
  const statuses = ["queued", "preparing", "prepared", "applying", "needs_user", "ready_to_finish", "awaiting_code", "failed", "submitted"];
  if (job?.atsType !== ats || app?.id !== applicationId || !statuses.includes(app.status)) throw new Error("Unexpected application");
  const r = app.receipt ?? {};
  const clicked = r.submitClicked === true;
  const confirmed = app.status === "submitted" && !!app.submittedAt && (clicked || r.extensionConfirmed === true) && r.submitted === true
    && r.dryRun === false && typeof r.confirmationText === "string" && !!r.confirmationText.trim();
  const blocked = r.needsUser?.kind === "blocked";
  const uncertain = clicked && r.awaitingCode !== true && r.codeMissing !== true && r.captchaHeld !== true;
  const manual = ["ashby", "workday"].includes(ats) ? "chrome_in_nori" : "manual_in_nori";
  const next = {
    queued: "poll", preparing: "poll", applying: r.handoff ? "live_in_nori" : "poll",
    prepared: r.dryRun === true ? "dry_run" : app.sendsOnItsOwn === true ? "poll" : "approve_in_nori",
    needs_user: uncertain && !blocked ? "check_receipt" : app.pendingQuestions?.length ? "answer_in_nori" : manual,
    ready_to_finish: "finish_in_nori", awaiting_code: "verify_in_nori",
    failed: uncertain ? "check_receipt" : "failed", submitted: confirmed ? "confirmed" : r.markedSent === true ? "marked_sent" : "check_receipt",
  }[app.status];
  const count = n => Number.isSafeInteger(n) && n >= 0 ? n : 0;
  const latest = store.latest ??= {};
  const watching = ["poll", "verify_in_nori", "live_in_nori", "finish_in_nori"].includes(next);
  const polls = watching ? (latest[applicationId]?.next === next ? latest[applicationId].polls + 1 : 1) : 0;
  const row = { applicationId, ats, status: app.status, next: polls >= 30 ? "check_in_nori" : next, polls,
    resumeSelected: !!app.resumeId, answers: Object.keys(app.answers ?? {}).length, pending: count(app.pendingQuestions?.length),
    approved: !!app.approvedAt, fields: count(r.totals?.fields), files: count(r.totals?.files), clicked, confirmed };
  delete latest[applicationId];
  latest[applicationId] = row;
  if (Object.keys(latest).length > 100) delete latest[Object.keys(latest)[0]];
  store.trace = [...(store.trace ?? []), { ...row, at: new Date().toISOString() }].slice(-250);
  return { json: row };
}

export function render(ats = "all", suffix = "") {
  if (ats !== "all" && !boards.includes(ats)) throw new Error("Unsupported ATS");
  const allowed = ats === "all" ? boards : [ats];
  if (suffix && !/^[a-z0-9-]{1,40}$/.test(suffix)) throw new Error("Invalid webhook suffix");
  const path = "nori-apply-" + ats + (suffix ? "-" + suffix : "");
  const nodes = [];
  const connections = {};
  function add(name, type, typeVersion, position, parameters, target) {
    nodes.push({ id: path + "-" + nodes.length, name, type: "n8n-nodes-base." + type, typeVersion, position, parameters });
    if (target) connections[name] = { main: [[{ node: target, type: "main", index: 0 }]] };
  }
  const mode = "runOnceForEachItem";
  add("Apply or resume in Nori", "webhook", 2, [0, 0], {
    path, httpMethod: "POST", authentication: "headerAuth", responseMode: "lastNode", responseData: "firstEntryJson",
  }, "Validate");
  nodes[0].webhookId = path;
  add("Every minute", "scheduleTrigger", 1.2, [-240, 220], { rule: { interval: [{ field: "minutes", minutesInterval: 1 }] } }, "Active runs");
  add("Active runs", "code", 2, [0, 220], {
    mode: "runOnceForAllItems", jsCode: `return (${refresh})($getWorkflowStaticData('global'));`,
  }, "Validate");
  add("Validate", "code", 2, [260, 0], {
    mode, jsCode: `return (${validate})($json, ${JSON.stringify(allowed)});`,
  }, "Read Nori runner");
  add("Read Nori runner", "httpRequest", 4.2, [520, 0], {
    method: "GET", url: "=https://api.norinote.xyz/api/applications/{{ $json.applicationId }}",
    authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth",
    options: { redirect: { redirect: { followRedirects: false } }, timeout: 15000 },
  }, "Verify and persist redacted status");
  add("Verify and persist redacted status", "code", 2, [780, 0], {
    mode, jsCode: `return (${observe})($json, $('Validate').item.json, $getWorkflowStaticData('global'));`,
  });
  return { name: "Nori Apply - " + ats, active: false, nodes, connections, settings: {
    executionOrder: "v1", saveDataErrorExecution: "none", saveDataSuccessExecution: "none",
    saveExecutionProgress: false, saveManualExecutions: false,
  } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ats = process.argv[2] ?? "all";
  const workflow = render(ats, process.argv[3]);
  writeFileSync(new URL(ats + ".json", import.meta.url), JSON.stringify(workflow, null, 2) + "\n");
}
