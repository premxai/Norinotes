import type { ApplicationRow, Batch, Flow, GraphNode, InboxSettings, JobListItem, NodePatch, NoriSettings, OutcomeStats, Profile, Result, TelegramSettings } from "./api";
import { demoKind } from "./dev-preview";
import * as S from "./dev-sample";
import { mondayOf } from "./app-state";
import type { Sending, SendingItem } from "./sending";

/** Answers every API call from the sample data (lib/dev-sample.ts), and remembers what was pressed until the page reloads. */

const asked = demoKind() ?? "1";
/** "empty" is the first day without a resume: nothing on the Career Graph either. */
const bare = asked === "empty";
const kind = bare ? "new" : asked;
/** The extension is there. */
const seen = kind !== "new" && kind !== "nochrome";
const iso = () => new Date().toISOString();
const store = {
  apps: S.applications(kind) as S.SampleApplication[],
  jobs: S.jobs(kind === "many"),
  gone: new Set<string>(),
  profile: structuredClone(S.PROFILE),
  user: { ...S.USER, ...(kind === "new" ? { emailVerifiedAt: null } : {}) },
  lanes: structuredClone(S.LANES),
  settings: { ...S.SETTINGS },
  answers: kind === "new" ? [] : structuredClone(S.ANSWERS),
  graph: bare ? { nodes: [], edges: [] } : S.graph(kind === "many"),
  review: kind === "states" ? structuredClone(S.TO_REVIEW) : [],
  inboxSettings: { useInboxEmail: true, forwardTo: "alex@example.com", forwardEnabled: true, retentionDays: 90 } as InboxSettings,
  chat: kind === "new" ? [] : structuredClone(S.CHAT),
  // Nori works by itself only after the email is confirmed.
  schedule: { ...S.SCHEDULE, enabled: kind !== "new" },
  telegram: structuredClone(S.TELEGRAM),
  sessions: structuredClone(S.SESSIONS),
  batch: null as Batch | null,
  sending: { mode: "off" as Sending["mode"], asked: false, at: new Map<string, number>() },
};
const mail = S.inbox(store.apps);
let made = 0;

const words = (role: string) => role.toLowerCase().replace(/\b(?:senior|staff|junior|lead)\b|,/g, " ").split(/\s+/).filter(Boolean);
const inPlace = (item: JobListItem, place: string) => /^remote/i.test(place) ? !!item.job.remote : (item.job.location ?? "").toLowerCase().includes(place.toLowerCase().split(",")[0]!);
const roles = () => store.lanes.flatMap((l) => l.titles);
const places = () => [...store.lanes.flatMap((l) => l.locations), ...(store.lanes.some((l) => l.remote) ? ["Remote"] : [])];
const listed = () => store.jobs.filter((x) => !store.gone.has(x.job.id)).map((x) => ({ ...x, applicationStatus: store.apps.find((a) => a.job.id === x.job.id)?.application.status ?? null }));
const picks = () => listed().filter((x) => x.pick).slice(0, 50);

function search(q: URLSearchParams): JobListItem[] {
  const view = q.get("view");
  if (view === "saved") return listed().filter((x) => x.saved);
  if (view === "discover" || view === "best") return picks().slice(0, Number(q.get("limit") ?? 50));
  const list = (key: string, mine: () => string[]) => (q.get(key) === "mine" ? mine() : (q.get(key) ?? "").split("|").filter(Boolean));
  const [r, p] = [list("roles", roles), list("places", places)];
  const text = (q.get("q") ?? "").toLowerCase().trim();
  const age = Number(q.get("maxAgeHours") ?? 0);
  const out = listed().filter(({ job }, i, all) =>
    (!r.length || r.some((role) => words(role).every((w) => job.title.toLowerCase().includes(w)))) && (!p.length || p.some((place) => inPlace(all[i]!, place)))
    && (!text || `${job.title} ${job.companyName} ${job.descriptionText}`.toLowerCase().includes(text)) && (!age || Date.now() - Date.parse(job.postedAt!) < age * 3_600_000)
    && (!q.get("remote") || job.remote) && (!q.get("onsite") || !job.remote) && (!q.get("location") || inPlace(all[i]!, q.get("location")!)));
  return out.slice(0, Number(q.get("limit") ?? 100));
}

