/** A made-up person for the auto-apply evals, with everything Settings asks for filled in. Never a real person or inbox. */
import { careerPoints, eq, profiles, users, type Db } from "@norinote/db";

const POINTS = [
  { kind: "role", title: "Senior Software Engineer", org: "Example Analytics", startDate: "2022-03", endDate: null, skills: ["TypeScript", "Go", "PostgreSQL", "Kubernetes", "AWS"], text: "Led the rebuild of the event ingestion pipeline in Go on AWS, cutting p95 latency from 900 ms to 120 ms for 40 enterprise customers; mentored 3 engineers." },
  { kind: "role", title: "Software Engineer", org: "Sample Labs", startDate: "2019-07", endDate: "2022-02", skills: ["Python", "React", "PostgreSQL", "Docker"], text: "Built the customer-facing reporting dashboard in React and Python used by 12000 weekly users; owned the billing export service." },
  { kind: "achievement", title: "Reduced cloud spend", org: "Example Analytics", startDate: "2023", endDate: null, skills: ["AWS"], text: "Cut the AWS bill by 28% by moving batch jobs to spot instances and right-sizing databases." },
  { kind: "education", title: "B.S. Computer Science", org: "State University", startDate: "2015", endDate: "2019-05", skills: [], text: "B.S. in Computer Science." },
] as const;

/** `sparse`: only the short sign-up was done. `oldSettings`: without the settings added on 23 Dec 2026. */
export async function seedMadeUpPerson(db: Db, tag: string, o: { sparse?: boolean; oldSettings?: boolean } = {}): Promise<string> {
  const [user] = await db.insert(users).values({ email: `${tag}@example.com`, passwordHash: "x" }).returning();
  const userId = user!.id;
  await db.insert(profiles).values({
    userId, location: "Austin, Texas, United States",
    contact: { name: "Test Applicant", email: `${tag}@example.com`, phone: "+1 415 555 0134", linkedin: "https://www.linkedin.com/in/example", github: "https://github.com/example", website: "https://example.com", city: "Austin", state: "Texas", country: "United States", ...(o.oldSettings ? {} : { address1: "100 Example Street", zip: "78701" }) },
    workAuth: { US: { authorized: true, needsSponsorship: false, status: "citizen", citizen: true } },
    salaryExpectation: { amount: 165000, currency: "USD", period: "year" },
    startDate: "2027-02-01", eeo: {},
    preferences: {
      willingToRelocate: true, ...(o.oldSettings ? {} : { worksOnSite: true, listsAllEmployers: true }), heardAbout: "LinkedIn", over18: true, noticePeriodWeeks: 2, yearsExperience: 7, pronouns: "they/them",
      attestations: { privacy: true, demographic_data: true, retention: true, accuracy: true, background_check: true, ai_policy: true, recording: true, arbitration: true, contact: true, terms: true },
    },
  });
  if (o.sparse) await db.update(profiles).set({ workAuth: {}, salaryExpectation: {}, startDate: null, preferences: {} }).where(eq(profiles.userId, userId));
  await db.insert(careerPoints).values(POINTS.map((p) => ({ ...p, userId, skills: [...p.skills] })));
  return userId;
}
