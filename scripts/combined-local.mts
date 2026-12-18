// Disposable loopback sandbox. No worker: the test queue records requests but never runs them.
import { serve } from "@hono/node-server";
import { applications, eq, jobSpecs } from "@norinote/db";
import { heuristicSpec, SPEC_VERSION } from "@norinote/match";
import { closeSharedBrowser, tailorResume } from "@norinote/tailor";
import { fakeBotApi } from "@norinote/telegram/testing";
import { makeApi, seedJob } from "../apps/api/src/testkit.js";

const offline = async (): Promise<never> => { throw new Error("Network disabled in local QA"); };
const api = await makeApi({
  config: { telegramBotToken: "123:local", telegramBotUsername: "LocalTestBot" },
  telegram: { fetch: fakeBotApi().fetch, perChatIntervalMs: 0 },
  previewFetch: offline, addJob: offline, discoverCompany: offline,
});
globalThis.fetch = offline;
await api.signup("alex@example.test", "Local-only-2026!", "Alex Rivera");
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
  hostname: "127.0.0.1", port: 4000,
  fetch: async (request) => {
    const path = new URL(request.url).pathname;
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
}, () => console.log("Disposable local API on 127.0.0.1:4000 (no workers)"));
async function stop() {
  server.close();
  await closeSharedBrowser();
  await api.close();
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
