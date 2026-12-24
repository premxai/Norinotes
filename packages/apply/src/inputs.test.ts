import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applications, companies, eq, inboxAddresses, jobs, profiles, resumes, users } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { loadApplyInputs, profileFromRows, resumeFileName } from "./inputs.js";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(() => t.close());

describe("profileFromRows", () => {
  it("builds the applicant from the free-form contact and work-auth JSON", () => {
    const p = profileFromRows({ email: "login@example.test" }, {
      contact: { name: "Ada Lovelace", phone: "+1 415 555 0100", linkedin: "https://linkedin.com/in/ada", github: "https://github.com/ada" },
      location: "San Francisco, CA, USA",
      workAuth: { US: { authorized: "yes", needsSponsorship: false } },
      eeo: { gender: "decline" }, preferences: { eeoConsent: true },
    });
    expect(p).toMatchObject({
      fullName: "Ada Lovelace", firstName: "Ada", lastName: "Lovelace", email: "login@example.test", phone: "+1 415 555 0100",
      location: "San Francisco, CA, USA", country: "US", workAuth: { authorizedUS: true, needsSponsorship: false }, eeo: {},
    });
  });

  it("takes the last word as the last name, unless the person set their own", () => {
    const names = (contact: Record<string, string>) => {
      const p = profileFromRows({ email: "a@example.test" }, { contact, location: null, workAuth: {}, eeo: {} });
      return [p.fullName, p.firstName, p.lastName];
    };
    expect(names({ name: "Ada Byron Lovelace" })).toEqual(["Ada Byron Lovelace", "Ada", "Lovelace"]);
    expect(names({ name: "Ana Garcia Lopez", lastName: "Garcia Lopez" })).toEqual(["Ana Garcia Lopez", "Ana", "Garcia Lopez"]);
  });

  it("withholds legacy demographic answers without consent", () => {
    const row = { contact: {}, location: null, workAuth: {}, eeo: { race: "Asian" } };
    expect(profileFromRows({ email: "qa@example.test" }, row).eeo).toEqual({});
  });

  it("falls back to the login email, accepts flat work-auth keys, and leaves unknowns undefined", () => {
    const p = profileFromRows({ email: "login@example.test" }, {
      contact: { firstName: "Grace", lastName: "Hopper", email: "grace@navy.test" }, location: null,
      workAuth: { authorizedUS: true, needsSponsorship: "no" }, eeo: {},
    });
    expect(p).toMatchObject({ fullName: "Grace Hopper", email: "grace@navy.test", workAuth: { authorizedUS: true, needsSponsorship: false } });
    expect(p.country).toBeUndefined();
    expect(p.phone).toBeUndefined();
    const none = profileFromRows({ email: "x@y.test" }, null);
    expect(none).toMatchObject({ email: "x@y.test", fullName: "", workAuth: {} });
  });
});

describe("the resume's file name", () => {
  it.each([
    ["Ada Lovelace", "Ada_Lovelace_Resume.pdf"], ["José  Núñez-O'Brien", "Jose_Nunez_OBrien_Resume.pdf"],
    ["../../etc/passwd", "etc_passwd_Resume.pdf"], ["", "Resume.pdf"], ["王伟", "Resume.pdf"],
  ])("%s", (name, file) => expect(resumeFileName(name)).toBe(file));

  it("gives the form a copy under the person's name, and leaves the stored file alone", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "norinote-name-"));
    try {
      const pdfPath = path.join(dir, "234563ae.pdf");
      await writeFile(pdfPath, "one");
      const [u] = await t.db.insert(users).values({ email: "named@example.test", passwordHash: "x" }).returning();
      await t.db.insert(profiles).values({ userId: u!.id, contact: { name: "Ada Lovelace" } });
      const [c] = await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: "acme-named", name: "Acme" }).returning();
      const [j] = await t.db.insert(jobs).values({ companyId: c!.id, atsType: "greenhouse", externalId: "4002", title: "SRE", applyUrl: "https://job-boards.greenhouse.io/acme-named/jobs/4002", dedupeKey: "named" }).returning();
      const [a] = await t.db.insert(applications).values({ userId: u!.id, jobId: j!.id, status: "applying" }).returning();
      const [r] = await t.db.insert(resumes).values({ applicationId: a!.id, content: {}, pdfPath }).returning();
      await t.db.update(applications).set({ resumeId: r!.id }).where(eq(applications.id, a!.id));
      const runs = await Promise.all([loadApplyInputs(t.db, a!.id), loadApplyInputs(t.db, a!.id)]);
      for (const { resumePdfPath } of runs) {
        expect(path.basename(resumePdfPath)).toBe("Ada_Lovelace_Resume.pdf");
        expect(await readFile(resumePdfPath, "utf8")).toBe("one");
      }
      expect(await readFile(pdfPath, "utf8")).toBe("one");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("loadApplyInputs", () => {
  it("uses the private Nori inbox address by default when assigned, and falls back to personal email when opted out", async () => {
    const [u] = await t.db.insert(users).values({ email: "login@example.test", passwordHash: "x" }).returning();
    await t.db.insert(profiles).values({ userId: u!.id, contact: { name: "Ada Lovelace", email: "ada@own-mail.test" } });
    const [c] = await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: "acme-inputs", name: "Acme" }).returning();
    const [j] = await t.db.insert(jobs).values({ companyId: c!.id, atsType: "greenhouse", externalId: "4001", title: "SRE", applyUrl: "https://job-boards.greenhouse.io/acme-inputs/jobs/4001", dedupeKey: "acme|sre|inputs" }).returning();
    const [a] = await t.db.insert(applications).values({ userId: u!.id, jobId: j!.id, status: "applying" }).returning();
    const [r] = await t.db.insert(resumes).values({ applicationId: a!.id, content: {}, pdfPath: "/tmp/resume.pdf" }).returning();
    await t.db.update(applications).set({ resumeId: r!.id }).where(eq(applications.id, a!.id));
    // Without an inbox address yet, falls back to personal contact email.
    expect((await loadApplyInputs(t.db, a!.id)).profile.email).toBe("ada@own-mail.test");
    // Once a private Nori inbox is assigned, applications use it by default (zero Gmail OAuth).
    await t.db.insert(inboxAddresses).values({ userId: u!.id, address: "ada.lovelace.k3x9q2@in.norinote.test" });
    expect((await loadApplyInputs(t.db, a!.id)).profile.email).toBe("ada.lovelace.k3x9q2@in.norinote.test");
    // Prepared before the address existed: the form still gets the address codes come back to.
    await t.db.update(applications).set({ answers: { "field:email": "ada@own-mail.test", "field:why": "I like it" } }).where(eq(applications.id, a!.id));
    expect((await loadApplyInputs(t.db, a!.id)).answers).toEqual({ "field:email": "ada.lovelace.k3x9q2@in.norinote.test", "field:why": "I like it" });
    // If the user explicitly opts out, applications use their personal email instead.
    await t.db.update(profiles).set({ preferences: { inbox: { useInboxEmail: false } } }).where(eq(profiles.userId, u!.id));
    expect((await loadApplyInputs(t.db, a!.id)).profile.email).toBe("ada@own-mail.test");
    expect((await loadApplyInputs(t.db, a!.id)).answers["field:email"]).toBe("ada@own-mail.test");
  });
});
