/**
 * Hand labels for the resume-parsing benchmark. Every resume is synthetic (invented people, employers, numbers,
 * example.com addresses, 555 phone numbers) so no real personal data enters the repository.
 *
 * Conventions:
 * - Dates are what the resume states, at the precision it states: "YYYY-MM" when a month is written, "YYYY" when only
 *   a year or a season is written. `end: null` means the resume says Present (or gives no end).
 * - Role titles are written without employer suffixes ("Cloud Infrastructure Engineer, Google Cloud" is titled
 *   "Cloud Infrastructure Engineer"; the product belongs to the employer field, where a parser must not confuse it).
 * - Skills are exactly what the resume names; implied skills are not labelled, so a parser that infers them loses
 *   precision (measured, not forgiven).
 * - Contact fields the resume does not state are null, and a parser must return null for them.
 * - Tags name the failure class a fixture stresses; the harness rolls scores up per class.
 */

export type GtDate = string | null;
export type GtRole = { employer: string; title: string; start: GtDate; end: GtDate };
export type GtEducation = { school: string | null; degree: string; start: GtDate; end: GtDate };
export type GtCert = { title: string; org: string | null; start: GtDate; end: GtDate };
export type GtContact = {
  fullName: string | null;
  email: string | null;
  phone: string | null;
  linkedin: string | null;
  github: string | null;
  website: string | null;
  location: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
};
/** A project as its header states it; `null` where the header says nothing. */
export type GtProject = { name: string; description: string | null; ownership: string | null; url: string | null; skills: string[] };
/** One result bullet and the job or project (by title) it was part of, with every tool that bullet names. */
export type GtResult = { text: string; parent: string; org: string | null; skills: string[] };
/** How the facts connect. Only fixtures written for it carry this; the rest are not scored on links. */
export type GtLinks = { projects: GtProject[]; publications: { title: string; year: GtDate }[]; results: GtResult[] };
export type GtFixture = {
  id: string;
  format: "txt" | "md" | "pdf" | "docx";
  tags: string[];
  /** Extraction is documented to refuse this file (a scanned PDF with no text layer); scored separately. */
  expectError?: boolean;
  contact: GtContact;
  roles: GtRole[];
  education: GtEducation[];
  certifications: GtCert[];
  skills: string[];
  links?: GtLinks;
};

const US = "United States";
const c = (
  fullName: string | null, email: string | null, phone: string | null, linkedin: string | null,
  github: string | null, website: string | null, location: string | null, city: string | null, state: string | null,
): GtContact => ({ fullName, email, phone, linkedin, github, website, location, city, state, country: state ? US : null });
const noContact: GtContact = c(null, null, null, null, null, null, null, null, null);

