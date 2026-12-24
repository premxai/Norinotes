/**
 * A stand-in for Ashby's application page and the server behind it, for tests on 127.0.0.1. It behaves like the real one
 * where that decides what Nori may say: every answer is stored as it is given and only what is stored is sent, choices are
 * named after this opening of the page, a typed place that was not chosen is thrown away, a pressed answer pressed again is
 * taken back, Submit does nothing while an answer is being stored, and an answer can bring up another question. Written for
 * these tests; none of it is Ashby's code.
 */
import { randomUUID } from "node:crypto";

export const ASHBY_PLACES = ["Portland, Oregon, United States", "Portland, Maine, United States", "London, England, United Kingdom"];

export type AshbyPage = {
  /** The place is required. */
  location?: boolean;
  /** Milliseconds a save takes. */
  slow?: number;
  /** Saves of this question fail: every time, or the first time the form is opened. */
  loses?: { path: string; times: number };
  /** The form wants a second file. */
  portfolio?: boolean;
  /** The form asks for schools. */
  education?: "optional" | "required";
  /** What the site says after Submit instead of a receipt: its own error, or a message from the company. */
  says?: { error?: string; blocked?: string; corrections?: string[] };
  /** The company's own thank-you words. */
  thanks?: string;
  /** A check for humans stands in front of the form. */
  gate?: boolean;
};

type Kind = "String" | "Email" | "Phone" | "LongText" | "Boolean" | "ValueSelect" | "Location" | "Date" | "Number" | "Education" | "File";
type Question = { path: string; title: string; kind: Kind; required?: boolean; options?: string[]; under?: string; hidden?: boolean; survey?: boolean; value: unknown };
export type AshbyRender = { id: string; questions: Question[] };

const questions = (o: AshbyPage): Question[] => ([
  { path: "_systemfield_name", title: "Name", kind: "String", required: true },
  { path: "_systemfield_email", title: "Email", kind: "Email", required: true },
  { path: "q-phone", title: "Phone Number", kind: "Phone" },
  { path: "_systemfield_resume", title: "Resume", kind: "File", required: true },
  ...(o.portfolio ? [{ path: "q-portfolio", title: "Portfolio", kind: "File", required: true }] : []),
  { path: "_systemfield_location", title: "Location", kind: "Location", required: o.location },
  { path: "q-why", title: "Why do you want to work here?", kind: "LongText", required: true },
  { path: "q-onsite", title: "Do you like whiteboards?", kind: "Boolean", required: true },
  { path: "q-team", title: "Which team interests you most?", kind: "ValueSelect", required: true, options: ["Platform", "Product", "Not sure"] },
  { path: "q-other", title: "What would help you decide?", kind: "LongText", required: true, hidden: true },
  ...(o.education ? [{ path: "_systemfield_education_history", title: "Education History", kind: "Education", required: o.education === "required" }] : []),
  { path: "q-pay", title: "What is your desired pay?", kind: "Number", required: true },
  { path: "q-where", title: "What will your working location be?", kind: "String" },
  { path: "q-start", title: "When can you start?", kind: "Date" },
  { path: "_systemfield_data_consent_ack", title: "Data Consent", kind: "ValueSelect", options: ["I agree", "No, I do not agree"], under: "You consent to Acme keeping your data for two years." },
  { path: "_systemfield_eeoc_gender", title: "Gender", kind: "ValueSelect", options: ["Male", "Female", "Decline to self-identify"], survey: true },
] as Omit<Question, "value">[]).map((q) => ({ ...q, value: null }));

const formData = (r: AshbyRender) => ({
  id: r.id, sections: [{ isHidden: false, fieldEntries: r.questions.map((q) => ({
    field: { path: q.path, title: q.title }, isRequired: !!q.required, isHidden: !!q.hidden,
    fieldValue: q.value === null ? null : q.kind === "File" ? { filename: q.value } : { value: q.value },
  })) }],
});

/** The server's side: one stored form for every opening of the page. */
export class AshbyServer {
  private renders = new Map<string, AshbyRender>();
  private lost = 0;

