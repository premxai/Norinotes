import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { applicationInbox } from "@norinote/answers";
import { evidenceState, applications, companies, eq, jobs, profiles, resumes, users } from "@norinote/db";
import { loadRecipe, type WidgetStrategy } from "./recipes.js";
import type { Db } from "@norinote/db";
import { parseWorkAuthMap, splitName } from "@norinote/shared";
import { artifactsRoot, ensureLocalFile, fileStoreFromEnv } from "@norinote/shared/files";
import { leftBlank } from "./review.js";
import type { ApplicantProfile } from "./types.js";

/** Everything the driver needs, read from the database at the moment the browser step starts. */
export type ApplyInputs = {
  evidenceVersion?: number;
  applyUrl: string;
  /** The job's stored ATS ("ashby", "greenhouse", …): how a posting kept on the company's own site finds its driver. */
  atsType?: string;
  jobTitle: string;
  companyName: string;
  profile: ApplicantProfile;
  resumePdfPath: string;
  answers: Record<string, string>;
  /** Company id: the key of the one-at-a-time gate. */
  companyKey?: string;
  /** The prepared form's recipe fingerprint, and the widget strategies it remembers by label. */
  fingerprint?: string;
  strategyHints?: Record<string, WidgetStrategy>;
};

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
const str = (...vs: unknown[]): string | undefined => {
  for (const v of vs) if (typeof v === "string" && v.trim() !== "") return v.trim();
  return undefined;
};

const COUNTRY_TAIL = /(?:,\s*|\s)(US|USA|U\.S\.A?\.?|United States(?: of America)?)$/i;

/**
 * Build the applicant a form is filled from. Tolerant of the exact keys in `profiles.contact` and `profiles.work_auth`
 * (those are free-form JSON written by the API): it reads the common spellings and leaves the rest undefined, and an
 * undefined value for a required field becomes a pending question rather than a guess.
 */
export function profileFromRows(user: { email: string }, profile: {
  contact: Record<string, string>; location: string | null; workAuth: Record<string, unknown>; eeo: Record<string, string>; preferences?: Record<string, unknown>;
} | null): ApplicantProfile {
  const contact = rec(profile?.contact);
  const full = str(contact.fullName, contact.name, contact.full_name);
  const set = { first: str(contact.firstName, contact.first_name, contact.first), last: str(contact.lastName, contact.last_name, contact.last) };
  const fullName = full ?? [set.first, set.last].filter(Boolean).join(" ");
  const { first, last } = splitName(fullName, set);
  const location = str(profile?.location, contact.location, contact.city);
  const country = str(contact.country) ?? (location && COUNTRY_TAIL.test(location) ? "US" : undefined);
  // The parts of the address some forms ask for one box at a time (Workday's address section).
  const address = {
    line1: str(contact.address1, contact.addressLine1, contact.street, contact.address),
    city: str(contact.city) ?? location?.split(",")[0]?.trim(),
    state: str(contact.state, contact.stateProvince, contact.region),
    zip: str(contact.zip, contact.postalCode, contact.postcode),
  };

  const us = parseWorkAuthMap(profile?.workAuth).US;
  return {
    fullName, firstName: first, lastName: last,
    email: str(contact.email, user.email) ?? user.email,
    phone: str(contact.phone, contact.mobile),
    linkedin: str(contact.linkedin, contact.linkedIn),
    website: str(contact.website, contact.portfolio, contact.site),
    github: str(contact.github),
    location, country,
    ...(Object.values(address).some(Boolean) ? { address } : {}),
    workAuth: {
      authorizedUS: us?.authorized ?? undefined,
      needsSponsorship: us?.needsSponsorship ?? undefined,
    },
    eeo: {},
  };
}

export class MissingInputError extends Error {}

type Applicant = ApplicantProfile & { ownEmail?: string };

export async function loadApplicant(db: Db, userId: string): Promise<Applicant> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw new MissingInputError("user not found");
  const [profile] = await db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);
  // By default (useInboxEmail !== false), applications use the person's dedicated private Nori inbox address so
  // verification codes and employer replies arrive directly without needing Gmail OAuth (replies forward to their
  // personal email). Users who explicitly opt out use their own email on applications instead.
  const applicant = profileFromRows(user, profile ?? null);
  const inbox = await applicationInbox(db, userId, profile?.preferences);
  return inbox ? { ...applicant, email: inbox, ownEmail: applicant.email } : applicant;
}