export const GROUND_TRUTH: GtFixture[] = [
  {
    id: "01-senior-ic-multipage", format: "txt", tags: ["dates", "concurrent"],
    contact: c("Marcus Bell", "marcus.bell@example.com", "(206) 555-0177", "https://linkedin.com/in/marcusbell",
      "https://github.com/marcusbell", null, "Seattle, WA", "Seattle", "WA"),
    roles: [
      { employer: "Northwind Retail Group", title: "Staff Engineer, Payments Platform", start: "2021-03", end: null },
      { employer: "Halcyon Systems", title: "Senior Software Engineer", start: "2018-08", end: "2021-02" },
      { employer: "Halcyon Systems", title: "Software Engineer", start: "2016-06", end: "2018-08" },
      { employer: "Bluestone Analytics", title: "Software Engineer", start: "2014-07", end: "2016-05" },
    ],
    education: [{ school: "University of Washington", degree: "B.S. Computer Science", start: "2010", end: "2014" }],
    certifications: [
      { title: "Certified Kubernetes Administrator (CKA)", org: null, start: "2022", end: null },
      { title: "AWS Certified Solutions Architect - Associate", org: null, start: "2020", end: null },
    ],
    skills: ["Go", "TypeScript", "Python", "SQL", "Kubernetes", "Docker", "Terraform", "Kafka", "Flink", "PostgreSQL", "AWS", "Redis", "DynamoDB"],
  },
  {
    id: "02-new-grad", format: "txt", tags: ["dates"],
    contact: c("Riley Chen", "riley.chen@example.com", "(617) 555-0134", null, "https://github.com/rileychen",
      null, "Cambridge, MA", "Cambridge", "MA"),
    roles: [
      { employer: "Palisade Networks", title: "Software Engineering Intern", start: "2025-06", end: "2025-08" },
      { employer: "Palisade Networks", title: "Software Engineering Intern", start: "2024-06", end: "2024-08" },
      { employer: "Tufts University", title: "Teaching Assistant, Data Structures", start: "2024-09", end: "2024-12" },
    ],
    education: [{ school: "Tufts University", degree: "B.S. in Computer Science", start: "2022-09", end: "2026-05" }],
    certifications: [],
    skills: ["Python", "TypeScript", "Go", "PostgreSQL", "Docker", "Git", "pytest", "React", "FastAPI"],
  },
  {
    id: "03-career-changer", format: "txt", tags: ["dates", "non-tech"],
    contact: c("Amara Diallo", "amara.diallo@example.com", "(312) 555-0189", "https://linkedin.com/in/amaradiallo",
      null, null, "Chicago, IL", "Chicago", "IL"),
    roles: [
      { employer: "Larkspur Logistics", title: "Junior Software Developer", start: "2025-03", end: null },
      { employer: "Blueprint Bootcamp", title: "Software Engineering Fellow", start: "2024-06", end: "2024-12" },
      { employer: "Eastfield Unified School District", title: "Science Teacher, 9th-12th Grade", start: "2017-08", end: "2024-05" },
    ],
    education: [
      { school: "Roosevelt University", degree: "M.A. in Teaching", start: "2016", end: "2017" },
      { school: "University of Illinois Urbana-Champaign", degree: "B.S. in Chemistry", start: "2012", end: "2016" },
    ],
    certifications: [{ title: "Illinois Professional Educator License", org: null, start: null, end: "2027" }],
    skills: ["JavaScript", "TypeScript", "SQL", "React", "Node.js", "Express", "PostgreSQL", "Git", "Curriculum Design", "Data Analysis", "Excel"],
  },
  {
    id: "04-contractor-gigs", format: "txt", tags: ["concurrent", "dates"],
    contact: c("Devon Marsh", "devon.marsh@example.com", "(512) 555-0119", "https://linkedin.com/in/devonmarsh",
      null, null, "Austin, TX", "Austin", "TX"),
    roles: [
      { employer: "Vantage Health", title: "Data Engineering Contractor", start: "2025-02", end: null },
      { employer: "Osgood Financial", title: "Data Engineering Contractor", start: "2024-09", end: "2025-01" },
      { employer: "Brightpath Media", title: "Analytics Engineer", start: "2024-03", end: "2024-08" },
      { employer: "Vantage Health", title: "Data Engineering Contractor", start: "2023-08", end: "2024-02" },
      { employer: "Kestrel Insurance", title: "Analytics Contractor", start: "2023-01", end: "2023-07" },
      { employer: "Halloway Retail", title: "Data Engineer", start: "2022-06", end: "2022-12" },
      { employer: "Self-employed", title: "Freelance Data Consultant", start: "2022-03", end: "2022-05" },
    ],
    education: [{ school: "Texas State University", degree: "B.A. in Economics", start: "2015", end: "2019" }],
    certifications: [],
    skills: ["Airflow", "Snowflake", "dbt", "BigQuery", "Python", "SQL", "PostgreSQL", "Redshift", "S3", "Fivetran", "Looker", "MySQL"],
  },
  {
    id: "05-nurse-clinical", format: "txt", tags: ["non-tech", "education-vs-certs", "skills-in-bullets"],
    contact: c("Tessa Okafor", "tessa.okafor@example.com", "(215) 555-0156", "https://linkedin.com/in/tessaokafor",
      null, null, "Philadelphia, PA", "Philadelphia", "PA"),
    roles: [
      { employer: "Mercy Franklin Hospital", title: "Registered Nurse, ICU (Charge Nurse)", start: "2021-04", end: null },
      { employer: "Bryn Mawr Community Hospital", title: "Registered Nurse, Step-Down Unit", start: "2018-06", end: "2021-03" },
      { employer: "Greenfield Skilled Nursing", title: "Licensed Practical Nurse", start: "2016-07", end: "2018-05" },
    ],
    education: [
      { school: "Villanova University", degree: "M.S. in Nursing (Education Track)", start: "2019", end: "2021" },
      { school: "Temple University", degree: "B.S. in Nursing", start: "2012", end: "2016" },
    ],
    certifications: [
      { title: "Registered Nurse (RN), Pennsylvania", org: null, start: null, end: "2028" },
      { title: "Basic Life Support (BLS)", org: null, start: null, end: null },
      { title: "Advanced Cardiac Life Support (ACLS)", org: null, start: null, end: null },
      { title: "Critical Care Registered Nurse (CCRN)", org: null, start: null, end: "2027-03" },
      { title: "NIH Stroke Scale (NIHSS)", org: null, start: null, end: null },
    ],
    skills: ["CRRT", "Impella"],
  },
  {
    id: "06-finance-analyst", format: "txt", tags: ["non-tech", "education-vs-certs"],
    contact: c("Nathan Cole", "nathan.cole@example.com", "(917) 555-0143", "https://linkedin.com/in/nathancole",
      null, null, "New York, NY", "New York", "NY"),
    roles: [
      { employer: "Parkman Asset Management", title: "Senior Equity Analyst", start: "2022-05", end: null },
      { employer: "Parkman Asset Management", title: "Investment Analyst", start: "2019-07", end: "2022-05" },
      { employer: "Delmore Industrial Group", title: "Corporate Finance Analyst", start: "2017-06", end: "2019-06" },
      { employer: "Delmore Industrial Group", title: "Financial Planning Intern", start: "2016-06", end: "2016-08" },
    ],
    education: [{ school: "Fordham University", degree: "B.S. in Finance", start: "2013", end: "2017" }],
    certifications: [
      { title: "CFA Level II (candidate)", org: null, start: null, end: null },
      { title: "Bloomberg Market Concepts", org: null, start: "2017", end: null },
    ],
    skills: ["Financial Modeling", "Valuation", "Excel", "Python", "SQL", "Bloomberg Terminal", "Capital Markets"],
  },
  {
    id: "07-teacher-education", format: "txt", tags: ["non-tech"],
    contact: c("Grace Halloway", "grace.halloway@example.com", "(614) 555-0128", null, null, null,
      "Columbus, OH", "Columbus", "OH"),
    roles: [
      { employer: "Westlake High School", title: "Assistant Principal", start: "2021-08", end: null },
      { employer: "Westlake High School", title: "Chemistry Teacher", start: "2014-08", end: "2021-07" },
      { employer: "Cedar Valley Middle School", title: "Science Teacher (Americorps)", start: "2012-08", end: "2014-07" },
    ],
    education: [
      { school: "Ohio State University", degree: "M.Ed. in Educational Leadership", start: "2019", end: "2021" },
      { school: "Denison University", degree: "B.A. in Chemistry", start: "2008", end: "2012" },
    ],
    certifications: [
      { title: "Ohio Principal License (5-12)", org: null, start: "2021", end: "2026" },
      { title: "Ohio Teaching License, Chemistry (7-12)", org: null, start: null, end: null },
    ],
    skills: ["Instructional Leadership", "Curriculum Development", "Budget Management", "Restorative Justice", "Google Workspace", "PowerSchool"],
  },
  {
    id: "08-season-dates", format: "txt", tags: ["dates"],
    contact: c("Priya Natarajan", "priya.natarajan@example.com", "(858) 555-0165", null, "https://github.com/pnatarajan",
      null, "San Diego, CA", "San Diego", "CA"),
    roles: [
      { employer: "Copperline Health", title: "Data Analyst", start: "2023-06", end: null },
      { employer: "Fernwood Software", title: "Product Analytics Intern", start: "2023", end: null },
      { employer: "UC San Diego, Rady School", title: "Research Assistant", start: "2021", end: "2023" },
      { employer: "Northgate Outfitters", title: "Marketing Coordinator", start: "2021-01", end: "2021-08" },
    ],
    education: [{ school: "UC San Diego", degree: "B.A. in Economics, Minor in Statistics", start: "2018", end: "2022" }],
    certifications: [{ title: "Certificate in Data Analytics", org: "San Diego Extension Program", start: "2022", end: null }],
    skills: ["SQL", "Python", "Tableau", "R", "Stata", "Excel", "A/B Testing"],
  },
  {
    id: "09-overlapping-concurrent", format: "txt", tags: ["concurrent"],
    contact: c("Jonas Weber", "jonas.weber@example.com", "(720) 555-0192", "https://linkedin.com/in/jonasweber",
      null, "https://jonasweber.dev", "Denver, CO", "Denver", "CO"),
    roles: [
      { employer: "Trailmix Software", title: "Founder & CEO", start: "2024-01", end: null },
      { employer: "Ridgeline Interactive", title: "Senior Backend Engineer", start: "2021-11", end: null },
      { employer: "Ridgeline Interactive", title: "Backend Engineer", start: "2020-03", end: "2021-11" },
      { employer: "Arbor & Lane Consulting", title: "Software Engineer", start: "2018-08", end: "2020-02" },
      { employer: "Haze Studio", title: "Junior Developer", start: "2017-06", end: "2018-07" },
    ],
    education: [{ school: "University of Colorado Boulder", degree: "B.S. in Computer Science", start: "2013", end: "2017" }],
    certifications: [],
    skills: ["Go", "Ruby on Rails", "JavaScript", "Redis", "MySQL", "PHP", "PostgreSQL", "Product Management"],
  },
  {
    id: "10-employer-product-names", format: "txt", tags: ["employer-confusion"],
    contact: c("Sofia Reyes", "sofia.reyes@example.com", "(425) 555-0103", "https://linkedin.com/in/sofiareyes",
      null, null, "Bellevue, WA", "Bellevue", "WA"),
    roles: [
      { employer: "Google", title: "Cloud Infrastructure Engineer", start: "2022-02", end: null },
      { employer: "Microsoft", title: "Site Reliability Engineer", start: "2019-07", end: "2022-01" },
      { employer: "Amazon Web Services", title: "Cloud Support Engineer", start: "2017-09", end: "2019-06" },
      { employer: "Lakeview Systems", title: "Software Engineer", start: "2016-07", end: "2017-08" },
    ],
    education: [{ school: "University of Washington", degree: "B.S. in Computer Engineering", start: "2012", end: "2016" }],
    certifications: [
      { title: "Google Cloud Certified Professional Cloud Architect", org: null, start: "2023", end: null },
      { title: "AWS Certified SysOps Administrator - Associate", org: null, start: "2018", end: null },
      { title: "Certified Kubernetes Administrator (CKA)", org: null, start: "2020", end: null },
    ],
    skills: ["Kubernetes", "Terraform", "Go", "Java", "Prometheus", "Grafana", "AWS", "Google Cloud", "Azure"],
  },
  {
    id: "11-bullets-only-skills", format: "txt", tags: ["skills-in-bullets"],
    contact: c("Ethan Kowalski", "ethan.kowalski@example.com", "(608) 555-0171", null, "https://github.com/ekowalski",
      null, "Madison, WI", "Madison", "WI"),
    roles: [
      { employer: "Timberline Data", title: "Backend Engineer", start: "2023-01", end: null },
      { employer: "Timberline Data", title: "Software Engineer", start: "2021-01", end: "2022-12" },
      { employer: "Pivotal Games", title: "QA Engineer", start: "2019-05", end: "2020-12" },
    ],
    education: [{ school: "University of Wisconsin-Madison", degree: "B.S. in Computer Science", start: "2015", end: "2019" }],
    certifications: [{ title: "Certified Kubernetes Application Developer (CKAD)", org: null, start: "2022", end: null }],
    skills: ["Kafka", "Flink", "Rust", "PostgreSQL", "Go", "gRPC", "OpenTelemetry", "Python", "pytest"],
  },
  {
    id: "12-education-vs-certs", format: "txt", tags: ["education-vs-certs"],
    contact: c("Lena Fischer", "lena.fischer@example.com", "(404) 555-0126", "https://linkedin.com/in/lenafischer",
      null, null, "Atlanta, GA", "Atlanta", "GA"),
    roles: [
      { employer: "Magnolia Freight", title: "Business Analyst", start: "2022-02", end: null },
      { employer: "AWS re/Start Program", title: "Data Analytics Resident", start: "2021-06", end: "2021-12" },
      { employer: "Harbor Street Dental", title: "Office Manager", start: "2018-06", end: "2021-05" },
    ],
    education: [{ school: "Georgia State University", degree: "B.A. in Economics", start: "2014", end: "2018" }],
    certifications: [
      { title: "AWS Certified Cloud Practitioner", org: null, start: "2022", end: null },
      { title: "Google Data Analytics Professional Certificate", org: null, start: "2021", end: null },
    ],
    skills: ["SQL", "Python", "Power BI", "Tableau", "Excel"],
  },
  {
    id: "13-contact-variants", format: "txt", tags: ["contact"],
    contact: c("Nadia Petrov", "nadia.petrov@example.com", "(646) 555-0188", "https://linkedin.com/in/nadiapetrov",
      "https://github.com/npetrov", "https://nadiapetrov.me", "Brooklyn, NY", "Brooklyn", "NY"),
    roles: [
      { employer: "Hartwell Manufacturing", title: "Accounting Manager", start: "2021-04", end: null },
      { employer: "Bloomfield Retail Group", title: "Senior Accountant", start: "2018-07", end: "2021-03" },
      { employer: "Bloomfield Retail Group", title: "Staff Accountant", start: "2016-08", end: "2018-06" },
    ],
    education: [{ school: "Baruch College", degree: "B.S. in Accounting", start: "2012", end: "2016" }],
    certifications: [
      { title: "Certified Public Accountant (CPA), New York", org: null, start: "2018", end: null },
      { title: "Excel Expert Certification", org: "Microsoft", start: "2020", end: null },
    ],
    skills: ["NetSuite", "Excel", "SQL", "SAP", "ASC 842", "Month-End Close"],
  },
  {
    id: "14-academic-cv", format: "txt", tags: ["structure"],
    contact: c("Ian Osei", "ian.osei@example.com", "(313) 555-0114", null, null, "https://ianosei.example.com",
      "Ann Arbor, MI", "Ann Arbor", "MI"),
    roles: [
      { employer: "University of Michigan, EECS", title: "Postdoctoral Research Fellow", start: "2024-09", end: null },
      { employer: "University of Michigan, CSE", title: "Graduate Research Assistant", start: "2019-09", end: "2024-08" },
      { employer: "Westgate Cloud", title: "Software Engineering Intern", start: "2022-05", end: "2022-08" },
    ],
    education: [
      { school: "University of Michigan", degree: "Ph.D. in Computer Science and Engineering", start: "2019", end: "2024" },
      { school: "University of Michigan", degree: "M.S. in Computer Science", start: null, end: "2019" },
      { school: "Kwame Nkrumah University", degree: "B.Eng. in Computer Engineering", start: "2014", end: "2018" },
    ],
    certifications: [],
    skills: ["Python", "PyTorch", "CUDA", "Kubernetes", "Linux", "C++", "Distributed Systems"],
  },
  {
    id: "15-no-sections", format: "txt", tags: ["structure", "non-tech"],
    contact: c("Walter Briggs", "walter.briggs@example.com", "(713) 555-0157", null, null, null,
      "Houston TX", "Houston", "TX"),
    roles: [
      { employer: "Sabine Field Services", title: "Operations Manager", start: "2018", end: null },
      { employer: "Sabine Field Services", title: "Field Supervisor", start: "2013", end: "2018" },
      { employer: "Gulfline Energy", title: "Rig Operator", start: "2009", end: "2013" },
    ],
    education: [],
    certifications: [
      { title: "H2S/Well Control", org: "IADC", start: "2015", end: null },
      { title: "OSHA 30", org: null, start: "2016", end: null },
    ],
    skills: [],
  },
  {
    id: "16-weird-dates", format: "txt", tags: ["dates", "skills-in-bullets"],
    contact: c("Maya Lindqvist", "maya.lindqvist@example.com", "(303) 555-0163", null, null, null,
      "Denver, CO", "Denver", "CO"),
    roles: [
      { employer: "Fjord Health", title: "Product Designer", start: "2023-09", end: null },
      { employer: "Lark & Co Studio", title: "UI Designer", start: "2021", end: "2023-09" },
      { employer: "Pinehill Media", title: "Junior Designer", start: "2020-01", end: "2021" },
      { employer: "Pinehill Media", title: "Graphic Design Intern", start: "2019-06", end: "2019-08" },
      { employer: "Self-employed", title: "Freelance Illustrator", start: "2018-09", end: "2019-12" },
    ],
    education: [{ school: "Rocky Mountain College of Art + Design", degree: "B.F.A. in Graphic Design", start: "2015", end: "2019" }],
    certifications: [{ title: "Nielsen Norman Group UX Certification", org: null, start: "2022", end: null }],
    skills: ["Figma"],
  },
  {
    id: "17-retail-operations", format: "txt", tags: ["non-tech"],
    contact: c("Rosa Delgado", "rosa.delgado@example.com", "(602) 555-0149", "https://linkedin.com/in/rosadelgado",
      null, null, "Phoenix, AZ", "Phoenix", "AZ"),
    roles: [
      { employer: "Sunbelt Home Goods", title: "Store Manager", start: "2020-03", end: null },
      { employer: "Sunbelt Home Goods", title: "Assistant Store Manager", start: "2017-06", end: "2020-03" },
      { employer: "Copperline Hardware", title: "Department Supervisor, Home Improvement", start: "2013-08", end: "2017-05" },
      { employer: "Copperline Hardware", title: "Sales Associate", start: "2012-06", end: "2013-08" },
    ],
    education: [{ school: "Central High School", degree: "High School Diploma", start: null, end: "2012" }],
    certifications: [
      { title: "OSHA 30", org: null, start: "2019", end: null },
      { title: "ServSafe Food Handler", org: null, start: "2021", end: null },
    ],
    skills: ["Retail Operations", "Inventory Management", "Scheduling", "Visual Merchandising", "Square", "Toast"],
  },
  {
    id: "18-restaurant-management", format: "txt", tags: ["non-tech", "dates"],
    contact: c("Miles Foster", "miles.foster@example.com", "(504) 555-0138", null, null, null,
      "New Orleans, LA", "New Orleans", "LA"),
    roles: [
      { employer: "Bayou Brau Kitchen & Bar", title: "General Manager", start: "2022-02", end: null },
      { employer: "Crescent City Hospitality Group", title: "Assistant General Manager", start: "2019-04", end: "2022-01" },
      { employer: "The Tin Roof", title: "Bar Manager", start: "2016-06", end: "2019-03" },
      { employer: "The Tin Roof", title: "Bartender", start: "2014-08", end: "2016-06" },
    ],
    education: [{ school: "University of New Orleans", degree: "B.A. in Hospitality Management", start: "2010", end: "2014" }],
    certifications: [
      { title: "ServSafe Manager", org: null, start: null, end: "2027-08" },
      { title: "Louisiana Responsible Vendor Permit", org: null, start: "2015", end: null },
    ],
    skills: ["P&L Management", "Scheduling", "Toast", "Wine and Spirits Knowledge", "Staff Training"],
  },
  {
    id: "19-markdown-resume", format: "md", tags: ["structure"],
    contact: c("Ines Moreau", "ines.moreau@example.com", "(857) 555-0168", "https://linkedin.com/in/inesmoreau",
      "https://github.com/inesmoreau", null, "Boston, MA", "Boston", "MA"),
    roles: [
      { employer: "Everline Software", title: "Senior Data Scientist", start: "2022-04", end: null },
      { employer: "Beacon Mutual", title: "Data Scientist", start: "2019-07", end: "2022-04" },
      { employer: "Beacon Mutual", title: "Data Analyst", start: "2018-06", end: "2019-07" },
    ],
    education: [
      { school: "University of Massachusetts Amherst", degree: "M.S. in Statistics", start: "2016", end: "2018" },
      { school: "Smith College", degree: "B.A. in Mathematics", start: "2012", end: "2016" },
    ],
    certifications: [],
    skills: ["Python", "R", "SQL", "XGBoost", "Kafka", "SAS", "Tableau", "dbt", "Snowflake"],
  },
  {
    id: "20-dense-one-paragraph", format: "txt", tags: ["structure"],
    contact: c("Caleb Osei-Bonsu", "caleb.ob@example.com", "(919) 555-0122", "https://linkedin.com/in/calebob",
      null, null, "Durham, NC", "Durham", "NC"),
    roles: [
      { employer: "Quillon Pay", title: "Principal Engineer", start: "2021-03", end: null },
      { employer: "Quillon Pay", title: "Senior Software Engineer", start: "2018-06", end: "2021-03" },
      { employer: "Brightbank", title: "Software Engineer", start: "2016-07", end: "2018-06" },
      { employer: "Brightbank", title: "Software Engineer", start: "2014-08", end: "2016-07" },
    ],
    education: [{ school: "North Carolina State University", degree: "B.S. in Computer Science", start: "2010", end: "2014" }],
    certifications: [{ title: "AWS Certified Developer - Associate", org: null, start: "2019", end: null }],
    skills: ["Java", "Kotlin", "SQL", "Kafka", "PostgreSQL", "Redis", "Event Sourcing", "Payments"],
  },
  {
    id: "21-promotions-same-employer", format: "txt", tags: ["concurrent"],
    contact: c("Owen Takahashi", "owen.takahashi@example.com", "(206) 555-0193", null, "https://github.com/otakahashi",
      null, "Seattle, WA", "Seattle", "WA"),
    roles: [
      { employer: "Meridian Cloud", title: "Senior Software Engineer", start: "2022-04", end: null },
      { employer: "Meridian Cloud", title: "Software Engineer", start: "2019-05", end: "2022-04" },
      { employer: "Cascadia Robotics", title: "Software Engineer", start: "2016-08", end: "2019-05" },
    ],
    education: [{ school: "University of Washington", degree: "B.S. in Electrical Engineering", start: "2012", end: "2016" }],
    certifications: [
      { title: "Certified Kubernetes Administrator (CKA)", org: null, start: "2021", end: null },
      { title: "AWS Certified Developer - Associate", org: null, start: "2019", end: null },
    ],
    skills: ["Go", "C++", "Kubernetes", "Terraform", "MQTT", "PostgreSQL", "Redis", "Prometheus"],
  },
  {
    id: "22-public-policy", format: "txt", tags: [],
    contact: c("Harper Quinn", "harper.quinn@example.com", "(202) 555-0174", "https://linkedin.com/in/harperquinn",
      null, null, "Washington, DC", "Washington", "DC"),
    roles: [
      { employer: "Office of State Senator R. Whitfield", title: "Legislative Aide, Health Policy", start: "2023-01", end: null },
      { employer: "Potomac Health Nonprofit", title: "Program Coordinator", start: "2020-08", end: "2022-12" },
      { employer: "National Association of Community Health Centers", title: "Health Policy Intern", start: "2019-06", end: "2019-08" },
      { employer: "Whitcomb & Grady LLP", title: "Paralegal", start: "2017-07", end: "2019-06" },
    ],
    education: [
      { school: "Georgetown University", degree: "M.P.P. in Health Policy", start: "2019", end: "2021" },
      { school: "Howard University", degree: "B.A. in Political Science", start: "2013", end: "2017" },
    ],
    certifications: [],
    skills: ["Policy Analysis", "Grant Management", "Stakeholder Engagement", "Tableau", "Legislative Research"],
  },
  {
    id: "23-twocolumn", format: "pdf", tags: ["layout"],
    contact: c("Lena Voss", "lenavoss@example.com", "(415) 555-0127", "https://linkedin.com/in/lenavoss",
      null, null, "San Francisco, CA", "San Francisco", "CA"),
    roles: [
      { employer: "Redwood Analytics", title: "Senior Product Manager", start: "2021-06", end: null },
      { employer: "Clearwater Health", title: "Product Manager", start: "2018-07", end: "2021-06" },
      { employer: "Brightline Tools", title: "Associate Product Manager", start: "2016", end: "2018" },
    ],
    education: [{ school: "UC Davis", degree: "B.A. in Economics", start: "2015", end: "2019" }],
    certifications: [],
    skills: ["SQL", "Tableau", "Amplitude", "Figma", "Roadmapping", "A/B Testing"],
  },
  {
    id: "24-headers-footers", format: "pdf", tags: ["layout", "noise"],
    contact: c("Harper Lane", "harper.lane@example.com", "(202) 555-0174", null, null, null,
      "Washington, DC", "Washington", "DC"),
    roles: [
      { employer: "Pinnacle Aerospace", title: "Senior Systems Engineer", start: "2021-01", end: null },
      { employer: "Pinnacle Aerospace", title: "Systems Engineer", start: "2018-07", end: "2021-01" },
      { employer: "Corvid Instruments", title: "Embedded Engineer", start: "2016", end: "2018" },
    ],
    education: [{ school: "Virginia Tech", degree: "B.S. in Aerospace Engineering", start: "2012", end: "2016" }],
    certifications: [
      { title: "CompTIA Security+", org: null, start: "2020", end: null },
      { title: "AWS Cloud Practitioner", org: null, start: "2021", end: null },
    ],
    skills: ["C++", "Python", "Linux", "MQTT", "Git"],
  },
  {
    id: "25-poor-text-layer", format: "pdf", tags: ["extraction", "layout"],
    contact: c("Owen Marsh", "owen.marsh@example.com", "(404) 555-0195", null, null, null,
      "Atlanta, GA", "Atlanta", "GA"),
    roles: [
      { employer: "Peachtree Logistics", title: "Data Engineer", start: "2022-03", end: null },
      { employer: "Holleran Media", title: "Analytics Engineer", start: "2020-06", end: "2022-02" },
      { employer: "Holleran Media", title: "Data Analyst", start: "2019", end: "2020" },
    ],
    education: [{ school: "Georgia Institute of Technology", degree: "B.S. in Statistics", start: "2015", end: "2019" }],
    certifications: [],
    skills: ["SQL", "Python", "dbt", "Snowflake", "Redshift", "Looker"],
  },
  {
    id: "26-scanned", format: "pdf", tags: ["extraction"], expectError: true,
    contact: noContact, roles: [], education: [], certifications: [], skills: [],
  },
  {
    id: "27-multipage-senior", format: "pdf", tags: ["layout", "noise", "concurrent"],
    contact: c("Priya Raghunathan", "priya.raghunathan@example.com", "(408) 555-0111", "https://linkedin.com/in/priyaraghunathan",
      "https://github.com/priyar", null, "San Jose, CA", "San Jose", "CA"),
    roles: [
      { employer: "Northstar Cloud", title: "Senior Engineering Manager", start: "2022-03", end: null },
      { employer: "Northstar Cloud", title: "Engineering Manager", start: "2020-01", end: "2022-03" },
      { employer: "Northstar Cloud", title: "Staff Software Engineer", start: "2018", end: "2020-01" },
      { employer: "Trellis Data", title: "Software Engineer", start: "2015-07", end: "2018" },
    ],
    education: [
      { school: "San Jose State University", degree: "M.S. in Computer Science", start: "2013", end: "2015" },
      { school: "UC Santa Cruz", degree: "B.S. in Computer Science", start: "2009", end: "2013" },
    ],
    certifications: [{ title: "Certified Kubernetes Administrator (CKA)", org: null, start: "2021", end: null }],
    skills: ["Go", "Python", "PostgreSQL", "RocksDB", "Airflow", "Kubernetes", "Terraform"],
  },
  {
    id: "28-classic-docx", format: "docx", tags: ["layout"],
    contact: c("Ava Robinson", "ava.robinson@example.com", "(312) 555-0161", null, null, null,
      "Chicago, IL", "Chicago", "IL"),
    roles: [
      { employer: "Fieldbrook Gear", title: "Marketing Manager", start: "2021-05", end: null },
      { employer: "Fieldbrook Gear", title: "Marketing Specialist", start: "2018-08", end: "2021-05" },
      { employer: "Lakeview Apparel", title: "Marketing Coordinator", start: "2016-06", end: "2018-08" },
    ],
    education: [{ school: "DePaul University", degree: "B.A. in Marketing", start: "2012", end: "2016" }],
    certifications: [],
    skills: ["Paid Social", "SEO", "Google Ads", "Mailchimp", "Analytics"],
  },
  {
    id: "29-layout-table-docx", format: "docx", tags: ["layout"],
    contact: c("Marcus Adeyemi", "marcus.adeyemi@example.com", "(773) 555-0182", null, null, null,
      "Chicago, IL", "Chicago", "IL"),
    roles: [
      { employer: "Wicker Park Retail", title: "Analytics Engineer", start: "2022-02", end: null },
      { employer: "Wicker Park Retail", title: "Data Analyst", start: "2020-09", end: "2022-02" },
      { employer: "Bridgeway Health", title: "Data Analyst", start: "2018-07", end: "2020-09" },
    ],
    education: [{ school: "University of Illinois Chicago", degree: "B.S. in Information Systems", start: "2014", end: "2018" }],
    certifications: [{ title: "Google Cloud Certified Professional Data Engineer", org: null, start: "2023", end: null }],
    skills: ["Python", "SQL", "Airflow", "Snowflake", "dbt", "Git", "Tableau"],
  },
  {
    // One wrapped line per bullet, " . " between fields, a research section with a post and a paper, and tools only the
    // skills list spells out.
    id: "30-hanging-bullets", format: "pdf", tags: ["layout", "links"],
    contact: c("Tessa Marlowe", "tessa.marlowe@example.com", "(510) 555-0148", null, null, null, "Oakland, CA", "Oakland", "CA"),
    roles: [
      { employer: "Copperline Support", title: "Machine Learning Engineer", start: "2024-03", end: "2025-06" },
      { employer: "Birchway Labs", title: "Data Science Intern", start: "2023-05", end: "2023-08" },
      { employer: "Lakeshore Institute of Technology", title: "Graduate Researcher", start: "2025-09", end: "2025-12" },
    ],
    education: [
      { school: "Lakeshore Institute of Technology", degree: "M.S. Computer Science", start: "2024-08", end: "2026-05" },
      { school: "Eastfield University", degree: "B.Tech. Information Science", start: "2020-08", end: "2024-05" },
    ],
    certifications: [],
    skills: ["Python", "TypeScript", "Rust", "SQL", "LiteLLM", "AWS Bedrock", "AWS", "MCP", "XGBoost", "Qdrant", "Meilisearch", "BM25", "SageMaker", "Docker", "FastAPI", "SQLite", "LLMs"],
    links: {
      projects: [
        { name: "Kiln", description: "Safety Checks for Batch Jobs", ownership: "owner", url: "https://kiln.example.dev", skills: ["Rust", "SQLite", "MCP"] },
        { name: "Tern", description: "Search Over Old Manuals", ownership: null, url: "https://ternsearch.example.org", skills: ["Python", "Meilisearch", "Qdrant", "BM25"] },
      ],
      publications: [{ title: "Sparse Gates for Small Vision Models", year: "2025" }],
      results: [
        { text: "Cut p95 latency from 6s to 2s by owning the LLM request router for support chat: 20K requests/day across 2 models on AWS Bedrock and SageMaker, with LiteLLM fallback.", parent: "Machine Learning Engineer", org: "Copperline Support", skills: ["LLMs", "AWS", "AWS Bedrock", "SageMaker", "LiteLLM"] },
        { text: "Cut monthly model spend from $30K to $21K with prompt caching.", parent: "Machine Learning Engineer", org: "Copperline Support", skills: [] },
        { text: "Shipped 3 XGBoost churn classifiers (0.84 AUC, 9,000 accounts).", parent: "Data Science Intern", org: "Birchway Labs", skills: ["XGBoost"] },
        { text: "Built a crowd simulation that logged 80,000 agent steps to train a small world model; agents learned to queue with zero hand-written rules.", parent: "Graduate Researcher", org: "Lakeshore Institute of Technology", skills: [] },
        { text: "Checks 4,000 batch jobs/day against fail-closed rules in 2 ms.", parent: "Kiln", org: null, skills: [] },
        { text: "Serves BM25 and semantic search over 12,000 scanned manuals.", parent: "Tern", org: null, skills: ["BM25"] },
      ],
    },
  },
  {
    // The same facts about projects written six different ways.
    id: "31-messy-projects", format: "txt", tags: ["structure", "links"],
    contact: c("Omar Lindqvist", "omar.lindqvist@example.com", null, null, null, null, "Denver, CO", "Denver", "CO"),
    roles: [{ employer: "Slate River Software", title: "Software Engineer", start: "2022-01", end: null }],
    education: [{ school: "Mesa State University", degree: "B.S. Computer Science", start: "2017", end: "2021" }],
    certifications: [],
    skills: ["TypeScript", "Python", "Go", "Svelte", "Hono", "DuckDB", "Temporal", "PostgreSQL", "React", "Redis"],
    links: {
      projects: [
        { name: "Plover", description: "Shift Planner for Small Clinics", ownership: "owner", url: "https://plover.example.app", skills: ["TypeScript", "Svelte", "Hono"] },
        { name: "Quarry", description: null, ownership: null, url: null, skills: ["Python", "DuckDB"] },
        { name: "Sandpiper", description: "Job Queue Dashboard", ownership: "lead", url: "https://github.com/example/sandpiper", skills: ["React", "Redis", "Temporal"] },
        { name: "Fennel", description: "a recipe scaler that runs offline", ownership: null, url: null, skills: [] },
      ],
      publications: [],
      results: [
        { text: "Moved billing jobs to Temporal and cut failed runs 35%.", parent: "Software Engineer", org: "Slate River Software", skills: ["Temporal"] },
        { text: "Used by 14 clinics to plan 900 shifts a month.", parent: "Plover", org: null, skills: [] },
        { text: "Scans 2 GB of logs in 3 seconds with DuckDB.", parent: "Quarry", org: null, skills: ["DuckDB"] },
        { text: "Cut time to find a stuck job from 20 minutes to 2 minutes.", parent: "Sandpiper", org: null, skills: [] },
      ],
    },
  },
  {
    // A plain list of citations: quoted, author-first, wrapped and bulleted.
    id: "32-publication-list", format: "txt", tags: ["structure", "links"],
    contact: c("Dr. Ines Falk", "ines.falk@example.com", null, null, null, null, "Madison, WI", "Madison", "WI"),
    roles: [
      { employer: "Lindenwood University", title: "Research Associate", start: "2021-09", end: null },
      { employer: "Harbor Sensing Lab", title: "Research Assistant", start: "2019-01", end: "2021-08" },
    ],
    education: [{ school: "Lindenwood University", degree: "Ph.D. Electrical Engineering", start: "2016", end: "2021" }],
    certifications: [],
    skills: ["MATLAB", "Python", "PyTorch"],
    links: {
      projects: [],
      publications: [
        { title: "Low-Power Sensing for River Gauges", year: "2023" },
        { title: "Calibrating cheap flow meters with learned residuals", year: "2022" },
        { title: "A field study of battery-free loggers in cold and very remote mountain streams", year: "2020" },
      ],
      results: [{ text: "Reduced sensor power draw 45% on 60 river gauges.", parent: "Research Associate", org: "Lindenwood University", skills: [] }],
    },
  },
  {
    // Two stints at one employer, the same result wording at two employers, and wrapped lines that start with a capital.
    id: "33-tangled-links", format: "txt", tags: ["concurrent", "links"],
    contact: c("Paolo Reyes", "paolo.reyes@example.com", null, null, null, null, "Tucson, AZ", "Tucson", "AZ"),
    roles: [
      { employer: "Saguaro Freight", title: "Senior Data Engineer", start: "2022-04", end: null },
      { employer: "Saguaro Freight", title: "Data Engineer", start: "2019-02", end: "2022-03" },
      { employer: "Pinyon Bank", title: "Data Analyst", start: "2017-06", end: "2019-01" },
    ],
    education: [],
    certifications: [],
    skills: ["Python", "SQL", "Dagster", "Airflow", "Snowflake", "Kafka", "PostgreSQL"],
    links: {
      projects: [],
      publications: [],
      results: [
        { text: "Cut nightly load time 50%.", parent: "Senior Data Engineer", org: "Saguaro Freight", skills: [] },
        { text: "Moved 220 pipelines from Airflow to Dagster with help from the Finance Data team, saving 12 hours a week.", parent: "Senior Data Engineer", org: "Saguaro Freight", skills: ["Airflow", "Dagster"] },
        { text: "Streamed 3 million shipment events a day through Kafka into Snowflake.", parent: "Data Engineer", org: "Saguaro Freight", skills: ["Kafka", "Snowflake"] },
        { text: "Cut nightly load time 50%.", parent: "Data Analyst", org: "Pinyon Bank", skills: [] },
      ],
    },
  },
  // 34 and 35 were written after the parser was changed for 30-33, to see how it did on layouts it was not tuned for.
  // Their first scores are in docs/eval/resume-parsing-run3.md; the gaps they showed were then fixed.
  {
    id: "34-stack-lines", format: "txt", tags: ["structure", "links"],
    contact: c("Nadia Okoro", "nadia.okoro@example.com", null, null, null, null, "Portland, OR", "Portland", "OR"),
    roles: [
      { employer: "Fernhill Energy", title: "Backend Engineer", start: "2023-06", end: null },
      { employer: "Dovetail Maps", title: "Junior Engineer", start: "2021-07", end: "2023-05" },
    ],
    education: [{ school: "Cascade State University", degree: "B.S. in Computer Science", start: "2017", end: "2021" }],
    certifications: [],
    skills: ["Kotlin", "Python", "SQL", "Ktor", "Pulumi", "ClickHouse", "Grafana", "LangGraph"],
    links: {
      projects: [
        { name: "Heron", description: null, ownership: null, url: "https://github.com/example/heron", skills: ["Kotlin", "Ktor"] },
        { name: "Lantern", description: null, ownership: null, url: null, skills: ["Python", "LangGraph"] },
      ],
      publications: [{ title: "Tile Caching for Offline Maps", year: "2022" }, { title: "Measuring Map Drift", year: "2021" }],
      results: [
        { text: "Migrated the metering store to ClickHouse, cutting query time from 9s to 800ms", parent: "Backend Engineer", org: "Fernhill Energy", skills: ["ClickHouse"] },
        { text: "Wrote Pulumi modules used by 6 teams", parent: "Backend Engineer", org: "Fernhill Energy", skills: ["Pulumi"] },
        { text: "Reduced map tile errors by 70% by adding Grafana alerts", parent: "Junior Engineer", org: "Dovetail Maps", skills: ["Grafana"] },
        { text: "Relays 5,000 webhooks per minute on one small server", parent: "Heron", org: null, skills: [] },
        { text: "Answers 80% of building permit questions without a person", parent: "Lantern", org: null, skills: [] },
      ],
    },
  },
  {
    id: "35-dash-bullets", format: "pdf", tags: ["layout", "links"],
    contact: c("Hugo Brandt", "hugo.brandt@example.com", null, null, null, null, "Austin, TX", "Austin", "TX"),
    roles: [
      { employer: "Mesquite Robotics", title: "Senior Firmware Engineer", start: "2021-02", end: null },
      { employer: "Calder Instruments", title: "Firmware Engineer", start: "2018-06", end: "2021-01" },
    ],
    education: [{ school: "Llano State University", degree: "B.S. Electrical Engineering", start: null, end: "2018" }],
    certifications: [],
    skills: ["C", "C++", "Rust", "Zephyr", "FreeRTOS", "Python"],
    links: {
      projects: [{ name: "Tinybus", description: "CAN bus logger for old cars", ownership: "owner", url: null, skills: ["Rust"] }],
      publications: [],
      results: [
        { text: "Led the move of 11 products from FreeRTOS to Zephyr, which cut the time to bring up a new board from 6 weeks to 9 days.", parent: "Senior Firmware Engineer", org: "Mesquite Robotics", skills: ["FreeRTOS", "Zephyr"] },
        { text: "Lowered field returns 30% with a Python test rig that replays recorded motor faults.", parent: "Senior Firmware Engineer", org: "Mesquite Robotics", skills: ["Python"] },
        { text: "Halved boot time to 400 ms.", parent: "Firmware Engineer", org: "Calder Instruments", skills: [] },
        { text: "Logged 1,200 hours of driving data across 9 cars.", parent: "Tinybus", org: null, skills: [] },
      ],
    },
  },
];

export const GT_BY_ID = new Map(GROUND_TRUTH.map((g) => [g.id, g]));
