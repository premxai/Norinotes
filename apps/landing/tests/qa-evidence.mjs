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
  await page.getByRole("button", { name: /^Sources \(/ }).click();
  const zip = new JSZip();
  zip.file("Positions.csv", "Company Name,Title,Started On,Finished On,Description\nAtlas,Engineer,Jan 2021,Dec 2022,Built Rust services\nBeta,Intern,2019,2020,Wrote tests");
  await page.locator('input[type=file][accept=".pdf,.zip"]').setInputFiles({
    name: "Archive.zip", mimeType: "application/zip", buffer: await zip.generateAsync({ type: "nodebuffer" }),
  });
  const inbox = page.getByRole("region", { name: "Evidence inbox" });
  await inbox.getByText("Review evidence (2)").waitFor();
  assert.deepEqual(await read(""), initial);
  await inbox.locator("form").filter({ hasText: "Beta" }).getByText("Reject").click();
  await inbox.getByText("Review evidence (1)").waitFor();
  assert.deepEqual(await read(""), initial);
  await inbox.getByLabel("Fact to approve").fill("Built Rust services in a lab");
  await inbox.getByText("Approve", { exact: true }).click();
  await inbox.waitFor({ state: "hidden" });
  assert((await read("")).nodes.some((n) => n.props.statement === "Built Rust services in a lab"));
  const remove = page.getByRole("button", { name: "Remove source" });
  page.once("dialog", (dialog) => dialog.dismiss());
  await remove.click();
  assert.equal((await read("/sources")).sources.length, 1);
  page.once("dialog", (dialog) => dialog.accept());
  await remove.click();
  await page.getByText("Source removed.", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Sources (0)" }).waitFor();
  assert.deepEqual(await read(""), initial);
} finally {
  await browser.close();
}
