import type { Page } from "playwright";
import { runScript } from "../dom.js";
import type { Driver } from "../types.js";
import { fillFlow, submitFlow, type FlowOptions } from "../flow.js";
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

const flow: FlowOptions = {
  name: "lever",
  receiptUrl: /^\/[^/]+\/[^/]+\/thanks\/?$/,
  preferredForms: ["#application-form", "form.application-form", "form[action*='lever']"],
  formUrl: leverFormUrl,
  firstField: "#application-form input[name=name], #application-form input",
};

// Lever accepts free typing in the visible input even when no dropdown item was selected.
async function locationIssue(page: Page) {
  const invalid = await runScript<boolean>(page, `() => Array.from(
    document.querySelectorAll('[data-qa="structured-contact-location-question"]')
  ).some((block) => {
    const input = block.querySelector('input[name="location"]');
    const selection = block.querySelector('input[name="selectedLocation"]');
    if (!input || !selection || input.disabled || !input.getClientRects().length) return false;
    const required = input.required || input.getAttribute("aria-required") === "true" ||
      /[*✱]/.test(block.querySelector(".application-label")?.textContent ?? "");
    if (!required) return false;
    try {
      const place = JSON.parse(selection.value);
      return !place?.id || !input.value.trim() || place.name !== input.value.trim();
    } catch {
      return true;
    }
  })`);
  return invalid ? { kind: "other" as const, reason: "Choose your current location from Lever’s suggestions before continuing." } : null;
}

export const leverDriver: Driver = {
  name: "lever",
  detect: (url) => leverFormUrl(url) !== null,
  formUrl: leverFormUrl,
  async fill(page, ctx) {
    const result = await fillFlow(page, ctx, flow);
    if (result.status !== "filled") return result;
    const needsUser = await locationIssue(page);
    if (!needsUser) return result;
    ctx.onEvent("needs_user", needsUser.reason, undefined, "warn");
    return { ...result, status: "needs_user", needsUser, fields: result.fields.filter((f) => !/^current location$/i.test(f.label)) };
  },
  async submit(page, ctx) {
    const needsUser = await locationIssue(page);
    if (needsUser) return { status: "needs_user", needsUser, submitClicked: false, durationMs: 0 };
    return submitFlow(page, ctx, flow);
  },
};
