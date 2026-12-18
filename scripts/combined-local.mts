// Disposable loopback sandbox. No worker: the test queue records requests but never runs them.
import { serve } from "@hono/node-server";
import { readFileSync } from "node:fs";
import { applications, eq, jobSpecs } from "@norinote/db";
import { heuristicSpec, SPEC_VERSION } from "@norinote/match";
import { closeSharedBrowser, tailorResume } from "@norinote/tailor";
import { fakeBotApi } from "@norinote/telegram/testing";
import { makeApi, seedJob } from "../apps/api/src/testkit.js";

const offline = async (): Promise<never> => { throw new Error("Network disabled in local QA"); };
const api = await makeApi({
  config: { syntheticConsentPreview: true, telegramBotToken: "123:local", telegramBotUsername: "LocalTestBot" },
  telegram: { fetch: fakeBotApi().fetch, perChatIntervalMs: 0 },
  previewFetch: offline, addJob: offline, discoverCompany: offline,
});
globalThis.fetch = offline;
const demo = process.env.SYNTHETIC_PREVIEW === "1";
const sample = readFileSync(new URL("../apps/landing/tests/fixtures/combined-resume.txt", import.meta.url), "utf8");
if (!demo) await api.signup("alex@example.test", "Local-only-2026!", "Alex Rivera");
for (const company of ["Fern Studio", "Orbit Design", "Skip Labs", "City Design"]) {
  const remote = company !== "City Design";
  const { job } = await seedJob(api.db, {
    company, title: "Software Engineer", remote, location: remote ? "Remote - US" : "New York, NY",
    description: "Requirements: TypeScript, React, PostgreSQL, AWS and JavaScript. " +
      "Build TypeScript and React dashboards and migrate PostgreSQL workloads to AWS. ".repeat(10),
  });
  await api.db.insert(jobSpecs).values({ jobId: job.id, model: "test", version: SPEC_VERSION, spec: { ...heuristicSpec(job), seniority: "mid" } });
}
await seedJob(api.db, { company: "Kitchen", title: "Sous Chef" });

const server = serve({
  hostname: "127.0.0.1", port: demo ? 4102 : 4000,
  fetch: async (request) => {
    const path = new URL(request.url).pathname;
    if (demo) {
      if (path === "/api/demo/start" && request.method === "GET") {
        const existing = request.headers.get("cookie");
        if (existing) {
          const session = await api.call("GET", "/api/auth/session", { cookie: existing });
          if (session.status === 200 && session.json.user) {
            return new Response(null, { status: 303, headers: { Location: "/onboarding", "Cache-Control": "private, no-store" } });
          }
        }
        const { cookie } = await api.signup(`alex-${crypto.randomUUID()}@example.test`, crypto.randomUUID(), "Alex Rivera");
        return new Response(null, { status: 303, headers: {
          "Set-Cookie": `${cookie}; Path=/; HttpOnly; Secure; SameSite=Lax`,
          Location: "/onboarding/resume", "Cache-Control": "private, no-store",
        } });
      }
      if ((path.startsWith("/api/auth/") && path !== "/api/auth/session" && path !== "/api/auth/providers") ||
          path.startsWith("/api/profile/resume-file") || path.includes("webhook") ||
          request.headers.get("content-type")?.includes("multipart")) return new Response(null, { status: 403 });
      if (request.method !== "GET" && request.method !== "HEAD") {
        if (request.headers.get("sec-fetch-site") !== "same-origin") return new Response(null, { status: 403 });
        const headers = new Headers(request.headers);
        headers.set("origin", api.config.webUrl);
        if (path === "/api/profile/resume") {
          headers.delete("content-length");
          headers.set("content-type", "application/json");
          request = new Request(request.url, { method: "POST", headers, body: JSON.stringify({ text: sample }) });
        } else request = new Request(request, { headers });
      }
    }
    if (request.method !== "GET" && path.startsWith("/api/graph/sources")) return new Response(null, { status: 403 });
    const response = await api.app.fetch(request);
    if (request.method === "POST" && path === "/api/applications" && response.status === 201) {
      const { id } = await response.clone().json() as { id: string };
      const [app] = await api.db.select().from(applications).where(eq(applications.id, id));
      if (app) {
        await tailorResume(api.db, {
          userId: app.userId, jobId: app.jobId, applicationId: id, artifactsDir: api.artifactsDir,
          maxModelCalls: 0, embeddings: false, fileStore: null,
        });
        // Simulate only the employer's question, never visit a posting or submit.
        await api.db.update(applications).set({
          status: "needs_user",
          pendingQuestions: [{ id: "why", text: "Why this role?", type: "text", options: [], required: true }],
        }).where(eq(applications.id, id));
      }
    }
    return response;
  },
}, () => console.log("Disposable API ready (no workers)"));
async function stop() {
  server.close();
  await closeSharedBrowser();
  await api.close();
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
