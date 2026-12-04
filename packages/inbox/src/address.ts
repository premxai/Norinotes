import { randomBytes } from "node:crypto";
import { eq, inboxAddresses, profiles, sql, users, type Db } from "@norinote/db";

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

function randomToken(length: number): string {
  let out = "";
  for (const b of randomBytes(length)) out += ALPHABET[b % ALPHABET.length];
  return out;
}

/** A random local part like `nori-k3x9q2mhd4`: 10 characters from an alphabet without look-alikes, about 49 bits. */
function randomLocalPart(name?: string | null): string {
  const slug = (name ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 20)
    .replace(/\.+$/, "");
  if (slug.length >= 2) return `${slug}.${randomToken(6)}`;
  return `nori-${randomToken(10)}`;
}

const isUniqueViolation = (err: unknown): boolean => {
  const e = err as { code?: string; cause?: { code?: string }; message?: string } | null;
  return e?.code === "23505" || e?.cause?.code === "23505" || /unique|duplicate key/i.test(String(e?.message ?? ""));
};

const existingFor = async (db: Db, userId: string): Promise<string | null> => {
  const [row] = await db.select({ address: inboxAddresses.address }).from(inboxAddresses)
    .where(eq(inboxAddresses.userId, userId)).orderBy(inboxAddresses.createdAt).limit(1);
  return row?.address ?? null;
};

/**
 * The user's inbound address on `domain`: created on first call, the same afterwards ("stable"). When `opts.name` is
 * given, the local part is human-readable for recruiters (e.g. `alex.chen.k3x9q2@in.norinote.xyz`, 30 bits of entropy);
 * otherwise `nori-<10 chars>`. Uniqueness is enforced by the database and retried on a clash.
 */
