import { chromium } from "playwright";
import { expect, it } from "vitest";
import { ASHBY_REJECTION } from "./drivers/ashby.js";
import { raceAfterSubmit } from "./flow.js";
import { chromiumInstalled } from "./test-helpers.js";

it.each(["Your application submission was flagged as possible spam", "We couldn't submit your application", "We couldn’t submit\nyour application"])("recognizes Ashby's rejection: %s", (message) => {
  expect(message).toMatch(ASHBY_REJECTION);
  expect("Thanks for applying").not.toMatch(ASHBY_REJECTION);
});

it.skipIf(!chromiumInstalled())("prioritizes a rejection over confirmation copy and a lingering CAPTCHA without clicking", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent("<h1>Thank you</h1><div>Complete the security check</div><p>We couldn't submit your application</p>");
    expect(await raceAfterSubmit(page, { startUrl: page.url(), ms: 2000, seen: [], response: Promise.resolve(null), rejection: ASHBY_REJECTION })).toBe("blocked");
    await page.setContent("<form data-norinote-form><div role='alert'>Flagged as possible spam</div></form>");
    expect(await raceAfterSubmit(page, { startUrl: page.url(), ms: 2000, seen: [], response: Promise.resolve(null), rejection: ASHBY_REJECTION })).toBe("blocked");
  } finally {
    await browser.close();
  }
});
