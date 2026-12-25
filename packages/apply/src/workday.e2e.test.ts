import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createBrowserPool, detectDriver, profileFromRows, workdayApplyUrl, workdayDriver, workdaySite, WORKDAY_REASON, WORKDAY_SIGN_IN_REASON, type BrowserPool, type DriverContext } from "./index.js";
import { chromiumInstalled, startFixtureServer, type FixtureServer } from "./test-helpers.js";
import { letServerSend } from "./let-server-send.js";
import { matchesTenant } from "./account-wall.js";
import { detectCaptcha } from "./form.js";
import { readWorkdayForm } from "./drivers/workday.js";
import * as flow from "./flow.js";

letServerSend();

const run = chromiumInstalled();

describe("Workday URLs", () => {
  it("rejects verification links outside the exact HTTPS tenant", () => {
    const posting = new URL("https://wd5.myworkdaysite.com/recruiting/acme/jobs/job/1");
    const portal = { matches: (url: URL) => url.pathname.startsWith("/recruiting/acme/") };
    const link = "https://wd5.myworkdaysite.com/recruiting/acme/verify";
    expect(matchesTenant(link, posting, portal)).toBe(true);
    for (const bad of [link.replace("acme", "other"), link.replace("https", "http"),
      link.replace("com/", "com.evil.test/"), link.replace("com/", "com:8443/"),
      link.replace("//", "//other@"), "not a URL"]) {
      expect(matchesTenant(bad, posting, portal)).toBe(false);
    }
  });

  it("recognises a tenant's posting on both hosts, with and without a locale", () => {
    expect(detectDriver("https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Engineer_JR1")?.name).toBe("workday");
    expect(detectDriver("https://acme.wd1.myworkdayjobs.com/en-US/External/job/NYC/Engineer_R1/apply/applyManually")?.name).toBe("workday");
    expect(detectDriver("https://wd5.myworkdaysite.com/en-US/recruiting/acme/External/job/NYC/Engineer_R1")?.name).toBe("workday");
    expect(detectDriver("https://acme.com/careers")).toBeNull();
    expect(detectDriver("https://notmyworkdayjobs.com/acme/job/1")).toBeNull();
  });

  it("reads the tenant, career site and posting path", () => {
    expect(workdaySite("https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Engineer_JR1")).toEqual({
      tenant: "nvidia", host: "nvidia.wd5.myworkdayjobs.com", site: "NVIDIAExternalCareerSite", jobPath: "job/US-CA-Santa-Clara/Engineer_JR1",
    });
    expect(workdaySite("https://wd5.myworkdaysite.com/recruiting/acme/External/job/NYC/Engineer_R1")).toEqual({
      tenant: "acme", host: "wd5.myworkdaysite.com", site: "External", jobPath: "job/NYC/Engineer_R1",
    });
    expect(workdaySite("https://acme.wd1.myworkdayjobs.com/External")).toBeNull();
  });

  it("derives the wizard's address from a posting, and from its own address", () => {
    const posting = "https://acme.wd1.myworkdayjobs.com/en-US/External/job/NYC/Engineer_R1";
    expect(workdayApplyUrl(posting)).toBe("https://acme.wd1.myworkdayjobs.com/External/job/NYC/Engineer_R1/apply/applyManually");
    expect(workdayApplyUrl(`${posting}/apply/applyManually`)).toBe("https://acme.wd1.myworkdayjobs.com/External/job/NYC/Engineer_R1/apply/applyManually");
    expect(workdayApplyUrl("https://acme.com/jobs/1")).toBeNull();
    const shared = "https://wd5.myworkdaysite.com/recruiting/acme/External/job/NYC/Engineer_R1";
    expect(workdayApplyUrl(shared)).toBe(shared + "/apply/applyManually");
  });

  it("says what the sign-in step needs, without ever asking for a password", () => {
    expect(WORKDAY_SIGN_IN_REASON).toMatch(/sign in/i);
    expect(WORKDAY_SIGN_IN_REASON).toMatch(/never stores your password/i);
    expect(WORKDAY_SIGN_IN_REASON).toMatch(/never creates accounts/i);
    expect(WORKDAY_REASON).toMatch(/apply yourself/i);
  });
});

