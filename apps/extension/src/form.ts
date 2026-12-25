import { bareNumber } from "../../../packages/apply/src/number.js";
import { pickLocation } from "../../../packages/apply/src/place.js";
import { matchOption } from "../../../packages/answers/src/text.js";
import { asksFuturePlace, classifySlot, labelKey, onlyTheirs, type FieldType } from "../../../packages/answers/src/slots.js";
import { demographicAnswer, isAiTrap, privateField, safeCorrection, unsafeControl, withoutIds } from "@norinote/shared/autofill";
import type { Asked, Bundle, Change } from "./types.js";
import { until } from "./wait.js";

export { until };

/** Around what is left for the person. */
const OPEN = "2px solid #d97706";
type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const normalize = (s: string) => s.replace(/\s+/g, " ").replace(/[*✱＊]+$/, "").trim();
const matches = (a: string, b: string) => normalize(a).toLowerCase() === normalize(b).toLowerCase();
/** An element's text with its parts kept apart: Lever's "RESUME/CV" next to "Couldn't" is no "CVC" (a card's code). */
function words(el?: Element | null) {
  const parts: string[] = [];
  if (el) for (const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); walk.nextNode();) parts.push(walk.currentNode.textContent ?? "");
  return parts.join(" ").replace(/\s+/g, " ").trim();
}
const option = (el: Control) => words(el.labels?.[0]) || el.getAttribute("aria-label") || "";
const workdayField = (el: Element) => el.closest('[data-automation-id^="formField-"]');
function workdayKey(el: Element) {
  const field = workdayField(el);
  return field?.getAttribute("data-fkit-id")
    || (field?.getAttribute("data-automation-id") || el.getAttribute("data-automation-id"))?.replace(/^formField-/, "");
}
const blocked = (meta: string) => unsafeControl.test(meta) || isAiTrap(meta);
const login = () => document.querySelector('input[type=password],input[autocomplete="one-time-code"]');

/** Where a site keeps its voluntary questions about who the person is. Nothing in there is ever learned. */
const SURVEY = ".ashby-survey-form-container, #demographic-section, .demographic--container, .eeo-section";
/** One question with everything that answers it. */
const QUESTION = '[data-field-path], .application-question, [data-automation-id^="formField-"], fieldset, [role="group"]';

const sameName = (el: Control) => el.name
  ? Array.from((el.form ?? document).querySelectorAll<HTMLInputElement>(`input[type="${el.type}"][name="${CSS.escape(el.name)}"]`)) : [];

/**
 * The boxes that answer one question together, or none for a box on its own. They share a name, or a block that holds
 * little else: Ashby names each box after its own words, and a whole section of a form may be one fieldset.
 */
function boxes(el: Control): HTMLInputElement[] {
  if (el.type !== "checkbox") return [];
  const block = el.closest(QUESTION);
  const others = block?.querySelectorAll("input:not([type=checkbox],[type=hidden]),select,textarea").length ?? 0;
  const together = block && others < 2 ? Array.from(block.querySelectorAll<HTMLInputElement>("input[type=checkbox]")) : [];
  const group = together.length > 1 ? together : sameName(el);
  return group.length > 1 ? group : [];
}

