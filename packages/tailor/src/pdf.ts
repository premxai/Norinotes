import type { Browser } from "playwright";
import { withPage } from "./browser.js";
import { readFontFile } from "./fonts.js";
import { DEFAULT_SIZE, PAGE_SIZES, renderResumeHtml } from "./template.js";
import type { Density, PageSize, ResumeBullet, ResumeContent } from "./types.js";

/** Count pages in a PDF by its page objects ("/Type /Page", not "/Pages"). */
export function countPdfPages(pdf: Buffer | Uint8Array): number {
  const s = Buffer.from(pdf).toString("latin1");
  const n = s.match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length ?? 0;
  if (n > 0) return n;
  const count = /\/Type\s*\/Pages[\s\S]*?\/Count\s+(\d+)/.exec(s);
  return count ? Number(count[1]) : 0;
}

/** Turns resume HTML into PDF bytes. Replaceable so the fitting loop can be tested without a browser. */
export type PdfRenderer = (html: string, opts: { size: PageSize; browser?: Browser }) => Promise<Buffer>;

const FONT_HOST = "https://fonts.norinote.invalid";

/** Chromium through Playwright. Fonts are served from node_modules by intercepting requests to a fake host. */
export const playwrightRenderer: PdfRenderer = (html, { size, browser }) => withPage(async (page) => {
  await page.route(`${FONT_HOST}/**`, (route) => {
    const file = decodeURIComponent(new URL(route.request().url()).pathname.slice(1));
    const body = readFontFile(file);
    if (!body) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ status: 200, contentType: "font/woff2", headers: { "access-control-allow-origin": "*", "cache-control": "max-age=3600" }, body });
  });
  await page.setContent(html, { waitUntil: "load" });
  await page.evaluate("document.fonts.ready");
  // Real text in reading order, links as annotations with their visible label, no images. `tagged` adds a structure tree.
  return Buffer.from(await page.pdf({ format: PAGE_SIZES[size].css, printBackground: true, preferCSSPageSize: true, tagged: true }));
}, browser);

// ---------------------------------------------------------------------------------------------------------------------
// One-page fitting
// ---------------------------------------------------------------------------------------------------------------------

export type Measured = { pages: number; pdf: Buffer };
/** Renders `content` at a density and says how many pages it came to. */
export type Measure = (content: ResumeContent, density: Density) => Promise<Measured>;

export type FitResult = {
  content: ResumeContent;
  density: Density;
  pages: number;
  pdf: Buffer;
  /** Bullets removed, lowest weight first. */
  dropped: ResumeBullet[];
  /** How many renders the search took. */
  renders: number;
};

/**
 * Bullets that may be cut, cheapest first: lowest weight, and among equals the ones further down the page. The best
 * bullet of each role always stays, so no role is left without a single line; projects can go entirely.
 */
export function dropOrder(content: ResumeContent): ResumeBullet[] {
  type Cand = { b: ResumeBullet; pos: number };
  const cands: Cand[] = [];
  let pos = 0;
  for (const r of content.experience) {
    let keepIdx = 0;
    r.bullets.forEach((b, i) => { if (b.weight > (r.bullets[keepIdx]?.weight ?? -Infinity)) keepIdx = i; });
    r.bullets.forEach((b, i) => { pos++; if (i !== keepIdx) cands.push({ b, pos }); });
  }
  for (const p of content.projects) for (const b of p.bullets) { pos++; cands.push({ b, pos }); }
  return cands.sort((a, b) => a.b.weight - b.b.weight || b.pos - a.pos).map((c) => c.b);
}

/** Content without the given bullets; a project left with no bullets is removed. */
export function withoutBullets(content: ResumeContent, ids: ReadonlySet<string>): ResumeContent {
  return {
    ...content,
    experience: content.experience.map((r) => ({ ...r, bullets: r.bullets.filter((b) => !ids.has(b.id)) })),
    projects: content.projects.filter((p) => !p.bullets.length || p.bullets.some((b) => !ids.has(b.id)))
      .map((p) => ({ ...p, bullets: p.bullets.filter((b) => !ids.has(b.id)) })),
  };
}

export class ResumeFitError extends Error {
  constructor() {
    super("Could not fit this resume on one page. Shorten the header or longest entry and try again.");
  }
}

