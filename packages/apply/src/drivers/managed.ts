import type { Page } from "playwright";
import { accountWall } from "../account-wall.js";
import type { Driver, DriverContext, FillResult, SubmitResult } from "../types.js";
import { parseHttpUrl } from "./util.js";

export const NOT_YET_REASON = (system: string) => `${system} forms are not supported yet: open the posting and apply yourself.`;

export const managedNames = {
  smartrecruiters: "SmartRecruiters", icims: "iCIMS", bamboohr: "BambooHR", jazzhr: "JazzHR",
} as const;

export const isManagedForm = (name: string): name is keyof typeof managedNames => Object.hasOwn(managedNames, name);

function managedDriver(name: keyof typeof managedNames, host: RegExp): Driver {
  const display = managedNames[name];
  const reason = NOT_YET_REASON(display);
  const detect = (url: string) => { const u = parseHttpUrl(url); return !!u && host.test(u.hostname); };
  return {
    name,
    detect,
    readable: false,
    formUrl: () => null,
    async fill(page, ctx): Promise<FillResult> {
      if (ctx.managedForm && detect(ctx.applyUrl)) return ctx.managedForm.handle(page, ctx);
      ctx.onEvent("unsupported_form", reason, { url: ctx.applyUrl, system: display }, "warn");
      return { status: "needs_user", formUrl: null, fields: [], files: [], pending: [], needsUser: { kind: "unsupported", reason }, durationMs: 0 };
    },
    async submit(): Promise<SubmitResult> {
      return { status: "failed", submitClicked: false, error: reason, durationMs: 0 };
    },
  };
}

export const smartRecruitersDriver = managedDriver("smartrecruiters", /(^|\.)smartrecruiters\.com$/i);
export const icimsDriver = managedDriver("icims", /(^|\.)icims\.com$/i);
export const bamboohrDriver = managedDriver("bamboohr", /(^|\.)bamboohr\.com$/i);
export const jazzhrDriver = managedDriver("jazzhr", /(^|\.)(jazzhr|applytojob)\.com$/i);
export const managedDrivers = [smartRecruitersDriver, icimsDriver, bamboohrDriver, jazzhrDriver];

/** Shared-host boards must keep the company path throughout sign-in and activation. */
export async function enterPortal(page: Page, ctx: DriverContext) {
  const posting = new URL(ctx.applyUrl);
  const shared = /^(jobs\.smartrecruiters|app\.jazzhr|www\.applytojob)\.com$/i.test(posting.hostname);
  const tenant = shared ? posting.pathname.split("/")[1] : "";
  if (shared && (!tenant || /^(jobs?|apply|applicants?)$/i.test(tenant))) return false;
  const wizard = 'input[type=file],input[autocomplete=given-name],input[name=firstName i]';
  const onSignIn = async (p: Page) => p.locator("input[type=password]:visible").count().then(n => n > 0);
  return accountWall(page, ctx, {
    host: shared ? posting.hostname + "/" + tenant : posting.hostname,
    matches: url => !shared || url.pathname.split("/")[1] === tenant,
    wizard, onSignIn,
    create: 'button:text-is("Create Account")',
    signIn: 'button:text-is("Sign In")',
    email: 'input[type=email]:visible, input[autocomplete=username]:visible',
    code: 'input[autocomplete=one-time-code]:visible,input[name=otp i]:visible,input[name=verificationCode i]:visible',
    resume: async () => {
      await page.goto(ctx.applyUrl, { waitUntil: "domcontentloaded" });
      if (await onSignIn(page)) return "wall";
      return await page.locator(wizard).count() ? "wizard" : "missing";
    },
  });
}
