import { z } from "zod";

/** Pinned shapes of the free-form jsonb columns on `profiles`. Parsers never throw: unreadable values become null. */

export const MatchingPreferences = z.object({
  allowAccountCreation: z.boolean().optional(),
  calibrationTarget: z.int().positive().optional(),
  calibrationOverride: z.boolean().optional(),
  salaryFloorUsd: z.number().positive().nullish(),
  rejectionCooldownDays: z.int().nonnegative().max(3650).optional(),
});

export const readMatchingPreferences = (prefs: Record<string, unknown> = {}) => ({
  salaryFloorUsd: MatchingPreferences.shape.salaryFloorUsd.safeParse(prefs.salaryFloorUsd ?? prefs.salaryMin).data ?? null,
  rejectionCooldownDays: MatchingPreferences.shape.rejectionCooldownDays.safeParse(prefs.rejectionCooldownDays).data ?? 150,
});

export function readCalibration(preferences: Record<string, unknown> | undefined, used: number) {
  const target = MatchingPreferences.shape.calibrationTarget.safeParse(preferences?.calibrationTarget).data ?? 5;
  return { used, target, unlocked: used >= target || preferences?.calibrationOverride === true };
}

export function calibrationReason({ used, target }: ReturnType<typeof readCalibration>) {
  return `Autopilot Calibration (${used}/${target})`;
}

const text = z.string().nullable().default(null);

/** `profiles.contact`: how the user is reached and where they live. Stored as strings; a missing key means not given. */
export const ProfileContact = z.object({
  name: text, email: text, phone: text, linkedin: text, github: text, website: text,
  address1: text, address2: text, city: text, state: text, zip: text, country: text,
});
export type ProfileContact = z.infer<typeof ProfileContact>;

/** `profiles.salary_expectation`. `amount` is in whole units of `currency` per `period` (year, month, hour). */
export const SalaryExpectation = z.object({
  amount: z.number().nullable().default(null),
  currency: z.string().nullable().default(null),
  period: z.string().nullable().default(null),
});
export type SalaryExpectation = z.infer<typeof SalaryExpectation>;

/** `profiles.preferences`: free-form, but these two keys are read by the answer bank. Other keys are kept as they are. */
export const ProfilePreferences = z.looseObject({
  willingToRelocate: z.boolean().nullable().default(null),
  heardAbout: z.string().nullable().default(null),
});
export type ProfilePreferences = z.infer<typeof ProfilePreferences>;

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
const str = (...vs: unknown[]): string | null => {
  for (const v of vs) if (typeof v === "string" && v.trim() !== "") return v.trim();
  return null;
};

const NAME_PARTICLES = new Set("van von der den de del della di da dos das du la le al el bin ibn ben ter ten st st.".split(" "));
const NAME_SUFFIX = /^(jr|sr|ii|iii|iv)\.?$/i;

/**
 * First and last name out of a full name: the first word, and the last word with what belongs to it ("van Gogh",
 * "Smith Jr."). Names in between are middle names. A guess: what the person set themselves (`set`) wins.
 */
export function splitName(full: string, set: { first?: string | null; last?: string | null } = {}): { first: string; last: string } {
  const words = full.trim().split(/\s+/).filter(Boolean);
  let from = words.length - 1;
  if (from > 1 && NAME_SUFFIX.test(words[from]!)) from--;
  while (from > 1 && NAME_PARTICLES.has(words[from - 1]!.toLowerCase())) from--;
  return {
    first: set.first?.trim() || (words[0] ?? ""),
    last: set.last?.trim() || (from > 0 ? words.slice(from).join(" ") : ""),
  };
}

/** Letters that do not come apart into a plain one and its accent. */
const PLAIN_LETTERS: Record<string, string> = { ł: "l", ø: "o", đ: "d", ð: "d", ß: "ss", æ: "ae", œ: "oe", þ: "th", ı: "i" };

/**
 * The resume's file name, wherever it goes (the form, a download): "Ada_Lovelace_Resume.pdf", in letters every site and
 * every header takes. A name with none of those letters is left out: "Resume.pdf".
 */
export function resumeFileName(fullName: string | null | undefined): string {
  const plain = (fullName ?? "").replace(/[łøđðßæœþı]/gi, (c) => {
    const to = PLAIN_LETTERS[c.toLowerCase()] ?? c;
    return c === c.toLowerCase() ? to : to[0]!.toUpperCase() + to.slice(1);
  }).normalize("NFKD").replace(/\p{M}+/gu, "").replace(/['’ʼ`]/g, "");
  const name = plain.replace(/[^A-Za-z0-9]+/g, "_").slice(0, 60).replace(/^_+|_+$/g, "");
  return name ? `${name}_Resume.pdf` : "Resume.pdf";
}

/** Accepts the pinned keys plus the spellings older data used (`fullName`, `mobile`, `linkedIn`, `portfolio`, `zipCode`). */
export function parseProfileContact(raw: unknown): ProfileContact {
  const o = rec(raw);
  const first = str(o.firstName, o.first_name);
  const last = str(o.lastName, o.last_name);
  return ProfileContact.parse({
    name: str(o.name, o.fullName, o.full_name) ?? (first || last ? [first, last].filter(Boolean).join(" ") : null),
    email: str(o.email), phone: str(o.phone, o.mobile), linkedin: str(o.linkedin, o.linkedIn),
    github: str(o.github), website: str(o.website, o.portfolio, o.site),
    address1: str(o.address1, o.address, o.street), address2: str(o.address2), city: str(o.city),
    state: str(o.state, o.region), zip: str(o.zip, o.zipCode, o.postalCode, o.postal_code), country: str(o.country),
  });
}

export function parseSalaryExpectation(raw: unknown): SalaryExpectation {
  const o = rec(raw);
  const n = typeof o.amount === "number" ? o.amount : typeof o.amount === "string" ? Number(o.amount.replace(/[$,\s]/g, "")) : NaN;
  return SalaryExpectation.parse({
    amount: Number.isFinite(n) ? n : null,
    currency: str(o.currency)?.toUpperCase() ?? null,
    period: str(o.period)?.toLowerCase() ?? null,
  });
}

export function parseProfilePreferences(raw: unknown): ProfilePreferences {
  const o = rec(raw);
  const relocate = o.willingToRelocate ?? o.relocate ?? o.openToRelocation;
  const relocateBool = typeof relocate === "boolean" ? relocate : typeof relocate === "string" ? (/^(yes|true)$/i.test(relocate.trim()) ? true : /^(no|false)$/i.test(relocate.trim()) ? false : null) : null;
  return ProfilePreferences.parse({ ...o, willingToRelocate: relocateBool, heardAbout: str(o.heardAbout) });
}