  open(o: AshbyPage): string {
    const r = { id: randomUUID(), questions: questions(o) };
    this.renders.set(r.id, r);
    return page(r, o);
  }
  /** What is stored, by question id: what an employer would get. */
  stored(id: string): Record<string, string> {
    return Object.fromEntries(this.renders.get(id)!.questions.filter((q) => q.value !== null && q.value !== "").map((q) => [q.path, String(q.value)]));
  }
  missing(id: string): string[] {
    return this.renders.get(id)!.questions.filter((q) => q.required && !q.hidden && (q.value === null || q.value === "")).map((q) => `Missing entry for required field: ${q.title}`);
  }
  save(op: string, v: { form: string; path: string; value?: unknown; fileHandle?: string }, o: AshbyPage): unknown {
    const r = this.renders.get(v.form)!;
    if (o.loses?.path === v.path && this.lost++ < o.loses.times) return { data: null, errors: [{ message: "failed" }] };
    const q = r.questions.find((x) => x.path === v.path)!;
    q.value = op === "ApiSetFormValueToFile" ? v.fileHandle ?? null : v.value ?? null;
    if (q.path === "q-team") r.questions.find((x) => x.path === "q-other")!.hidden = q.value !== "Not sure";
    return { data: { form: formData(r) } };
  }
}

const label = (q: Question) => `<label class="_heading ${q.required ? "_required_f7" : ""} ashby-application-form-question-title" for="${q.path}">${q.title}</label>${q.under ? `<div class="ashby-application-form-question-description"><p>${q.under}</p></div>` : ""}`;
function control(q: Question, render: string): string {
  if (q.kind === "LongText") return `<textarea id="${q.path}" name="${q.path}" data-text ${q.required ? "required" : ""}></textarea>`;
  if (q.kind === "Boolean") return `<div class="ashby-application-form-input-yesno"><button type="button" aria-pressed="false" data-option="yes">Yes</button><button type="button" aria-pressed="false" data-option="no">No</button><input type="checkbox" tabindex="-1" hidden name="${q.path}"></div>`;
  if (q.kind === "ValueSelect") return q.options!.map((o, i) => `<div><input type="radio" id="${render}_${q.path}-labeled-radio-${i}" name="${render}_${q.path}" data-value="${o}"><label for="${render}_${q.path}-labeled-radio-${i}">${o}</label></div>`).join("");
  if (q.kind === "Location") return `<div><input class="ashby-application-form-input-autocomplete" role="combobox" aria-autocomplete="list" placeholder="Start typing..."><div class="popup"></div></div>`;
  if (q.kind === "Education") return `<div class="ashby-application-form-input-education-entry"><label class="ashby-application-form-question-title" for="${q.path}-school">School</label><input class="ashby-application-form-input-autocomplete" role="combobox" aria-autocomplete="list"><label class="ashby-application-form-question-title" for="${q.path}-degree">Degree</label><input id="${q.path}-degree"></div>`;
  if (q.kind === "Date") return `<input type="text" class="ashby-application-form-input-date" placeholder="Pick date...">`;
  if (q.kind === "File") return `<div class="ashby-application-form-input-file"><input type="file" id="${q.path}" ${q.required ? "required" : ""} style="display:none"><div class="items"></div><button type="button">Upload File</button></div>`;
  return `<input type="${q.kind === "Email" ? "email" : q.kind === "Phone" ? "tel" : q.kind === "Number" ? "number" : "text"}" id="${q.path}" name="${q.path}" data-text ${q.required ? "required" : ""}>`;
}
const entry = (render: string) => (q: Question) => `<div data-field-path="${q.path}" class="ashby-application-form-field-entry" ${q.hidden ? "hidden" : ""}><fieldset style="border:0">${label(q)}${control(q, render)}</fieldset></div>`;

