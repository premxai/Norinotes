/**
 * What the Lever and Ashby start-to-end tests share: the real database, browser, driver, runner and live view, and an
 * employer that is a small server on 127.0.0.1. The employer counts the applications it took, so "never sent twice" is
 * checked on its side. Nothing leaves the machine. Used by tests only.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { applications, companies, eq, inboxAddresses, jobs, profiles, resumes, runEvents, users } from "@norinote/db";
import { createTestDb } from "@norinote/db/testing";
import {
  CompanyGate, createApplication, createBrowserPool, createMemoryInputBus, driveApplication, finishApplications, SERVER_SENDS, type ApplyDeps, type Driver, type FinishDeps,
} from "@norinote/apply";
import { createVerificationWaiter } from "@norinote/inbox";
import type { Page } from "playwright";

// The sending itself is tested, while the switch is off for real applications.
SERVER_SENDS.add("lever").add("ashby");

export type Reply = "ok" | "captcha" | "refused" | "dropped" | "silent";
export type Employer = {
  id: string; name: string; reply: Reply;
  /** The answers of every form post that reached it, taken or not. */
  posts: Record<string, string>[];
  taken: number;
  /** Runs when a post arrives, before the answer. */
  onPost?: () => Promise<void>;
};
export type Site = {
  ats: "lever" | "ashby";
  driver: Driver;
  /** The posting's address on the local server. */
  path: (id: string) => string;
  /** Answers one request; false when the address is unknown. */
  serve: (req: IncomingMessage, res: ServerResponse, url: URL, employers: Map<string, Employer>) => Promise<boolean> | boolean;
};

export const html = (res: ServerResponse, body: string, status = 200) => { res.writeHead(status, { "content-type": "text/html; charset=utf-8" }).end(body); return true; };
export const json = (res: ServerResponse, body: unknown, status = 200) => { res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body)); return true; };
/** The body of a form post. A file is kept by its name. */
export async function formOf(req: IncomingMessage): Promise<Record<string, string>> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const data = await new Response(Buffer.concat(chunks), { headers: { "content-type": req.headers["content-type"] ?? "" } }).formData();
  return Object.fromEntries([...data].map(([k, v]) => [k, typeof v === "string" ? v : v.name]));
}
/** The answer starts and breaks off. (With no answer at all Chromium itself sends a POST again on a fresh connection.) */
export const breakOff = (res: ServerResponse) => { res.writeHead(200, { "content-length": "99", "content-type": "text/html" }).write("<"); setTimeout(() => res.destroy(), 50); return true; };

