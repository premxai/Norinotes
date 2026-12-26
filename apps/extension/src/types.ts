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
/** A required question of the form that is still open. */
export type Asked = { id: string; text: string; type: "text" | "textarea" | "select" | "multiselect" | "boolean"; options: string[]; required: boolean };
export type Handoff = {
  id: string;
  /** Automatic sending: the server's word that this tab, and no other, sends the application. Gone once it ended or the person took over. */
  lease?: string;
  /** What this tab said last. `stopped` holds over a reload: only "Send it now" there ends it. */
  said?: "filling" | "needs_captcha" | "needs_page" | "stopped" | "resumed";
  /** Rounds in a row in which the page did not answer. */
  silent?: number;
  /** Nori opened this tab by itself. */
  nori?: true;
  /** Taken from the page the person pressed the icon on. The job's own address, for when they say it was sent. */
  here?: string;
  /** The form is in a frame of the company's own page, and a script of ours runs there. */
  framed?: true;
  dashboard: number;
  origin: string;
  applyUrl: string;
  title: string;
  expires: number;
  /** Submit was pressed in this tab, by the person or by Nori. `seen`: receipt-like messages already on the page then, never proof. */
  clicked?: { seen: string[]; code?: boolean };
};
/** What the employer page's script asks the worker. */
export type Ask =
  | { hello: true }
  | { frame: true }
  | { need: true }
  | { form: true }
  /** Questions Nori had not seen before this page. */
  | { answers: Asked[]; noAi: boolean }
  /** `code`: the page was asking for an emailed code. */
  | { clicked: { seen: string[]; code: boolean } }
  | { confirmed: { text: string; url: string } }
  | { change: Change }
  // Automatic sending (send.ts).
  | { auto: "filling" | "needs_captcha" | "needs_page" | "stopped" | "resumed"; message?: string }
  | { press: { seen: string[] } }
  | { code: true }
  | { result: "refused" | "unsure"; message: string }
  | { sleep: number };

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
