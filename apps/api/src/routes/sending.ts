import { Hono } from "hono";
import { z } from "zod";
import { eq, inboxMessages } from "@norinote/db";
import {
  allowPress, askFromPage, clearItem, codeGiven, holdsLease, nextToSend, personPressed, putInLine, readAnswers, reportResult, reportStep, resumeSystem, SENDING, SENDING_ATS, sendingView, setSendingMode, setShowWritten, tabClosed, wantsCode,
} from "@norinote/apply";
import { findVerification } from "@norinote/inbox";
import { PendingQuestion } from "@norinote/shared";
import { isAiTrap, unsafeControl, withoutIds } from "@norinote/shared/autofill";
import { notifyApplyObserver } from "../apply-observer.js";
import { requireConfirmedEmail, requireUser } from "../auth/session.js";
import { HttpError, parseBody, uuidParam } from "../http.js";
import { limitUser, type AppEnv, type Ctx } from "../types.js";
import { approveApplication, ownedApplication } from "./applications.js";
import { bundle, target } from "./autofill.js";

const Mode = z.union([z.object({ mode: z.enum(["on", "paused", "off"]) }).strict(), z.object({ resume: z.enum(SENDING_ATS) }).strict(), z.object({ showWritten: z.boolean() }).strict()]);
/** `read`: the ones that stood as `needs_check` with what Nori wrote in front of the person. Never guessed: a second Send is not a reading. */
const Start = z.object({ applicationIds: z.array(z.uuid()).min(1).max(SENDING.waiting), read: z.array(z.uuid()).max(SENDING.waiting).default([]) }).strict();
const lease = z.uuid();
const Next = z.object({ version: z.string().max(20).optional(), held: z.array(z.object({ id: z.uuid(), lease }).strict()).max(30).default([]),
  // Presses of the person whose word did not get through when they happened.
  pressed: z.array(z.object({ id: z.uuid(), lease: lease.optional(), ago: z.number().min(0).max(30 * 86_400_000), code: z.boolean().optional() }).strict()).max(100).default([]) }).strict();
const said = z.string().trim().max(500);
const Question = PendingQuestion.pick({ required: true }).extend({ id: z.string().min(1).max(600), text: z.string().trim().min(1).max(500), options: z.array(z.string().max(300)).max(300), type: z.enum(["text", "textarea", "select", "multiselect", "boolean"]) });
const Step = z.discriminatedUnion("state", [
  z.object({ lease, state: z.enum(["filling", "needs_captcha", "needs_page", "closed"]), message: said.optional() }).strict(),
  z.object({ lease, state: z.literal("needs_answers"), questions: z.array(Question).min(1).max(30) }).strict(),
]);
const Leased = z.object({ lease }).strict();
const Result = z.object({ lease, result: z.enum(["refused", "unsure"]), message: said.min(1) }).strict();

const lineFull = () => new HttpError(429, `${SENDING.waiting} applications are already waiting`, "Nori sends these first. Answer the open questions, or cancel some.");

/** Same rule as filling: what must stay on the employer page is never carried to the board. */
const boardMayAsk = (q: z.output<typeof Question>) => !unsafeControl.test(withoutIds(q.id + " " + q.text)) && !isAiTrap(q.text);