function describe(el: Control) {
  if (!/^(text|textarea|email|tel|url|number|date|select-one|select-multiple|radio|checkbox|file)$/.test(el.type)
    || el.matches(":disabled,[readonly],[data-norinote-code]") || el.closest('[hidden],[inert],[aria-hidden=true]')) return;
  if (el.type !== "file" && !el.getClientRects().length) return;
  const text = (attr: string) => el.getAttribute(attr)?.split(/\s+/).map(id => document.getElementById(id)?.textContent).join(" ");
  const wrapper = el.closest("[data-field-path]");
  const path = wrapper?.getAttribute("data-field-path");
  const legend = el.closest("fieldset")?.querySelector("legend")?.textContent;
  const placeholder = el.getAttribute("placeholder");
  const title = wrapper?.querySelector(".ashby-application-form-question-title, label") ?? workdayField(el)?.querySelector("label");
  const group = el.closest('[role="group"],[role="radiogroup"]');
  const groupLabel = group?.getAttribute("aria-labelledby")?.split(/\s+/).map(id => document.getElementById(id)?.textContent).join(" ");
  // Lever's question stands above its answer, tied to it by nothing. Its own fields are wrapped in a label as well.
  const asks = words(el.closest(".application-question")?.querySelector(".application-label"));
  const together = boxes(el);
  const question = legend || groupLabel || group?.getAttribute("aria-label")
    || wrapper?.querySelector(".ashby-application-form-question-title")?.textContent
    || (title && !/^(radio|checkbox)$/.test((title as HTMLLabelElement).control?.getAttribute("type") ?? "") ? title.textContent : "") || asks;
  // A box that only says "Yes" is named by its question; one with its own sentence by that.
  const bare = el.type === "checkbox" && /^(yes|i agree|agree|i accept|i understand)\.?$/i.test(option(el));
  const label = normalize(el.type === "radio" || together.length ? question || "" : (el.type === "file" && groupLabel) || (bare && question)
    || text("aria-labelledby") || (!["checkbox", "file"].includes(el.type) && asks) || option(el) || title?.textContent || placeholder || "");
  const meta = withoutIds([wrapper?.querySelector(".ashby-application-form-question-description")?.textContent, label === normalize(asks) ? "" : label, legend, path, groupLabel, title?.textContent, workdayKey(el), el.name, el.id, el.autocomplete, placeholder, el.getAttribute("aria-label"),
    el.getAttribute("data-automation-id"), text("aria-describedby"), text("aria-labelledby"),
    ...Array.from(el.labels ?? [], words), el instanceof HTMLSelectElement ? el.textContent : ""].join(" "));
  // Not by the words of Lever's question: an approved answer about "payment systems" goes in. It is only never learned.
  if (blocked(meta)) return;
  const keys = [workdayKey(el), el.name, el.id, path, label, together.length ? option(el) : ""].filter((s): s is string => !!s);
  const type = el instanceof HTMLSelectElement ? "select" : el.type as FieldType;
  const required = el.required || el.getAttribute("aria-required") === "true" || group?.getAttribute("aria-required") === "true"
    || !!title?.className.includes("_required") || /[*✱＊]/.test(option(el) + title?.textContent) || /[*✱＊]$/.test(asks);
  // A box's own name may be its answer ("LinkedIn"), which says nothing about the question.
  const name = together.some(b => b.name !== el.name) ? "" : el.name;
  const asked = { key: (name ? keys[0] : path) ?? "", label, type, required, options: [], name, id: el.id, autocomplete: el.autocomplete, placeholder };
  const offered = el instanceof HTMLSelectElement ? Array.from(el.options, o => o.text)
    : (type === "radio" ? sameName(el) : together).flatMap(b => [option(b), b.value]);
  // Where the person will work, or what they want to add, is not in their profile: Nori leaves those to them everywhere.
  return { keys, label, meta: meta + " " + asks, together, slot: classifySlot(asked), theirs: asksFuturePlace(asked) || onlyTheirs(asked) || isAiTrap(asks), required, type,
    survey: !!el.closest(SURVEY) || offered.some(demographicAnswer) };
}

/** Ashby's "Autofill from resume" box above the form: with a file in it, Ashby writes its own guesses into the answers. */
const AUTOFILL = ".ashby-application-form-autofill-pane, .ashby-application-form-autofill-uploader";
/** A school, its degree and its dates belong together and come from Ashby's own list: the person's to fill. */
const EDUCATION = ".ashby-application-form-input-education-entry";
/** Ashby's boxes with a list of their own (places, long menus): emptied again unless something is chosen from it. */
const LIST = "input.ashby-application-form-input-autocomplete, [data-field-path] input[role=combobox][aria-autocomplete=list]";
const DATE = ".ashby-application-form-input-date";

/**
 * Ashby stores each answer as it is given (a text once the box is left) and sends what it has stored, not what the page
 * shows. So there the answers go in one at a time, each stored before the next.
 */
let stored = 0, uploads = 0;
if (/(^|\.)ashbyhq\.com$/.test(location.hostname)) {
  new PerformanceObserver(list => {
    for (const { name } of list.getEntries()) {
      if (/[?&]op=ApiSetFormValue/.test(name)) stored++;
      if (/[?&]op=ApiCreateFileUploadHandle/.test(name)) uploads++;
    }
  }).observe({ type: "resource" });
}
async function store(el: Element, before: number) {
  if (!/(^|\.)ashbyhq\.com$/.test(location.hostname)) return;
  el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  const started = uploads;
  const uploading = el.matches("[type=file]") && await until(() => uploads > started || stored > before, 2000);
  await until(() => stored > before, uploading ? 15_000 : 1000);
}

