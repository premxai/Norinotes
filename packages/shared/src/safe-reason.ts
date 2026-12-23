/**
 * Why something failed, safe for a log: error class, HTTP status and system code only, such as "RateLimitedError 429".
 * Never the message: it can hold URLs, SQL values or résumé text. Causes are followed because database and fetch errors
 * keep the useful code there.
 */
export function safeReason(err: unknown): string {
  const parts: string[] = [];
  for (let e: unknown = err, depth = 0; e instanceof Error && depth < 3; e = e.cause, depth++) {
    const { status, code } = e as { status?: unknown; code?: unknown };
    const name = e.name === "Error" ? e.constructor.name : e.name;
    parts.push([
      /^[A-Za-z]{1,40}$/.test(name) ? name : "Error",
      typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599 ? status : "",
      typeof code === "string" && /^[A-Z0-9_]{2,40}$/.test(code) ? code : "",
    ].filter(Boolean).join(" "));
  }
  return parts.join(" < ") || "unknown";
}