export async function startSendKit(site: Site) {
  const saved = process.env.ALLOW_REAL_SUBMIT;
  process.env.ALLOW_REAL_SUBMIT = "true"; // every address in these tests is 127.0.0.1
  const tmp = await mkdtemp(path.join(os.tmpdir(), `norinote-${site.ats}-send-`));
  const resumePath = path.join(tmp, "resume.pdf");
  await writeFile(resumePath, "%PDF-1.4\n% test resume\n%%EOF\n");
  const employers = new Map<string, Employer>();
  const server = createServer((req, res) => {
    void (async () => { if (!await site.serve(req, res, new URL(req.url ?? "/", "http://127.0.0.1"), employers)) res.writeHead(404).end("not found"); })().catch(() => res.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const pool = createBrowserPool({ size: 3, artifactsDir: path.join(tmp, "artifacts"), timeoutMs: 80_000, spareContexts: 0 });
  const t = await createTestDb();
  let n = 0;
  const pages = new Map<string, Page>();
  /** The real driver, with a shorter wait for a site that never answers. */
  const driver: Driver = {
    ...site.driver, detect: () => true,
    fill: (page, ctx) => { pages.set(ctx.applicationId, page); return site.driver.fill(page, ctx); },
    submit: (page, ctx) => site.driver.submit(page, Object.assign(ctx, { answerWaitMs: 15_000 })),
  };
  const deps = (over: Partial<ApplyDeps> = {}): ApplyDeps => ({
    pool, drivers: [driver], companyGate: new CompanyGate(0), verification: createVerificationWaiter(t.db), codeTimeoutMs: 15_000,
    preparer: { prepare: async () => ({ outcome: "prepared" }) }, ...over,
  });
  const row = async (id: string) => (await t.db.select().from(applications).where(eq(applications.id, id)))[0]!;
  const said = async (id: string) => (await t.db.select().from(runEvents).where(eq(runEvents.applicationId, id))).map((e) => `${e.step}: ${e.message}`).join("\n");

  const pass = async (app: { id: string }, inputs: ReturnType<typeof createMemoryInputBus>, frame: RegExp, selector: string) => {
    // The run may wait for a free browser first. A click before the live view is open reaches nobody.
    const until = Date.now() + 60_000;
    while (!(await row(app.id)).receipt?.handoff) {
      if (Date.now() > until) throw new Error(`the page was never handed to the person:\n${await said(app.id)}`);
      await new Promise((r) => setTimeout(r, 50));
    }
    const page = pages.get(app.id)!;
    const b = (await page.frames().find((f) => frame.test(f.url()))!.locator(selector).boundingBox())!;
    const v = page.viewportSize()!;
    await inputs.publish(app.id, { kind: "click", x: (b.x + b.width / 2) / v.width, y: (b.y + b.height / 2) / v.height });
  };

  return {
    db: t.db, driver, deps, row, said, pages,
    /** An application the person approved, for an employer that answers with `reply`. */
    async approved(reply: Reply, answers: Record<string, string> = {}, over: Partial<Employer> = {}, contact: Record<string, unknown> = {}) {
      const id = String(1000 + ++n); // the tests run side by side
      const [u] = await t.db.insert(users).values({ email: `own-${id}@example.test`, passwordHash: "x" }).returning();
      await t.db.insert(profiles).values({ userId: u!.id, contact: { name: "Ada Lovelace", ...contact } });
      const address = `ada.${id}@in.norinote.test`;
      await t.db.insert(inboxAddresses).values({ userId: u!.id, address });
      const e: Employer = { id, name: `Company${id}`, reply, posts: [], taken: 0, ...over };
      employers.set(id, e);
      const [c] = await t.db.insert(companies).values({ atsType: site.ats, atsToken: e.name, name: e.name }).returning();
      const [j] = await t.db.insert(jobs).values({ companyId: c!.id, atsType: site.ats, externalId: id, title: "Engineer", applyUrl: origin + site.path(id), dedupeKey: id }).returning();
      const made = await createApplication(t.db, u!.id, j!.id);
      if (!made.created) throw new Error("seed failed");
      const [r] = await t.db.insert(resumes).values({ applicationId: made.application.id, content: {}, pdfPath: resumePath }).returning();
      await t.db.update(applications).set({ status: "applying", resumeId: r!.id, approvedAt: new Date(), attempts: 1, answers }).where(eq(applications.id, made.application.id));
      return { id: made.application.id, e, userId: u!.id, address };
    },
    /** The person presses Finish and, once the live view is theirs, clicks the middle of `selector` in the bot check. */
    async finish(app: { id: string; userId: string }, frame: RegExp, selector: string) {
      const inputs = createMemoryInputBus();
      const running = finishApplications(t.db, app.userId, [app.id], { ...deps(), inputs, handoffPollMs: 200, handoffTimeoutMs: 25_000 } as FinishDeps);
      // Over before the page was handed over: say why, instead of waiting for it.
      await Promise.race([pass(app, inputs, frame, selector), running.then(([r]) => { if (r?.status !== "submitted") throw new Error(`Finish ended early: ${JSON.stringify(r)}`); })]);
      return (await running)[0]!;
    },
    /** The person sent it a moment ago and passes the bot check when it comes up, on the page it came up on. */
    async solveNow(app: { id: string }, frame: RegExp, selector: string) {
      const inputs = createMemoryInputBus();
      // The tests share the pool and fill it; a page is only held while another browser is free.
      const free = { ...pool, stats: () => ({ ...pool.stats(), active: 1, size: 2, waiting: 0 }) };
      const running = driveApplication(t.db, app.id, { ...deps(), pool: free, inputs, handoffPollMs: 200, handoffNowMs: 20_000 } as FinishDeps);
      await pass(app, inputs, frame, selector);
      return running;
    },
    async close() {
      if (saved === undefined) delete process.env.ALLOW_REAL_SUBMIT; else process.env.ALLOW_REAL_SUBMIT = saved;
      await pool.close();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await t.close();
      await rm(tmp, { recursive: true, force: true });
    },
  };
}
export type SendKit = Awaited<ReturnType<typeof startSendKit>>;