function assign(el: Control, property: string, value: string | boolean | FileList) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), property)?.set?.call(el, value);
  for (const name of ["input", "change"]) el.dispatchEvent(new Event(name, { bubbles: true }));
}

function answerFor(field: NonNullable<ReturnType<typeof describe>>, data: Bundle): string {
  if (field.keys.some(key => data.blank?.includes(key))) return "";
  const hint = data.hints.find(h => field.label && labelKey(h.label) === labelKey(field.label));
  const slot = field.slot === "custom" ? hint?.slot : field.slot;
  return field.keys.map(key => data.answers["field:" + key]).find(Boolean) ?? (slot && !field.theirs ? data.slots[slot] : "") ?? "";
}

function fill(el: Control, field: NonNullable<ReturnType<typeof describe>>, data: Bundle) {
  if (field.keys.some(key => data.blank?.includes(key)) || leverPlace(el) || el.matches(`${MENU}, ${LIST}`) || el.closest(`${AUTOFILL}, ${EDUCATION}`)) return false;
  const hint = data.hints.find(h => field.label && labelKey(h.label) === labelKey(field.label));
  const slot = field.slot === "custom" ? hint?.slot : field.slot;
  if (el instanceof HTMLInputElement && el.type === "file") {
    const resume = slot === "resume" || workdayKey(el) === "resumeAttachments--attachments";
    if (!resume || !data.pdf || !data.resume || el.files?.length) return false;
    const files = new DataTransfer();
    files.items.add(new File([Uint8Array.from(atob(data.pdf), c => c.charCodeAt(0))], data.resume.filename, { type: "application/pdf" }));
    assign(el, "files", files.files);
    return !!el.files?.length;
  }
  let answer = answerFor(field, data);
  // "165,000 USD per year" in a box that takes only a number.
  if (el.type === "number") answer = bareNumber(answer, field.slot === "phone") ?? "";
  if (el.matches(DATE)) answer = /^\d\d?\/\d\d?\/\d{4}$/.test(answer) ? answer : answer.replace(/^(\d{4})-(\d\d)-(\d\d)$|^.*$/s, (_, y, m, d) => y ? `${m}/${d}/${y}` : "");
  if (!answer) return false;
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
    if (el.checked || (el.type === "radio" && el.name && el.form?.querySelector(`input[name="${CSS.escape(el.name)}"]:checked`))) return false;
    // "Yes" ticks a box on its own, or the one it was given for. In a group it is one of the options.
    const its = !field.together.length || [el.id, option(el), sameName(el).length < 2 && el.name].some(key => key && data.answers["field:" + key] === answer);
    if (!(el.type === "checkbox" && its && /^(yes|true)$/i.test(answer))
      && !answer.split(/;\s*/).some(a => matches(a, option(el)) || matches(a, el.value))) return false;
    assign(el, "checked", true);
    return el.checked;
  }
  if (el.value) return false;
  if (el instanceof HTMLSelectElement && el.multiple) {
    for (const o of el.options) o.selected = !o.disabled && answer.split(/;\s*/).some(a => matches(o.text, a) || matches(o.value, a));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return !!el.selectedOptions.length;
  }
  if (el instanceof HTMLSelectElement) {
    const choice = Array.from(el.options).find(o => !o.disabled && (matches(o.text, answer) || matches(o.value, answer)));
    if (!choice) return false;
    assign(el, "value", choice.value);
  } else assign(el, "value", answer);
  return !!el.value;
}

/** Lever empties its location box unless a place is chosen from its own list, so it is filled apart (fillLever). */
const leverPlace = (el: Control) => el.name === "location" ? el.form?.querySelector<HTMLInputElement>('input[name="selectedLocation"]') ?? null : null;
const shown = (selector: string) => !!document.querySelector(selector)?.getClientRects().length;