/** The name the employer sees on the uploaded resume: "Ada_Lovelace_Resume.pdf", in letters every site takes. */
export function resumeFileName(fullName: string): string {
  const name = fullName.normalize("NFKD").replace(/\p{M}+/gu, "").replace(/['’]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
  return name ? `${name}_Resume.pdf` : "Resume.pdf";
}

/** The answers as the form gets them: what the person was shown, the boxes left blank marked LEAVE_BLANK. */
export function formAnswers(app: { answers: Record<string, string>; receipt: Record<string, unknown> | null }, who: Pick<Applicant, "email" | "ownEmail">): Record<string, string> {
  return {
    ...leftBlank(app),
    // Prepared before they had a Nori address: the form gets the address codes and replies are read from.
    ...Object.fromEntries(Object.entries(app.answers).map(([k, v]) => [k, who.ownEmail && v === who.ownEmail ? who.email : v])),
  };
}

/** The stored PDF is named by its id. Forms get a copy next to it under the person's name. */
async function namedCopy(pdfPath: string, resumeId: string, fullName: string): Promise<string> {
  if (!existsSync(pdfPath)) return pdfPath; // the upload itself says what is wrong
  const to = path.join(path.dirname(pdfPath), resumeId, resumeFileName(fullName));
  const there = async () => existsSync(to) && (await stat(to)).size === (await stat(pdfPath)).size;
  if (await there()) return to;
  await mkdir(path.dirname(to), { recursive: true });
  // Whole or not at all: another run of the same application may be reading it.
  const part = `${to}.${randomUUID()}`;
  await copyFile(pdfPath, part);
  try {
    await rename(part, to);
  } catch (err) {
    await rm(part, { force: true });
    if (!(await there())) throw err; // else the other run got there first
  }
  return to;
}

export async function loadApplyInputs(db: Db, applicationId: string): Promise<ApplyInputs> {
  const [row] = await db.select({
    app: applications, applyUrl: jobs.applyUrl, atsType: jobs.atsType, title: jobs.title, companyName: companies.name, companyId: companies.id,
  }).from(applications)
    .innerJoin(jobs, eq(jobs.id, applications.jobId))
    .innerJoin(companies, eq(companies.id, jobs.companyId))
    .where(eq(applications.id, applicationId)).limit(1);
  if (!row) throw new MissingInputError("application, job or company not found");

  const { ownEmail, ...applicant }: Applicant = await loadApplicant(db, row.app.userId);
  const answers = formAnswers(row.app, { ownEmail, email: applicant.email });

  if (!row.app.resumeId) throw new MissingInputError("no tailored resume is attached to this application");
  const [resume] = await db.select().from(resumes).where(eq(resumes.id, row.app.resumeId)).limit(1);
  if (!resume?.pdfPath) throw new MissingInputError("the tailored resume has no PDF yet");
  if (resume.applicationId !== applicationId || resume.evidenceVersion !== (await evidenceState(db, row.app.userId)).version) {
    throw new MissingInputError("Career evidence changed. Prepare a new resume.");
  }
  // The PDF may have been made before this machine started (a restarted worker): fetch it back from object storage.
  await ensureLocalFile(fileStoreFromEnv(), resume.pdfPath, artifactsRoot());

  const fingerprint = typeof (row.app.receipt?.prepared as { fingerprint?: unknown } | undefined)?.fingerprint === "string"
    ? (row.app.receipt!.prepared as { fingerprint: string }).fingerprint : undefined;
  const recipe = fingerprint ? await loadRecipe(db, fingerprint).catch(() => null) : null;
  const strategyHints: Record<string, WidgetStrategy> = {};
  for (const f of recipe?.fields ?? []) if (f.strategy) strategyHints[f.labelKey] = f.strategy;
  return {
    evidenceVersion: resume.evidenceVersion, companyKey: row.companyId,
    ...(fingerprint ? { fingerprint } : {}),
    ...(Object.keys(strategyHints).length ? { strategyHints } : {}),
    applyUrl: row.applyUrl,
    ...(row.atsType ? { atsType: row.atsType } : {}),
    jobTitle: row.title,
    companyName: row.companyName,
    profile: applicant,
    resumePdfPath: await namedCopy(resume.pdfPath, resume.id, applicant.fullName),
    answers,
  };
}
