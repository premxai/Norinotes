/**
 * Made-up people and made-up postings for scripts/eval/resume-quality.mts. Nobody here exists: names, employers, schools
 * and numbers are invented, addresses use example.com and phone numbers the 555-01xx range. Each person has at least one
 * posting that fits and one with must-haves they clearly lack (`lacks`), so honest gaps can be checked.
 */
export type Posting = {
  id: string; title: string; company: string; location: string; text: string;
  /** Must-haves this person does not have: they must be told, and none may appear on the resume. */
  lacks: string[];
};
export type Person = {
  id: string; label: string;
  /** Jobs on the resume: more on the page is a repeat, fewer is a hidden gap. */
  jobs: number;
  resume: string; postings: Posting[];
};

export const PEOPLE: Person[] = [
  {
    id: "ai-engineer", label: "AI engineer, 5 years, accents in the name", jobs: 2,
    resume: `Łukasz Müller-Çelik
Seattle, WA | (206) 555-0142 | lukasz.mc@example.com | linkedin.com/in/lukasz-mc-example | github.com/lukasz-mc-example

SUMMARY
Engineer building retrieval and language model features for support software.

EXPERIENCE
Brightpath Support, Seattle, WA
Senior Machine Learning Engineer | Mar 2023 - Present
- Built a retrieval-augmented question answering service in Python and FastAPI over 2.4M help articles, answering 38% of tickets without an agent
- Fine-tuned Llama 3 with LoRA for intent routing, raising accuracy from 81% to 91% on a 5,000 ticket test set
- Set up an offline evaluation suite with 1,200 labelled questions that blocks a release when faithfulness drops
- Cut inference cost by 44% by moving batch jobs to vLLM and caching prompts in Redis
- Help the platform team keep the vector index in pgvector healthy

Nordwave Analytics, Portland, OR
Machine Learning Engineer | Jun 2020 - Feb 2023
- Trained gradient boosting models in scikit-learn to forecast churn for 140 business customers
- Moved training pipelines from cron to Airflow, cutting failed runs from 9 a month to 1
- Wrote feature tests in pytest and reviewed pull requests for a team of 6

PROJECTS
Café Finder
- Built a small semantic search app over café reviews with sentence-transformers and Postgres

EDUCATION
University of Example, Seattle, WA
M.S. Computer Science | 2018 - 2020
Politechnika Przykładowa, Kraków
B.Eng. Informatics | 2014 - 2018

SKILLS
Languages: Python, SQL, TypeScript
ML: PyTorch, scikit-learn, Hugging Face, vLLM, LoRA
Tools: FastAPI, Airflow, Docker, Redis, PostgreSQL, pgvector, AWS`,
    postings: [
      {
        id: "llm", title: "Senior AI Engineer, LLM Applications", company: "Fernhill Labs", location: "Seattle, WA", lacks: [],
        text: `Fernhill Labs builds writing tools for insurance teams. We are hiring a Senior AI Engineer to own our LLM features.
What you will do
- Design and ship retrieval-augmented generation (RAG) features used by thousands of claims handlers
- Build evaluation pipelines that measure answer quality before every release
- Reduce latency and cost of model inference in production
What we need
- 4+ years of experience building machine learning systems in production
- Strong Python and experience serving models behind APIs (FastAPI or similar)
- Hands-on experience with RAG, embeddings and vector databases
- Experience fine-tuning open-weight language models
- Experience designing evaluations for LLM output
Nice to have
- PyTorch, vLLM
- Experience with AWS`,
      },
      {
        id: "mlplatform", title: "Machine Learning Platform Engineer", company: "Gridline Systems", location: "Remote, US", lacks: ["Kubernetes", "Terraform", "Go"],
        text: `Gridline Systems runs the ML platform for a network of energy retailers.
Responsibilities
- Operate training and serving infrastructure on Kubernetes across three regions
- Build self-service pipelines for 40 data scientists
Requirements
- 5+ years of software or ML infrastructure engineering
- Deep Kubernetes experience, including writing operators
- Infrastructure as code with Terraform
- Production services written in Go
- Python and workflow orchestration (Airflow or Dagster)
- Experience monitoring models in production
Preferred
- Feature stores such as Feast
- PostgreSQL`,
      },
    ],
  },
  {
    id: "nurse", label: "Registered nurse, 8 years", jobs: 2,
    resume: `RENÉE CASTAÑEDA, RN, BSN, CCRN
Columbus, OH 43085 · 614-555-0117 · renee.castaneda@example.com

PROFESSIONAL EXPERIENCE

Registered Nurse, Medical ICU
Lakeview Example Medical Center, Columbus, OH
August 2019 – Present
• Care for 2 critically ill patients per shift in a 24-bed medical ICU, including patients on ventilators, CRRT and vasopressor drips
• Precept new graduate nurses; 11 oriented since 2021
• Led a central line care project that lowered CLABSI from 2.1 to 0.6 per 1,000 line days in 12 months
• Serve as relief charge nurse about 4 shifts a month
• Document assessments, titrations and care plans in Epic

Registered Nurse, Telemetry
Maple Ridge Example Hospital, Dayton, OH
June 2016 – July 2019
• Managed 4 to 5 telemetry patients per shift on a 32-bed unit
• Recognised early signs of deterioration and activated the rapid response team
• Taught heart failure patients and families about medicines, diet and daily weights before discharge

EDUCATION
Bachelor of Science in Nursing, Example State University, 2016

LICENSES AND CERTIFICATIONS
Registered Nurse, State of Ohio, active
CCRN, AACN Certification Corporation, 2021 - 2027
ACLS and BLS, American Heart Association, valid through 2026

SKILLS
Ventilator management, CRRT, hemodynamic monitoring, vasoactive drips, Epic, patient education`,
    postings: [
      {
        id: "icu", title: "Registered Nurse - Surgical ICU (Nights)", company: "St. Brennan Example Health", location: "Columbus, OH", lacks: [],
        text: `St. Brennan Example Health seeks an experienced critical care nurse for our 20-bed Surgical ICU.
Responsibilities
- Provide total patient care to critically ill surgical patients at a 1:2 ratio
- Manage ventilated patients, titrate vasoactive drips and monitor hemodynamics
- Precept new staff and take part in unit quality improvement
Requirements
- Current Ohio RN license
- BSN required
- 2+ years of ICU experience
- BLS and ACLS
- Experience with continuous renal replacement therapy (CRRT)
Preferred
- CCRN certification
- Epic experience`,
      },
      {
        id: "casemanager", title: "RN Case Manager", company: "Harborlight Example Plan", location: "Columbus, OH", lacks: ["utilization review", "InterQual", "CCM"],
        text: `Harborlight Example Plan is looking for an RN Case Manager to coordinate care for members with chronic conditions.
Requirements
- Active RN license in Ohio
- 3+ years of clinical nursing experience
- 2+ years of case management or utilization review experience
- Working knowledge of InterQual or MCG criteria
- Certified Case Manager (CCM) required within 12 months
- Patient education and discharge planning
- Clear written documentation in an electronic health record`,
      },
    ],
  },
  {
    id: "accountant", label: "Staff accountant, 4 years", jobs: 2,
    resume: `Priyanka Oyelaran
Denver, CO | 303-555-0163 | priyanka.oyelaran@example.com

EXPERIENCE

Staff Accountant, Summit & Vale Manufacturing, Denver, CO
01/2022 - Present
- Own month-end close for 3 entities, cutting the close from 9 days to 5
- Prepare balance sheet reconciliations for 60+ accounts and clear items older than 30 days
- Prepare journal entries, accruals and prepaid schedules in NetSuite
- Support the annual audit by preparing PBC schedules; no material adjustments in 2 years
- Built an Excel model with Power Query that replaced 6 hours a week of manual data entry

Accounting Associate, Pinecrest Property Group, Boulder, CO
07/2020 - 12/2021
- Processed about 400 vendor invoices a month and ran weekly payment batches
- Reconciled 12 bank accounts monthly
- Filed sales tax returns in 4 states

EDUCATION
B.S. Accounting, Example University of Colorado, 2020

CERTIFICATIONS
CPA, Colorado, 2023

SKILLS
NetSuite, QuickBooks, Excel (Power Query, pivot tables), GAAP, month-end close, accruals, sales tax, account reconciliation`,
    postings: [
      {
        id: "senior", title: "Senior Accountant", company: "Bluefern Foods", location: "Denver, CO", lacks: ["public accounting"],
        text: `Bluefern Foods is a growing packaged food company. The Senior Accountant owns the close and supports the controller.
Requirements
- Bachelor's degree in Accounting
- CPA or CPA candidate
- 3+ years of accounting experience, including public accounting
- Strong knowledge of US GAAP
- Experience owning month-end close and balance sheet reconciliations
- NetSuite or similar ERP
- Advanced Excel
Responsibilities
- Lead month-end and year-end close
- Prepare audit schedules and work with external auditors
- Improve accounting processes`,
      },
      {
        id: "fpa", title: "FP&A Analyst", company: "Orchard Peak Software", location: "Denver, CO (Hybrid)", lacks: ["Adaptive Planning", "SaaS metrics", "SQL"],
        text: `Orchard Peak Software needs an FP&A Analyst to build budgets and forecasts for our SaaS business.
Requirements
- 2+ years in FP&A, corporate finance or accounting
- Budgeting, forecasting and variance analysis
- Knowledge of SaaS metrics such as ARR and net revenue retention
- Adaptive Planning or Anaplan
- SQL for pulling data from the warehouse
- Advanced Excel modelling
- Able to present results to department heads`,
      },
    ],
  },
  {
    id: "new-grad", label: "New graduate, one internship", jobs: 2,
    resume: `Tomás O'Brien-Ng
tomas.obrien.ng@example.com | 512-555-0109 | Austin, TX | github.com/tomas-obn-example

Education
Example State University, Austin, TX
Bachelor of Science in Computer Science, GPA 3.7    Aug 2022 - May 2026
Relevant coursework: Operating Systems, Databases, Algorithms, Computer Networks

Experience
Software Engineering Intern, Copperleaf Transit
May 2025 - Aug 2025
• Added a delay alerts page in React and TypeScript used by 14 dispatchers
• Wrote a Node.js job that loads bus positions into PostgreSQL every 30 seconds
• Fixed 23 bugs from the support backlog and added Jest tests for each

Teaching Assistant, Data Structures (CS 201)
Example State University, Jan 2025 - May 2025
• Held weekly office hours for 60 students and graded assignments in Java

Projects
Course Planner
• Built a web app in React and Flask that finds schedules without clashes; 300 students used it in its first term
Tiny Shell
• Wrote a Unix shell in C with pipes, redirection and job control

Skills
Java, Python, TypeScript, JavaScript, C, SQL, React, Node.js, Flask, PostgreSQL, Git, Linux`,
    postings: [
      {
        id: "swe1", title: "Software Engineer I (New Grad)", company: "Parcelbird", location: "Austin, TX", lacks: [],
        text: `Parcelbird helps small shops ship faster. Join as a new graduate engineer on our web team.
What we look for
- Bachelor's degree in Computer Science or a related field, graduating by summer 2026
- Experience with JavaScript or TypeScript and React
- Understanding of relational databases and SQL
- Internship or project experience building web applications
- Comfort writing automated tests
Bonus
- Node.js
- PostgreSQL`,
      },
      {
        id: "data", title: "Data Analyst, Early Career", company: "Mesa Verde Example Clinics", location: "Austin, TX", lacks: ["Tableau", "R", "statistics"],
        text: `Mesa Verde Example Clinics is hiring an early career Data Analyst to report on patient flow.
Requirements
- SQL, including joins and window functions
- Dashboards in Tableau or Power BI
- Statistics: hypothesis testing and regression
- R or Python for analysis
- Explaining findings to non-technical colleagues
Preferred
- Healthcare data experience`,
      },
    ],
  },
  {
    id: "career-changer", label: "Teacher moving into learning design or customer success", jobs: 3,
    resume: `Marisol Haverford-Quinn
Raleigh, NC | 919.555.0138 | marisol.hq@example.com | linkedin.com/in/marisol-hq-example

Professional Summary
High school science teacher with 9 years in the classroom, moving into workplace learning.

Work Experience

Science Teacher and Department Lead
Northfield Example High School, Raleigh, NC
Aug 2018 - Jun 2026
- Teach biology and chemistry to 130 students a year; pass rate on the state exam rose from 71% to 86% over three years
- Lead a department of 7 teachers and run monthly planning meetings
- Wrote a 24-lesson lab safety course in Google Classroom that the whole district now uses
- Trained 45 teachers to use Canvas during the move to online teaching in 2020
- Meet parents to agree support plans for students who are falling behind

Science Teacher
Carver Example Middle School, Durham, NC
Aug 2017 - Jun 2018
- Taught general science to 5 classes of 28 students

Learning Design Volunteer
Harvest Example Food Bank
Jan 2025 - Present
- Built 6 short e-learning modules in Articulate Storyline for 200 volunteers; onboarding time fell from 3 hours to 1

Education
Master of Education, Curriculum and Instruction, Example University, 2017
B.S. Biology, Example College, 2015

Skills
Curriculum design, facilitation, Canvas, Google Classroom, Articulate Storyline, assessment writing, public speaking`,
    postings: [
      {
        id: "id", title: "Instructional Designer", company: "Tallgrass Logistics", location: "Raleigh, NC", lacks: ["SCORM"],
        text: `Tallgrass Logistics is hiring an Instructional Designer to create training for warehouse and office staff.
Requirements
- 2+ years of experience in instructional design or curriculum development
- Hands-on experience with Articulate Storyline or Rise
- Experience with a learning management system (LMS)
- Knowledge of SCORM packaging
- Able to run needs analysis with subject matter experts
- Strong writing and facilitation skills
Responsibilities
- Design e-learning modules and live sessions
- Measure whether training works`,
      },
      {
        id: "csm", title: "Customer Success Manager, Education", company: "Lumen Desk", location: "Remote, US", lacks: ["Salesforce", "renewals", "quota"],
        text: `Lumen Desk sells classroom software to school districts.
You will
- Own a portfolio of 60 district accounts
- Run onboarding and training for teachers and administrators
- Drive renewals and expansion against a quarterly quota
Requirements
- 3+ years in customer success or account management
- Experience with Salesforce or Gainsight
- Track record of meeting renewal targets
- Confident presenter and trainer
- Experience working with K-12 schools`,
      },
    ],
  },
  {
    id: "senior-leader", label: "Engineering leader, 18 years, seven jobs", jobs: 7,
    resume: `DEVONTE ARMITAGE-SØRENSEN
Chicago, IL | 312-555-0175 | devonte.as@example.com | linkedin.com/in/devonte-as-example

EXPERIENCE

Director of Engineering | Halcyon Freight | Chicago, IL | 2021-04 - Present
- Lead 4 teams and 31 engineers building routing and billing software for 1,900 carriers
- Raised deploy frequency from twice a month to 15 times a week with trunk based development and feature flags
- Own a $6.2M yearly budget for people, cloud and vendors
- Cut AWS spend by 27% while order volume doubled
- Hired 14 engineers and 2 managers; regretted attrition fell from 18% to 6%
- Brought in on-call rotations and incident reviews; time to recovery fell from 3 hours to 35 minutes

Senior Engineering Manager | Quillon Payments | Chicago, IL | 2017-09 - 2021-03
- Managed 3 managers and 18 engineers across card processing and disputes
- Took the disputes product from idea to $4M in yearly revenue
- Led PCI DSS certification for the card processing platform
- Moved a Java monolith to 12 services on Kubernetes without planned downtime

Engineering Manager | Quillon Payments | Chicago, IL | 2015-02 - 2017-08
- Managed a team of 8 building merchant reporting in Java and React
- Started a mentoring programme that 20 engineers joined

Senior Software Engineer | Tidewater Health Systems | Milwaukee, WI | 2012-06 - 2015-01
- Built HL7 interfaces between 14 hospitals and a patient record system in Java
- Led the upgrade from Oracle 10g to PostgreSQL

Software Engineer | Marrow & Finch Insurance | Milwaukee, WI | 2010-03 - 2012-05
- Built claims screens in JavaScript and Java for 600 adjusters

Software Engineer | Ostrander Games | Madison, WI | 2008-08 - 2010-02
- Wrote tools in C++ and Python for level designers

Support Technician | Example University IT | Madison, WI | 2006-09 - 2008-07
- Answered 30 support calls a day for staff and students

EDUCATION
B.S. Computer Engineering, Example University of Wisconsin, 2008

CERTIFICATIONS
AWS Certified Solutions Architect - Professional, 2022

SKILLS
Engineering management, hiring, budgeting, AWS, Kubernetes, Java, PostgreSQL, React, incident management, PCI DSS`,
    postings: [
      {
        id: "director", title: "Director of Engineering, Platform", company: "Wrenfield Commerce", location: "Chicago, IL", lacks: ["Go"],
        text: `Wrenfield Commerce runs online shops for 8,000 merchants. The Director of Engineering, Platform leads the teams behind our infrastructure and developer tools.
Requirements
- 10+ years in software engineering and 5+ years managing managers
- Experience leading organisations of 25+ engineers
- Budget ownership
- Strong record of hiring and developing engineering leaders
- Experience running large systems on AWS and Kubernetes
- Improving reliability: on-call, incident management, SLOs
- Background in Go is a plus`,
      },
      {
        id: "vp-health", title: "VP Engineering, Clinical Software", company: "Bayberry Example Care", location: "Remote, US", lacks: ["FDA", "HIPAA", "machine learning"],
        text: `Bayberry Example Care makes clinical decision software for hospitals.
Requirements
- 15+ years of experience, including 5+ years leading engineering at a healthcare company
- Experience with FDA software as a medical device submissions
- HIPAA and HITRUST compliance
- Integrations with hospital systems using HL7 or FHIR
- Led teams delivering machine learning products
- Budget and vendor management
- Experience presenting to a board`,
      },
    ],
  },
  {
    id: "thin", label: "Warehouse worker, short resume, no numbers", jobs: 2,
    resume: `Jaylen Whitcombe
Memphis, TN
901-555-0126
jaylen.whitcombe@example.com

WORK HISTORY

Warehouse Associate
Riverbend Distribution, Memphis, TN
Feb 2024 - Present
Pick and pack orders with an RF scanner
Load and unload trailers
Trained two new hires

Forklift Operator
Dogwood Supply Co, Memphis, TN
Mar 2022 - Jan 2024
Drove sit-down and reach forklifts
Counted stock every week

EDUCATION
High school diploma, Example Central High School, 2021

CERTIFICATIONS
OSHA forklift certification, 2022`,
    postings: [
      {
        id: "lead", title: "Warehouse Shift Lead", company: "Cedarway Fulfillment", location: "Memphis, TN", lacks: ["WMS", "supervis"],
        text: `Cedarway Fulfillment needs a Shift Lead for our Memphis warehouse.
Requirements
- 2+ years of warehouse experience
- 1+ year supervising a team
- Forklift certification
- Experience with a warehouse management system (WMS) such as Manhattan
- Inventory counts and shipping accuracy
- Able to train new staff
- High school diploma or GED`,
      },
      {
        id: "forklift", title: "Reach Truck Operator", company: "Ironbark Cold Storage", location: "Memphis, TN", lacks: [],
        text: `Ironbark Cold Storage is hiring Reach Truck Operators.
Requirements
- 1+ year operating a reach truck or forklift
- Current forklift certification
- RF scanner experience
- Loading and unloading trailers
- Comfortable working in a cold warehouse
- High school diploma preferred`,
      },
    ],
  },
];