/**
 * What Lever's page does after the first pass: it reads the resume and types its own guesses into the boxes left empty,
 * and it takes a place only from its list. The guesses go (not what the person typed), and the place is chosen when the
 * list has the person's. Returns 1 when a required place was still open and is now set.
 */
export async function fillLever(data: Bundle, typed: Set<EventTarget>): Promise<number> {
  const form = document.querySelector<HTMLFormElement>("#application-form");
  if (!form) return 0;
  const guessed = Array.from(form.elements).filter((el): el is HTMLInputElement => el instanceof HTMLInputElement
    && /^(org|phone|name|email|location|urls\[.*\]|residentialLocation\[.*\])$/.test(el.name) && !el.value);
  if (data.pdf) await until(() => shown(".resume-upload-success") || shown(".resume-upload-failure"), 15_000);
  for (const el of guessed) if (el.value && !typed.has(el)) {
    const place = leverPlace(el);
    if (place) place.value = "";
    assign(el, "value", "");
  }
  const el = form.querySelector<HTMLInputElement>('input[name="location"]');
  const place = el && leverPlace(el);
  const value = data.answers["field:location"] ?? data.slots.location;
  if (!el || !place || !value || el.value || typed.has(el) || data.blank?.includes("location")) return 0;
  const open = el.required || /[*✱]/.test(el.closest(".application-question")?.textContent ?? "");
  el.focus();
  assign(el, "value", value.split(",")[0]!.trim());
  for (const type of ["keydown", "keyup"]) el.dispatchEvent(new KeyboardEvent(type, { bubbles: true }));
  const choices = () => Array.from(document.querySelectorAll<HTMLElement>(".dropdown-results > div")).filter(o => o.getClientRects().length);
  await until(() => choices().length > 0, 6000);
  const choice = choices()[pickLocation(choices().map(o => o.innerText), value)];
  if (!typed.has(el)) {
    if (choice) for (const type of ["mousedown", "mouseup", "click"]) choice.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    else assign(el, "value", "");
  }
  el.blur();
  if (!place.value) { if (open) el.style.outline = OPEN; return 0; }
  el.style.outline = "";
  return open ? 1 : 0;
}

/** Greenhouse's menus (react-select): typed text only searches, so an answer counts once an option is chosen. */
const MENU = "input.select__input[role=combobox]";
const chosen = (el: Element) => el.closest(".select__control")?.querySelectorAll(".select__single-value,.select__multi-value").length ?? 0;

