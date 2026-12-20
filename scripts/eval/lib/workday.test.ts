import { EventEmitter } from "node:events";
import type { Page } from "playwright";
import { expect, it } from "vitest";
import { measureTransfer, readiness } from "./workday.js";

it("counts completed request and response bytes, not missing samples", async () => {
  const page = new EventEmitter();
  const finish = measureTransfer(page as unknown as Page);
  page.emit("requestfinished", { sizes: async () => ({
    requestHeadersSize: 100, requestBodySize: 900, responseHeadersSize: 1000, responseBodySize: 998000,
  }) });
  const proxyMB = await finish();
  expect(proxyMB).toBe(1);
  expect(await measureTransfer(page as unknown as Page)()).toBeNull();
  expect(readiness([
    { botCheck: true, wizardReached: false, proxyMB },
    { botCheck: false, wizardReached: false, proxyMB: null },
    { botCheck: false, wizardReached: true, proxyMB: 3 },
  ])).toEqual({ botCheckRate: 1 / 3, wizardReachRate: 1 / 3, proxyMBPerRun: 2, measuredRuns: 2 });
});
