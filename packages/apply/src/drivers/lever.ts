import type { Page } from "playwright";
import { runScript } from "../dom.js";
import type { Driver, FillResult, PendingQuestion } from "../types.js";
import { fillFlow, submitFlow, type FlowOptions } from "../flow.js";
import { classifyField, discoverFields, pendingFromField, type DiscoveredField } from "../form.js";
import { parseHttpUrl } from "./util.js";

const LEVER_HOST = /^jobs(\.eu)?\.lever\.co$/i;

/** `…/{company}/{id}` -> `…/{company}/{id}/apply`, or null when the URL is not a Lever posting. */
export function leverFormUrl(url: string): string | null {
  const u = parseHttpUrl(url);
  if (!u || !LEVER_HOST.test(u.hostname)) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (parts.length !== 2 && !(parts.length === 3 && parts[2] === "apply")) return null;
  const [company, id] = parts;
  u.pathname = `/${company}/${id}/apply`;
  u.hash = "";
  return u.toString();
}

const FORM = ["#application-form", "form.application-form", "form[action*='lever']"];

/**
 * What Lever's page does that the shared reader cannot see. The location box is emptied when the person leaves it without
 * choosing a suggestion, so it must be picked. Answering the voluntary disability question opens a signature and a date,
 * which only the person can give: Nori leaves the question blank, and asks for both when the employer requires it.
 */
async function leverFields(page: Page, fields: DiscoveredField[]): Promise<DiscoveredField[]> {
  const structured = await runScript<boolean>(page, `() => !!document.querySelector('input[name="selectedLocation"]')`);
  // A question with one box to tick: the box says "Yes", the question stands above it. A box with its own sentence is read by that.
  const above = await runScript<Record<string, string>>(page, `() => Object.fromEntries([...document.querySelectorAll('#application-form input[type=checkbox][name^="cards["]')].map((el) => [el.name, (el.closest('.application-question')?.querySelector('.application-label .text')?.textContent ?? '').replace(/[*✱]/g, '').replace(/\\s+/g, ' ').trim()]))`);
  return fields.flatMap((f) => {
    const title = f.widget === "checkbox" && f.name ? above[f.name] : undefined;
    if (title && title !== f.label && f.label.length < 40) return [{ ...f, label: /^(yes|i agree|agree|i accept|i understand)\.?$/i.test(f.label) ? title : `${title} ${f.label}` }];
    if (f.name === "location" && structured) return [{ ...f, widget: "location" as const, mustPick: true }];
    if (f.name === "eeo[disability]" && !f.required) return [];
    // The button's own words are part of the label on the page ("Resume/CV ATTACH RESUME/CV").
    if (f.name === "resume") return [{ ...f, label: f.label.replace(/\s*attach resume\/cv\s*$/i, "") || "Resume/CV" }];
    // A second upload box ("Portfolio", "Work sample"): Nori has no file for it, and never puts the resume there.
    if (f.kind === "file" && classifyField(f) !== "resume") return [{ ...f, manualUpload: true }];
    if (f.name === "eeo[disabilitySignature]") return [{ ...f, label: "Your signature on the self-identification form (type your full name)" }];
    if (f.name === "eeo[disabilitySignatureDate]") return [{ ...f, label: "The date you signed the self-identification form (MM/DD/YYYY)" }];
    return [f];
  });
}

const flow: FlowOptions = {
  name: "lever",
  receiptUrl: /^\/[^/]+\/[^/]+\/thanks\/?$/,
  returnedForm: "#application-form",
  preferredForms: FORM,
  formUrl: leverFormUrl,
  enrich: leverFields,
  firstField: "#application-form input[name=name], #application-form input",
};

/**
 * Lever reads the resume and types its own guesses (company, links, address) into every box left empty. The ones Nori did
 * not fill are emptied again: the employer gets only what the person's receipt shows. Arg: the names Nori or the person filled.
 */
const CLEAR_GUESSES_SCRIPT = String.raw`function (kept) {
  var cleared = [];
  document.querySelectorAll('#application-form').forEach(function (form) {
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!/^(org|phone|name|email|location|urls\[.*\]|residentialLocation\[.*\])$/.test(el.name) || kept.indexOf(el.name) >= 0 || !el.value) return;
      if (el.name === 'location') { var id = form.querySelector('input[name="selectedLocation"]'); if (id) id.value = ''; }
      el.value = '';
      el.dispatchEvent(new Event('change', { bubbles: true }));
      cleared.push(el.name);
    });
  });
  return cleared;
}`;

