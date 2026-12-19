import type { Page } from "playwright";
import { verificationBudget } from "./browser-router.js";
import { submitAllowed } from "./flow.js";
import { detectCaptcha } from "./form.js";
import type { DriverContext } from "./types.js";
import { generatePortalPassword, type TenantAccount } from "./vault.js";

type Portal = {
  /** Vault key; for a shared origin, include the tenant and check its path in matches. */
  host: string;
  matches: (url: URL, activation: boolean) => boolean;
  wizard: string;
  create: string;
  signIn: string;
  email: string;
  code: string;
  onSignIn: (page: Page) => Promise<boolean>;
  resume: () => Promise<"wall" | "wizard" | "missing">;
};

export function matchesTenant(raw: string, posting: URL, portal: Pick<Portal, "matches">, activation = false) {
  const url = URL.parse(raw);
  return !!url && url.protocol === "https:" && !url.port && !url.username && !url.password &&
    url.origin === posting.origin && portal.matches(url, activation);
}

const verificationPrompt = /verify your (?:email|account)|check your (?:email|inbox)|verification code|activation link/i;
const confirmed = /(?:email(?: address)?|account) (?:has been |is |was )?(?:successfully )?(?:verified|activated)|verification (?:successful|complete)/i;
const short = { timeout: 6000 };

async function verifyAccount(page: Page, ctx: DriverContext, since: Date, portal: Portal, trusted: (raw: string) => boolean) {
  const timeoutMs = verificationBudget(page, 180_000);
  if (!timeoutMs) return false;
  const result = await ctx.waitForVerification?.({ applicationId: ctx.applicationId, since, accept: "any", timeoutMs });
  if (!result || !trusted(page.url()) || !submitAllowed(ctx) || await detectCaptcha(page)) return false;
  if (result.type === "code") {
    await page.locator(portal.code).fill(result.code, short);
    if (!trusted(page.url())) return false;
    await page.getByRole("button", { name: /^verify(?: code| email)?$/i }).click(short);
    return "code";
  }

  // Only the inbox waiter supplies links. Don't follow a trusted site's redirects to another destination.
  if (!matchesTenant(result.link, new URL(ctx.applyUrl), portal, true)) return false;
  const tab = await page.context().newPage();
  try {
    await tab.route("**/*", async (route) => {
      if (!route.request().isNavigationRequest()) return trusted(route.request().url()) ? route.continue() : route.abort();
      if (route.request().url() !== result.link) return route.abort();
      const response = await tab.request.get(result.link, { maxRedirects: 0, timeout: 12_000 }).catch(() => null);
      if (!response?.ok()) return route.abort();
      await route.fulfill({ response });
    });
    await tab.goto(result.link, { waitUntil: "domcontentloaded", timeout: 15_000 });
    await tab.getByText(confirmed).first().waitFor(short);
    return "link";
  } finally {
    await tab.close();
  }
}

/** Only an explicit password-expiry challenge after sign-in, never unsolicited recovery. */
async function resetExpired(page: Page, account: TenantAccount, allowed: () => boolean) {
  if (!account.canReset || !allowed() || await detectCaptcha(page)) return false;
  const current = page.locator('input[type=password][autocomplete="current-password"]:visible');
  const next = page.locator('input[type=password][autocomplete="new-password"]:visible');
  if (await current.count() !== 1 || await next.count() !== 2) return false;
  const confirmation = page.getByText(/^(?:your )?password (?:changed|(?:has been (?:successfully )?|successfully )(?:changed|reset))[.!]?$/i).first();
  if (await confirmation.isVisible()) return false;
  const replacement = generatePortalPassword();
  if (!allowed()) return false;
  await current.fill(account.password, short);
  await next.first().fill(replacement, short);
  await next.last().fill(replacement, short);
  if (!allowed()) return false;
  await page.getByRole("button", { name: /^(?:change|reset) password$/i }).click(short);
  await confirmation.waitFor(short);
  return allowed() && await account.rotate(replacement);
}