export function sendingRoutes(ctx: Ctx): Hono<AppEnv> {
  const r = new Hono<AppEnv>();
  const auth = requireUser(ctx);
  const { db } = ctx;
  const sends = () => ctx.config.allowRealSubmit;
  const view = (userId: string) => sendingView(db, userId, { now: ctx.now(), sends: sends() });
  const gone = () => new HttpError(409, "This application is not open in this Chrome any more");

  r.use("*", async (c, next) => { await next(); c.header("Cache-Control", "private, no-store"); });

  r.get("/", auth, async (c) => c.json(await view(c.get("user").id)));

  r.put("/", auth, async (c) => {
    const body = await parseBody(c, Mode);
    const userId = c.get("user").id;
    if ("resume" in body) await resumeSystem(db, userId, body.resume);
    else if ("showWritten" in body) await setShowWritten(db, userId, body.showWritten, ctx.now());
    else {
      if (body.mode === "on") requireConfirmedEmail(c.get("user"));
      await setSendingMode(db, userId, body.mode);
    }
    return c.json(await view(userId));
  });

  // Send on ones that are ready, or that wait to be read: the person's click for these very applications.
  r.post("/start", auth, async (c) => {
    requireConfirmedEmail(c.get("user"));
    const userId = c.get("user").id;
    const { applicationIds, read } = await parseBody(c, Start);
    const apps = [];
    for (const id of applicationIds) apps.push(await ownedApplication(db, userId, id));
    // All of them or none.
    const res = await putInLine(db, userId, applicationIds, ctx.now());
    if (!res.ok) throw res.why === "full" ? lineFull() : new HttpError(409, "Automatic sending is off", "Turn it on first.");
    for (const app of apps.filter((a) => res.inLine.includes(a.id))) {
      if (app.status === "prepared") await approveApplication(ctx, app);
      else if (read.includes(app.id)) await readAnswers(db, userId, app.id, ctx.now(), { onlyWaiting: true });
      notifyApplyObserver(ctx, userId, app.id);
    }
    return c.json(await view(userId));
  });

  // Off the board, without a word that it was sent.
  r.post("/:id/clear", auth, async (c) => {
    const userId = c.get("user").id, app = await ownedApplication(db, userId, uuidParam(c));
    if (!await clearItem(db, userId, app.id, ctx.now())) throw new HttpError(409, "This one cannot be cleared now", "Cancel it if it has not gone out. If Submit was pressed, say first whether it was sent.");
    notifyApplyObserver(ctx, userId, app.id);
    return c.json(await view(userId));
  });

  // ---- the extension, through the signed-in Nori tab ----

  r.post("/next", auth, async (c) => {
    const userId = c.get("user").id;
    limitUser(ctx, "sending-next", userId, 240, 60_000, "Too many requests at once.");
    const { held, pressed } = await parseBody(c, Next);
    // Before anything opens: one of these may be what would open.
    const heard = [];
    for (const { id, ...word } of pressed) if (await personPressed(db, userId, id, ctx.now(), word)) heard.push(id);
    const res = await nextToSend(db, userId, { held, now: ctx.now() });
    const open = [];
    for (const claim of res.claimed) {
      try {
        const app = await ownedApplication(db, userId, claim.id);
        open.push({ ...claim, ...await target(ctx, app) });
        notifyApplyObserver(ctx, userId, claim.id);
      } catch (err) {
        // No usable address: said on the board instead of being tried again and again.
        await reportStep(db, userId, claim, "page", ctx.now(), err instanceof HttpError ? err.message : "The address of the form could not be read");
      }
    }
    return c.json({ on: res.on, open, held: res.held, pressed: heard });
  });

  // The answers for the form, for the tab that has it and no other.
  r.post("/:id/bundle", auth, async (c) => {
    const userId = c.get("user").id, app = await ownedApplication(db, userId, uuidParam(c));
    const { lease } = await parseBody(c, Leased);
    if (!await holdsLease(db, userId, { id: app.id, lease })) throw gone();
    return c.json(await bundle(ctx, app));
  });

  r.post("/:id/state", auth, async (c) => {
    const userId = c.get("user").id, id = uuidParam(c), now = ctx.now();
    const body = await parseBody(c, Step);
    const held = { id, lease: body.lease };
    let ok: boolean;
    if (body.state === "needs_answers") {
      const ask = body.questions.filter(boardMayAsk);
      ok = ask.length === body.questions.length ? await askFromPage(db, userId, held, ask, now)
        : await reportStep(db, userId, held, "page", now, "The form asks something private. Fill it in on its page.");
    } else if (body.state === "closed") ok = await tabClosed(db, userId, held, now);
    else ok = await reportStep(db, userId, held, body.state === "needs_captcha" ? "captcha" : body.state === "needs_page" ? "page" : "filling", now, body.message);
    if (!ok) throw gone();
    notifyApplyObserver(ctx, userId, id);
    return c.json({ ok: true });
  });

  r.post("/:id/press", auth, async (c) => {
    const userId = c.get("user").id, id = uuidParam(c);
    const { lease } = await parseBody(c, Leased);
    const res = await allowPress(db, userId, { id, lease }, { now: ctx.now(), sends: sends() });
    if (res.press) notifyApplyObserver(ctx, userId, id);
    return c.json(res);
  });

  r.post("/:id/code", auth, async (c) => {
    const userId = c.get("user").id, id = uuidParam(c), now = ctx.now();
    const { lease } = await parseBody(c, Leased);
    const wait = await wantsCode(db, userId, { id, lease }, now);
    if (!wait) throw gone();
    const mail = await findVerification(db, { applicationId: id, since: wait.since, accept: "code" });
    const linked = mail && (await db.select({ to: inboxMessages.applicationId }).from(inboxMessages).where(eq(inboxMessages.id, mail.messageId)).limit(1))[0]?.to === id;
    if (mail?.type !== "code" || (wait.others && !linked)) return c.json({ code: null, waiting: wait.waiting });
    await db.update(inboxMessages).set({ usedAt: now }).where(eq(inboxMessages.id, mail.messageId));
    await codeGiven(db, id, now);
    return c.json({ code: mail.code });
  });

  r.post("/:id/result", auth, async (c) => {
    const userId = c.get("user").id, id = uuidParam(c);
    const { lease, result, message } = await parseBody(c, Result);
    if (!await reportResult(db, userId, { id, lease }, result, message, ctx.now())) throw gone();
    notifyApplyObserver(ctx, userId, id);
    return c.json({ ok: true });
  });

  return r;
}