/** Nori "gets it ready" a few seconds after it was asked, so the change can be watched. */
function settle() {
  for (const row of store.apps) {
    const a = row.application;
    if (!["queued", "preparing"].includes(a.status) || !a.id.endsWith("9999") || Date.now() - Date.parse(a.createdAt) < 7000) continue;
    Object.assign(a, { status: "prepared", preparedAt: iso(), updatedAt: iso() });
    row.resume = { id: a.id, pages: 1, createdAt: iso(), content: S.RESUME, changes: [], gaps: [] };
  }
}
function start(jobId: string): S.SampleApplication | null {
  const had = store.apps.find((a) => a.job.id === jobId);
  if (had) return had;
  const item = store.jobs.find((x) => x.job.id === jobId);
  if (!item) return null;
  const row: S.SampleApplication = {
    job: item.job, resume: null,
    application: { id: `00000003-0000-4000-8000-${String(++made).padStart(8, "0")}9999`, jobId, status: "preparing", pendingQuestions: [], receipt: null, error: null, preparedAt: null, approvedAt: null, submittedAt: null, createdAt: iso(), updatedAt: iso(), sendsOnItsOwn: false },
  };
  store.apps.unshift(row);
  return row;
}

/** One in line gets ready, is filled in, and then waits for the person in its tab. */
function sending(): Sending {
  const items = [...store.sending.at].flatMap(([applicationId, at]): SendingItem[] => {
    const a = store.apps.find((x) => x.application.id === applicationId)?.application, s = (Date.now() - at) / 1000;
    if (!a || a.status === "submitted" || a.status === "failed" || store.sending.mode === "off") return [];
    const now = store.sending.mode === "paused" ? ["waiting", "paused"] : s < 7 ? ["preparing"] : s < 15 ? ["filling"] : ["needs_page", null, "Answer: “How did you hear about us?”."];
    return [{ applicationId, state: now[0]!, reason: now[1] ?? null, message: now[2] ?? null, tab: s >= 7, canCancel: true, canClear: false }];
  });
  return { mode: store.sending.mode, asked: store.sending.asked, connected: seen, lastSeenAt: seen ? iso() : null, pausedSystems: [], noriPaused: store.settings.paused, limits: { used: items.length, waiting: 25 }, items };
}

const plainRow = ({ application, job, resume }: S.SampleApplication): ApplicationRow => ({ application, job: { ...job, descriptionText: undefined }, resume: resume && { ...resume, content: undefined } });
const sent = () => store.apps.filter((a) => a.application.submittedAt);
const stats = (key: string, rows: S.SampleApplication[]): OutcomeStats => {
  const states = rows.map((r) => S.outcomesOf(r));
  const has = (k: string) => states.filter((o) => o.outcomes.some((x) => x.kind === k)).length;
  const responses = states.filter((o) => o.outcomes.length).length;
  const settled = states.filter((o) => o.state !== "pending").length;
  return { key, applications: rows.length, settled, pending: rows.length - settled, responses, interviews: has("interview"), rejections: has("rejection"), offers: has("offer"), noResponse: states.filter((o) => o.state === "no_response").length, responseRate: settled < 5 ? null : responses / rows.length, interviewRate: settled < 5 ? null : has("interview") / rows.length, rejectionRate: null, medianDaysToFirstReply: responses < 5 ? null : 6, smallSample: settled < 5 };
};
function flow(): Flow {
  const all = store.apps.map((r) => ({ r, o: S.outcomesOf(r) }));
  const n = (f: (x: (typeof all)[number]) => boolean) => all.filter(f).length;
  const nodes = [
    { id: "started", label: "Started", count: all.length, stage: 0 as const }, { id: "sent", label: "Sent", count: n((x) => !!x.o.state), stage: 1 as const },
    { id: "needs_you", label: "Needs you", count: n((x) => ["prepared", "needs_user", "ready_to_finish"].includes(x.r.application.status)), stage: 1 as const },
    { id: "in_progress", label: "Getting ready", count: n((x) => ["queued", "preparing"].includes(x.r.application.status)), stage: 1 as const }, { id: "failed", label: "Did not work", count: n((x) => x.r.application.status === "failed"), stage: 1 as const },
    { id: "interview", label: "Interview", count: n((x) => x.o.outcomes.some((o) => o.kind === "interview")), stage: 2 as const }, { id: "replied", label: "Replied", count: n((x) => x.o.state === "reply"), stage: 2 as const },
    { id: "rejected", label: "Not this time", count: n((x) => x.o.state === "rejection"), stage: 2 as const }, { id: "waiting", label: "Waiting", count: n((x) => x.o.state === "pending"), stage: 2 as const }, { id: "silent", label: "No reply", count: n((x) => x.o.state === "no_response"), stage: 2 as const },
  ].filter((x) => x.count);
  return { since: null, total: all.length, nodes, links: nodes.slice(1).map((x) => ({ source: x.stage === 1 ? "started" : "sent", target: x.id, value: x.count })) };
}

