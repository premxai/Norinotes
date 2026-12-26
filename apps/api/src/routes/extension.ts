import { Hono } from "hono";
import { z } from "zod";
import { companies, eq, profiles } from "@norinote/db";
import { answerFromPage, holdsLease, isInLine, normalizeTitle, readSending, SENDING_ATS, setSendingMode } from "@norinote/apply";
import { matchJobUrl } from "@norinote/ingest";
import { notifyApplyObserver } from "../apply-observer.js";
import { requireConfirmedEmail, requireUser } from "../auth/session.js";
import { HttpError, parseBody } from "../http.js";
import { limitUser, type AppEnv, type Ctx } from "../types.js";
import { applyNow, ownedApplication } from "./applications.js";
import { target } from "./autofill.js";
import { addByLink } from "./jobs.js";

const link = z.url({ protocol: /^https?$/ }).max(2000);
const text = (max: number) => z.string().trim().min(1).max(max);
/** `links`: job addresses found on the page (a built-in form, its Apply button). `title`: its heading. `posting`: the job as it stands there. */
const Page = z.object({
  url: link, links: z.array(link).max(60).default([]), title: z.string().max(500).default(""), agreed: z.boolean().default(false),
  posting: z.object({ title: text(300), company: text(200), description: text(30_000), location: text(300).optional() }).strict().optional(),
}).strict();

/** What a form still asks once it is filled in. `lease`: from the tab that sends it. */
const Questions = z.object({
  id: z.uuid(), lease: z.uuid().optional(),
  /** The page asks for answers without AI. */
  noAi: z.boolean().default(false),
  questions: z.array(z.object({ text: text(500), type: z.enum(["text", "textarea", "select", "multiselect", "boolean"]), options: z.array(z.string().max(500)).max(300) }).strict()).min(1).max(40),
}).strict();

/** Never read (docs/one-click.md). The extension says the same before it looks at the page. */
const NOT_READ = /(^|\.)(linkedin|indeed|glassdoor)\.[a-z.]+$/i;

const read = (url: string) => {
  const hit = matchJobUrl(url);
  return hit?.externalId ? { url, id: hit.externalId, ats: hit.connector.atsType, key: `${hit.connector.atsType}/${hit.token}/${hit.externalId}`.toLowerCase() } : null;
};

/** Which posting the page is about: its own address, or the one job it leads to. A list of jobs is nobody's choice. */
export function postingOf(url: string, links: readonly string[]) {
  const own = read(url);
  if (own) return own;
  const found = [...new Map(links.flatMap((l) => read(l) ?? []).map((f) => [f.key, f])).values()];
  if (found.length < 2) return found[0] ?? null;
  const named = found.filter((f) => f.id.length > 4 && url.includes(f.id));
  if (named.length === 1) return named[0]!;
  throw new HttpError(422, "This page has several jobs", "Open the one you want, then press Nori again.");
}

const LEVELS = new Set("intern internship junior associate mid senior staff principal lead head director manager vp chief i ii iii iv v 1 2 3 4 5".split(" "));
const SMALL = new Set("a an and at for in of on or the to with we us our is are how join job jobs role position career careers opening remote hybrid onsite".split(" "));
const words = (s: string) => normalizeTitle(s).split(" ").filter((w) => w && !SMALL.has(w));
/**
 * A link on somebody else's page may lead to another job than the one the person reads. The same job: one name holds all words of the
 * other, at the same level ("Backend Engineer" and "Backend Engineer at Acme", not "Software Engineer, Android" and "Software Engineer, Payments").
 */
export function sameJob(page: string, title: string): boolean {
  const [a, b] = [words(page), words(title)], level = (x: string[]) => x.filter((w) => LEVELS.has(w)).sort().join(" ");
  if (!a.length || !b.length || level(a) !== level(b)) return false;
  const [few, many] = a.length < b.length ? [a, b] : [b, a];
  return few.some((w) => !LEVELS.has(w)) && few.every((w) => many.includes(w));
}

export function extensionRoutes(ctx: Ctx): Hono<AppEnv> {
  const r = new Hono<AppEnv>();
  const auth = requireUser(ctx);

  /** The extension's Apply, on any job page: the job comes to Nori, and from there it is the same as Apply in Nori. */
  r.post("/apply", auth, async (c) => {
    const user = c.get("user"), { db } = ctx;
    const { url, links, title, agreed, posting: seen } = await parseBody(c, Page);
    if (NOT_READ.test(new URL(url).hostname)) throw new HttpError(422, "Nori does not read this site", "Open the job on the company's own site, then press Nori there.");
    requireConfirmedEmail(user);
    const posting = postingOf(url, links);
    const auto = !!posting && (SENDING_ATS as readonly string[]).includes(posting.ats);
    if (auto) {
      const [person] = await db.select({ preferences: profiles.preferences }).from(profiles).where(eq(profiles.userId, user.id)).limit(1);
      if (readSending(person?.preferences).mode === "off") {
        // Asked once, before anything is made: from then on Apply sends.
        if (!agreed) return c.json({ state: "agree" });
        await setSendingMode(db, user.id, "on");
      }
    }
    limitUser(ctx, "job-url", user.id, 30, 3_600_000, "Too many links added. Try again in an hour.");
    const { job } = await addByLink(ctx, user.id, posting?.url ?? url, posting ? undefined : seen);
    // The page names the job itself when its address holds the job's number (?gh_jid=).
    if (posting && posting.url !== url && !(posting.id.length > 4 && url.includes(posting.id)) && !sameJob(title, job.title)) throw new HttpError(422, "Nori could not tell which job this page is about", "Open the job's own page, then press Nori again.");
    const { application, created } = await applyNow(ctx, user, job.id);
    notifyApplyObserver(ctx, user.id, application.id);
    const [company] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, job.companyId)).limit(1);
    return c.json({ state: created ? "added" : "already", id: application.id, status: application.status, auto, title: job.title, company: company?.name ?? "", applyUrl: await target(ctx, application).then((t) => t.applyUrl, () => job.applyUrl) });
  });

  /** Nori answers what it first sees on the page. What it leaves out is the person's. */
  r.post("/answers", auth, async (c) => {
    const user = c.get("user"), { id, lease, noAi, questions } = await parseBody(c, Questions);
    const app = await ownedApplication(ctx.db, user.id, id);
    if (lease ? !await holdsLease(ctx.db, user.id, { id, lease }) : await isInLine(ctx.db, id)) throw new HttpError(409, "This application is not open in this tab any more");
    await target(ctx, app);
    limitUser(ctx, "page-answers", user.id, 60, 3_600_000, "Too many forms at once. Try again in an hour.");
    const [person] = await ctx.db.select({ preferences: profiles.preferences }).from(profiles).where(eq(profiles.userId, user.id)).limit(1);
    const answers = await answerFromPage(ctx.db, id, questions, { noAi, noDrafts: readSending(person?.preferences).showWritten || app.receipt?.toRead === true });
    notifyApplyObserver(ctx, user.id, id);
    c.header("Cache-Control", "private, no-store");
    return c.json({ answers });
  });

  return r;
}
