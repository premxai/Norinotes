import { describe, expect, it } from "vitest";
import { countryCode, countryIn, defaultAnswer, factsFrom, jobCountry, type ProfileRowLike } from "./defaults.js";
import { q } from "./test-fixtures.js";
import { distinctiveTokens, matchOption, sameSpecifics } from "./text.js";
import { fitAnswer } from "./answers.js";

const profile: ProfileRowLike = {
  contact: { name: "Ada Lovelace", phone: "+1 555 0100", email: "ada@example.test", linkedin: "linkedin.com/in/ada", github: "github.com/ada", website: "ada.dev", address1: "12 Main St", city: "Austin", state: "TX", zip: "78701", country: "United States" },
  location: "Austin, TX",
  workAuth: { US: { authorized: true, needsSponsorship: false } },
  salaryExpectation: { amount: 150000, currency: "USD", period: "year" },
  startDate: "2 weeks after an offer",
  eeo: {},
  preferences: { willingToRelocate: true },
};
const facts = factsFrom(profile);
const ctx = { jobCountry: "US" };
const ans = (text: string, type: Parameters<typeof q>[2] = "text", options: string[] = []) => defaultAnswer(q("1", text, type, options), facts, ctx);

describe("profile defaults", () => {
  it("does not infer past disability from current status", () => {
    const question = q("d", "Disability status", "select", ["Yes", "No, I do not have a disability and have never had one", "Prefer not to say"]);
    expect(defaultAnswer(question, { ...facts, eeo: { disability: "No, I don't have a disability" } }, ctx)).toBe("Prefer not to say");
  });

  it("answers work authorisation and sponsorship from the profile, with the right polarity", () => {
    expect(ans("Are you legally authorized to work in the United States?", "boolean")).toBe("Yes");
    expect(ans("Will you now or in the future require visa sponsorship?", "select", ["Yes", "No"])).toBe("No");
    expect(ans("Do you require sponsorship?", "boolean")).toBe("No");
    expect(ans("Can you maintain work authorization without employer support?", "boolean")).toBe("Yes");
    expect(ans("Do you have authorization to work in the US?", "boolean")).toBe("Yes");
    expect(ans("Will you need employer support to work remotely?", "boolean")).toBeNull();
    expect(ans("Are you able to work without sponsorship?", "select", ["Yes, I can work without sponsorship", "No, I need sponsorship"])).toBe("Yes, I can work without sponsorship");
    expect(ans("Are you legally authorized to work in the United States without future sponsorship?", "select", ["Yes", "No"])).toBe("Yes");
    expect(ans("Are you authorized to work in the US?", "select", ["Yes, I am authorized", "No, I am not authorized"])).toBe("Yes, I am authorized");
  });

  it("does not infer work authorization from a lack of sponsorship needs", () => {
    const question = q("1", "Are you legally authorized to work in the United States on a full-time basis without sponsorship now and in the future?", "select", ["Yes", "No"]);
    const answer = (authorized?: boolean) => defaultAnswer(question, factsFrom({
      ...profile, workAuth: { US: { authorized, needsSponsorship: false } },
    }), ctx);
    expect(answer(false)).toBe("No");
    expect(answer()).toBeNull();
    expect(answer(true)).toBe("Yes");
  });

  it("does not answer about a country the profile says nothing about", () => {
    expect(ans("Are you legally authorized to work in Canada?", "boolean")).toBeNull();
    const noAuth = factsFrom({ ...profile, workAuth: {} });
    expect(defaultAnswer(q("1", "Do you require sponsorship?", "boolean"), noAuth, ctx)).toBeNull();
  });

  it.each([
    "Have you got the right to work without employer support?",
    "Have you currently got the right to work without employer support?",
    "Have you now got the right to work without employer support?",
    "Have you currently got the right to work with no need for employer support?",
    "Have you currently got the right to work without the need for employer support?",
    "Have you currently got the right to work without employer support (e.g. visa sponsorship)?",
    "Have you currently got the right to work without employer support, such as visa sponsorship?",
  ])("checks both facts for present possession: %s", (label) => {
    const question = q("current", label, "boolean");
    const answer = (authorized: boolean | null, needsSponsorship: boolean | null) =>
      defaultAnswer(question, { ...facts, workAuth: { US: { authorized, needsSponsorship } } }, ctx);
    expect(answer(true, false)).toBe("Yes");
    expect(answer(false, false)).toBe("No");
    expect(answer(true, true)).toBe("No");
    expect(answer(null, false)).toBeNull();
    expect(answer(true, null)).toBeNull();
  });

  it.each(["work visa", "work permit"])("never infers possession of a %s from authorization", (document) => {
    expect(ans("Do you currently hold a " + document + " without the need for employer support?", "boolean")).toBeNull();
  });

  it("does not infer eligibility to transfer sponsorship", () => {
    expect(ans("Can you transfer your existing visa sponsorship without employer support?", "boolean")).toBeNull();
  });

  it("requires authorization as well as no sponsorship for work without employer support", () => {
    const current = q("uk", "Have you got the right to work in the UK without employer support?", "boolean");
    expect(defaultAnswer(current, { ...facts, workAuth: { GB: { authorized: true, needsSponsorship: false } } }, ctx)).toBe("Yes");
    const question = q("1", "Are you authorized to work without employer support?", "boolean");
    const answer = (authorized: boolean | null) => defaultAnswer(question, {
      ...facts, workAuth: { US: { authorized, needsSponsorship: false } },
    }, ctx);
    expect(answer(false)).toBe("No");
    expect(answer(null)).toBeNull();
    expect(answer(true)).toBe("Yes");
    const qualified = q("2", "Are you authorized to work without any kind of employer support?", "boolean");
    expect(defaultAnswer(qualified, { ...facts, workAuth: { US: { authorized: true, needsSponsorship: true } } }, ctx)).toBe("No");
  });

  it.each([false, null])("answers negated support needs independently of authorization (%s)", (authorized) => {
    const question = q("1", "Do you not need employer support to obtain a work permit?", "boolean");
    expect(defaultAnswer(question, { ...facts, workAuth: { US: { authorized, needsSponsorship: false } } }, ctx)).toBe("Yes");
    const prefixed = q("3", "To obtain a US work permit, do you not require employer support?", "boolean");
    expect(defaultAnswer(prefixed, { ...facts, workAuth: { US: { authorized, needsSponsorship: false } } }, ctx)).toBe("Yes");
    const goal = q("6", "To become authorized to work, do you not need employer support?", "boolean");
    expect(defaultAnswer(goal, { ...facts, workAuth: { US: { authorized, needsSponsorship: false } } }, ctx)).toBe("Yes");
    const application = q("5", "Can you confirm that your work permit application does not require employer support?", "boolean");
    expect(defaultAnswer(application, { ...facts, workAuth: { US: { authorized, needsSponsorship: false } } }, ctx)).toBe("Yes");
    const combined = q("2", "Are you authorized to work and do not require employer support?", "boolean");
    expect(defaultAnswer(combined, { ...facts, workAuth: { US: { authorized, needsSponsorship: false } } }, ctx)).toBe(authorized === null ? null : "No");
    const withNoNeed = q("4", "Are you authorized to work with no need for employer support?", "boolean");
    expect(defaultAnswer(withNoNeed, { ...facts, workAuth: { US: { authorized, needsSponsorship: false } } }, ctx)).toBe(authorized === null ? null : "No");
  });

  it("does not mistake a permit without restrictions for working without support", () => {
    const question = q("1", "Do you need employer support to obtain a work permit without restrictions?", "boolean");
    expect(defaultAnswer(question, { ...facts, workAuth: { US: { needsSponsorship: true } } }, ctx)).toBe("Yes");
  });

  it("asks a work authorisation question a skipped profile never answered", () => {
    // The onboarding steps may be skipped ("fill in later"): unanswered stays unanswered, so the question is
    // left for the person at the form it belongs to (needs_user), never defaulted.
    const skipped = factsFrom({});
    expect(defaultAnswer(q("1", "Are you legally authorized to work in the United States?", "boolean"), skipped, ctx)).toBeNull();
    expect(defaultAnswer(q("1", "Will you now or in the future require sponsorship?", "boolean"), skipped, ctx)).toBeNull();
    expect(defaultAnswer(q("1", "Are you a US citizen?", "boolean"), skipped, ctx)).toBeNull();
    expect(defaultAnswer(q("1", "Please provide your desired salary", "text"), skipped, ctx)).toBeNull();
  });

  it("reads a flat work authorisation as the home country's", () => {
    const flat = factsFrom({ ...profile, workAuth: { authorized: true, needsSponsorship: true, country: "US" } });
    expect(defaultAnswer(q("1", "Will you require sponsorship?", "boolean"), flat, ctx)).toBe("Yes");
    expect(defaultAnswer(q("1", "Will you require sponsorship to work in Germany?", "boolean"), flat, ctx)).toBeNull();
  });

  it("answers salary as text, as a number when asked for one, and as the range option that holds it", () => {
    expect(ans("What are your salary expectations?")).toBe("150,000 USD per year");
    expect(ans("Desired salary (USD, numbers only)")).toBe("150000");
    expect(ans("Salary expectations", "select", ["$100,000 - $140,000", "$140,000 - $180,000", "$180,000+"])).toBe("$140,000 - $180,000");
    expect(ans("Salary expectations", "select", ["Under $100k", "$200k+"])).toBeNull();
  });

  it("answers start date, relocation, location and links", () => {
    expect(ans("When can you start?")).toBe("2 weeks after an offer");
    expect(ans("Earliest start date", "select", ["Immediately", "2 weeks after an offer", "1 month"])).toBe("2 weeks after an offer");
    expect(ans("Are you willing to relocate?", "select", ["Yes", "No"])).toBe("Yes");
    // Needing relocation is about where the person lives, not willingness (e2e run 1 answered "No" from willingToRelocate=false).
    expect(ans("Do you require relocation to work in a hybrid schedule in our SF office?", "select", ["Yes", "No"])).toBeNull();
    expect(ans("Will you need relocation assistance?", "select", ["Yes", "No"])).toBeNull();
    expect(ans("Are you open to relocation?", "select", ["Yes", "No"])).toBe("Yes");
    expect(ans("Current location")).toBe("Austin, TX");
    expect(ans("City")).toBe("Austin");
    expect(ans("LinkedIn Profile")).toBe("linkedin.com/in/ada");
    expect(ans("GitHub URL")).toBe("github.com/ada");
    expect(ans("Portfolio or personal website")).toBe("ada.dev");
    expect(ans("First name")).toBe("Ada");
    expect(ans("Last name")).toBe("Lovelace");
    expect(ans("Email")).toBe("ada@example.test");
    expect(ans("Country", "select", ["Canada", "United States", "India"])).toBe("United States");
  });

  it("defaults EEO questions to decline and maps to the form's own decline option", () => {
    expect(ans("Gender", "select", ["Male", "Female", "I don't wish to answer"])).toBe("I don't wish to answer");
    expect(ans("Are you a protected veteran?", "select", ["Yes", "No", "Decline to self-identify"])).toBe("Decline to self-identify");
    expect(ans("Race / ethnicity", "text")).toBe("Decline to answer");
    expect(ans("Disability status", "select", ["Yes, I have a disability", "No, I do not", "Prefer not to say"])).toBe("Prefer not to say");
    // No decline option on the form: nothing is invented.
    expect(ans("Gender", "select", ["Male", "Female"])).toBeNull();
  });

  it("withholds stored EEO choices even with a consent flag", () => {
    const stored = { ...profile, eeo: { gender: "Female" } };
    expect(factsFrom(stored).eeo).toEqual({});
    const f = factsFrom({ ...stored, preferences: { eeoConsent: true } });
    expect(defaultAnswer(q("1", "Gender", "select", ["Male", "Female", "Decline"]), f, ctx)).toBe("Decline");
    expect(defaultAnswer(q("1", "Veteran status", "select", ["Yes", "No", "Decline"]), f, ctx)).toBe("Decline");
  });

  it("answers how-did-you-hear only with what the person said, and leaves it to them otherwise", () => {
    expect(ans("How did you hear about us?")).toBeNull();
    expect(ans("How did you hear about this job?", "select", ["LinkedIn", "Employee referral", "Recruiter", "Job board", "Other"])).toBeNull();
    expect(ans("Where did you first hear about this role?", "select", ["Recruiter", "Employee referral", "Company website"])).toBeNull();
    const withPref = factsFrom({ ...profile, preferences: { heardAbout: "Job board" } });
    expect(defaultAnswer(q("1", "How did you hear about us?"), withPref, ctx)).toBe("Job board");
    expect(defaultAnswer(q("1", "How did you hear about this job?", "select", ["LinkedIn", "Employee referral", "Job Board", "Other"]), withPref, ctx)).toBe("Job Board");
    expect(defaultAnswer(q("1", "How did you hear about us?", "select", ["Recruiter", "Employee referral"]), withPref, ctx)).toBeNull();
  });

  it("never copies address line 1 into line 2", () => {
    expect(ans("Address line 1")).toBe("12 Main St");
    expect(ans("Address line 2")).toBeNull();
    const dup = factsFrom({ ...profile, contact: { ...profile.contact!, address2: "12 Main St" } });
    expect(defaultAnswer(q("1", "Address Line 2"), dup, ctx)).toBeNull();
    const real = factsFrom({ ...profile, contact: { ...profile.contact!, address2: "Apt 4B" } });
    expect(defaultAnswer(q("1", "Address Line 2"), real, ctx)).toBe("Apt 4B");
  });

  it("leaves file uploads, open questions and long prose alone", () => {
    expect(ans("Resume", "file")).toBeNull();
    expect(ans("Why do you want to work here?", "textarea")).toBeNull();
    expect(ans("Describe a time you worked with the platform team and how you handled the email thread afterwards", "textarea")).toBeNull();
  });

  it("builds facts from a bare profile without throwing", () => {
    const f = factsFrom(undefined, "me@example.test");
    expect(f.email).toBe("me@example.test");
    expect(defaultAnswer(q("1", "Email"), f, ctx)).toBe("me@example.test");
    expect(defaultAnswer(q("1", "First name"), f, ctx)).toBeNull();
  });
});

