/**
 * Validates an external URL before placing it in `<a href>`.
 * Allows only `http:` and `https:` schemes to block `javascript:`, `data:`, and `vbscript:` injection
 * from scraped job postings or inbound employer emails.
 */
export function safeHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}
