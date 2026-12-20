import { AI_TRAP, isAiTrap, rememberCorrection } from "@norinote/answers";
import type { Db } from "@norinote/db";
import type { FilledField } from "./types.js";
import type { Page } from "playwright";
import { runScript } from "./dom.js";
import { classifyField, discoverFields, type DiscoveredField } from "./form.js";
import { labelKey, type WidgetStrategy } from "./recipes.js";

const privateField = /password|passcode|passwd|pwd|one.?time|otp|2fa|mfa|verif|authenticat|security.?code|access.?code|confirmation.?code|auth.?code|enter.{0,12}code|sms|postal.?code|captcha|turnstile|challenge.?response|ssn|s[._ -]s[._ -]n|social.?security|social.?insurance|passport|\bdl[ #_-]|national.?id|tax.?id|birth|payment|billing|card|cc[-_ ]|cvv|cvc|expiry|expiration|ccnum|ccname|bank|routing|account.?number|iban|pin\b|secret|token|login|sign.?in|e.?mail|phone|gender|ethnic|race\b|disabilit|veteran|orientat|pronoun|demographic|self.identif/i;
const privateValue = /\b\d{3}[- ]?\d{2}[- ]?\d{4}\b|(?:\d[ -]?){13,19}|^\d{4,8}$|\S+@\S+/;

export function learnable(field: DiscoveredField) {
  const metadata = [field.label, field.key, field.id, field.name, field.placeholder, field.autocomplete, field.selector, ...field.options ?? []].join(" ");
  if (/licen[cs]e/i.test(metadata) && (!["radio", "checkbox", "select"].includes(field.kind)
    || !field.options?.length || !field.options.every(o => /^(yes|no)$/i.test(o.trim())))) return false;
  return !!field.label && !privateField.test(metadata) && !isAiTrap(metadata)
    && ["custom", "work_auth", "sponsorship"].includes(classifyField(field))
    && ["text", "textarea", "select", "radio", "checkbox"].includes(field.kind);
}

// Check actual controls again in-page, before accessing any values. A portal can swap a node after discovery.
const READ = String.raw`({ fields, sensitive, trap }) => {
  if (document.querySelector('input[type=password],input[autocomplete=one-time-code]')) return [];
  const blocked = new RegExp(sensitive + '|' + trap, 'i');
  return fields.map(f => {
    const nodes = [...document.querySelectorAll(f.selector)];
    if (!nodes.length || nodes.some(n => {
      const help = (n.getAttribute('aria-describedby') || '').split(' ').map(id => document.getElementById(id)?.textContent).join(' ');
      const meta = [n.name,n.id,n.type,n.autocomplete,n.placeholder,n.getAttribute('aria-label'),help,
        ...[...n.labels || []].map(l => l.textContent)].join(' ');
      if (/licen[cs]e/i.test(meta + ' ' + f.label) && f.widget !== 'yesno'
        && !/^(checkbox|radio|select-one)$/.test(n.type)) return true;
      if (f.widget === 'yesno') return blocked.test(meta + ' ' + n.textContent) || n.closest('[hidden],[aria-hidden=true]');
      return !/^(text|textarea|number|select-one|select-multiple|checkbox|radio)$/.test(n.type)
        || n.hasAttribute('data-norinote-code') || n.closest('[hidden],[aria-hidden=true]') || blocked.test(meta);
    })) return null;
    const n = nodes[0];
    if (f.widget === 'yesno') {
      const selected = n.querySelector('button[aria-pressed=true],button[aria-checked=true]');
      const choice = selected?.textContent.trim().toLowerCase();
      if (choice === 'yes' || choice === 'no') return choice === 'yes' ? 'Yes' : 'No';
      const box = n.querySelector('input[type=checkbox]');
      return box?.checked ? 'Yes' : '';
    }
    if (n.type === 'checkbox' && nodes.length === 1) return n.checked ? 'Yes' : 'No';
    if (n.type === 'radio' || n.type === 'checkbox') return nodes.map((x,i) => x.checked && f.options?.[i]).filter(Boolean).join('; ');
    if (n.selectedOptions && /licen[cs]e/i.test(f.label) &&
      [...n.selectedOptions].some(o => o.value && !/^(yes|no)$/i.test(o.textContent.trim()))) return null;
    if (n.selectedOptions) return [...n.selectedOptions].map(o => o.value ? o.textContent.trim() : '').join('; ');
    const value = n.value.trim();
    return /^(?:\d[ -]?){4,9}$|(?:\d[ -]?){13,19}/.test(value) ? null : value;
  });
}`;

export const fieldIdentity = (f: DiscoveredField) => labelKey(f.label) + "|" + (f.key || f.selector);

export async function snapshot(page: Page) {
  const fields = (await discoverFields(page)).filter(learnable);
  const values = await runScript<(string | null)[]>(page, READ, { fields, sensitive: privateField.source, trap: AI_TRAP.source });
  const map = new Map<string, { field: DiscoveredField; value: string }>();
  fields.forEach((field, i) => {
    const value = values[i];
    if (typeof value === "string" && value.length <= 2000 && !privateValue.test(value)) map.set(fieldIdentity(field), { field, value });
  });
  return map;
}

export async function learnChanges(db: Db, userId: string, before: Awaited<ReturnType<typeof snapshot>>, after: Awaited<ReturnType<typeof snapshot>>,
  preserved: Set<string>, strategies: Record<string, WidgetStrategy>, changes: Map<string, FilledField>, choices?: Map<string, string>) {
  for (const [key, entry] of after) {
    const { field } = entry;
    const value = field.widget === "yesno" && choices?.get(key) === "No" && !entry.value ? "No" : entry.value;
    const old = before.get(key);
    if (!old || old.value === value) continue;
    preserved.add(key);
    if (!value) { changes.delete(key); continue; }
    changes.set(key, { label: field.label, kind: field.kind, value });
    if (field.widget) strategies[labelKey(field.label)] = field.widget;
    await rememberCorrection(db, userId, field.label, value).catch(() => {});
  }
}

// Never fall back to the old value of a cleared field or an edit excluded from safe capture.
export function handoffFields(filled: FilledField[], preserved: Set<string>, changes: Map<string, FilledField>) {
  return [...filled.filter(f => !f.identity || !preserved.has(f.identity)), ...changes.values()];
}

// Track trusted edits without inspecting contact values or confusing untouched defaults with edits.
export async function trackEdits(page: Page) {
  const edits = await page.evaluateHandle<(selectors: string[]) => (boolean | string)[]>(`(() => {
    const changed = new WeakMap();
    const mark = e => {
      if (!e.isTrusted) return;
      if (e.type !== 'click') changed.set(e.target, true);
      const wrapper = e.target.closest('button')?.closest('[data-field-path]');
      if (wrapper) {
        const text = e.target.closest('button').textContent.trim().toLowerCase();
        if (text === 'yes' || text === 'no') changed.set(wrapper, text === 'yes' ? 'Yes' : 'No');
      }
    };
    for (const event of ['input', 'change', 'click']) document.addEventListener(event, mark, true);
    return selectors => {
      for (const event of ['input', 'change', 'click']) document.removeEventListener(event, mark, true);
      return selectors.map(s => [...document.querySelectorAll(s)].map(n => changed.get(n)).find(Boolean) || false);
    };
  })()`);
  return async (fields: DiscoveredField[], preserved: Set<string>) => {
    try {
      const flags = await edits.evaluate((read, selectors) => read(selectors), fields.map(f => f.selector));
      const choices = new Map<string, string>();
      fields.forEach((field, i) => {
        const flag = flags[i];
        if (flag) preserved.add(fieldIdentity(field));
        if (typeof flag === "string") choices.set(fieldIdentity(field), flag);
      });
      return choices;
    } finally {
      await edits.dispose();
    }
  };
}

export class ControlStopped extends Error {}
