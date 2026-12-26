/** What the icon takes from a page: addresses and the heading, nothing else. */
import { chromium, type Browser } from "playwright";
import { transform } from "esbuild";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromiumInstalled } from "../../../packages/apply/src/test-helpers.js";
import { NOT_READ, type PageJob } from "./page.js";

it("names the sites Nori never reads, and no other", () => {
  for (const host of ["www.linkedin.com", "linkedin.com", "uk.indeed.com", "www.glassdoor.co.uk"]) expect(NOT_READ.test(host)).toBe(true);
  for (const host of ["notlinkedin.com", "careers.acme.com", "linkedin.com.jobs.example"]) expect(NOT_READ.test(host)).toBe(host === "linkedin.com.jobs.example");
});

describe.skipIf(!chromiumInstalled())("reading a page", () => {
  let browser: Browser, code: string;
  beforeAll(async () => {
    browser = await chromium.launch();
    code = (await transform(await readFile("apps/extension/src/page.ts", "utf8"), { loader: "ts", format: "iife", globalName: "page" })).code;
  }, 60_000);
  afterAll(() => browser?.close());
  async function read(address: string, body: string): Promise<PageJob> {
    const context = await browser.newContext(), page = await context.newPage();
    await page.route("**/*", (route) => route.request().url() === address ? route.fulfill({ contentType: "text/html", body }) : route.abort());
    await page.goto(address);
    const found = await page.evaluate(`${code}; page.readPage()`) as PageJob;
    await context.close();
    return found;
  }

  it("finds the job system's form built into a company's own page", async () => {
    expect((await read("https://acme.test/careers?gh_jid=4012345", `<h1> </h1><h1>Backend
      Engineer</h1><script src="https://boards.greenhouse.io/embed/job_board/js?for=acme"></script>`))).toEqual({
      url: "https://acme.test/careers?gh_jid=4012345", title: "Backend Engineer", links: ["https://boards.greenhouse.io/embed/job_app?for=acme&token=4012345"],
    });
    expect((await read("https://acme.test/careers?ashby_jid=abc", `<title>Acme</title><script src="https://jobs.ashbyhq.com/acme/embed"></script>`))).toMatchObject({
      title: "Acme", links: ["https://jobs.ashbyhq.com/acme/abc"],
    });
    expect((await read("https://acme.test/jobs/1", `<h1>Cook</h1><iframe src="https://job-boards.greenhouse.io/embed/job_app?for=acme&token=1"></iframe>`)).links)
      .toEqual(["https://job-boards.greenhouse.io/embed/job_app?for=acme&token=1"]);
  });

  it("reads the job a page describes, in its markup or in its words, and not what is typed into it", async () => {
    const ld = { "@context": "https://schema.org", "@type": "JobPosting", title: "Cook", description: "<p>Cook &amp; bake.</p><ul><li>Soup</li></ul>", hiringOrganization: { name: "Old Bakery" }, jobLocation: { address: { addressLocality: "Austin", addressRegion: "TX" } } };
    expect((await read("https://acme.test/jobs/1", `<h1>Join us</h1><script type="application/ld+json">${JSON.stringify({ "@graph": [ld] })}</script>`))).toMatchObject({
      title: "Cook", posting: { title: "Cook", company: "Old Bakery", description: "Cook & bake.\nSoup", location: "Austin, TX" },
    });
    const words = await read("https://acme.test/jobs/1", `<nav>Menu</nav><main><h1>Cook</h1><p>Your responsibilities: ${"soup and bread, ".repeat(30)}</p><p>Requirements: two years of experience.</p>
      <input value="typed secret"></main>`);
    expect(words.posting).toMatchObject({ title: "Cook", company: "acme.test", description: expect.stringContaining("two years of experience") });
    expect(JSON.stringify(words)).not.toMatch(/Menu|typed secret/);
    // Two jobs in the markup, or a page that is no job.
    expect((await read("https://acme.test/jobs", `<h1>Jobs</h1><script type="application/ld+json">${JSON.stringify([ld, ld])}</script>`)).posting).toBeUndefined();
    expect((await read("https://acme.test/", `<h1>Our story</h1><p>${"We bake bread. ".repeat(60)}</p>`)).posting).toBeUndefined();
  });

  it("takes the Apply link, not every link", async () => {
    const page = await read("https://acme.test/jobs/1", `<h1>Cook</h1><a href="/about">About</a><a href="mailto:a@b.co">Mail</a>
      <a href="https://jobs.lever.co/acme/1">Apply</a><a href="https://evil-lever.co/x">No</a>`);
    expect(page.links).toEqual(["https://jobs.lever.co/acme/1"]);
  });
});