export async function handleDevPreview<T>(path: string, method = "GET", body?: unknown): Promise<Result<T>> {
  await new Promise((r) => setTimeout(r, kind === "slow" ? 3000 : 120));
  const [clean = path, query] = path.split("?");
  const q = new URLSearchParams(query);
  const ok = (data: unknown): Result<T> => ({ ok: true, status: 200, data: structuredClone(data) as T });
  const no = (status: number, error: string, detail?: string): Result<T> => ({ ok: false, status, error, ...(detail ? { detail } : {}) });
  const b = (body ?? {}) as Record<string, unknown>;
  const [, area, second, third, fourth] = clean.split("/").map(decodeURIComponent);
  settle();

  if (area === "sending") {
    if (second === "start") for (const id of b.applicationIds as string[]) store.sending.at.set(id, Date.now());
    else if (method === "PUT" && b.mode) Object.assign(store.sending, { mode: b.mode, asked: true });
    return ok(sending());
  }
  if (area === "auth") {
    if (second === "session") return /^\/(signup|signin|forgot-password|reset-password|verify-email)(\/|$)/.test(location.pathname) ? no(401, "Sign in required") : ok({ user: store.user });
    if (second === "providers") return ok({ google: true });
    if (second === "sessions" && third) { const revoked = store.sessions.length - 1; store.sessions = store.sessions.filter((s) => s.current); return ok({ revoked }); }
    if (second === "sessions") return ok(store.sessions);
    if (second === "change-password") return b.current === "wrong-password" ? no(403, "That is not your current password.") : ok({ ok: true });
    if (second === "login" || second === "signup") return ok({ user: store.user });
    return ok({ ok: true });
  }
  if (area === "onboarding") {
    // On a step's own page the sample person is at that step; `?demo=new` has no resume yet.
    const at = /^\/onboarding\/(resume|contact|preferences)/.exec(location.pathname)?.[1] ?? "done";
    const step = method === "PUT" ? ({ resume: "contact", contact: "preferences" }[b.step as string] ?? "done") : at;
    return ok({ step, profile: bare ? { ...store.profile, rawResumeText: null } : store.profile, skipped: [] });
  }
  if (kind === "error" && area !== "me") return no(500, "Something went wrong on our side. Try again in a minute.");
  if (area === "me") return ok({ user: store.user, profile: store.profile });
  if (area === "agent") return ok({ dailyCap: store.settings.dailyLimit, usedToday: store.apps.filter((a) => a.application.approvedAt && new Date(a.application.approvedAt).toDateString() === new Date().toDateString()).length, liveSubmit: false });

  if (area === "profile") {
    if (second === "answers" && third) {
      const row = store.answers.find((a) => a.id === third);
      if (!row) return no(404, "That answer is gone.");
      if (method === "DELETE") { store.answers = store.answers.filter((a) => a !== row); return ok({ ok: true }); }
      Object.assign(row, { answer: b.answer, source: "user" });
      return ok(row);
    }
    if (second === "answers") return ok(store.answers);
    if (second === "originals") return ok(bare ? [] : [{ id: "orig-1", version: 1, filename: "alex-rivera-resume.pdf", byteSize: 84_000, createdAt: S.USER.createdAt }]);
    if (second) return ok({ note: null, profilePatch: {}, nodes: [] });
    if (method === "PUT") store.profile = { ...store.profile, ...(b as Partial<Profile>), preferences: { ...store.profile.preferences, ...((b.preferences as object) ?? {}) } };
    return ok(store.profile);
  }
  if (area === "lanes") {
    if (method === "PUT") store.lanes = (body as typeof store.lanes).map((l, i) => ({ ...l, id: l.id ?? `lane-${i}` }));
    return ok(store.lanes);
  }
  if (area === "queue") return ok({ calibration: { used: sent().length, target: 5, unlocked: sent().length >= 5 }, dailyCap: { used: 2, limit: store.settings.dailyLimit }, autopilot: { enabled: false, paused: store.settings.paused }, ready: store.apps.filter((a) => a.application.status === "ready_to_finish" && !a.application.receipt?.chromeClickedAt).map((a) => ({ id: a.application.id, title: a.job.title, companyName: a.job.companyName })), laneA: [], laneB: [] });
  if (area === "shortlist") {
    if (third === "dismiss") { store.gone.add(second!); return ok({ ok: true, reason: b.reason ?? null, addedToSkipList: b.reason === "company" }); }
    return ok([]);
  }

  if (area === "jobs") {
    if (!second) return ok(search(q));
    if (second === "preferences") return ok({ from: "chosen", roles: roles(), places: places() });
    if (second === "picks-status") return ok({ total: picks().length, strong: 3, related: 2, checked: 212, lookedAt: new Date(Date.now() - 3_600_000).toISOString(), rolesFrom: "chosen", roles: roles() });
    if (second === "summary") return ok({ open: store.jobs.length, newToday: 1, fitsLanes: picks().length, hasLanes: true });
    if (second === "locations") return ok({ locations: [{ name: "Chicago, IL", count: 120 }, { name: "Remote (US)", count: 84 }, { name: "New York, NY", count: 40 }] });
    if (second === "salary-benchmarks") return ok({ currency: "USD", totalJobs: 40, sampleSize: 22, disclosingPct: 55, p25: 96_000, median: 110_000, p75: 126_000, p90: 140_000 });
    if (second === "closed") return ok({ since: iso(), count: 0, roles: [] });
    if (second === "url") {
      if (!/^https?:\/\/jobs\.example\.com\//.test(String(b.url))) return no(422, "Nori cannot read that page. Paste the link of the job on the employer's own site.");
      return ok({ job: store.jobs[0]!.job });
    }
    const item = listed().find((x) => x.job.id === second);
    const job = item?.job ?? store.apps.find((a) => a.job.id === second)?.job;
    if (!job) return no(404, "This job is no longer listed.");
    if (third === "save") { const row = store.jobs.find((x) => x.job.id === second); if (row) row.saved = method !== "DELETE"; return ok({ saved: method !== "DELETE" }); }
    if (third === "preview") return job.atsType === "workday" ? ok({ available: false, ats: "Workday", reason: "Their form can only be read once you are signed in on their site." }) : ok(S.FORM);
    if (third === "description") return ok({ state: "unavailable" });
    return ok({ job: { ...job, saved: item?.saved ?? false, requirements: null, company: { name: job.companyName, website: "https://example.com", logoUrl: null, size: null, about: null } }, match: item?.match ?? null });
  }

  if (area === "applications") {
    if (!second && method === "POST") {
      const row = start(String(b.jobId));
      if (row && b.send) store.sending.at.set(row.application.id, Date.now());
      return row ? ok(row.application) : no(404, "This job is no longer listed.");
    }
    if (!second) return ok(q.get("view") === "activity" ? store.apps.map((a) => ({ id: a.application.id, status: a.application.status, sendsOnItsOwn: false, receipt: a.application.receipt })) : store.apps.map(plainRow));
    if (second === "flow") return ok(flow());
    if (second === "activity") {
      const count = Number(q.get("days") ?? 56);
      const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const per = new Map<string, number>();
      for (const r of sent()) per.set(key(new Date(r.application.submittedAt!)), (per.get(key(new Date(r.application.submittedAt!))) ?? 0) + 1);
      const days = Array.from({ length: count }, (_, i) => { const date = key(new Date(Date.now() - (count - 1 - i) * 86_400_000)); return { date, sent: per.get(date) ?? 0 }; });
      return ok({ days, total: days.reduce((s, d) => s + d.sent, 0), timezone: "America/Chicago", week: key(mondayOf(new Date())) });
    }
    const row = store.apps.find((a) => a.application.id === second);
    if (!row) return no(404, "Application not found");
    const a = row.application;
    const set = (patch: Partial<typeof a>) => { Object.assign(a, patch, { updatedAt: iso() }); return ok({ ok: true, status: a.status }); };
    const receipt = { ...(a.receipt ?? {}) } as NonNullable<typeof a.receipt>;
    switch (third) {
      case undefined: return ok({ application: { ...a, ...(["prepared", "ready_to_finish"].includes(a.status) ? { review: S.REVIEW } : {}) }, job: row.job, resume: row.resume, events: S.events(row), ...(row.code ? { emailedCode: row.code } : {}) });
      case "answer": return set({ status: "prepared", pendingQuestions: [], receipt: null });
      case "approve": return set({ status: "ready_to_finish", approvedAt: iso(), receipt: { needsUser: { kind: "own_chrome", reason: "This one is sent from your own Chrome." }, sections: [{ fields: S.REVIEW.filter((r) => r.value && r.locked !== "file").map((r) => ({ label: r.text, value: r.value })) }] } });
      case "retry": set({ status: "preparing", error: null }); return ok(a);
      case "cancel": return set({ status: "failed", error: "Cancelled by you" });
      case "marked-sent": return set({ status: "submitted", submittedAt: iso(), receipt: { ...receipt, markedByUser: true } });
      case "not-sent": delete receipt.chromeClickedAt; delete receipt.submitClicked; return set({ status: "ready_to_finish", receipt: { ...receipt, needsUser: { kind: "own_chrome", reason: "This one is sent from your own Chrome." } } });
      case "code": return set({ status: "applying" });
      case "resume": return ok({ ok: true, tailored: true });
      case "outcomes": {
        if (method === "POST") { row.silent = false; row.outcome = [...(row.outcome ?? []), { kind: b.kind as "reply", days: 0 }]; return ok(S.outcomesOf(row)); }
        if (method === "DELETE") { row.outcome = row.outcome?.filter((_, i) => `${a.id}-o${i}` !== fourth); if (!row.outcome?.length) row.outcome = undefined; return ok({ ok: true, ...S.outcomesOf(row) }); }
        return ok(S.outcomesOf(row));
      }
    }
  }

  if (area === "outcomes") {
    if (second === "summary") {
      const by = (f: (r: S.SampleApplication) => string) => [...new Set(sent().map(f))].map((k) => stats(k, sent().filter((r) => f(r) === k)));
      return ok({ overall: stats("overall", sent()), bySystem: by((r) => r.job.atsType ?? "other"), byRoleFamily: by((r) => (/product/i.test(r.job.title) ? "product design" : "ux design")), byFitBand: [], byResume: [], minSample: 5, noResponseDays: 30, learning: null });
    }
    if (second === "followups") return ok({ followUps: S.followUps(store.apps), redFlags: [] });
    if (second === "stories") return ok({ stories: kind === "new" ? [] : S.STORIES });
    if (second === "calibration") return ok({ totalScored: 0, minSample: 5, bands: [], liftPoints: null, verdict: "insufficient", summary: "" });
    if (second === "patterns") return ok({ totalSent: sent().length, byAts: [], rejectionPatterns: [], ghostExposure: { totalSent: sent().length, repostedGhost: 1, silentlyClosed: 2, wastedTotal: 3, wastedPct: null }, salaryGap: { targetAnnualUsd: 115_000, totalJobs: 18, disclosed: 11, undisclosed: 7, disclosedPct: 61, belowTarget: 6, inRange: 3, aboveTarget: 2, medianMidpoint: 109_000, gapPct: -5 } });
  }

  if (area === "inbox") {
    if (second === "address") return ok({ address: S.NORI_ADDRESS, configured: true, settings: store.inboxSettings, replyDomains: ["copperline.example.com", "birchandwren.example.com"] });
    if (second === "settings") { store.inboxSettings = { ...store.inboxSettings, ...(b as Partial<InboxSettings>) }; return ok({ settings: store.inboxSettings }); }
    if (second) { const m = mail.find((x) => x.id === second); return m ? ok(m) : no(404, "That message is gone."); }
    return ok(mail);
  }

  if (area === "graph") {
    const g = store.graph;
    if (!second) return ok(g);
    if (second === "review") {
      if (method === "GET") return ok({ points: store.review });
      const done = (b.decisions as { id: string; action: string }[]) ?? [];
      store.review = store.review.filter((p) => !done.some((d) => d.id === p.id));
      return ok({ verified: done.filter((d) => d.action !== "reject").length });
    }
    if (second === "sources") return ok({ sources: [] });
    if (second === "facts") {
      const text = String(b.text);
      g.nodes.push({ id: `fact-${++made}`, type: "project", label: text.slice(0, 60), props: { title: text.slice(0, 60), statement: text, skills: [] }, startDate: null, endDate: null, source: "a fact you added", origin: { kind: "user", ref: null, label: null } });
      return ok({ nodesCreated: 1, note: null });
    }
    const node = g.nodes.find((n) => n.id === third);
    if (!node) return no(404, "That one is gone.");
    if (fourth === "history") return ok({ revisions: [{ revision: 1, actor: "you", recordedAt: S.USER.createdAt, text: node.props.statement ?? node.label, decision: "added" }] });
    if (method === "DELETE") { g.nodes = g.nodes.filter((n) => n !== node); g.edges = g.edges.filter((e) => e.src !== node.id && e.dst !== node.id); return ok({ ok: true }); }
    const patch = b as NodePatch;
    const next: GraphNode = { ...node, label: patch.title ?? node.label, props: { ...node.props, ...(patch.title ? { title: patch.title } : {}), ...(patch.org !== undefined ? { org: patch.org ?? undefined } : {}), ...(patch.statement ? { statement: patch.statement } : {}), ...(patch.skills ? { skills: patch.skills } : {}) }, startDate: patch.startDate === undefined ? node.startDate : patch.startDate, endDate: patch.endDate === undefined ? node.endDate : patch.endDate };
    g.nodes = g.nodes.map((n) => (n === node ? next : n));
    return ok({ node: next });
  }

  if (area === "nori") {
    if (second === "settings") { if (method === "PUT") store.settings = { ...store.settings, ...(b as Partial<NoriSettings>) }; return ok({ settings: store.settings }); }
    if (second === "schedule") { if (method === "PUT") { if (b.enabled && !store.user.emailVerifiedAt) return no(403, "Confirm your email first"); Object.assign(store.schedule, b); } return ok({ schedule: { ...store.schedule, nextRunOn: store.schedule.enabled ? S.SCHEDULE.nextRunOn : null, paused: store.settings.paused } }); }
    if (second === "needs-you") return ok({ items: [] });
    if (second === "decisions") return ok({ aggressiveness: store.settings.aggressiveness, weekUsed: 4, weekLeft: 96, decisions: picks().slice(4, 6).map((x) => ({ jobId: x.job.id, title: x.job.title, company: x.job.companyName, group: "worth_a_shot", action: "ask", reasons: x.pick?.reasons ?? [], fit: 0.7 })) });
    if (second === "batches") {
      if (fourth === "stop") { if (store.batch) Object.assign(store.batch, { status: "stopped", finishedAt: iso(), waitingFor: null }); return ok({ ok: true }); }
      if (method === "POST") {
        const asked = picks().filter((x) => !x.applicationStatus && (b.jobIds as string[]).includes(x.job.id));
        const chosen = asked.filter((x) => ["greenhouse", "lever", "ashby", "workable", "rippling"].includes(x.job.atsType ?? ""));
        if (!chosen.length) return no(409, "Nori could not get any of these ready together");
        chosen.forEach((x) => start(x.job.id));
        store.batch = { id: "batch-1", status: "running", createdAt: iso(), finishedAt: null, lastStartedAt: iso(), counts: { total: chosen.length, sent: 0, working: 0, preparing: chosen.length, ready: 0, needsYou: 0, cancelled: 0, failed: 0 }, waitingFor: "preparing", nextAt: null };
        return ok({ batch: store.batch, added: chosen.length, skipped: asked.filter((x) => !chosen.includes(x)).map((x) => ({ jobId: x.job.id, reason: "not_supported" })) });
      }
      return ok({ batches: store.batch ? [store.batch] : [] });
    }
    if (second === "chat" && third === "undo") return ok({ ok: true, summary: "Undone." });
    if (second === "chat" && method === "POST") {
      const message = { id: `m${++made}`, role: "user" as const, text: String(b.message), actions: [], createdAt: iso() };
      const reply = { id: `m${++made}`, role: "nori" as const, text: "Noted. You can change this any time.", actions: [], createdAt: iso() };
      store.chat.push(message, reply);
      return ok({ message, reply });
    }
    if (second === "chat") return ok({ messages: store.chat });
  }

  if (area === "channels") {
    if (third === "link") return ok({ code: "SAMPLE", expiresAt: new Date(Date.now() + 900_000).toISOString(), botUsername: store.telegram.botUsername, link: "https://t.me/nori_sample_bot?start=SAMPLE" });
    if (method === "PUT") store.telegram.settings = { ...store.telegram.settings, ...(b as Partial<TelegramSettings>) };
    if (method === "DELETE") { store.telegram.linked = false; return ok({ ok: true, linked: false }); }
    return ok(store.telegram);
  }
  if (area === "companies") return ok({ status: "added", company: { id: "c1", name: String(b.query), system: "greenhouse", systemName: "Greenhouse", reading: true } });
  return no(404, `No sample answer for ${method} ${clean}`);
}