describe("the address a Workday form asks for, from the profile", () => {
  it("maps the parts of the home address", () => {
    const p = profileFromRows({ email: "a@b.c" }, {
      contact: { fullName: "Ada Lovelace", address1: "1 Analytical Way", city: "Oakland", state: "CA", zip: "94607", country: "US" },
      location: "Oakland, CA", workAuth: {}, eeo: {},
    });
    expect(p.address).toEqual({ line1: "1 Analytical Way", city: "Oakland", state: "CA", zip: "94607" });
  });
});

const SIGNED_IN = new Set<string>();

function postingPage(signedIn: boolean): string {
  return `<!doctype html><meta charset="utf-8"><title>Engineer at Acme</title>
<h1>Engineer</h1>
<button data-automation-id="utilityButtonSignIn">Sign In</button>
<a data-automation-id="adventureButton" href="/acme/External/job/NYC/Engineer_R1/apply/applyManually">Apply</a>
${signedIn ? "" : `<div data-automation-id="startYourApplicationPanel"><a data-automation-id="applyManually" href="/acme/External/job/NYC/Engineer_R1/apply/applyManually">Apply Manually</a></div>`}`;
}

function signInPage(): string {
  return `<!doctype html><meta charset="utf-8"><title>Sign In</title>
<div data-automation-id="applyFlowPage">
  <ol data-automation-id="progressBar">
    <li data-automation-id="progressBarActiveStep">current step 1 of 6<br>Create Account/Sign In</li>
    <li>step 2 of 6<br>My Information</li>
  </ol>
  <div role="group">
    <label for="email">Email Address</label><input type="email" id="email">
    <label for="password">Password</label><input type="password" id="password">
    <button data-automation-id="SignInWithEmailButton">Sign in with email</button>
  </div>
</div>`;
}

function myInformationPage(signedIn: boolean): string {
  if (!signedIn) return signInPage();
  return `<!doctype html><meta charset="utf-8"><title>My Information</title>
<div data-automation-id="applyFlowPage">
  <ol data-automation-id="progressBar">
    <li>step 1 of 6<br>Create Account/Sign In</li>
    <li data-automation-id="progressBarActiveStep">current step 2 of 6<br>My Information</li>
    <li>step 3 of 6<br>My Experience</li>
  </ol>
  <div data-automation-id="formField-legalName--firstName" data-fkit-id="name--legalName--firstName">
    <label for="firstName">Given Name(s)*</label><input type="text" id="firstName">
  </div>
  <div data-automation-id="formField-legalName--lastName" data-fkit-id="name--legalName--lastName">
    <label for="lastName">Family Name*</label><input type="text" id="lastName">
  </div>
  <div data-automation-id="formField-email" data-fkit-id="email--email">
    <label for="email2">Email Address*</label><input type="email" id="email2">
  </div>
  <div data-automation-id="formField-phoneNumber" data-fkit-id="phoneNumber--phoneNumber">
    <label for="phone">Phone Number*</label><input type="tel" id="phone">
  </div>
  <button data-automation-id="pageFooterNextButton" onclick="location.href='/review'">Save and Continue</button>
</div>`;
}

/** The last step: nothing to fill, and the button that sends it. */
function reviewPage(): string {
  return `<!doctype html><meta charset="utf-8"><title>Review</title>
<div data-automation-id="applyFlowPage">
  <ol data-automation-id="progressBar"><li data-automation-id="progressBarActiveStep">current step 6 of 6<br>Review</li></ol>
  <p>Review your application before you submit it.</p>
  <button data-automation-id="pageFooterNextButton">Submit</button>
</div>`;
}

