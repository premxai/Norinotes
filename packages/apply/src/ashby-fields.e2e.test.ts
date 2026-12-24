/** How the questions of an Ashby form are read: the same id every time the page opens, in the page's order, and what is no question left out. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import { AshbyServer, type AshbyPage } from "./ashby-page.js";
import { ashbyDriver } from "./drivers/ashby.js";
import { discoverFields } from "./form.js";
import { chromiumInstalled } from "./test-helpers.js";

describe.skipIf(!chromiumInstalled())("the questions of an Ashby form", () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch(); });
  afterAll(() => browser.close());
  const read = async (o: AshbyPage = { portfolio: true }) => {
    const page = await browser.newPage();
    await page.setContent(new AshbyServer().open(o));
    return ashbyDriver.enrich!(page, await discoverFields(page));
  };

  it("are the same on every opening, in the page's order, without Ashby's own autofill box", async () => {
    const [first, again] = [await read(), await read()];
    expect(first.map((f) => f.key)).toEqual(["_systemfield_name", "_systemfield_email", "q-phone", "_systemfield_resume", "q-portfolio", "_systemfield_location",
      "q-why", "q-onsite", "q-team", "q-pay", "q-where", "q-start", "_systemfield_data_consent_ack", "_systemfield_eeoc_gender"]);
    expect(again.map((f) => f.key)).toEqual(first.map((f) => f.key));
  });

  it("leave an optional education block out, and ask only the school of a required one", async () => {
    const education = async (o: AshbyPage) => (await read(o)).filter((f) => f.key?.includes("education"));
    expect(await education({ education: "optional" })).toEqual([]);
    expect(await education({ education: "required" })).toMatchObject([{ key: "_systemfield_education_history-school", label: "School", required: true, mustPick: true }]);
  });

  it("say what each box takes, and what a consent is about", async () => {
    const by = Object.fromEntries((await read()).map((f) => [f.key, f]));
    expect(by["_systemfield_location"]).toMatchObject({ mustPick: true });
    expect(by["q-portfolio"]).toMatchObject({ manualUpload: true });
    expect(by["_systemfield_resume"]).not.toHaveProperty("manualUpload");
    expect(by["q-pay"]).toMatchObject({ numeric: true });
    expect(by["q-start"]).toMatchObject({ widget: "date" });
    expect(by["q-onsite"]).toMatchObject({ widget: "yesno", required: true });
    expect(by["_systemfield_data_consent_ack"]!.label).toBe("Data Consent: You consent to Acme keeping your data for two years.");
  });
});