/**
 * The answers Lever's own page would refuse. Its button runs the browser's built-in checks, which only show a bubble: no
 * error text, no request, nothing to read after the click. So they are read before it.
 */
const REFUSED_SCRIPT = String.raw`function () {
  var form = document.querySelector('#application-form');
  if (!form) return [];
  function clean(s) { return String(s || '').replace(/[*✱]/g, '').replace(/\s+/g, ' ').trim(); }
  function labelOf(el) {
    var q = el.closest('.application-question');
    var t = q && q.querySelector('.application-label');
    return clean((t || (el.labels && el.labels[0]) || {}).textContent || el.name);
  }
  var out = [];
  function add(el, why) { if (el.name && !out.some(function (x) { return x.name === el.name; })) out.push({ name: el.name, label: labelOf(el), why: clean(why) }); }
  var els = Array.prototype.slice.call(form.elements);
  form.querySelectorAll('[data-qa="structured-contact-location-question"]').forEach(function (block) {
    var input = block.querySelector('input[name="location"]'), picked = block.querySelector('input[name="selectedLocation"]');
    if (!input || !picked || input.disabled || !input.getClientRects().length) return;
    var label = block.querySelector('.application-label');
    if (!input.required && input.getAttribute('aria-required') !== 'true' && !/[*✱]/.test(label ? label.textContent : '')) return;
    var place = null;
    try { place = JSON.parse(picked.value); } catch (e) { /* nothing picked */ }
    if (!place || !place.id || !input.value.trim() || place.name !== input.value.trim()) add(input, 'choose your current location from Lever’s suggestions');
  });
  els.forEach(function (el) {
    if (el.type === 'checkbox' && el.closest('.required-field') && !el.closest('.hidden') && !els.some(function (x) { return x.name === el.name && x.checked; })) add(el, 'choose at least one');
    else if (el.willValidate && !el.checkValidity()) add(el, el.validationMessage);
  });
  return out;
}`;

type Refused = { name: string; label: string; why: string };
const refused = (page: Page) => runScript<Refused[]>(page, REFUSED_SCRIPT);
const reasonFor = (bad: Refused[]) => `Lever would not take the form as it is: ${bad.slice(0, 5).map((b) => `${b.label} (${b.why})`).join("; ")}.`;

async function askAgain(page: Page, bad: Refused[]): Promise<PendingQuestion[]> {
  const fields = await leverFields(page, await discoverFields(page, FORM)).catch(() => [] as DiscoveredField[]);
  return bad.map((b) => {
    const field = fields.find((f) => f.name === b.name);
    return field ? pendingFromField({ ...field, required: true }) : { id: `field:${b.name}`, text: b.label, type: "text", options: [], required: true };
  });
}

const nameOf = (identity: string) => identity.slice(identity.lastIndexOf("|") + 1);

export const leverDriver: Driver = {
  name: "lever",
  detect: (url) => leverFormUrl(url) !== null,
  formUrl: leverFormUrl,
  enrich: leverFields,
  async fill(page, ctx) {
    const result = await fillFlow(page, ctx, flow);
    if (result.status !== "filled") return result;
    const kept = [...result.fields.map((f) => f.identity ?? ""), ...ctx.preserved ?? []].map(nameOf);
    const cleared = await runScript<string[]>(page, CLEAR_GUESSES_SCRIPT, kept);
    if (cleared.length) ctx.onEvent("guesses_cleared", `Emptied ${cleared.length} box(es) Lever filled by itself from the resume`, { cleared });
    const bad = await refused(page);
    if (!bad.length) return result;
    const reason = reasonFor(bad);
    ctx.onEvent("needs_user", reason, { refused: bad }, "warn");
    const names = new Set(bad.map((b) => b.name));
    return {
      ...result, status: "needs_user", needsUser: { kind: "questions", reason }, pending: await askAgain(page, bad),
      fields: result.fields.filter((f) => !names.has(nameOf(f.identity ?? ""))),
    } satisfies FillResult;
  },
  async submit(page, ctx) {
    const bad = await refused(page);
    if (bad.length) return { status: "needs_user", needsUser: { kind: "other", reason: reasonFor(bad) }, submitClicked: false, durationMs: 0 };
    return submitFlow(page, ctx, flow);
  },
};