describe.skipIf(!run)("Workday, replayed locally", () => {
  let tmp: string;
  let resumePath: string;
  let server: FixtureServer;
  let pool: BrowserPool;
  let ctx: DriverContext;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "norinote-workday-"));
    resumePath = path.join(tmp, "Test_Applicant_Resume.pdf");
    await writeFile(resumePath, "%PDF-1.4\n%%EOF\n");
    // The tenant's own pages: a posting, its Apply choice, the sign-in step, My Information once signed in, and Review.
    const pages: Record<string, string> = {};
    const serve = (route: string, html: () => string) => Object.defineProperty(pages, route, { enumerable: true, get: html });
    serve("/posting", () => postingPage(SIGNED_IN.size > 0));
    serve("/acme/External/job/NYC/Engineer_R1", () => postingPage(SIGNED_IN.size > 0));
    serve("/acme/External/job/NYC/Engineer_R1/apply/applyManually", () => myInformationPage(SIGNED_IN.size > 0));
    serve("/review", reviewPage);
    serve("/verify", () => "<p>Account successfully activated</p>");
    server = await startFixtureServer(pages);
    pool = createBrowserPool({ size: 1, artifactsDir: path.join(tmp, "artifacts"), timeoutMs: 80_000, spareContexts: 0 });
    ctx = {
      applicationId: "wd-1", applyUrl: `${server.origin}/posting`,
      profile: {
        fullName: "Ada Lovelace", firstName: "Ada", lastName: "Lovelace", email: "ada@example.com", phone: "+1 415 555 0100",
        location: "San Francisco, CA", country: "US", workAuth: { authorizedUS: true, needsSponsorship: false },
      },
      resumePdfPath: resumePath, answers: {}, dryRun: true,
      onEvent: () => {}, recordSubmitClick: async () => {},
    };
  });

  afterAll(async () => {
    await pool.close();
    await server.close();
    await rm(tmp, { recursive: true, force: true });
  });

  it("parks the sign-in step as the one step left, and never types into it", async () => {
    SIGNED_IN.clear();
    const events: { step: string; message: string }[] = [];
    const fill = (await pool.run("wd-wall", (page) => workdayDriver.fill(page, { ...ctx, onEvent: (s, m) => { events.push({ step: s, message: m }); } }))).value;
    expect(fill.status).toBe("needs_user");
    expect(fill.needsUser).toEqual({ kind: "account", reason: WORKDAY_SIGN_IN_REASON });
    expect(fill.fields).toEqual([]);
    expect(events.some((e) => e.step === "sign_in")).toBe(true);
  }, 90_000);

  it("keeps the frame-less security handoff scoped to Workday hosts", async () => {
    await pool.run("wd-security", async (page) => {
      await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: "<h1>Security Check</h1>" }));
      for (const host of ["acme.wd1.myworkdayjobs.com", "wd5.myworkdaysite.com", "jobs.lever.co", "boards.greenhouse.io", "myworkdayjobs.com.example.org"]) {
        await page.goto("https://" + host);
        expect(await detectCaptcha(page)).toBe(host.startsWith("acme.") || host.startsWith("wd5.") ? "text:workday security check" : null);
      }
      await page.goto("https://acme.wd1.myworkdayjobs.com");
      await page.setContent("<h1>Verifying you are human</h1>");
      expect(await detectCaptcha(page)).toBe("text:bot check");
      await page.setContent("<p>Performing security verification</p>" + "x".repeat(1600));
      expect(await detectCaptcha(page)).toBe("text:bot check");
      await page.setContent("<p>Do you have a security check clearance?</p>");
      expect(await detectCaptcha(page)).toBeNull();
    });
  });

  it("does not query the questionnaire through a Workday security check", async () => {
    const url = "https://acme.wd1.myworkdayjobs.com/External/job/NYC/Engineer_R1";
    const requests: string[] = [];
    await pool.run("wd-read", async (page) => {
      await page.route("**/*", (route) => {
        requests.push(route.request().url());
        return route.fulfill({ contentType: "text/html", body: "<h1>Security Check</h1>" });
      });
      expect(await readWorkdayForm(page, url)).toEqual([]);
    });
    expect(requests).toEqual([url]);
  });

  it.each([true, false])("rechecks the page after handoff (cleared: %s)", async (cleared) => {
    const applyUrl = "https://acme.wd1.myworkdayjobs.com/External/job/NYC/Engineer_R1";
    const result = await pool.run("wd-handoff", async (page) => {
      await page.route("**/*", (route) => route.fulfill({ contentType: "text/html",
        body: route.request().url() === applyUrl ? "<input><h1>Security Check</h1>" : signInPage() }));
      return workdayDriver.fill(page, { ...ctx, applyUrl, handoff: async (kind) => {
        if (kind !== "captcha") return false;
        if (cleared) await page.setContent("<input>Job posting");
        return true;
      } });
    });
    expect(result.value.needsUser?.kind).toBe(cleared ? "account" : "captcha");
  });

  it.each(["posting", "apply", "refusal"])("stops at a 429 on %s without probing past it", async (stage) => {
    const applyUrl = "https://acme.wd1.myworkdayjobs.com/External/job/NYC/Engineer_R1";
    const requests: string[] = [];
    const result = await pool.run("wd-gate", async (page) => {
      await page.route("**/*", (route) => {
        requests.push(route.request().url());
        const gated = stage !== "apply" || requests.length > 1;
        return route.fulfill({ status: gated ? 429 : 200, contentType: "text/html",
          body: "<input>" + (gated && stage !== "refusal" ? "<h1>Security Check</h1>" : "") });
      });
      return workdayDriver.fill(page, { ...ctx, applyUrl });
    });
    expect(result.value.needsUser?.kind).toBe(stage === "refusal" ? "blocked" : "captcha");
    expect(requests).toHaveLength(stage === "apply" ? 2 : 1);
  });

  it.each(["delayed", "unknown"])("handles a %s wizard transition without clicking an unknown footer", async (mode) => {
    const applyUrl = "https://acme.wd1.myworkdayjobs.com/External/job/NYC/Engineer_R1";
    const result = await pool.run("wd-footer", async (page) => {
      const body = mode === "delayed"
        ? myInformationPage(true).replace("location.href='/review'", "setTimeout(() => document.body.innerHTML='<h1>Security Check</h1>', 500)")
        : myInformationPage(true).replace("Save and Continue", "Finalize");
      await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body }));
      const fill = await workdayDriver.fill(page, { ...ctx, applyUrl });
      expect(page.url()).toBe(workdayApplyUrl(applyUrl));
      return fill;
    });
    expect(result.value.needsUser?.kind).toBe(mode === "delayed" ? "captcha" : "unsupported");
  });

  it("reports a block on Apply even when the posting loaded", async () => {
    const applyUrl = "https://acme.wd1.myworkdayjobs.com/External/job/NYC/Engineer_R1";
    const run = await pool.run("wd-block", async (page) => {
      await page.route("**/*", (route) => route.fulfill({
        contentType: "text/html", body: "<input>" + (route.request().url() === applyUrl ? "Job posting" : "Access Denied"),
      }));
      return workdayDriver.fill(page, { ...ctx, applyUrl });
    });
    expect(run.value.needsUser?.kind).toBe("blocked");
  });

  it("does not count an empty application shell as a wizard step", async () => {
    const applyUrl = "https://acme.wd1.myworkdayjobs.com/External/job/NYC/Engineer_R1";
    const events: string[] = [];
    await pool.run("wd-empty", async (page) => {
      await page.route("**/*", (route) => route.fulfill({
        contentType: "text/html", body: '<div data-automation-id="applyFlowPage"><input hidden></div>',
      }));
      return workdayDriver.fill(page, { ...ctx, applyUrl, onEvent: (step) => { events.push(step); } });
    });
    expect(events).not.toContain("workday_step");
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it.each(["link", "blocked-resume", "code", "existing", "declined", "stale", "rejected", "foreign", "shared", "shared-foreign", "expired", "expired-short", "expired-rejected"])("respects consent in the %s flow without exposing credentials", async (mode) => {
    vi.spyOn(flow, "submitAllowed").mockImplementation(({ dryRun }) => !dryRun);
    const expired = mode.startsWith("expired");
    const create = mode !== "existing" && !expired;
    let verified = false;
    let reserved = false;
    let rejected = false;
    const events: string[] = [];
    const shared = mode.startsWith("shared");
    const prefix = shared ? "/recruiting/acme" : "";
    const applyUrl = shared ? "https://wd1.myworkdaysite.com/recruiting/acme/External/job/NYC/Engineer_R1"
      : "https://acme.wd1.myworkdayjobs.com/External/job/NYC/Engineer_R1";
    const link = shared ? new URL(`/en-US/${mode === "shared" ? "acme" : "other"}/verify?token=fixture`, applyUrl).href
      : mode === "foreign" ? "https://other.wd1.myworkdayjobs.com/verify" : new URL("/verify", applyUrl).href;
    const password = "test-credential";
    const fill = await pool.run("wd-vault", async (page) => {
      const request = page.context().request;
      const get = request.get.bind(request);
      const activation = vi.spyOn(request, "get").mockImplementation(() => get(server.origin + "/verify"));
      await page.route("**/*", (route) => {
        const path = new URL(route.request().url()).pathname;
        if (verified && mode === "blocked-resume") {
          return route.fulfill({ contentType: "text/html", status: path === "/confirm" ? 200 : 403, body: "<input>" });
        }
        const signup = create && !verified;
        const form = `<input type="email"><input type="password">
          ${signup ? '<input type="password"><label><input type="checkbox">Accept terms</label>' : ""}
          <p>Password must contain a digit</p>
          <p hidden>Account could not be created</p>
          <button onclick="${mode === "rejected" ? "this.after('Account could not be created')" : `setTimeout(() => location.href='${prefix}/${signup ? "confirm" : expired ? "expire" : "review"}', 150)`}">${signup ? "Create Account" : "Sign In"}</button>`;
        const prompt = `<p>Verify your email</p><input name="verificationCode">
          <button onclick="location.href='/review'">Verify</button>`;
        const wizard = myInformationPage(true).replace("Save and Continue", "Submit");
        const notice = mode === "expired-rejected" ? "<h1>Password Reset</h1>Password rejected"
          : mode === "expired-short" ? "Password changed." : "Password successfully changed";
        const expire = `<h1>Password Reset</h1><p>Your password has expired</p><input type=password autocomplete=current-password>
          <input type=password autocomplete=new-password><input type=password autocomplete=new-password>
          <button onclick="document.body.innerHTML='${notice}'">Reset Password</button>`;
        const body = (verified && mode !== "stale") || path === "/review" ? wizard : path === prefix + "/confirm" ? prompt : path === "/expire" ? expire : form;
        return route.fulfill({ contentType: "text/html", body });
      });
      const result = await workdayDriver.fill(page, {
        ...ctx, applyUrl, dryRun: false,
        tenantAccount: async () => ({
          create: create && !verified, email: "test@in.norinote.xyz", password, terms: mode !== "declined", privacy: false,
          canReset: expired,
          rotate: async (next) => { verified = next !== password; return verified; },
          reserve: async () => {
            reserved = (await page.locator('input[type="password"]').first().inputValue()) === password;
            return reserved;
          },
          rejected: async () => { rejected = true; },
          verified: async () => { verified = true; },
        }),
        waitForVerification: async () => mode === "code" ? { type: "code", code: "123456" } : { type: "link", link },
        onEvent: (...args) => { events.push(JSON.stringify(args)); },
      });
      expect(activation).toHaveBeenCalledTimes(mode === "link" || mode === "blocked-resume" || mode === "stale" || mode === "shared" ? 1 : 0);
      expect(page.context().pages()).toHaveLength(1);
      return result;
    }, { personal: true });
    expect(rejected).toBe(mode === "rejected");
    if (mode.endsWith("foreign") || mode === "expired-rejected") {
      expect(verified).toBe(false);
      expect(fill.value.needsUser?.kind).toBe("account");
      return;
    }
    if (mode === "declined" || mode === "rejected") {
      expect(reserved).toBe(mode === "rejected");
      expect(fill.value.needsUser?.kind).toBe("account");
      return;
    }
    expect(reserved).toBe(true);
    expect(verified).toBe(true);
    if (mode === "blocked-resume") {
      expect(fill.value.needsUser?.kind).toBe("blocked");
      return;
    }
    expect(fill.value.status).toBe("filled");
    expect(fill.value.fields.find((field) => field.label === "Given Name(s)")?.value).toBe("Ada");
    expect(events.join(" ")).not.toContain(password);
  });

  it("after the person signs in, opens the application again and fills the wizard page", async () => {
    const events: { step: string; message: string }[] = [];
    const fill = (await pool.run("wd-fill", (page) => workdayDriver.fill(page, {
      ...ctx, resumePdfPath: resumePath,
      handoff: async () => { SIGNED_IN.add("signed in"); return true; },
      onEvent: (s, m) => { events.push({ step: s, message: m }); },
    }))).value;
    expect(fill.needsUser, JSON.stringify(fill.needsUser)).toBeUndefined();
    expect(fill.fields.map((f) => f.label).sort()).toEqual(["Email Address", "Family Name", "Given Name(s)", "Phone Number"]);
    expect(fill.fields.find((f) => f.label === "Given Name(s)")?.value).toBe("Ada");
    expect(events.some((e) => e.step === "sign_in_done")).toBe(true);
    expect(events.find((e) => e.step === "workday_step")?.message).toMatch(/My Information/);
  }, 90_000);
});
