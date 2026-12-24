import type { Page, Request, Response } from "playwright";
import type { Driver, FillResult, PendingQuestion } from "../types.js";
import { runScript } from "../dom.js";
import { fillFlow, submitFlow, type FlowOptions } from "../flow.js";
import { classifyField, discoverFields, pendingFromField, type DiscoveredField } from "../form.js";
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

/** What Ashby says when it did not take the application. The last one is a small notice: its own check never ran, so nothing was sent. */
export const ASHBY_REJECTION = /flagged\s+as\s+possible\s+spam|we\s+couldn['’]t\s+submit\s+your\s+application|problem\s+verifying\s+this\s+submission\s+with\s+captcha/i;

const FORM = [".ashby-application-form-container", "form[class*='application' i]", "form:has(input[name='_systemfield_email'])"];

/**
 * How Ashby's boxes differ from what the shared reader sees. A box with a list (places, schools, menus of more than eight)
 * is emptied when it is left without a choice, so typed text never counts. The "Autofill from resume" box above the form is
 * not a question: using it lets Ashby write its own guesses. Any other upload is a file only the person has. An education
 * block takes nothing without a school from Ashby's list: an optional one stays empty (the resume says it), and of a
 * required one only the school must be there.
 */
async function ashbyFields(page: Page, fields: DiscoveredField[]): Promise<DiscoveredField[]> {
  const about = await runScript<{ autofill: boolean; list: boolean; education: string | null }[]>(page, `(selectors) => selectors.map((s) => {
    let el = null; try { el = document.querySelector(s); } catch { /* not a selector of this page */ }
    const block = el && el.closest('.ashby-application-form-input-education-entry');
    let named = null;
    if (block) for (const l of block.querySelectorAll('label[for]')) if (l.compareDocumentPosition(el) & 4) named = l;
    return { education: block ? (named ? named.getAttribute('for') + '|' + named.textContent.trim() : '') : null, autofill: !!el && !!el.closest('.ashby-application-form-autofill-pane, .ashby-application-form-autofill-uploader'), list: !!el && el.matches('input') && (el.matches('.ashby-application-form-input-autocomplete') || el.getAttribute('aria-autocomplete') === 'list') };
  })`, fields.map((f) => f.selector));
  return fields.flatMap((f, i) => {
    const part = about[i]!.education;
    if (part !== null) {
      if (!f.required) return [];
      const [key, label] = part.split("|");
      return key?.endsWith("-school") ? [{ ...f, key, label: label || f.label, mustPick: true }] : [];
    }
    if (f.kind === "file") return about[i]!.autofill ? [] : [f.key !== "_systemfield_resume" && classifyField(f) !== "resume" ? { ...f, manualUpload: true } : f];
    return [about[i]!.list ? { ...f, mustPick: true } : f];
  });
}

const flow: FlowOptions = {
  submitRejection: ASHBY_REJECTION,
  receiptBox: ".ashby-application-form-success-container",
  refusalBox: ".ashby-application-form-failure-container, .ashby-application-form-blocked-application-container",
  submitRequest: /[?&]op=ApiSubmit/,
  name: "ashby",
  preferredForms: FORM,
  firstField: "input[name='_systemfield_email'], input[name='_systemfield_name'], .ashby-application-form-container input",
  formUrl: ashbyFormUrl,
  enrich: ashbyFields,
};

type Entry = { field?: { path?: string; title?: string }; fieldValue?: { value?: unknown; filename?: string; files?: unknown[] } | null; isRequired?: boolean; isHidden?: boolean | null };
type FormRender = { id?: string; sections?: { isHidden?: boolean | null; fieldEntries?: Entry[] }[] };

/**
 * Ashby stores each answer the moment it is given, and Submit sends what is stored, not what the page shows. A failed save
 * leaves the answer on the screen and says nothing, and a click while one is running does nothing at all. So the saves are
 * watched: the answer to each one holds the whole form as Ashby has it.
 */
class Saves {
  private running = new Set<Request>();
  private last = 0;
  private failed = new Set<string>();
  private forms = new Map<string, FormRender>();

  constructor(page: Page) {
    page.on("request", (r) => { if (Saves.is(r)) { this.running.add(r); this.last = Date.now(); } });
    page.on("requestfailed", (r) => { if (this.running.has(r)) { this.failed.add(Saves.path(r)); this.done(r); } });
    page.on("response", (r) => { if (this.running.has(r.request())) void this.read(r).finally(() => this.done(r.request())); });
  }

  private static is(r: Request) { return r.method() === "POST" && /[?&]op=Api(SetFormValue|CreateFileUploadHandle|AddManyFiles)/.test(r.url()); }
  private static path(r: Request): string {
    try { return String((JSON.parse(r.postData() ?? "{}") as { variables?: { path?: string } }).variables?.path ?? "a file"); } catch { return "an answer"; }
  }
  private done(r: Request) { this.running.delete(r); this.last = Date.now(); }
  private async read(r: Response) {
    const path = Saves.path(r.request());
    const body = await r.json().catch(() => null) as { data?: Record<string, FormRender | null> | null; errors?: unknown[] } | null;
    if (!r.ok() || !body?.data || body.errors?.length) { this.failed.add(path); return; }
    this.failed.delete(path);
    for (const form of Object.values(body.data)) if (form?.id && form.sections) this.forms.set(form.id, form);
  }

  /** Every save is answered, and none has started for `quiet` ms (a typed number is stored half a second after it is left). */
  async settle(quiet: number, max = 15_000): Promise<boolean> {
    const start = Date.now();
    while (Date.now() - start < max) {
      if (!this.running.size && Date.now() - Math.max(this.last, start) >= quiet) return true;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return false;
  }
  /** Questions Ashby holds no answer for: all of them, required or not. */
  empty(): { path: string; title: string; required: boolean }[] {
    return [...this.forms.values()].flatMap((f) => f.sections ?? []).filter((s) => !s.isHidden).flatMap((s) => s.fieldEntries ?? []).filter((e) => {
      if (e.isHidden || !e.field?.path) return false;
      const v = e.fieldValue?.filename ?? e.fieldValue?.files ?? e.fieldValue?.value;
      return v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);
    }).map((e) => ({ path: e.field!.path!, title: e.field!.title ?? "", required: !!e.isRequired }));
  }
  get lost() { return [...this.failed]; }
}

const saves = new WeakMap<Page, Saves>();
const savesOf = (page: Page): Saves => { let s = saves.get(page); if (!s) saves.set(page, s = new Saves(page)); return s; };

const NOT_SAVED = "Ashby did not save every answer. Nothing was sent.";
const keyOf = (identity: string) => identity.slice(identity.lastIndexOf("|") + 1);

export const ashbyDriver: Driver = {
  name: "ashby",
  detect: (url) => ashbyFormUrl(url) !== null,
  formUrl: ashbyFormUrl,
  enrich: ashbyFields,
  async fill(page, ctx) {
    const held = savesOf(page);
    // One answer at a time, as a person gives them: the form is stored as a whole, and saves side by side could undo each other.
    ctx.saved = async () => { await held.settle(120); };
    const result = await fillFlow(page, ctx, flow);
    if (result.status !== "filled") return result;
    if (!await held.settle(700) || held.lost.length) {
      ctx.onEvent("not_saved", NOT_SAVED, { questions: held.lost }, "warn");
      throw new Error(NOT_SAVED); // Submit was not pressed: the queue starts again with a fresh page
    }
    const empty = held.empty();
    const isEmpty = (f: { identity?: string }) => empty.some((e) => keyOf(f.identity ?? "") === e.path);
    const claimed = result.fields.filter(isEmpty);
    if (claimed.length) ctx.onEvent("not_kept", `Ashby did not keep ${claimed.length} answer(s)`, { labels: claimed.map((f) => f.label) }, "warn");
    const missing = empty.filter((e) => e.required);
    const fields = result.fields.filter((f) => !isEmpty(f));
    if (!missing.length) return { ...result, fields };
    const reason = `Ashby holds no answer for: ${missing.slice(0, 5).map((m) => m.title).join("; ")}.`;
    ctx.onEvent("needs_user", reason, { missing }, "warn");
    const now = await ashbyFields(page, await discoverFields(page, FORM)).catch(() => [] as DiscoveredField[]);
    const pending = missing.map((m): PendingQuestion => {
      const field = now.find((f) => f.key === m.path);
      return field ? pendingFromField({ ...field, required: true }) : { id: `field:${m.path}`, text: m.title, type: "text", options: [], required: true };
    });
    return { ...result, status: "needs_user", needsUser: { kind: "questions", reason }, pending, fields } satisfies FillResult;
  },
  async submit(page, ctx) {
    const held = savesOf(page);
    if (!await held.settle(700) || held.lost.length) throw new Error(NOT_SAVED);
    return submitFlow(page, ctx, flow);
  },
};