describe("countries", () => {
  it("does not treat a structured state abbreviation as a country", () => {
    const contact = { city: "San Francisco", state: "CA" };
    expect(factsFrom({ contact, location: "San Francisco, CA" })).toMatchObject({ state: "CA", country: "" });
    expect(factsFrom({ contact, location: "San Francisco, CA, US" }).country).toBe("US");
    expect(factsFrom({ contact: { country: "CA" }, location: "Toronto, CA" }).country).toBe("CA");
  });

  it("finds a country in a question and treats 'us' as a pronoun unless written US", () => {
    expect(countryIn("Are you authorized to work in the United States?")).toBe("US");
    expect(countryIn("Authorized to work in the U.S.?")).toBe("US");
    expect(countryIn("Authorized to work in Canada?")).toBe("CA");
    expect(countryIn("Tell us about yourself")).toBeNull();
    expect(countryIn("Work in the US?")).toBe("US");
    expect(countryCode("united states of america")).toBe("US");
    expect(jobCountry({ location: { countries: ["Canada"] } }, "Toronto")).toBe("CA");
    expect(jobCountry(null, "Berlin, Germany")).toBe("DE");
  });
});

describe("option mapping", () => {
  it("maps to exactly one of the given options, never an invented one", () => {
    expect(matchOption("Yes", ["Yes, I am authorized", "No, I am not"])).toBe("Yes, I am authorized");
    expect(matchOption("no", ["Yes", "No"])).toBe("No");
    expect(matchOption("Bachelor's degree", ["Associate", "Bachelors", "Master's"])).toBe("Bachelors");
    expect(matchOption("united states", ["Canada", "United States of America"])).toBe("United States of America");
    expect(matchOption("Job board", ["Job Board", "Referral"])).toBe("Job Board");
    expect(matchOption("Maybe", ["Yes", "No"])).toBeNull();
    expect(matchOption("Purple", ["Red", "Green"])).toBeNull();
    expect(matchOption("anything", [])).toBeNull();
  });

  it("fits answers to the question type", () => {
    expect(fitAnswer(q("1", "x", "select", ["Yes", "No"]), "yes")).toBe("Yes");
    expect(fitAnswer(q("1", "x", "select", ["Yes", "No"]), "Perhaps")).toBeNull();
    expect(fitAnswer(q("1", "x", "boolean"), "No, thanks")).toBe("No");
    expect(fitAnswer(q("1", "x", "boolean"), "Perhaps")).toBeNull();
    expect(fitAnswer(q("1", "x", "multiselect", ["Python", "Go", "Rust"]), "python; rust")).toBe("Python; Rust");
    expect(fitAnswer(q("1", "x", "multiselect", ["Python", "Go", "Rust"]), "python; cobol")).toBeNull();
    expect(fitAnswer(q("1", "x", "text"), "  hello ")).toBe("hello");
    expect(fitAnswer(q("1", "x", "text"), "   ")).toBeNull();
  });
});

describe("specifics guard", () => {
  it("separates questions that differ in a number, a tool or a name", () => {
    expect(sameSpecifics("Do you have 3 years of experience with Kubernetes?", "Do you have 5 years of experience with Kubernetes?")).toBe(false);
    expect(sameSpecifics("Do you have experience with Kubernetes?", "Do you have experience with Docker?")).toBe(false);
    expect(sameSpecifics("Do you have experience with Kubernetes in production?", "Do you have experience with Kubernetes in production environments?")).toBe(true);
    expect(sameSpecifics("Are you authorized to work in the US?", "Are you authorized to work in the United States?")).toBe(true);
    // A form that Capitalises Every Word is not a different question from one in sentence case.
    expect(sameSpecifics("Are You Willing To Relocate For This Role?", "Are you willing to relocate for this role?")).toBe(true);
    expect(distinctiveTokens("Tell us about C++ and Node.js work").has("c++")).toBe(true);
  });
});