const page = (r: AshbyRender, o: AshbyPage) => `<!doctype html><html><head><title>Engineer @ Acme</title></head><body><div id="form">
<div class="ashby-application-form-autofill-pane"><p>Autofill from resume</p><input type="file" id="autofill" onchange="autofilled()"></div>
<div class="ashby-application-form-container"><div id="corrections"></div>${r.questions.filter((q) => !q.survey).map(entry(r.id)).join("")}</div>
<div class="ashby-survey-form-container"><div class="ashby-application-form-container">${r.questions.filter((q) => q.survey).map(entry(r.id)).join("")}</div></div>
<div class="ashby-application-form-submit-button"><button type="button" id="submit"><span>Submit Application</span></button></div></div><div id="toast"></div>
<script>
  var FORM = ${JSON.stringify(r.id)}, running = 0, kept = {}, $ = function (s) { return document.querySelector(s); };
  function call(op, v) { return fetch("api/non-user-graphql?op=" + op, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operationName: op, variables: Object.assign({ form: FORM }, v) }) }).then(function (r) { return r.json(); }); }
  // A failed save says nothing, as on the real page.
  function save(op, v) { running++; return call(op, v).then(function (a) {
    if (a.data) a.data.form.sections[0].fieldEntries.forEach(function (e) { $('[data-field-path="' + e.field.path + '"]').hidden = e.isHidden; });
    return a;
  }, function () {}).then(function (a) { running--; return a; }); }
  function set(path, value) { if (kept[path] !== value) { kept[path] = value; save("ApiSetFormValue", { path: path, value: value }); } }
  function autofilled() { call("ApiAutofill", {}); }
  document.querySelectorAll("[data-field-path]").forEach(function (entry) {
    var path = entry.dataset.fieldPath, timer;
    entry.querySelectorAll("[data-text]").forEach(function (el) {
      el.addEventListener("input", function () { clearTimeout(timer); timer = setTimeout(function () { set(path, el.value); }, 500); });
      el.addEventListener("focusout", function () { clearTimeout(timer); if (el.value || kept[path]) set(path, el.value); });
    });
    var pair = entry.querySelectorAll("[aria-pressed]");
    pair.forEach(function (b) { b.onclick = function () { var on = b.getAttribute("aria-pressed") !== "true"; pair.forEach(function (x) { x.setAttribute("aria-pressed", String(on && x === b)); }); set(path, on ? b.dataset.option === "yes" : null); }; });
    entry.querySelectorAll("[type=radio]").forEach(function (b) { b.onchange = function () { set(path, b.dataset.value); }; });
    var date = entry.querySelector(".ashby-application-form-input-date");
    if (date) date.addEventListener("input", function () { var m = /^(\\d\\d)\\/(\\d\\d)\\/(\\d{4})$/.exec(date.value); if (m) set(path, m[3] + "-" + m[1] + "-" + m[2]); });
    var place = entry.querySelector("[role=combobox]"), popup = entry.querySelector(".popup"), chosen = "";
    if (place) {
      place.addEventListener("input", function () { clearTimeout(timer); if (!place.value) { chosen = ""; set(path, null); } timer = setTimeout(function () { call("ApiAutocompleteGeoLocation", { text: place.value }).then(function (a) {
        popup.innerHTML = '<div role="listbox">' + a.data.places.map(function (p) { return '<div role="option">' + p + "</div>"; }).join("") + "</div>"; }); }, 300); });
      popup.addEventListener("mousedown", function (e) { e.preventDefault(); chosen = place.value = e.target.textContent; popup.innerHTML = ""; set(path, chosen); });
      place.addEventListener("blur", function () { place.value = chosen; popup.innerHTML = ""; });
    }
    var file = entry.querySelector("[type=file]"), items = entry.querySelector(".items");
    if (file) file.onchange = function () { var name = file.files[0].name; items.innerHTML = '<div class="_file_1"><p><svg class="_loadingIcon_1" width="10" height="10"></svg><span></span></p></div>'; items.querySelector("span").textContent = name;
      running++; call("ApiCreateFileUploadHandle", { filename: name }).then(function (a) { running--; return save("ApiSetFormValueToFile", { path: path, fileHandle: a.data.handle }); }).then(function () { items.querySelector("svg").setAttribute("class", "_icon_1"); }); };
  });
  function box(cls, title, html) { return '<div class="' + cls + '"><div role="' + (/success/.test(cls) ? "status" : "alert") + '"><h2>' + title + "</h2>" + html + "</div></div>"; }
  $("#submit").onclick = function () {
    if (running) { $("#toast").textContent = "We're updating your application (e.g. uploading files), please try again when they're finished."; return; }
    call("ApiSubmitSingleApplicationFormAction", {}).then(function (a) {
      if (a.sent) $("#form").innerHTML = box("ashby-application-form-success-container", "Success", "<p>" + a.sent + "</p>");
      else if (a.blocked) $("#form").innerHTML = box("ashby-application-form-blocked-application-container", "We couldn't submit your application", "<div>" + a.blocked + "</div>");
      else if (a.corrections) $("#corrections").innerHTML = '<div role="alert"><h2>Your form needs corrections</h2><ul>' + a.corrections.map(function (c) { return "<li><p>" + c + "</p></li>"; }).join("") + "</ul></div>";
      else throw a.error;
    }).catch(function (e) { $("#form").insertAdjacentHTML("afterbegin", box("ashby-application-form-failure-container", "We couldn't submit your application", "<p>" + (typeof e === "string" ? e : "There was a problem with the network connection.") + "</p>")); });
  };
</script></body></html>`;

/** A check for humans in place of the page, as Cloudflare shows one. `ASHBY_CHECK` is the box inside it. */
export const ASHBY_GATE = `<!doctype html><html><head><title>Just a moment...</title></head><body><p>Verify you are human</p><iframe src="/turnstile-box.html" style="border:0;width:600px;height:400px"></iframe><script>function solved() { document.cookie = "human=1;path=/"; location.reload(); }</script></body></html>`;
export const ASHBY_CHECK = `<body style="margin:0"><button id="ok" style="width:400px;height:300px" onclick="parent.solved()">Verify</button></body>`;