/** Ashby's lists: type, wait for the list, choose what means the answer. No match leaves the box empty for the person. */
async function fillLists(data: Bundle, typed: Set<EventTarget>, controls: Control[]): Promise<{ filled: number; required: number }> {
  let filled = 0, required = 0;
  const options = () => Array.from(document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')).filter(o => o.getClientRects().length);
  for (const el of controls.filter(c => c.matches(LIST) && !c.closest(EDUCATION))) {
    const field = describe(el);
    const answer = field && answerFor(field, data);
    if (!field || !answer || el.value || typed.has(el)) continue;
    const find = () => {
      const texts = options().map(o => normalize(o.innerText));
      const text = field.slot === "location" ? texts[pickLocation(texts, answer)] : matchOption(answer, texts);
      return options().find(o => normalize(o.innerText) === text);
    };
    const before = stored;
    el.focus();
    // A place is searched by its city; a menu by the answer's own words, and then looked through whole.
    let choice: HTMLElement | undefined;
    for (const query of field.slot === "location" ? [answer.split(",")[0]!.trim()] : [answer, ""]) {
      assign(el, "value", query);
      if (!query) for (const type of ["mousedown", "mouseup", "click"]) el.dispatchEvent(new MouseEvent(type, { bubbles: true }));
      await until(() => !!find(), field.slot === "location" ? 6000 : 2000);
      if ((choice = find()) || typed.has(el)) break;
    }
    if (typed.has(el)) continue;
    const text = choice && normalize(choice.innerText);
    if (choice) for (const type of ["mousedown", "mouseup", "click"]) choice.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
    if (!text || !await until(() => matches(el.value, text) && !options().length, 1500)) assign(el, "value", "");
    else await store(el, before);
    el.blur();
    if (!el.value) { if (field.required) el.style.outline = OPEN; continue; }
    filled++;
    if (field.required) required++;
    el.style.outline = "";
  }
  return { filled, required };
}

/** Everything that takes a choice from a list only. */
export async function fillMenus(data: Bundle, typed: Set<EventTarget>, controls: Control[]): Promise<{ filled: number; required: number }> {
  let { filled, required } = await fillLists(data, typed, controls);
  for (const el of controls.filter((c): c is HTMLInputElement => c.matches(MENU))) {
    const field = describe(el);
    const control = el.closest(".select__control");
    const answer = field && answerFor(field, data);
    if (!field || !control || !answer || chosen(el) || typed.has(el)) continue;
    const options = () => Array.from(document.querySelectorAll<HTMLElement>(".select__menu .select__option"));
    for (const want of answer.split(/\s*;\s*/).filter(Boolean)) {
      const before = chosen(el);
      if (!options().length) control.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
      let choice: HTMLElement | undefined;
      if (field.slot === "location") {
        // The places come from a search, and only the person's own place is taken from them.
        assign(el, "value", want.split(",")[0]!.trim());
        await until(() => pickLocation(options().map(o => o.innerText), want) >= 0, 6000);
        choice = options()[pickLocation(options().map(o => o.innerText), want)];
      } else {
        await until(() => options().length > 0, 1500);
        const text = matchOption(want, options().map(o => o.innerText));
        choice = options().find(o => o.innerText === text);
      }
      choice?.click();
      if (!choice || !await until(() => chosen(el) > before, 1500)) {
        assign(el, "value", "");
        break;
      }
    }
    if (options().length) el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    el.blur();
    if (!chosen(el)) { if (field.required) el.style.outline = OPEN; continue; }
    filled++;
    if (field.required) required++;
    el.style.outline = "";
  }
  return { filled, required };
}

/** The answer as it stands. For boxes that belong together: the ones chosen. */
function read(el: Control, together: HTMLInputElement[] = []): string {
  if (together.length) return together.filter(b => b.checked).map(b => option(b) || b.value).join("; ");
  if (el instanceof HTMLSelectElement) return Array.from(el.selectedOptions, o => o.value ? o.text.trim() : "").join("; ");
  if (el instanceof HTMLInputElement && el.type === "checkbox") return el.checked ? "Yes" : "No";
  if (el instanceof HTMLInputElement && el.type === "radio") return el.checked ? option(el) || el.value : "";
  return el.value.trim();
}

// Ashby also uses untyped buttons outside forms. Never activate a default submit button.
async function fillWidgets(data: Bundle, changed: (change: Change) => void, signal: AbortSignal, seen: WeakSet<Element>) {
  let filled = 0, missing = 0;
  for (const entry of document.querySelectorAll<HTMLElement>("[data-field-path]")) {
    const buttons = Array.from(entry.querySelectorAll<HTMLButtonElement>('button:enabled'))
      .filter(b => b.type === "button" || (!b.hasAttribute("type") && !b.form));
    const title = entry.querySelector(".ashby-application-form-question-title, label");
    const label = normalize(title?.textContent ?? "");
    const key = entry.dataset.fieldPath;
    const choices = buttons.map(b => normalize(b.innerText).toLowerCase());
    const survey = !!entry.closest(SURVEY);
    if (!key || !label || choices.length !== 2 || !choices.includes("yes") || !choices.includes("no")) continue;
    if (data.blank?.includes(key) || data.blank?.includes(label)) continue;
    const meta = () => withoutIds(key) + " " + entry.textContent + " " + buttons.map(b => b.getAttribute("aria-label")).join(" ");
    if (blocked(meta()) || !entry.getClientRects().length || seen.has(entry)) continue;
    seen.add(entry);
    const selected = buttons.find(b => b.matches('[aria-pressed="true"],[aria-checked="true"]'));
    const answer = data.answers["field:" + key] ?? data.answers["field:" + label];
    const target = answer ? buttons.find(b => matches(b.innerText, answer)) : undefined;
    if (!selected && target) {
      const already = stored;
      target.click();
      filled++;
      await store(target, already);
    } else if (!selected && (title?.className.includes("_required") || /[*✱]/.test(title?.textContent ?? ""))) {
      entry.style.outline = OPEN;
      missing++;
    }
    const before = (selected || target)?.innerText.trim();
    for (const b of buttons) b.addEventListener("click", event => {
      if (!event.isTrusted || survey || login() || privateField.test(meta()) || blocked(meta()) || !/^(yes|no)$/i.test(b.innerText.trim())) return;
      entry.style.outline = "";
      changed({ label, kind: "radio", value: b.innerText.trim() === before ? "" : b.innerText.trim() });
    }, { signal });
  }

  for (const button of document.querySelectorAll<HTMLButtonElement>('button[type="button"][aria-haspopup="listbox"]:enabled')) {
    const label = workdayField(button)?.querySelector("label")?.textContent ?? "";
    const key = workdayKey(button);
    if (!key || !label || blocked(label + " " + key) || !button.getClientRects().length
      || !/^(select( one)?|choose( one)?|)$/i.test(button.innerText.trim())) continue;
    const answer = data.answers["field:" + key];
    if (answer && button.hasAttribute("aria-controls")) {
      button.click();
      const list = document.getElementById(button.getAttribute("aria-controls")!);
      const option = Array.from(list?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])
        .find(o => matches(o.innerText, answer) && !o.closest('a, input, button:not([type="button"]), [aria-disabled=true]'));
      if (option) {
        option.click();
        filled++;
        continue;
      }
      if (button.getAttribute("aria-expanded") === "true" && button.type === "button") button.click();
    }
    if (/[*✱]/.test(label) || button.getAttribute("aria-required") === "true") {
      button.style.outline = OPEN;
      missing++;
    }
  }
  return { filled, missing };
}