export async function accountWall(page: Page, ctx: DriverContext, portal: Portal, afterActivation = false): Promise<boolean> {
  const posting = new URL(ctx.applyUrl);
  const trusted = (raw: string) => matchesTenant(raw, posting, portal);
  const sameTenant = () => trusted(page.url()) && submitAllowed(ctx);
  if (!trusted(ctx.applyUrl) || !sameTenant() || !ctx.tenantAccount || !ctx.waitForVerification || await detectCaptcha(page)) return false;
  const account = await ctx.tenantAccount(portal.host);
  if (!account || !sameTenant() || (afterActivation && account.create)) return false;

  const passwords = page.locator('input[type="password"]:visible');
  if (account.create && await passwords.count() < 2) {
    await page.locator(portal.create).or(page.getByRole("link", { name: /^create account$/i })).first().click(short);
    await passwords.nth(1).waitFor(short);
  } else if (!account.create && !await passwords.count()) {
    await page.locator(portal.signIn).click(short);
    await passwords.first().waitFor(short);
  }
  if (!sameTenant() || await passwords.count() !== (account.create ? 2 : 1) || await detectCaptcha(page)) return false;
  await page.locator(portal.email).fill(account.email, short);
  if (!sameTenant()) return false;
  await passwords.first().fill(account.password, short);
  if (account.create) {
    await passwords.nth(1).fill(account.password, short);
    const terms = page.getByRole("checkbox", { name: /terms|conditions/i });
    const privacy = page.getByRole("checkbox", { name: /privacy (?:notice|policy)/i });
    if ((!account.terms && await terms.count()) || (!account.privacy && await privacy.count())) return false;
    for (const box of await terms.or(privacy).all()) await box.check(short);
  }
  const submit = page.getByRole("button", { name: account.create ? /^create account$/i : /^sign in(?: with email)?$/i });
  await submit.waitFor(short);
  // Reserve first: no remote creation if encryption or the unique insert failed.
  if (await detectCaptcha(page) || !sameTenant() || !await account.reserve()) return false;
  const failureMessage = /password (?:does not meet|is too short)|account (?:could not be|was not) created/i;
  const failed = async () => failureMessage.test(await page.locator("body").innerText(short));
  const invalid = page.locator('input[type=password]:invalid, input[type=password][aria-invalid="true"]').filter({ visible: true });
  const existingError = account.create && await failed();
  const since = new Date();
  if (!sameTenant()) return false;
  await submit.click(short);
  const wizard = page.locator(portal.wizard).filter({ visible: true }).first();
  const prompt = page.getByText(verificationPrompt).filter({ visible: true }).first();
  const success = page.getByText(confirmed).filter({ visible: true });
  const expired = page.getByText(/password (?:has )?expired/i).filter({ visible: true }).first();
  const next = wizard.or(prompt).or(success).or(expired);
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && !await next.first().isVisible()) {
    if (account.create && sameTenant() && await passwords.count() === 2 &&
      (await invalid.count() || (!existingError && await failed()))) {
      await account.rejected();
      return false;
    }
    await page.waitForTimeout(250);
  }
  if (!sameTenant()) return false;
  if (await expired.isVisible()) {
    if (afterActivation || !await resetExpired(page, account, sameTenant)) return false;
    return resume();
  }
  if (await prompt.isVisible()) {
    if (afterActivation) return false;
    const verified = await verifyAccount(page, ctx, since, portal, trusted);
    if (!verified) return false;
    if (verified === "link") {
      await account.verified();
      return resume();
    }
  }
  await wizard.or(success).first().waitFor(short);
  if (!sameTenant() || await portal.onSignIn(page)) return false;
  await account.verified();
  return true;

  async function resume() {
    if (!sameTenant()) return false;
    const entry = await portal.resume();
    if (!sameTenant()) return false;
    return entry === "wall" ? accountWall(page, ctx, portal, true) : entry === "wizard";
  }
}
