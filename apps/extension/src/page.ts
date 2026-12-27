/** What an API answer about the page's job looks like (apps/api/src/routes/extension.ts). */
export type Applied = { state: "added" | "already"; id: string; status: string; auto: boolean; title: string; company: string; applyUrl: string };
export type PageJob = { url: string; title: string; links: string[]; posting?: { title: string; company: string; description: string; location?: string } };

/** Never read, not even its heading (docs/one-click.md). */
export const NOT_READ = /(^|\.)(linkedin|indeed|glassdoor)\.[a-z.]+$/i;

/**
 * Runs inside the page the person pressed the icon on, so it can use nothing from outside itself. It takes the page's address, its
 * heading, the addresses of job forms on it, and the job's text. Nothing leaves the popup before the person presses Apply, and Nori
 * uses the text only when it cannot read the page itself. What is typed into a form is not text of the page.
 */
export function readPage(): PageJob {
  const links = new Set<string>();
  const add = (address: string | null | undefined) => {
    if (!address || links.size >= 60) return;
    try {
      const url = new URL(address, location.href);
      if (/^https?:$/.test(url.protocol) && url.href.length <= 2000) links.add(url.href);
    } catch { /* not an address */ }
  };
  const here = new URLSearchParams(location.search);
  // A company's own page with the job system's form built in: the address names the job, the script names the company.
  for (const script of document.querySelectorAll<HTMLScriptElement>("script[src]")) {
    if (!URL.canParse(script.src)) continue;
    const src = new URL(script.src), gh = here.get("gh_jid"), ashby = here.get("ashby_jid");
    const board = src.searchParams.get("for"), org = src.pathname.split("/")[1];
    if (gh && board && /(^|\.)greenhouse\.io$/.test(src.hostname)) add(`https://boards.greenhouse.io/embed/job_app?for=${encodeURIComponent(board)}&token=${encodeURIComponent(gh)}`);
    if (ashby && org && src.hostname === "jobs.ashbyhq.com") add(`https://jobs.ashbyhq.com/${org}/${encodeURIComponent(ashby)}`);
  }
  // Job systems only: other frames (ads, maps, videos) are nobody's business.
  const FORMS = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|myworkdayjobs\.com|workable\.com|rippling\.com|smartrecruiters\.com|icims\.com|bamboohr\.com|applytojob\.com)$/;
  const canonical = document.querySelector<HTMLLinkElement>("link[rel=canonical]")?.href;
  for (const address of [...Array.from(document.querySelectorAll<HTMLIFrameElement>("iframe[src]"), f => f.src), canonical]) {
    if (address && URL.canParse(address) && FORMS.test(new URL(address).hostname)) add(address);
  }
  for (const a of document.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    if (FORMS.test(a.hostname)) add(a.href);
  }
  const heading = Array.from(document.querySelectorAll<HTMLElement>("h1")).find(h => h.innerText.trim())?.innerText ?? document.title;
  const line = (s: unknown, max: number) => typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "";
  const title = line(heading, 300);

  type Json = Record<string, unknown>;
  const ads: Json[] = [];
  const collect = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(collect);
    if (!node || typeof node !== "object") return;
    const n = node as Json;
    if ([n["@type"]].flat().includes("JobPosting")) ads.push(n);
    collect(n["@graph"]);
    collect(n.mainEntity);
  };
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try { collect(JSON.parse(script.textContent ?? "")); } catch { /* not ours to repair */ }
  }
  const site = line(document.querySelector<HTMLMetaElement>('meta[property="og:site_name"]')?.content, 200) || location.hostname.replace(/^www\./, "");
  const plain = (s: string) => {
    const doc = new DOMParser().parseFromString(s.includes("<") ? s : s.replace(/&lt;/g, "<").replace(/&gt;/g, ">"), "text/html");
    doc.querySelectorAll("p,li,br,h1,h2,h3,h4,div").forEach(e => e.append("\n"));
    doc.querySelectorAll("br").forEach(e => e.replaceWith("\n"));
    return doc.body.textContent ?? "";
  };
  let posting: PageJob["posting"];
  const ad = ads.length === 1 ? ads[0]! : undefined;
  if (ad && line(ad.title, 300) && typeof ad.description === "string") {
    const place = ([ad.jobLocation].flat()[0] as { address?: Json } | undefined)?.address;
    const where = place ? [place.addressLocality, place.addressRegion, place.addressCountry].map(p => line(typeof p === "object" ? (p as Json | null)?.name : p, 90)).filter(Boolean).join(", ") : "";
    posting = {
      title: line(ad.title, 300), company: line((ad.hiringOrganization as Json | undefined)?.name, 200) || site,
      description: plain(ad.description).replace(/\n\s*\n+/g, "\n\n").trim().slice(0, 30_000), ...(where ? { location: where } : {}),
    };
  } else if (title) {
    const body = document.querySelector<HTMLElement>("main,[role=main],article") ?? document.body;
    const words = body.innerText.replace(/\n\s*\n+/g, "\n\n").trim().slice(0, 30_000);
    const signs = ["responsib", "requirement", "qualification", "experience", "you will", "you'll", "the role", "salary", "benefits", "full-time", "full time", "part-time"].filter(w => words.toLowerCase().replace(/’/g, "'").includes(w));
    if (words.length > 400 && signs.length > 2) posting = { title, company: site, description: words };
  }
  return { url: location.href, title: posting?.title ?? title, links: [...links], ...(posting?.description ? { posting } : {}) };
}