/** `seen`: the questions an earlier pass over this page has dealt with. Only new ones are filled then, and no file. */
export async function fillForm(data: Bundle, changed: (change: Change) => void, signal: AbortSignal, seen = new WeakSet<Element>(), again = false) {
  let filled = 0, missing = 0;
  if (login()) return { filled, missing, controls: [], login: true };
  ({ filled, missing } = await fillWidgets(data, changed, signal, seen));
  const controls = Array.from(document.querySelectorAll<Control>("input,textarea,select"))
    .filter(el => !seen.has(el) && !(again && el.type === "file") && describe(el));
  for (const el of controls) {
    seen.add(el);
    const field = describe(el);
    const already = stored;
    if (!field || !fill(el, field, data)) continue;
    filled++;
    await store(el, already);
  }
  for (const el of controls) {
    const field = describe(el);
    if (!field) continue;
    const { label, meta, type, slot } = field;
    if (field.required && (el.validity.valueMissing || (!el.value && !chosen(el) && !["checkbox", "radio"].includes(type)))) {
      missing++;
      const outline = el.style.outline;
      el.style.outline = OPEN;
      el.addEventListener("input", () => { el.style.outline = outline; }, { once: true });
    }
    // What is typed in a menu is a search, not an answer to learn.
    if (el.matches(`${MENU}, ${LIST}`) || !label || label.length > 500 || privateField.test(meta) || /licen[cs]e/i.test(meta)
      || field.survey || !["custom", "work_auth", "sponsorship", "relocation"].includes(slot)
      || !["text", "textarea", "number", "select", "checkbox", "radio"].includes(type)) continue;
    const originalType = el.type;
    const before = read(el, field.together);
    if (!safeCorrection(label, before)) continue;
    el.addEventListener("change", event => {
      if (!event.isTrusted || login() || describe(el)?.meta !== meta || el.type !== originalType) return;
      const value = read(el, field.together);
      const kind = type === "number" ? "text" : type as Change["kind"];
      changed({ label, kind, value: value !== before && value.length <= 2000 && safeCorrection(label, value) ? value : "" });
    }, { signal });
  }
  return { filled, missing, controls };
}

/** What a menu offers. It is opened for a moment to see. */
async function choicesOf(el: Control): Promise<string[]> {
  const list = el.matches(MENU) ? ".select__menu .select__option" : '[role="listbox"] [role="option"]';
  const texts = () => Array.from(document.querySelectorAll<HTMLElement>(list)).filter(o => o.getClientRects().length).map(o => normalize(o.innerText)).filter(Boolean);
  const target = el.matches(MENU) ? el.closest(".select__control") : el;
  if (!target || texts().length) return [];
  el.focus();
  for (const type of ["mousedown", "mouseup", "click"]) target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
  await until(() => texts().length > 0, 1500);
  const found = texts();
  if (found.length) el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  el.blur();
  return found;
}

