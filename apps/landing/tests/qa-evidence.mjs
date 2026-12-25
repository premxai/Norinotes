// Run against a local dashboard and API with a synthetic, onboarded session and no connected sources.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import JSZip from "jszip";

const base = process.env.DASHBOARD_URL ?? "http://localhost:3400";
const api = process.env.API_URL ?? "http://localhost:4000";
for (const url of [base, api]) assert(["localhost", "127.0.0.1"].includes(new URL(url).hostname));
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ storageState: process.env.TEST_STORAGE_STATE });
  const page = await context.newPage();
  const read = async (path) => {
    const response = await context.request.get(api + "/api/graph" + path);
    assert.equal(response.status(), 200);
    return response.json();
  };
  assert.equal((await read("/sources")).sources.length, 0);
  const initial = await read("");
  await page.goto(base + "/graph");
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Where this comes from" }).click();
  const zip = new JSZip();
  zip.file("Positions.csv", "Company Name,Title,Started On,Finished On,Description\nAtlas,Engineer,Jan 2021,Dec 2022,Built Rust services\nBeta,Intern,2019,2020,Wrote tests");
  await page.locator('input[type=file][accept=".pdf,.zip"]').setInputFiles({
    name: "Archive.zip", mimeType: "application/zip", buffer: await zip.generateAsync({ type: "nodebuffer" }),
  });
  await page.getByText("Read. Anything new waits at the top of the page for your yes.").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("heading", { name: "Check 2 new things Nori found" }).waitFor();
  assert.deepEqual(await read(""), initial);
  const all = page.getByRole("button", { name: "Show all 2" });
  await all.click();
  await page.getByRole("button", { name: /^Leave it out: Intern/ }).click();
  await page.getByRole("heading", { name: "Check 1 new thing Nori found" }).waitFor();
  assert.deepEqual(await read(""), initial);
  await page.getByLabel(/^What Nori will use for/).fill("Built Rust services in a lab");
  await page.getByRole("button", { name: /^Yes, use it/ }).click();
  await page.getByRole("heading", { name: /new things? Nori found/ }).waitFor({ state: "hidden" });
  assert((await read("")).nodes.some((n) => n.props.statement === "Built Rust services in a lab"));
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Where this comes from" }).click();
  const remove = page.getByRole("button", { name: /^Remove / });
  await remove.click();
  await page.getByRole("button", { name: "Keep it" }).click();
  assert.equal((await read("/sources")).sources.length, 1);
  await remove.click();
  await page.getByRole("button", { name: "Remove it" }).click();
  await remove.waitFor({ state: "hidden" });
  assert.deepEqual(await read(""), initial);
} finally {
  await browser.close();
}