/** Tighten type, then cut low-weight bullets, then omit whole trailing entries. Never split a claim. */
export async function fitToPages(content: ResumeContent, measure: Measure): Promise<FitResult> {
  let renders = 0;
  const run = async (c: ResumeContent, density: Density): Promise<Measured> => {
    renders++;
    const m = await measure(c, density);
    if (!Number.isInteger(m.pages) || m.pages < 1) throw new Error("Could not verify PDF page count");
    return m;
  };
  const fits = (m: Measured) => m.pages === 1;
  const done = (c: ResumeContent, density: Density, m: Measured, dropped: ResumeBullet[]): FitResult => ({ content: c, density, pages: m.pages, pdf: m.pdf, dropped, renders });

  const normal = await run(content, "normal");
  if (fits(normal)) return done(content, "normal", normal, []);
  const compact = await run(content, "compact");
  if (fits(compact)) return done(content, "compact", compact, []);
  // Tight type is still better than losing a bullet, so try it before cutting anything.
  const tight = await run(content, "tight");
  if (fits(tight)) return done(content, "tight", tight, []);

  const order = dropOrder(content);
  // A project-only resume must not turn into an empty header.
  if (!content.experience.length && content.projects.length && order.length) order.pop();
  const cut = (k: number) => order.slice(0, k);
  const contentWithout = (k: number) => withoutBullets(content, new Set(cut(k).map((b) => b.id)));

  // Binary search the smallest prefix of a cut list that fits.
  const search = async (density: Density, count: number, candidate: (k: number) => ResumeContent) => {
    if (!count) return null;
    let lo = 1, hi = count;
    let best = await run(candidate(hi), density);
    if (!fits(best)) return null;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      const m = await run(candidate(mid), density);
      if (fits(m)) { hi = mid; best = m; } else lo = mid + 1;
    }
    return { content: candidate(lo), measured: best, count: lo };
  };

  for (const density of ["compact", "tight"] as const) {
    const fit = await search(density, order.length, contentWithout);
    if (fit) return done(fit.content, density, fit.measured, cut(fit.count));
  }

  // Keep the newest role and its best bullet. Remove surplus entries before dropping whole sections.
  const floor = contentWithout(order.length);
  const cuts: ("experience" | "projects" | "education" | "skills" | "certifications" | "summary")[] = [];
  for (const section of ["certifications", "projects", "education", "skills", "experience"] as const) {
    for (let i = floor[section]?.length ?? 0; i > 1; i--) cuts.push(section);
  }
  if (floor.experience.length && floor.projects.length) cuts.push("projects");
  if (floor.experience.length || floor.projects.length) {
    if (floor.certifications?.length) cuts.push("certifications");
    if (floor.summary) cuts.push("summary");
    if (floor.skills.length) cuts.push("skills");
    if (floor.education.length) cuts.push("education");
  }
  const fit = await search("tight", cuts.length, (k) => {
    const c = structuredClone(floor);
    for (const section of cuts.slice(0, k)) {
      if (section === "summary") delete c.summary;
      else c[section]?.pop();
    }
    return c;
  });
  if (!fit) throw new ResumeFitError();
  const omitted = floor.experience.slice(fit.content.experience.length);
  return done(fit.content, "tight", fit.measured, [...order, ...omitted.flatMap((r) => r.bullets)]);
}

// ---------------------------------------------------------------------------------------------------------------------
// Public render
// ---------------------------------------------------------------------------------------------------------------------

export type RenderOptions = {
  /** A Playwright browser to use. Default: a shared one launched on first use. */
  browser?: Browser;
  /** Replace the PDF renderer (tests). */
  renderer?: PdfRenderer;
};

export type RenderedResume = {
  pdf: Buffer;
  /** The resume document as rendered (fonts are not embedded here; use it for text checks and previews). */
  html: string;
  pages: number;
  /** Content after trimming. */
  content: ResumeContent;
  density: Density;
  dropped: ResumeBullet[];
  renders: number;
};

/** Only a verified, single-page ATS Standard PDF can leave the renderer. */
export async function renderResumePdf(content: ResumeContent, opts: RenderOptions = {}): Promise<RenderedResume> {
  const renderer = opts.renderer ?? playwrightRenderer;
  const fit = await fitToPages(content, async (c, density) => {
    const html = renderResumeHtml(c, { density, fontBase: FONT_HOST });
    const pdf = await renderer(html, { size: DEFAULT_SIZE, browser: opts.browser });
    return { pdf, pages: countPdfPages(pdf) };
  });
  return { ...fit, html: renderResumeHtml(fit.content, { density: fit.density }) };
}