export async function assignInboxAddress(db: Db, userId: string, domain: string, opts: { name?: string | null } = {}): Promise<string> {
  const host = domain.trim().toLowerCase().replace(/^@/, "");
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) throw new Error(`Invalid inbound email domain: ${domain}`);
  const existing = await existingFor(db, userId);
  if (existing) return existing;
  for (let attempt = 0; attempt < 5; attempt++) {
    const address = `${randomLocalPart(opts.name)}@${host}`;
    try {
      // One transaction per user at a time, so two calls at once cannot give the same user two addresses.
      return await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`inbox-address:${userId}`}))`);
        const again = await existingFor(tx as unknown as Db, userId);
        if (again) return again;
        await tx.insert(inboxAddresses).values({ userId, address });
        return address;
      });
    } catch (err) {
      // A clash on the random address: try another.
      if (!isUniqueViolation(err)) throw err;
    }
  }
  throw new Error("Could not allocate a unique inbox address");
}

/** The user's address if one was assigned, without creating one. */
export async function getInboxAddress(db: Db, userId: string): Promise<string | null> {
  return existingFor(db, userId);
}

// ---- settings: forwarding, application email mode, and retention, kept in profiles.preferences.inbox -----------------

/** Default days a message is kept before the retention job deletes it. */
export const DEFAULT_RETENTION_DAYS = 90;

export type InboxSettings = {
  /** Put the user's private Norinote inbox address on applications (default true: zero Gmail access required). */
  useInboxEmail: boolean;
  /** Forward employer replies (never spam or verification codes) to this address. Defaults to the user's personal email. */
  forwardTo: string | null;
  forwardEnabled: boolean;
  /** Days a message is kept, 1 to 365. Null: the deployment default (`INBOX_RETENTION_DAYS`, 90). */
  retentionDays: number | null;
};

const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i;
const recOf = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function validPersonalEmail(raw: unknown, inboundDomain?: string): string | null {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  if (!EMAIL.test(email)) return null;
  if (inboundDomain && email.endsWith(`@${inboundDomain.trim().toLowerCase().replace(/^@/, "")}`)) return null;
  return email;
}

/**
 * The user's inbox settings. By default (`useInboxEmail: true`), applications carry the user's private Norinote inbox
 * address so verification codes and recruiter replies arrive with zero Gmail access, and employer replies are forwarded
 * automatically to `defaults.defaultForwardTo` (their personal email) unless they turned forwarding off.
 */
export function readInboxSettings(preferences: unknown, defaults: { defaultForwardTo?: string | null; inboundDomain?: string } = {}): InboxSettings {
  const o = recOf(recOf(preferences).inbox);
  const useInboxEmail = o.useInboxEmail !== false;
  const hasExplicitForwardTo = Object.prototype.hasOwnProperty.call(o, "forwardTo");
  const explicitForwardTo = validPersonalEmail(o.forwardTo, defaults.inboundDomain);
  const fallbackForwardTo = hasExplicitForwardTo ? null : validPersonalEmail(defaults.defaultForwardTo, defaults.inboundDomain);
  const forwardTo = explicitForwardTo ?? fallbackForwardTo;
  const forwardEnabled = typeof o.forwardEnabled === "boolean"
    ? o.forwardEnabled && forwardTo !== null
    : useInboxEmail && forwardTo !== null;
  const days = typeof o.retentionDays === "number" && Number.isInteger(o.retentionDays) && o.retentionDays >= 1 && o.retentionDays <= 365 ? o.retentionDays : null;
  return { useInboxEmail, forwardTo, forwardEnabled, retentionDays: days };
}

export async function getInboxSettings(db: Db, userId: string, opts: { inboundDomain?: string } = {}): Promise<InboxSettings> {
  const [profile] = await db.select({ preferences: profiles.preferences, contact: profiles.contact }).from(profiles).where(eq(profiles.userId, userId)).limit(1);
  const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  const contact = recOf(profile?.contact);
  // Prefer the user's actual account login email (verified) over contact.email, which may have been scraped from an old resume.
  const defaultForwardTo = validPersonalEmail(user?.email, opts.inboundDomain) ?? validPersonalEmail(contact.email, opts.inboundDomain);
  return readInboxSettings(profile?.preferences, { defaultForwardTo, inboundDomain: opts.inboundDomain });
}

/**
 * Updates the inbox settings (only the fields given). A forwarding address must look like an email and must not be one of
 * our own inbound addresses (a loop). Switching `useInboxEmail` off also pauses automatic forwarding unless explicitly
 * enabled in the same request, preventing a forwarding loop with a personal Gmail filter.
 */
export async function updateInboxSettings(db: Db, userId: string, patch: Partial<InboxSettings>, opts: { inboundDomain?: string } = {}): Promise<InboxSettings> {
  const current = await getInboxSettings(db, userId, opts);
  const next: InboxSettings = { ...current };
  if (patch.useInboxEmail !== undefined) {
    next.useInboxEmail = patch.useInboxEmail;
    if (!patch.useInboxEmail && patch.forwardEnabled === undefined) next.forwardEnabled = false;
  }
  if (patch.forwardTo !== undefined) {
    const to = patch.forwardTo?.trim().toLowerCase() || null;
    if (to && !EMAIL.test(to)) throw new Error("Forwarding address is not a valid email address");
    if (to && opts.inboundDomain && to.endsWith(`@${opts.inboundDomain.toLowerCase()}`)) throw new Error("Forwarding address cannot be a Norinote inbox address");
    next.forwardTo = to;
  }
  if (patch.forwardEnabled !== undefined) next.forwardEnabled = patch.forwardEnabled;
  if (patch.retentionDays !== undefined) {
    const d = patch.retentionDays;
    if (d !== null && !(Number.isInteger(d) && d >= 1 && d <= 365)) throw new Error("Retention must be between 1 and 365 days");
    next.retentionDays = d;
  }
  if (!next.forwardTo) next.forwardEnabled = false;
  const value = { useInboxEmail: next.useInboxEmail, forwardTo: next.forwardTo, forwardEnabled: next.forwardEnabled, retentionDays: next.retentionDays };
  await db.insert(profiles).values({ userId, preferences: { inbox: value } })
    .onConflictDoUpdate({ target: profiles.userId, set: { preferences: sql`coalesce(${profiles.preferences}, '{}'::jsonb) || jsonb_build_object('inbox', ${JSON.stringify(value)}::jsonb)` } });
  return next;
}
