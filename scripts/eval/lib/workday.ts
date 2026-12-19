import type { Page, Request } from "playwright";

// Completed HTTP requests only. This estimates traffic, not the provider's invoice.
export function measureTransfer(page: Page) {
  const sizes: Promise<number | null>[] = [];
  const record = (request: Request) => {
    sizes.push(request.sizes().then((s) =>
      s.requestHeadersSize + s.requestBodySize + s.responseHeadersSize + s.responseBodySize,
    ).catch(() => null));
  };
  page.on("requestfinished", record);
  return async () => {
    page.off("requestfinished", record);
    const bytes = await Promise.all(sizes);
    if (!bytes.length || bytes.includes(null)) return null;
    return bytes.reduce<number>((sum, n) => sum + (n ?? 0), 0) / 1_000_000;
  };
}

export function readiness(rows: { wizardReached: boolean; botCheck: boolean; proxyMB: number | null }[]) {
  const measured = rows.flatMap(({ proxyMB }) => proxyMB === null ? [] : [proxyMB]);
  return {
    botCheckRate: rows.filter((r) => r.botCheck).length / rows.length,
    wizardReachRate: rows.filter((r) => r.wizardReached).length / rows.length,
    proxyMBPerRun: measured.length ? measured.reduce((sum, mb) => sum + mb, 0) / measured.length : null,
    measuredRuns: measured.length,
  };
}
