import type { Browser } from "playwright";
import { withPage } from "./browser.js";
import { readFontFile } from "./fonts.js";
import { DEFAULT_TEMPLATE, PAGE_SIZES, renderResumeHtml, themeFor } from "./template.js";
import { sharesFact } from "./facts.js";
import { MAX_PROJECTS, type FillLine } from "./select.js";
import { norm } from "./text.js";
import type { Density, FontId, PageSize, ResumeBullet, ResumeContent, ResumeTemplate } from "./types.js";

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
  /** The person's own lines added because the page had room. */
  filled: ResumeBullet[];
  /** How many renders the search took. */
  renders: number;
};

/** Content with the given lines added after the ones already chosen, each to its own job or project. */
export function withFill(content: ResumeContent, lines: readonly FillLine[]): ResumeContent {
  const out: ResumeContent = {
    ...content,
    experience: content.experience.map((r) => ({ ...r, bullets: [...r.bullets] })), projects: content.projects.map((p) => ({ ...p, bullets: [...p.bullets] })),
  };
  for (const f of lines) {
    const owner = [...out.experience, ...out.projects].find((x) => x.careerPointId === f.containerId);
    if (owner) owner.bullets.push(f.bullet);
    else if (f.project) out.projects.push({ careerPointId: f.containerId, name: f.project, bullets: [f.bullet] });
  }
  return out;
}

/** The lines worth trying, in order: none that repeats a line or a fact already there, and no job or project past its limit. */
export function usableFill(content: ResumeContent, fill: readonly FillLine[], maxProjects: number): FillLine[] {
  const texts = [...content.experience.flatMap((r) => r.bullets), ...content.projects.flatMap((p) => p.bullets)].map((b) => b.text);
  const ids = new Set([...content.experience.flatMap((r) => r.bullets), ...content.projects.flatMap((p) => p.bullets)].map((b) => b.id));
  const count = new Map([...content.experience, ...content.projects].map((x) => [x.careerPointId, x.bullets.length]));
  let projects = content.projects.length;
  const out: FillLine[] = [];
  for (const f of fill) {
    const has = count.get(f.containerId);
    if (ids.has(f.bullet.id) || (has ?? 0) >= f.max || (has === undefined && (!f.project || projects >= maxProjects))) continue;
    if (texts.some((t) => norm(t) === norm(f.bullet.text) || sharesFact(t, f.bullet.text))) continue;
    if (has === undefined) projects++;
    count.set(f.containerId, (has ?? 0) + 1);
    texts.push(f.bullet.text);
    out.push(f);
  }
  return out;
}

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
    projects: content.projects.map((p) => ({ ...p, bullets: p.bullets.filter((b) => !ids.has(b.id)) })).filter((p) => p.bullets.length > 0),
  };
}

/**
 * Bring a resume within `maxPages`. First tighter type (normal, compact, tight); then cut the lowest-weight bullets,
 * found by binary search over how many to cut, so the render count stays logarithmic; and only if even that is not
 * enough, tight type with every cuttable bullet gone. Returns the best attempt, with its real page count.
 */