/**
 * The required questions that are still open: the ones the person can answer on Nori's board, and, in words, what only the page
 * can take (a file, a school, something private, an answer the site does not accept). `look`: open menus to read their choices.
 */
export async function openQuestions(look = true): Promise<{ questions: Asked[]; rest: string[]; controls: Element[] }> {
  const questions: Asked[] = [], rest = new Set<string>(), controls: Element[] = [];
  if (login()) return { questions, rest: ["This page asks you to sign in or to enter a code."], controls };
  const add = (el: Element, text: string, type: Asked["type"], options: string[] = []) => {
    controls.push(el);
    const id = "field:" + text;
    if (!questions.some(q => q.id === id)) questions.push({ id, text, type, options: [...new Set(options.filter(Boolean))].slice(0, 300), required: true });
  };
  for (const el of document.querySelectorAll<Control>("input,textarea,select")) {
    if (el.closest("[hidden],[inert],[aria-hidden=true]") || el.closest(AUTOFILL) || (el.type !== "file" && !el.getClientRects().length)) continue;
    const field = describe(el);
    if (!field) {
      if (el.required && el.validity.valueMissing && !el.matches(":disabled")) rest.add("The form asks something Nori leaves to you.");
      continue;
    }
    const { label, together, type, required } = field;
    const group = type === "radio" ? sameName(el) : together;
    const empty = group.length ? !group.some(b => b.checked) : type === "checkbox" || type === "radio" ? !(el as HTMLInputElement).checked
      : type === "file" ? !(el as HTMLInputElement).files?.length : el.matches(MENU) ? !chosen(el) : !el.value.trim();
    if (!empty) {
      if (!el.validity.valid && !el.validity.valueMissing) rest.add(`The site does not accept the answer to “${label}”.`);
      continue;
    }
    if (!required && !el.validity.valueMissing) continue;
    if (type === "file") {
      // A site that takes the file away once it is uploaded shows its name instead.
      const box = el.closest(".file-upload, .application-question, [data-field-path], [role=group]");
      if (el.validity.valueMissing || !/\.(pdf|docx?|txt|rtf)\b/i.test(box?.textContent ?? "")) rest.add(`Attach a file: “${label || "Resume"}”.`);
    } else if (el.closest(EDUCATION)) rest.add("Choose your school on the page.");
    else if (leverPlace(el)) rest.add("Choose your location from the list on the page.");
    else if (!label || label.length > 500) rest.add("The form asks something Nori can't read.");
    else if (el instanceof HTMLSelectElement) add(el, label, el.multiple ? "multiselect" : "select", Array.from(el.options).filter(o => o.value && !o.disabled).map(o => normalize(o.text)));
    else if (el.matches(`${MENU}, ${LIST}`)) {
      const options = look && field.slot !== "location" ? await choicesOf(el) : [];
      add(el, label, options.length ? el.closest(".select__control")?.querySelector(".select__value-container--is-multi") ? "multiselect" : "select" : "text", options);
    } else if (group.length) for (const b of group) add(b, label, type === "radio" ? "select" : "multiselect", group.map(g => normalize(option(g)) || g.value));
    else if (type === "checkbox") add(el, label, "boolean", ["Yes", "No"]);
    else add(el, label, type === "textarea" ? "textarea" : "text");
  }
  // Ashby's yes/no buttons.
  for (const entry of document.querySelectorAll<HTMLElement>("[data-field-path]")) {
    const title = entry.querySelector(".ashby-application-form-question-title, label");
    const buttons = Array.from(entry.querySelectorAll<HTMLButtonElement>("button:enabled")).filter(b => /^(yes|no)$/i.test(b.innerText.trim()));
    if (buttons.length !== 2 || !entry.getClientRects().length || buttons.some(b => b.matches('[aria-pressed="true"],[aria-checked="true"]'))) continue;
    if (!title?.className.includes("_required") && !/[*✱]/.test(title?.textContent ?? "")) continue;
    const label = normalize(title?.textContent ?? "");
    if (!label || blocked(entry.textContent ?? "")) rest.add("The form asks something Nori leaves to you.");
    else add(entry, label, "select", ["Yes", "No"]);
  }
  return { questions, rest: [...rest], controls };
}
