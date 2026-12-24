import type { Driver } from "../types.js";
import { ASHBY_REJECTION } from "../dom.js";
import { fillFlow, submitFlow, type FlowOptions } from "../flow.js";
import { parseJobUrl } from "../schema.js";

/** `…/{company}/{id}` -> `…/{company}/{id}/application`, or null when the URL is not an Ashby posting. */
export function ashbyFormUrl(url: string): string | null {
  const posting = parseJobUrl(url);
  if (posting?.ats !== "ashby") return null;
  const u = new URL(url);
  u.protocol = "https:";
  u.pathname = `/${posting.token}/${posting.jobId}/application`;
  u.hash = "";
  return u.toString();
}

const flow: FlowOptions = {
  submitRejection: ASHBY_REJECTION,
  name: "ashby",
  preferredForms: [".ashby-application-form-container", "form[class*='application' i]", "form:has(input[name='_systemfield_email'])"],
  firstField: "input[name='_systemfield_email'], input[name='_systemfield_name'], .ashby-application-form-container input",
  formUrl: ashbyFormUrl,
};

export const ashbyDriver: Driver = {
  name: "ashby",
  detect: (url) => ashbyFormUrl(url) !== null,
  formUrl: ashbyFormUrl,
  fill: (page, ctx) => fillFlow(page, ctx, flow),
  submit: (page, ctx) => submitFlow(page, ctx, flow),
};
