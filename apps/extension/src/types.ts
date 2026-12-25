export type Change = {
  label: string;
  kind: "text" | "textarea" | "select" | "checkbox" | "radio";
  value: string;
};
export type Bundle = {
  applyUrl: string;
  title: string;
  answers: Record<string, string>;
  /** Questions the person was shown as left blank. */
  blank?: string[];
  slots: Record<string, string>;
  hints: { label: string; slot: string; strategy?: string }[];
  resume: { url: string; filename: string } | null;
  pdf?: string;
};
export type Handoff = {
  id: string;
  dashboard: number;
  origin: string;
  applyUrl: string;
  title: string;
  expires: number;
  /** The person pressed Submit in this tab. `seen`: receipt-like messages already on the page then, never proof. */
  clicked?: { seen: string[] };
};
/** What the employer page's script asks the worker. */
export type Ask =
  | { hello: true }
  | { frame: true }
  | { need: true }
  | { form: true }
  | { clicked: { seen: string[] } }
  | { confirmed: { text: string; url: string } }
  | { change: Change };

/** Sites the extension may fill without its popup: the ones in the manifest's host_permissions. */
export const AUTO = /^https:\/\/(jobs(\.eu)?\.lever\.co|jobs\.ashbyhq\.com|(job-)?boards(\.eu)?\.greenhouse\.io)$/;

/** The posting an address is about, or null. Greenhouse shows one at several: two hosts, and a frame on a company's site. */
function posting(url: string): string | null {
  if (!URL.canParse(url)) return null;
  const u = new URL(url);
  const parts = u.pathname.split("/").filter(Boolean);
  if (/^(job-)?boards(\.eu)?\.greenhouse\.io$/.test(u.hostname)) {
    const [company, job] = parts[0] === "embed" ? [u.searchParams.get("for"), u.searchParams.get("token")]
      : parts[1] === "jobs" ? [parts[0], parts[2]] : [];
    return company && job ? `greenhouse/${company}/${job}`.toLowerCase() : null;
  }
  return parts.length > 1 ? `${u.origin}/${parts[0]}/${parts[1]}`.toLowerCase() : null;
}

/** The same posting: another job on the same site is another application. */
export const samePosting = (a: string, b: string): boolean => posting(a) !== null && posting(a) === posting(b);

export async function handoff(tab: number): Promise<Handoff | undefined> {
  const session: Handoff | undefined = (await chrome.storage.session.get(String(tab)))[tab];
  return session && session.expires > Date.now() ? session : undefined;
}

export async function editsOf(tab: number): Promise<Change[]> {
  return Object.entries(await chrome.storage.session.get(null))
    .filter(([key]) => key.startsWith(tab + ":")).slice(0, 50).map(([, value]) => value);
}