export async function fitToPages(content: ResumeContent, measure: Measure, opts: { maxPages?: number; fill?: readonly FillLine[] } = {}): Promise<FitResult> {
  const maxPages = opts.maxPages ?? 1;
  let renders = 0;
  const cache = new Map<string, Measured>();
  const run = async (c: ResumeContent, density: Density, key: string): Promise<Measured> => {
    const hit = cache.get(key);
    if (hit) return hit;
    renders++;
    const m = await measure(c, density);
    cache.set(key, m);
    return m;
  };
  const fits = (m: Measured) => m.pages <= maxPages;
  const done = (c: ResumeContent, density: Density, m: Measured, dropped: ResumeBullet[]): FitResult => ({ content: c, density, pages: m.pages, pdf: m.pdf, dropped, filled: [], renders });

  const normal = await run(content, "normal", "normal:0");
  if (fits(normal)) {
    // Room left: add as many of the person's other lines as still fit at the normal size, never shrinking the type for them.
    const fill = opts.fill ?? [];
    let lo = 0, hi = fill.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (fits(await run(withFill(content, fill.slice(0, mid)), "normal", `fill:${mid}`))) lo = mid; else hi = mid - 1;
    }
    if (lo === 0) return done(content, "normal", normal, []);
    const full = withFill(content, fill.slice(0, lo));
    return { ...done(full, "normal", await run(full, "normal", `fill:${lo}`), []), filled: fill.slice(0, lo).map((f) => f.bullet) };
  }
  const compact = await run(content, "compact", "compact:0");
  if (fits(compact)) return done(content, "compact", compact, []);
  // Tight type is still better than losing a bullet, so try it before cutting anything.
  const tight = await run(content, "tight", "tight:0");
  if (fits(tight)) return done(content, "tight", tight, []);

  const order = dropOrder(content);
  const cut = (k: number) => order.slice(0, k);
  const contentWithout = (k: number) => withoutBullets(content, new Set(cut(k).map((b) => b.id)));

  // Binary search the fewest bullets to cut at `density`, or null when cutting everything cuttable is not enough.
  const search = async (density: Density): Promise<FitResult | null> => {
    if (order.length === 0) return null;
    const all = await run(contentWithout(order.length), density, `${density}:${order.length}`);
    if (!fits(all)) return null;
    let lo = 1, hi = order.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (fits(await run(contentWithout(mid), density, `${density}:${mid}`))) hi = mid; else lo = mid + 1;
    }
    const m = await run(contentWithout(lo), density, `${density}:${lo}`);
    return done(contentWithout(lo), density, m, cut(lo));
  };

  const atCompact = await search("compact");
  if (atCompact) return atCompact;
  const atTight = await search("tight");
  if (atTight) return atTight;

  // Nothing fits: report the tightest attempt honestly (pages > maxPages) so the caller can flag it.
  const last = await run(contentWithout(order.length), "tight", `tight:${order.length}`);
  return done(contentWithout(order.length), "tight", last, cut(order.length));
}

// ---------------------------------------------------------------------------------------------------------------------
// Public render
// ---------------------------------------------------------------------------------------------------------------------

export type RenderOptions = {
  template?: ResumeTemplate;
  font?: FontId;
  size?: PageSize;
  /** A Playwright browser to use. Default: a shared one launched on first use. */
  browser?: Browser;
  /** Theme overrides for ATS Standard (font size, margin, accent...); normalised and clamped. */
  theme?: unknown;
  /** Replace the PDF renderer (tests). */
  renderer?: PdfRenderer;
  /** Pages allowed. Default 1. */
  maxPages?: number;
  /** Cut low-weight bullets to reach the page limit. Default true. */
  trim?: boolean;
  /** The person's other lines, best first, to use when the page has room. */
  fill?: readonly FillLine[];
  /** Projects the page may show in all. Default 2. */
  maxProjects?: number;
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
  filled: ResumeBullet[];
  renders: number;
};

/** Render a resume to a PDF, refitting until it reaches the page limit or runs out of things to cut. */
export async function renderResumePdf(content: ResumeContent, opts: RenderOptions = {}): Promise<RenderedResume> {
  const template = opts.template ?? DEFAULT_TEMPLATE;
  // Explicit font and size win over the theme overrides; the theme (default: ATS Standard's) decides the rest.
  const theme = themeFor({ ...(opts.theme && typeof opts.theme === "object" ? opts.theme : {}), ...(opts.font ? { font: opts.font } : {}), ...(opts.size ? { pageSize: opts.size } : {}) });
  const size = theme.pageSize;
  const renderer = opts.renderer ?? playwrightRenderer;
  const measure: Measure = async (c, density) => {
    const html = renderResumeHtml(c, { template, theme, density, fontBase: FONT_HOST });
    const pdf = await renderer(html, { size, browser: opts.browser });
    return { pdf, pages: countPdfPages(pdf) };
  };
  const maxPages = opts.maxPages ?? 1;
  let fit: FitResult;
  if (opts.trim === false) {
    const normal = await measure(content, "normal");
    fit = { content, density: "normal", pages: normal.pages, pdf: normal.pdf, dropped: [], filled: [], renders: 1 };
  } else {
    fit = await fitToPages(content, measure, { maxPages, fill: usableFill(content, opts.fill ?? [], opts.maxProjects ?? MAX_PROJECTS) });
  }
  const html = renderResumeHtml(fit.content, { template, theme, density: fit.density });
  return { pdf: fit.pdf, html, pages: fit.pages, content: fit.content, density: fit.density, dropped: fit.dropped, filled: fit.filled, renders: fit.renders };
}
