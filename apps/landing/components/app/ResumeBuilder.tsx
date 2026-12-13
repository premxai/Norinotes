"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type GraphNode, type Profile } from "@/lib/api";
import { CheckIcon, CopyIcon, DownloadIcon, PlusIcon, TrashIcon } from "./Icons";

export interface EditableBullet {
  id: string;
  text: string;
}

export interface EditableExperience {
  id: string;
  company: string;
  companyUrl: string;
  title: string;
  titleUrl: string;
  location: string;
  start: string;
  end: string;
  bullets: EditableBullet[];
}

export interface EditableEducation {
  id: string;
  school: string;
  degree: string;
  field: string;
  location: string;
  start: string;
  end: string;
}

export interface EditableSkillGroup {
  id: string;
  group: string;
  items: string;
}

export interface EditableProject {
  id: string;
  name: string;
  linkLabel: string;
  url: string;
  bullets: EditableBullet[];
}

export interface SavedResume {
  id: string;
  name: string;
  targetRole: string;
  isDefault: boolean;
  updatedAt: string;
  fullName: string;
  contact: {
    location: string;
    phone: string;
    email: string;
    linkedin: string;
    github: string;
    website: string;
  };
  summary: string;
  skills: EditableSkillGroup[];
  experience: EditableExperience[];
  education: EditableEducation[];
  projects: EditableProject[];
  certifications: string[];
}

type EditorSection = "contact" | "summary" | "skills" | "experience" | "education" | "projects" | "certifications";

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeTex(s: string): string {
  return s
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/&/g, "\\&")
    .replace(/%/g, "\\%")
    .replace(/\$/g, "\\$")
    .replace(/#/g, "\\#")
    .replace(/_/g, "\\_")
    .replace(/\{/g, "\\{")
    .replace(/\}/g, "\\}")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}");
}

function normalizeHref(u: string): string {
  const t = u.trim();
  return /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`;
}

/** Compiles a SavedResume into clean plain text suitable for `api.resumeText()` & Career Graph ingestion. */
export function resumeToPlainText(r: SavedResume): string {
  const lines: string[] = [];
  if (r.fullName.trim()) lines.push(r.fullName.trim());
  const contact = [r.contact.location, r.contact.phone, r.contact.email, r.contact.linkedin, r.contact.github, r.contact.website]
    .map((x) => x.trim())
    .filter(Boolean);
  if (contact.length) lines.push(contact.join(" | "));

  if (r.summary.trim()) {
    lines.push("", "SUMMARY", r.summary.trim());
  }
  const skills = r.skills.filter((s) => s.group.trim() || s.items.trim());
  if (skills.length) {
    lines.push("", "SKILLS");
    for (const s of skills) {
      lines.push(`- ${s.group.trim() ? `${s.group.trim()}: ` : ""}${s.items.trim()}`);
    }
  }
  const exp = r.experience.filter((e) => e.company.trim() || e.title.trim());
  if (exp.length) {
    lines.push("", "EXPERIENCE");
    for (const e of exp) {
      const dates = [e.start.trim(), e.end.trim()].filter(Boolean).join(" - ");
      lines.push(`${e.company.trim()}${dates ? ` | ${dates}` : ""}`);
      const sub = [e.title.trim(), e.location.trim()].filter(Boolean).join(" · ");
      if (sub) lines.push(sub);
      for (const b of e.bullets) {
        if (b.text.trim()) lines.push(`- ${b.text.trim()}`);
      }
    }
  }
  const edu = r.education.filter((e) => e.school.trim());
  if (edu.length) {
    lines.push("", "EDUCATION");
    for (const e of edu) {
      const dates = [e.start.trim(), e.end.trim()].filter(Boolean).join(" - ");
      lines.push(`${e.school.trim()}${dates ? ` | ${dates}` : ""}`);
      const deg = e.degree.trim() && e.field.trim() ? `${e.degree.trim()} in ${e.field.trim()}` : e.degree.trim() || e.field.trim();
      const sub = [deg, e.location.trim()].filter(Boolean).join(" · ");
      if (sub) lines.push(sub);
    }
  }
  const proj = r.projects.filter((p) => p.name.trim());
  if (proj.length) {
    lines.push("", "PROJECTS");
    for (const p of proj) {
      lines.push(`${p.name.trim()}${p.url.trim() ? ` (${p.url.trim()})` : ""}`);
      for (const b of p.bullets) {
        if (b.text.trim()) lines.push(`- ${b.text.trim()}`);
      }
    }
  }
  const certs = r.certifications.map((c) => c.trim()).filter(Boolean);
  if (certs.length) {
    lines.push("", "CERTIFICATIONS");
    for (const c of certs) lines.push(`- ${c}`);
  }
  return lines.join("\n");
}

/** Generates the exact Workday/ATS-safe LaTeX `.tex` document matching the user's baseline template. */
export function resumeToLatex(r: SavedResume): string {
  const keywords = r.skills
    .flatMap((g) => g.items.split(","))
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 18)
    .join(", ");

  const contactParts: string[] = [];
  if (r.contact.location.trim()) contactParts.push(escapeTex(r.contact.location.trim()));
  if (r.contact.phone.trim()) contactParts.push(escapeTex(r.contact.phone.trim()));
  if (r.contact.email.trim()) {
    const em = r.contact.email.trim();
    contactParts.push(`\\href{mailto:${em}}{${escapeTex(em)}}`);
  }
  if (r.contact.linkedin.trim()) contactParts.push(`\\href{${normalizeHref(r.contact.linkedin)}}{LinkedIn}`);
  if (r.contact.github.trim()) contactParts.push(`\\href{${normalizeHref(r.contact.github)}}{GitHub}`);
  if (r.contact.website.trim()) contactParts.push(`\\href{${normalizeHref(r.contact.website)}}{Portfolio}`);

  const sections: string[] = [];

  if (r.summary.trim()) {
    sections.push(`\\section{Summary}\n${escapeTex(r.summary.trim())}`);
  }

  const skills = r.skills.filter((s) => s.items.trim());
  if (skills.length) {
    const items = skills
      .map((s) => `  \\item ${s.group.trim() ? `${escapeTex(s.group.trim())}: ` : ""}${escapeTex(s.items.trim())}`)
      .join("\n");
    sections.push(`\\section{Skills}\n\\begin{itemize}\n${items}\n\\end{itemize}`);
  }

  const exp = r.experience.filter((e) => e.company.trim() || e.title.trim());
  if (exp.length) {
    const blocks = exp
      .map((e) => {
        const comp = e.companyUrl.trim()
          ? `\\href{${normalizeHref(e.companyUrl)}}{${escapeTex(e.company.trim())}}`
          : escapeTex(e.company.trim());
        const title = e.titleUrl.trim()
          ? `\\href{${normalizeHref(e.titleUrl)}}{${escapeTex(e.title.trim())}}`
          : escapeTex(e.title.trim());
        const dates = [e.start.trim(), e.end.trim()].filter(Boolean).join(" - ");
        const bs = e.bullets
          .map((b) => b.text.trim())
          .filter(Boolean)
          .map((t) => `  \\item ${escapeTex(t)}`)
          .join("\n");
        return `\\job{${comp}}{${title}}{${escapeTex(e.location.trim())}}{${escapeTex(dates)}}${bs ? `\n\\begin{itemize}\n${bs}\n\\end{itemize}` : ""}`;
      })
      .join("\n\n");
    sections.push(`\\section{Experience}\n${blocks}`);
  }

  const edu = r.education.filter((e) => e.school.trim());
  if (edu.length) {
    const blocks = edu
      .map((e) => {
        const dates = [e.start.trim(), e.end.trim()].filter(Boolean).join(" - ");
        const deg = e.degree.trim() && e.field.trim() ? `${e.degree.trim()} in ${e.field.trim()}` : e.degree.trim() || e.field.trim();
        const sub = [deg, e.location.trim()].filter(Boolean).map(escapeTex).join(" . ");
        return `\\textbf{${escapeTex(e.school.trim())}}\\hfill ${escapeTex(dates)}\\\\\n${sub}\\par`;
      })
      .join("\n");
    sections.push(`\\section{Education}\n${blocks}`);
  }

  const proj = r.projects.filter((p) => p.name.trim());
  if (proj.length) {
    const blocks = proj
      .map((p) => {
        const link = p.url.trim()
          ? `\\href{${normalizeHref(p.url)}}{${escapeTex(p.linkLabel.trim() || "Link")}}`
          : "";
        const bs = p.bullets
          .map((b) => b.text.trim())
          .filter(Boolean)
          .map((t) => `  \\item ${escapeTex(t)}`)
          .join("\n");
        return `\\project{${escapeTex(p.name.trim())}}{}{${link}}${bs ? `\n\\begin{itemize}\n${bs}\n\\end{itemize}` : ""}`;
      })
      .join("\n\n");
    sections.push(`\\section{Projects}\n${blocks}`);
  }

  const certs = r.certifications.map((c) => c.trim()).filter(Boolean);
  if (certs.length) {
    const items = certs.map((c) => `  \\item ${escapeTex(c)}`).join("\n");
    sections.push(`\\section{Certifications}\n\\begin{itemize}\n${items}\n\\end{itemize}`);
  }

  return `% Parser-friendly ATS resume - one page
% Workday/ATS baseline with simple text flow and parser-safe formatting.

\\documentclass[letterpaper,10pt]{article}

\\usepackage[top=0.3in,bottom=0.4in,left=0.5in,right=0.5in]{geometry}
\\usepackage[hidelinks]{hyperref}
\\usepackage{enumitem}
\\usepackage{titlesec}
\\usepackage{iftex}
\\ifPDFTeX
\\input{glyphtounicode}
\\pdfgentounicode=1
\\fi

\\usepackage{mathptmx}

\\hypersetup{
    pdftitle={${escapeTex(r.fullName || "Resume")} - Resume},
    pdfauthor={${escapeTex(r.fullName || "")}},
    pdfsubject={Resume - ${escapeTex(r.targetRole || r.name)}},
    pdfkeywords={${escapeTex(keywords)}}
}

\\pagestyle{empty}
\\setlength{\\parindent}{0pt}
\\setlength{\\parskip}{0pt}
\\setlist[itemize]{leftmargin=0.18in, topsep=0pt, itemsep=0pt, parsep=0pt, label=\\textbullet}

\\titleformat{\\section}
  {\\normalsize\\bfseries}
  {}
  {0pt}
  {}
  [\\vspace{1pt}\\titlerule\\vspace{0pt}]
\\titlespacing{\\section}{0pt}{2pt}{1pt}

\\newcommand{\\job}[4]{%
  \\textbf{#1}\\hfill #4\\\\
  #2 . #3\\par}

\\newcommand{\\project}[3]{\\textbf{#1}\\hfill #3\\par}

\\makeatletter
\\renewcommand\\normalsize{\\@setfontsize\\normalsize{10.5}{12.6}}
\\makeatother
\\normalsize

\\begin{document}

\\begin{center}
{\\LARGE \\textbf{${escapeTex(r.fullName || "Your Name")}}}\\\\[2pt]
{\\small ${contactParts.join(" \\textbar{} ")}}
\\end{center}

${sections.join("\n\n")}

\\end{document}
`;
}

/** Generates standalone print-ready ATS HTML matching the LaTeX baseline 1:1. */
function resumeToPrintHtml(r: SavedResume): string {
  const e = escapeHtml;
  const contactItems: string[] = [];
  if (r.contact.location.trim()) contactItems.push(e(r.contact.location.trim()));
  if (r.contact.phone.trim()) contactItems.push(e(r.contact.phone.trim()));
  if (r.contact.email.trim()) contactItems.push(`<a href="mailto:${e(r.contact.email.trim())}">${e(r.contact.email.trim())}</a>`);
  if (r.contact.linkedin.trim()) contactItems.push(`<a href="${e(normalizeHref(r.contact.linkedin))}">LinkedIn</a>`);
  if (r.contact.github.trim()) contactItems.push(`<a href="${e(normalizeHref(r.contact.github))}">GitHub</a>`);
  if (r.contact.website.trim()) contactItems.push(`<a href="${e(normalizeHref(r.contact.website))}">Portfolio</a>`);

  const sec = (title: string, body: string) => (body ? `<section><h2>${title}</h2>${body}</section>` : "");

  const summary = r.summary.trim() ? `<p>${e(r.summary.trim())}</p>` : "";
  const skills = r.skills.filter((s) => s.items.trim()).length
    ? `<ul>${r.skills
        .filter((s) => s.items.trim())
        .map((s) => `<li>${s.group.trim() ? `<strong>${e(s.group.trim())}:</strong> ` : ""}${e(s.items.trim())}</li>`)
        .join("")}</ul>`
    : "";
  const experience = r.experience
    .filter((x) => x.company.trim() || x.title.trim())
    .map((x) => {
      const comp = x.companyUrl.trim() ? `<a href="${e(normalizeHref(x.companyUrl))}">${e(x.company.trim())}</a>` : e(x.company.trim());
      const title = x.titleUrl.trim() ? `<a href="${e(normalizeHref(x.titleUrl))}">${e(x.title.trim())}</a>` : e(x.title.trim());
      const dates = [x.start.trim(), x.end.trim()].filter(Boolean).join(" – ");
      const sub = [title, x.location.trim() ? e(x.location.trim()) : ""].filter(Boolean).join(" · ");
      const bullets = x.bullets.filter((b) => b.text.trim());
      return `<div class="role"><h3><span>${comp}</span>${dates ? `<span class="when">${e(dates)}</span>` : ""}</h3>${sub ? `<p class="sub">${sub}</p>` : ""}${
        bullets.length ? `<ul>${bullets.map((b) => `<li>${e(b.text.trim())}</li>`).join("")}</ul>` : ""
      }</div>`;
    })
    .join("");
  const education = r.education
    .filter((ed) => ed.school.trim())
    .map((ed) => {
      const dates = [ed.start.trim(), ed.end.trim()].filter(Boolean).join(" – ");
      const deg = ed.degree.trim() && ed.field.trim() ? `${ed.degree.trim()} in ${ed.field.trim()}` : ed.degree.trim() || ed.field.trim();
      const sub = [deg, ed.location.trim()].filter(Boolean).map(e).join(" · ");
      return `<div class="edu"><h3><span>${e(ed.school.trim())}</span>${dates ? `<span class="when">${e(dates)}</span>` : ""}</h3>${sub ? `<p class="sub">${sub}</p>` : ""}</div>`;
    })
    .join("");
  const projects = r.projects
    .filter((p) => p.name.trim())
    .map((p) => {
      const link = p.url.trim()
        ? `<span class="when"><a href="${e(normalizeHref(p.url))}">${e(p.linkLabel.trim() || "Link")}</a></span>`
        : "";
      const bullets = p.bullets.filter((b) => b.text.trim());
      return `<div class="role"><h3><span>${e(p.name.trim())}</span>${link}</h3>${
        bullets.length ? `<ul>${bullets.map((b) => `<li>${e(b.text.trim())}</li>`).join("")}</ul>` : ""
      }</div>`;
    })
    .join("");
  const certs = r.certifications.map((c) => c.trim()).filter(Boolean);
  const certifications = certs.length ? `<ul>${certs.map((c) => `<li>${e(c)}</li>`).join("")}</ul>` : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${e(r.fullName || "Resume")} - Resume</title>
<style>
@page { size: Letter; margin: 0.30in 0.50in 0.40in 0.50in; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; font-family: "Times New Roman", Times, Georgia, serif; font-size: 10.5pt; line-height: 1.2; }
a { color: inherit; text-decoration: none; }
header { text-align: center; }
h1 { margin: 0; font-size: 17pt; font-weight: 700; line-height: 1.15; }
.contact { margin: 2pt 0 0 0; font-size: 9.2pt; }
.contact .sep { margin: 0 3.5pt; }
h2 { margin: 5pt 0 1.5pt 0; font-size: 10.5pt; font-weight: 700; border-bottom: 0.6pt solid #000; line-height: 1.2; }
h3 { margin: 3pt 0 0 0; display: flex; justify-content: space-between; gap: 10pt; font-size: 10.5pt; font-weight: 700; }
h3 .when { font-weight: 400; white-space: nowrap; }
p { margin: 0; }
.sub { margin: 0; }
ul { margin: 0; padding-left: 13pt; }
li { margin: 0; }
.edu { margin-top: 2pt; }
.edu h3 { margin-top: 0; }
</style>
</head>
<body>
<header>
  <h1>${e(r.fullName || "Your Name")}</h1>
  ${contactItems.length ? `<p class="contact">${contactItems.join('<span class="sep">|</span>')}</p>` : ""}
</header>
${sec("Summary", summary)}
${sec("Skills", skills)}
${sec("Experience", experience)}
${sec("Education", education)}
${sec("Projects", projects)}
${sec("Certifications", certifications)}
</body>
</html>`;
}

function buildStarterFromProfile(profile: Profile | undefined, email: string | undefined, graphNodes: GraphNode[]): SavedResume {
  const roles = graphNodes.filter((n) => n.type === "role");
  const projects = graphNodes.filter((n) => n.type === "project");
  const edu = graphNodes.filter((n) => n.type === "education");
  const skills = graphNodes.filter((n) => n.type === "skill");
  const certs = graphNodes.filter((n) => n.type === "certification");

  const hasGraph = roles.length > 0 || projects.length > 0 || skills.length > 0;

  return {
    id: uid(),
    name: "Primary ATS Resume",
    targetRole: "Data / Software Engineer",
    isDefault: true,
    updatedAt: new Date().toISOString(),
    fullName: profile?.fullName || "Your Name",
    contact: {
      location: profile?.location || "San Francisco, CA",
      phone: profile?.phone || "",
      email: email || "",
      linkedin: profile?.linkedin || "",
      github: profile?.github || "",
      website: profile?.website || "",
    },
    summary: hasGraph
      ? `Engineer with proven experience in ${skills.slice(0, 6).map((s) => s.props.title ?? s.label).join(", ")}. Focused on building reliable production systems and measurable outcomes.`
      : "Data engineer and ML practitioner building Python/SQL pipelines, data-quality checks, APIs, and analytical workflows. Experienced turning source data and activity logs into tested datasets, features, reports, and reliable services.",
    skills: hasGraph
      ? [{ id: uid(), group: "Core Skills", items: skills.map((s) => s.props.title ?? s.label).join(", ") }]
      : [
          { id: uid(), group: "Data Engineering", items: "Python, SQL, ETL, Batch Pipelines, Data Validation, Data Modeling" },
          { id: uid(), group: "Databases and Analytics", items: "PostgreSQL, SQLite, Pandas, NumPy, Feature Engineering" },
          { id: uid(), group: "Services and Integration", items: "FastAPI, REST APIs, Redis, API and File Integrations" },
          { id: uid(), group: "Cloud and Delivery", items: "AWS, Docker, Git, GitHub Actions" },
        ],
    experience: roles.length
      ? roles.map((r) => ({
          id: uid(),
          company: r.props.org ?? r.label,
          companyUrl: "",
          title: r.props.title ?? r.label,
          titleUrl: "",
          location: "",
          start: r.startDate ?? "",
          end: r.endDate ?? "Present",
          bullets: r.props.statement ? [{ id: uid(), text: r.props.statement }] : [{ id: uid(), text: "" }],
        }))
      : [
          {
            id: uid(),
            company: "Concentrix + Webhelp",
            companyUrl: "",
            title: "Generative AI Engineer",
            titleUrl: "",
            location: "Newark, CA",
            start: "Feb 2024",
            end: "Jul 2024",
            bullets: [
              {
                id: uid(),
                text: "Built a routing service for 50K requests/day across three AWS Bedrock and SageMaker models; fallback and latency-aware selection cut p95 from 4s to 1.5s.",
              },
              {
                id: uid(),
                text: "Added a 500-case validation suite, drift checks, and CloudWatch alerts; incidents fell 42% and detection time fell 35%.",
              },
            ],
          },
        ],
    education: edu.length
      ? edu.map((ed) => ({
          id: uid(),
          school: ed.props.org ?? ed.props.title ?? ed.label,
          degree: ed.props.title ?? "",
          field: "",
          location: "",
          start: ed.startDate ?? "",
          end: ed.endDate ?? "",
        }))
      : [
          {
            id: uid(),
            school: "Rochester Institute of Technology",
            degree: "Master of Science",
            field: "Artificial Intelligence",
            location: "Rochester, NY",
            start: "Aug 2024",
            end: "May 2026",
          },
        ],
    projects: projects.length
      ? projects.map((p) => ({
          id: uid(),
          name: p.props.title ?? p.label,
          linkLabel: "GitHub",
          url: "",
          bullets: p.props.statement ? [{ id: uid(), text: p.props.statement }] : [{ id: uid(), text: "" }],
        }))
      : [
          {
            id: uid(),
            name: "Nori - AI Job Discovery and Automation Platform",
            linkLabel: "norinote.xyz",
            url: "https://www.norinote.xyz/",
            bullets: [
              {
                id: uid(),
                text: "Built bounded Python/FastAPI ingestion jobs, ATS and file/API adapters, Redis queues, and duplicate filtering around a registry covering 31,000+ companies.",
              },
            ],
          },
        ],
    certifications: certs.map((c) => c.props.title ?? c.label),
  };
}

const INPUT_CLS =
  "h-8 w-full rounded-[7px] border border-line bg-bg px-2.5 text-[13px] text-ink placeholder:text-ink-2/60 focus:border-ink focus:outline-none";

interface Props {
  profile: Profile | undefined;
  userEmail: string | undefined;
  onSynced?: (msg: string) => void;
}

export function ResumeBuilder({ profile, userEmail, onSynced }: Props) {
  const storageKey = `norinote_base_resumes_v1:${userEmail ?? "local"}`;
  const [resumes, setResumes] = useState<SavedResume[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [section, setSection] = useState<EditorSection>("experience");
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  // Load saved resumes from localStorage, or bootstrap from Profile + Career Graph
  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as SavedResume[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            if (!cancelled) {
              setResumes(parsed);
              setActiveId((parsed.find((r) => r.isDefault) ?? parsed[0]!).id);
              setLoaded(true);
            }
            return;
          }
        }
      } catch {
        // fall through to bootstrap
      }
      const g = await api.graph();
      if (cancelled) return;
      const starter = buildStarterFromProfile(profile, userEmail, g.ok ? g.data.nodes : []);
      setResumes([starter]);
      setActiveId(starter.id);
      setLoaded(true);
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [storageKey, profile, userEmail]);

  // Auto-save to localStorage whenever resumes change
  useEffect(() => {
    if (!loaded || resumes.length === 0) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(resumes));
    } catch {
      // ignore storage quota errors
    }
  }, [resumes, loaded, storageKey]);

  const active = useMemo(
    () => resumes.find((r) => r.id === activeId) ?? resumes[0] ?? null,
    [resumes, activeId]
  );

  const patchActive = useCallback(
    (updater: (prev: SavedResume) => SavedResume) => {
      if (!active) return;
      setResumes((list) =>
        list.map((r) =>
          r.id === active.id ? { ...updater(r), updatedAt: new Date().toISOString() } : r
        )
      );
    },
    [active]
  );

  function addBlankResume() {
    const next: SavedResume = {
      ...(active
        ? {
            ...active,
            id: uid(),
            name: `Resume ${resumes.length + 1}`,
            isDefault: false,
            updatedAt: new Date().toISOString(),
            summary: "",
            experience: [],
            projects: [],
          }
        : buildStarterFromProfile(profile, userEmail, [])),
      id: uid(),
      name: `Resume ${resumes.length + 1}`,
      isDefault: false,
    };
    setResumes((prev) => [...prev, next]);
    setActiveId(next.id);
  }

  function duplicateActive() {
    if (!active) return;
    const copy: SavedResume = {
      ...JSON.parse(JSON.stringify(active)),
      id: uid(),
      name: `${active.name} (Copy)`,
      isDefault: false,
      updatedAt: new Date().toISOString(),
    };
    setResumes((prev) => [...prev, copy]);
    setActiveId(copy.id);
  }

  function setAsDefault(id: string) {
    setResumes((prev) => prev.map((r) => ({ ...r, isDefault: r.id === id })));
  }

  function deleteActive() {
    if (!active || resumes.length <= 1) return;
    const remaining = resumes.filter((r) => r.id !== active.id);
    if (!remaining.some((r) => r.isDefault) && remaining[0]) {
      remaining[0] = { ...remaining[0], isDefault: true };
    }
    setResumes(remaining);
    setActiveId(remaining[0]!.id);
  }

  function exportLatex() {
    if (!active) return;
    const tex = resumeToLatex(active);
    const blob = new Blob([tex], { type: "application/x-tex;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(active.name || "resume").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.tex`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function printPdf() {
    if (!active) return;
    const html = resumeToPrintHtml(active);
    const win = window.open("", "_blank", "width=900,height=1100");
    if (!win) return;
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 250);
  }

  async function syncToGraph() {
    if (!active) return;
    setSyncing(true);
    setSyncMsg(null);
    const text = resumeToPlainText(active);
    const r = await api.resumeText(text);
    setSyncing(false);
    if (!r.ok) {
      setSyncMsg(r.error);
      return;
    }
    const msg = `Synced "${active.name}" — ${r.data.nodes.length} verified facts updated in your Career Graph.`;
    setSyncMsg(msg);
    onSynced?.(msg);
  }

  if (!active) {
    return <div className="h-[520px] animate-pulse rounded-[10px] border border-line bg-surface" />;
  }

  const SECTION_TABS: { id: EditorSection; label: string }[] = [
    { id: "contact", label: "Header" },
    { id: "summary", label: "Summary" },
    { id: "skills", label: "Skills" },
    { id: "experience", label: `Experience (${active.experience.length})` },
    { id: "education", label: `Education (${active.education.length})` },
    { id: "projects", label: `Projects (${active.projects.length})` },
    { id: "certifications", label: "Certs" },
  ];

  return (
    <div className="flex flex-col gap-4">
      {/* Multi-Resume Library Switcher Bar */}
      <section className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {resumes.map((r) => {
              const isSelected = r.id === active.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setActiveId(r.id)}
                  className={`inline-flex h-8 items-center gap-2 rounded-[7px] border px-3 text-[13px] font-medium transition-colors ${
                    isSelected
                      ? "border-ink bg-accent text-on-accent"
                      : "border-line bg-bg text-ink-2 hover:bg-tint hover:text-ink"
                  }`}
                >
                  {r.isDefault && (
                    <span
                      className={`size-1.5 rounded-full ${isSelected ? "bg-success" : "bg-success"}`}
                      title="Default resume"
                    />
                  )}
                  <span className="max-w-[180px] truncate">{r.name}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={addBlankResume}
              className="inline-flex h-8 items-center gap-1 rounded-[7px] border border-dashed border-line-strong bg-surface px-2.5 text-[12px] font-medium text-ink-2 hover:border-ink hover:text-ink"
            >
              <PlusIcon size={13} />
              New resume
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={duplicateActive}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-line bg-surface px-2.5 text-[12px] font-medium text-ink hover:bg-tint"
              title="Duplicate this resume for another role lane"
            >
              <CopyIcon size={13} className="text-ink-2" />
              Duplicate
            </button>
            {!active.isDefault && (
              <button
                type="button"
                onClick={() => setAsDefault(active.id)}
                className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-line bg-surface px-2.5 text-[12px] font-medium text-ink hover:bg-tint"
              >
                <CheckIcon size={13} className="text-success" />
                Set default
              </button>
            )}
            {resumes.length > 1 && (
              <button
                type="button"
                onClick={deleteActive}
                className="inline-flex h-8 items-center gap-1 rounded-[7px] border border-line bg-surface px-2.5 text-[12px] font-medium text-ink-2 hover:border-danger/40 hover:bg-danger-tint hover:text-danger"
                title="Delete this resume"
              >
                <TrashIcon size={13} />
              </button>
            )}
          </div>
        </div>

        {/* Active Resume Name & Target Role Metadata */}
        <div className="grid grid-cols-1 gap-2.5 border-t border-line pt-3 tablet:grid-cols-[1fr_1fr_auto]">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-ink-2">Resume label</span>
            <input
              type="text"
              value={active.name}
              onChange={(e) => patchActive((r) => ({ ...r, name: e.target.value }))}
              placeholder="e.g. Data Engineer — Primary"
              className={INPUT_CLS}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-ink-2">Target role / lane</span>
            <input
              type="text"
              value={active.targetRole}
              onChange={(e) => patchActive((r) => ({ ...r, targetRole: e.target.value }))}
              placeholder="e.g. Data Engineer, ML Engineer"
              className={INPUT_CLS}
            />
          </label>
          <div className="flex items-end gap-1.5">
            <button
              type="button"
              onClick={exportLatex}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-line bg-surface px-2.5 text-[12px] font-medium text-ink hover:bg-tint"
              title="Download Workday/ATS LaTeX (.tex)"
            >
              <DownloadIcon size={13} className="text-ink-2" />
              .tex
            </button>
            <button
              type="button"
              onClick={printPdf}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-line bg-surface px-2.5 text-[12px] font-medium text-ink hover:bg-tint"
            >
              <DownloadIcon size={13} className="text-ink-2" />
              Save 1-page PDF
            </button>
            <button
              type="button"
              disabled={syncing}
              onClick={() => void syncToGraph()}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-accent px-3 text-[12px] font-medium text-on-accent hover:opacity-90 disabled:opacity-50"
            >
              {syncing ? "Syncing…" : "Sync to Nori"}
            </button>
          </div>
        </div>

        {syncMsg && (
          <p className="rounded-[7px] border border-info/25 bg-info-tint px-3 py-1.5 text-[12px] text-info">
            {syncMsg}
          </p>
        )}
      </section>

      {/* Split-Pane Editor (left) + Live 1-Page ATS Preview (right) */}
      <div className="grid grid-cols-1 gap-5 desktop:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)]">
        {/* Left: Structured Section Editor */}
        <section className="flex flex-col overflow-hidden rounded-[10px] border border-line bg-surface">
          <div className="flex flex-wrap gap-1 border-b border-line bg-bg/60 p-2">
            {SECTION_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSection(t.id)}
                className={`h-7 rounded-[6px] px-2.5 text-[12px] font-medium transition-colors ${
                  section === t.id
                    ? "bg-surface text-ink shadow-xs ring-1 ring-line"
                    : "text-ink-2 hover:text-ink"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex max-h-[680px] flex-col gap-3.5 overflow-y-auto p-4">
            {section === "contact" && (
              <div className="grid grid-cols-1 gap-3 tablet:grid-cols-2">
                <label className="flex flex-col gap-1 tablet:col-span-2">
                  <span className="text-[12px] font-medium text-ink">Full name</span>
                  <input
                    type="text"
                    value={active.fullName}
                    onChange={(e) => patchActive((r) => ({ ...r, fullName: e.target.value }))}
                    className={INPUT_CLS}
                  />
                </label>
                {(
                  [
                    ["location", "Location", "Dallas, TX"],
                    ["phone", "Phone", "(585) 290-3036"],
                    ["email", "Email", "you@example.com"],
                    ["linkedin", "LinkedIn URL", "https://linkedin.com/in/..."],
                    ["github", "GitHub URL", "https://github.com/..."],
                    ["website", "Portfolio URL", "https://yoursite.com"],
                  ] as const
                ).map(([key, label, ph]) => (
                  <label key={key} className="flex flex-col gap-1">
                    <span className="text-[12px] font-medium text-ink">{label}</span>
                    <input
                      type="text"
                      value={active.contact[key]}
                      placeholder={ph}
                      onChange={(e) =>
                        patchActive((r) => ({
                          ...r,
                          contact: { ...r.contact, [key]: e.target.value },
                        }))
                      }
                      className={INPUT_CLS}
                    />
                  </label>
                ))}
              </div>
            )}

            {section === "summary" && (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-medium text-ink">Professional Summary</span>
                  <span className="font-mono text-[11px] text-ink-2">
                    {active.summary.trim() ? active.summary.trim().split(/\s+/).length : 0} words
                  </span>
                </div>
                <textarea
                  rows={5}
                  value={active.summary}
                  onChange={(e) => patchActive((r) => ({ ...r, summary: e.target.value }))}
                  placeholder="2–3 concise lines highlighting your core stack, domain, and measurable impact..."
                  className="w-full rounded-[7px] border border-line bg-bg p-3 text-[13px] leading-relaxed text-ink focus:border-ink focus:outline-none"
                />
              </div>
            )}

            {section === "skills" && (
              <div className="flex flex-col gap-3">
                {active.skills.map((g, idx) => (
                  <div key={g.id} className="flex flex-col gap-2 rounded-[8px] border border-line bg-bg/50 p-3">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={g.group}
                        placeholder="Category (e.g. Data Engineering)"
                        onChange={(e) =>
                          patchActive((r) => ({
                            ...r,
                            skills: r.skills.map((s) => (s.id === g.id ? { ...s, group: e.target.value } : s)),
                          }))
                        }
                        className={`${INPUT_CLS} font-medium`}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          patchActive((r) => ({
                            ...r,
                            skills: r.skills.filter((_, i) => i !== idx),
                          }))
                        }
                        className="grid size-8 shrink-0 place-items-center rounded-[7px] border border-line text-ink-2 hover:text-danger"
                        title="Remove skill group"
                      >
                        <TrashIcon size={13} />
                      </button>
                    </div>
                    <input
                      type="text"
                      value={g.items}
                      placeholder="Python, SQL, PostgreSQL, FastAPI, AWS, Docker..."
                      onChange={(e) =>
                        patchActive((r) => ({
                          ...r,
                          skills: r.skills.map((s) => (s.id === g.id ? { ...s, items: e.target.value } : s)),
                        }))
                      }
                      className={INPUT_CLS}
                    />
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    patchActive((r) => ({
                      ...r,
                      skills: [...r.skills, { id: uid(), group: "", items: "" }],
                    }))
                  }
                  className="inline-flex h-8 items-center gap-1.5 self-start rounded-[7px] border border-line bg-surface px-3 text-[12px] font-medium text-ink hover:bg-tint"
                >
                  <PlusIcon size={13} />
                  Add skill group
                </button>
              </div>
            )}

            {section === "experience" && (
              <div className="flex flex-col gap-3.5">
                {active.experience.map((role) => (
                  <div key={role.id} className="flex flex-col gap-2.5 rounded-[8px] border border-line bg-bg/50 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold text-ink">
                        {role.company || "New Role"}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          patchActive((r) => ({
                            ...r,
                            experience: r.experience.filter((x) => x.id !== role.id),
                          }))
                        }
                        className="text-ink-2 hover:text-danger"
                        title="Remove role"
                      >
                        <TrashIcon size={13} />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-2 tablet:grid-cols-2">
                      <input
                        type="text"
                        value={role.company}
                        placeholder="Company"
                        onChange={(e) =>
                          patchActive((r) => ({
                            ...r,
                            experience: r.experience.map((x) => (x.id === role.id ? { ...x, company: e.target.value } : x)),
                          }))
                        }
                        className={INPUT_CLS}
                      />
                      <input
                        type="text"
                        value={role.title}
                        placeholder="Role title"
                        onChange={(e) =>
                          patchActive((r) => ({
                            ...r,
                            experience: r.experience.map((x) => (x.id === role.id ? { ...x, title: e.target.value } : x)),
                          }))
                        }
                        className={INPUT_CLS}
                      />
                      <input
                        type="text"
                        value={role.location}
                        placeholder="Location (e.g. Newark, CA)"
                        onChange={(e) =>
                          patchActive((r) => ({
                            ...r,
                            experience: r.experience.map((x) => (x.id === role.id ? { ...x, location: e.target.value } : x)),
                          }))
                        }
                        className={INPUT_CLS}
                      />
                      <div className="grid grid-cols-2 gap-1.5">
                        <input
                          type="text"
                          value={role.start}
                          placeholder="Start (Feb 2024)"
                          onChange={(e) =>
                            patchActive((r) => ({
                              ...r,
                              experience: r.experience.map((x) => (x.id === role.id ? { ...x, start: e.target.value } : x)),
                            }))
                          }
                          className={INPUT_CLS}
                        />
                        <input
                          type="text"
                          value={role.end}
                          placeholder="End (Present)"
                          onChange={(e) =>
                            patchActive((r) => ({
                              ...r,
                              experience: r.experience.map((x) => (x.id === role.id ? { ...x, end: e.target.value } : x)),
                            }))
                          }
                          className={INPUT_CLS}
                        />
                      </div>
                      <input
                        type="text"
                        value={role.companyUrl}
                        placeholder="Company / case-study link (optional)"
                        onChange={(e) =>
                          patchActive((r) => ({
                            ...r,
                            experience: r.experience.map((x) => (x.id === role.id ? { ...x, companyUrl: e.target.value } : x)),
                          }))
                        }
                        className={`${INPUT_CLS} tablet:col-span-2`}
                      />
                    </div>

                    <div className="flex flex-col gap-1.5 pt-1">
                      <span className="text-[11px] font-medium text-ink-2">Bullets</span>
                      {role.bullets.map((b) => (
                        <div key={b.id} className="flex items-start gap-1.5">
                          <textarea
                            rows={2}
                            value={b.text}
                            placeholder="Quantified achievement bullet..."
                            onChange={(e) =>
                              patchActive((r) => ({
                                ...r,
                                experience: r.experience.map((x) =>
                                  x.id === role.id
                                    ? {
                                        ...x,
                                        bullets: x.bullets.map((item) =>
                                          item.id === b.id ? { ...item, text: e.target.value } : item
                                        ),
                                      }
                                    : x
                                ),
                              }))
                            }
                            className="w-full rounded-[7px] border border-line bg-surface p-2 text-[12px] leading-snug text-ink focus:border-ink focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              patchActive((r) => ({
                                ...r,
                                experience: r.experience.map((x) =>
                                  x.id === role.id ? { ...x, bullets: x.bullets.filter((item) => item.id !== b.id) } : x
                                ),
                              }))
                            }
                            className="mt-1 grid size-7 shrink-0 place-items-center rounded-[6px] text-ink-2 hover:text-danger"
                            title="Delete bullet"
                          >
                            <TrashIcon size={12} />
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() =>
                          patchActive((r) => ({
                            ...r,
                            experience: r.experience.map((x) =>
                              x.id === role.id ? { ...x, bullets: [...x.bullets, { id: uid(), text: "" }] } : x
                            ),
                          }))
                        }
                        className="inline-flex h-7 items-center gap-1 self-start rounded-[6px] px-2 text-[12px] font-medium text-info hover:bg-info-tint"
                      >
                        <PlusIcon size={12} />
                        Add bullet
                      </button>
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    patchActive((r) => ({
                      ...r,
                      experience: [
                        ...r.experience,
                        {
                          id: uid(),
                          company: "",
                          companyUrl: "",
                          title: "",
                          titleUrl: "",
                          location: "",
                          start: "",
                          end: "Present",
                          bullets: [{ id: uid(), text: "" }],
                        },
                      ],
                    }))
                  }
                  className="inline-flex h-8 items-center gap-1.5 self-start rounded-[7px] border border-line bg-surface px-3 text-[12px] font-medium text-ink hover:bg-tint"
                >
                  <PlusIcon size={13} />
                  Add experience
                </button>
              </div>
            )}

            {section === "education" && (
              <div className="flex flex-col gap-3">
                {active.education.map((ed) => (
                  <div key={ed.id} className="flex flex-col gap-2 rounded-[8px] border border-line bg-bg/50 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-semibold text-ink">{ed.school || "Education"}</span>
                      <button
                        type="button"
                        onClick={() =>
                          patchActive((r) => ({ ...r, education: r.education.filter((x) => x.id !== ed.id) }))
                        }
                        className="text-ink-2 hover:text-danger"
                      >
                        <TrashIcon size={13} />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-2 tablet:grid-cols-2">
                      <input
                        type="text"
                        value={ed.school}
                        placeholder="University / School"
                        onChange={(e) =>
                          patchActive((r) => ({
                            ...r,
                            education: r.education.map((x) => (x.id === ed.id ? { ...x, school: e.target.value } : x)),
                          }))
                        }
                        className={`${INPUT_CLS} tablet:col-span-2`}
                      />
                      <input
                        type="text"
                        value={ed.degree}
                        placeholder="Degree (e.g. Master of Science)"
                        onChange={(e) =>
                          patchActive((r) => ({
                            ...r,
                            education: r.education.map((x) => (x.id === ed.id ? { ...x, degree: e.target.value } : x)),
                          }))
                        }
                        className={INPUT_CLS}
                      />
                      <input
                        type="text"
                        value={ed.field}
                        placeholder="Field (e.g. Artificial Intelligence)"
                        onChange={(e) =>
                          patchActive((r) => ({
                            ...r,
                            education: r.education.map((x) => (x.id === ed.id ? { ...x, field: e.target.value } : x)),
                          }))
                        }
                        className={INPUT_CLS}
                      />
                      <input
                        type="text"
                        value={ed.location}
                        placeholder="Location (e.g. Rochester, NY)"
                        onChange={(e) =>
                          patchActive((r) => ({
                            ...r,
                            education: r.education.map((x) => (x.id === ed.id ? { ...x, location: e.target.value } : x)),
                          }))
                        }
                        className={INPUT_CLS}
                      />
                      <div className="grid grid-cols-2 gap-1.5">
                        <input
                          type="text"
                          value={ed.start}
                          placeholder="Start"
                          onChange={(e) =>
                            patchActive((r) => ({
                              ...r,
                              education: r.education.map((x) => (x.id === ed.id ? { ...x, start: e.target.value } : x)),
                            }))
                          }
                          className={INPUT_CLS}
                        />
                        <input
                          type="text"
                          value={ed.end}
                          placeholder="End"
                          onChange={(e) =>
                            patchActive((r) => ({
                              ...r,
                              education: r.education.map((x) => (x.id === ed.id ? { ...x, end: e.target.value } : x)),
                            }))
                          }
                          className={INPUT_CLS}
                        />
                      </div>
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    patchActive((r) => ({
                      ...r,
                      education: [
                        ...r.education,
                        { id: uid(), school: "", degree: "", field: "", location: "", start: "", end: "" },
                      ],
                    }))
                  }
                  className="inline-flex h-8 items-center gap-1.5 self-start rounded-[7px] border border-line bg-surface px-3 text-[12px] font-medium text-ink hover:bg-tint"
                >
                  <PlusIcon size={13} />
                  Add education
                </button>
              </div>
            )}

            {section === "projects" && (
              <div className="flex flex-col gap-3.5">
                {active.projects.map((p) => (
                  <div key={p.id} className="flex flex-col gap-2 rounded-[8px] border border-line bg-bg/50 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-semibold text-ink">{p.name || "Project"}</span>
                      <button
                        type="button"
                        onClick={() =>
                          patchActive((r) => ({ ...r, projects: r.projects.filter((x) => x.id !== p.id) }))
                        }
                        className="text-ink-2 hover:text-danger"
                      >
                        <TrashIcon size={13} />
                      </button>
                    </div>
                    <input
                      type="text"
                      value={p.name}
                      placeholder="Project name"
                      onChange={(e) =>
                        patchActive((r) => ({
                          ...r,
                          projects: r.projects.map((x) => (x.id === p.id ? { ...x, name: e.target.value } : x)),
                        }))
                      }
                      className={INPUT_CLS}
                    />
                    <div className="grid grid-cols-1 gap-2 tablet:grid-cols-2">
                      <input
                        type="text"
                        value={p.linkLabel}
                        placeholder="Link label (e.g. GitHub, norinote.xyz)"
                        onChange={(e) =>
                          patchActive((r) => ({
                            ...r,
                            projects: r.projects.map((x) => (x.id === p.id ? { ...x, linkLabel: e.target.value } : x)),
                          }))
                        }
                        className={INPUT_CLS}
                      />
                      <input
                        type="text"
                        value={p.url}
                        placeholder="https://github.com/..."
                        onChange={(e) =>
                          patchActive((r) => ({
                            ...r,
                            projects: r.projects.map((x) => (x.id === p.id ? { ...x, url: e.target.value } : x)),
                          }))
                        }
                        className={INPUT_CLS}
                      />
                    </div>
                    {p.bullets.map((b) => (
                      <div key={b.id} className="flex items-start gap-1.5">
                        <textarea
                          rows={2}
                          value={b.text}
                          placeholder="What you built + impact..."
                          onChange={(e) =>
                            patchActive((r) => ({
                              ...r,
                              projects: r.projects.map((x) =>
                                x.id === p.id
                                  ? {
                                      ...x,
                                      bullets: x.bullets.map((item) =>
                                        item.id === b.id ? { ...item, text: e.target.value } : item
                                      ),
                                    }
                                  : x
                              ),
                            }))
                          }
                          className="w-full rounded-[7px] border border-line bg-surface p-2 text-[12px] leading-snug text-ink focus:border-ink focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            patchActive((r) => ({
                              ...r,
                              projects: r.projects.map((x) =>
                                x.id === p.id ? { ...x, bullets: x.bullets.filter((item) => item.id !== b.id) } : x
                              ),
                            }))
                          }
                          className="mt-1 grid size-7 shrink-0 place-items-center rounded-[6px] text-ink-2 hover:text-danger"
                        >
                          <TrashIcon size={12} />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        patchActive((r) => ({
                          ...r,
                          projects: r.projects.map((x) =>
                            x.id === p.id ? { ...x, bullets: [...x.bullets, { id: uid(), text: "" }] } : x
                          ),
                        }))
                      }
                      className="inline-flex h-7 items-center gap-1 self-start rounded-[6px] px-2 text-[12px] font-medium text-info hover:bg-info-tint"
                    >
                      <PlusIcon size={12} />
                      Add bullet
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    patchActive((r) => ({
                      ...r,
                      projects: [
                        ...r.projects,
                        { id: uid(), name: "", linkLabel: "GitHub", url: "", bullets: [{ id: uid(), text: "" }] },
                      ],
                    }))
                  }
                  className="inline-flex h-8 items-center gap-1.5 self-start rounded-[7px] border border-line bg-surface px-3 text-[12px] font-medium text-ink hover:bg-tint"
                >
                  <PlusIcon size={13} />
                  Add project
                </button>
              </div>
            )}

            {section === "certifications" && (
              <div className="flex flex-col gap-2.5">
                {active.certifications.map((c, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={c}
                      placeholder="e.g. AWS Certified Data Engineer – Associate"
                      onChange={(e) =>
                        patchActive((r) => ({
                          ...r,
                          certifications: r.certifications.map((item, i) => (i === idx ? e.target.value : item)),
                        }))
                      }
                      className={INPUT_CLS}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        patchActive((r) => ({
                          ...r,
                          certifications: r.certifications.filter((_, i) => i !== idx),
                        }))
                      }
                      className="grid size-8 shrink-0 place-items-center rounded-[7px] border border-line text-ink-2 hover:text-danger"
                    >
                      <TrashIcon size={13} />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    patchActive((r) => ({ ...r, certifications: [...r.certifications, ""] }))
                  }
                  className="inline-flex h-8 items-center gap-1.5 self-start rounded-[7px] border border-line bg-surface px-3 text-[12px] font-medium text-ink hover:bg-tint"
                >
                  <PlusIcon size={13} />
                  Add certification
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Right: Live 1-Page ATS Preview (mirrors user's exact LaTeX spec) */}
        <section className="flex flex-col overflow-hidden rounded-[10px] border border-line bg-bg/60">
          <div className="flex items-center justify-between border-b border-line bg-surface px-4 py-2.5">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-semibold text-ink">Live ATS Standard Preview</span>
              <span className="rounded-full bg-success-tint px-2 py-0.5 font-mono text-[11px] font-medium text-success">
                Workday / LaTeX 1-page
              </span>
            </div>
            <span className="font-mono text-[11px] text-ink-2">Times 10.5pt · US Letter</span>
          </div>

          <div className="overflow-y-auto p-4 tablet:p-5">
            <article
              aria-label="Live ATS resume preview"
              className="mx-auto w-full max-w-[680px] rounded-[4px] border border-line bg-white px-7 py-5 text-black shadow-e1"
              style={{
                fontFamily: '"Times New Roman", Times, Georgia, serif',
                fontSize: "10.5px",
                lineHeight: 1.24,
              }}
            >
              {/* Header */}
              <header className="text-center">
                <h2 className="m-0 text-[18px] leading-[1.15] font-bold text-black">
                  {active.fullName || "Your Name"}
                </h2>
                <p className="mt-0.5 text-[9.5px] text-black">
                  {[
                    active.contact.location,
                    active.contact.phone,
                    active.contact.email,
                    active.contact.linkedin ? "LinkedIn" : "",
                    active.contact.github ? "GitHub" : "",
                    active.contact.website ? "Portfolio" : "",
                  ]
                    .map((x) => x.trim())
                    .filter(Boolean)
                    .join("  |  ")}
                </p>
              </header>

              {/* Summary */}
              {active.summary.trim() && (
                <div className="mt-2">
                  <h3 className="m-0 border-b border-black pb-[1px] text-[10.5px] font-bold text-black">Summary</h3>
                  <p className="mt-0.5 text-black">{active.summary}</p>
                </div>
              )}

              {/* Skills */}
              {active.skills.some((s) => s.items.trim()) && (
                <div className="mt-2">
                  <h3 className="m-0 border-b border-black pb-[1px] text-[10.5px] font-bold text-black">Skills</h3>
                  <ul className="mt-0.5 list-disc pl-4">
                    {active.skills
                      .filter((s) => s.items.trim())
                      .map((s) => (
                        <li key={s.id} className="m-0">
                          {s.group.trim() && <strong>{s.group.trim()}: </strong>}
                          {s.items}
                        </li>
                      ))}
                  </ul>
                </div>
              )}

              {/* Experience */}
              {active.experience.some((r) => r.company.trim() || r.title.trim()) && (
                <div className="mt-2">
                  <h3 className="m-0 border-b border-black pb-[1px] text-[10.5px] font-bold text-black">
                    Experience
                  </h3>
                  <div className="mt-1 flex flex-col gap-1.5">
                    {active.experience
                      .filter((r) => r.company.trim() || r.title.trim())
                      .map((r) => {
                        const dates = [r.start.trim(), r.end.trim()].filter(Boolean).join(" – ");
                        const sub = [r.title.trim(), r.location.trim()].filter(Boolean).join(" · ");
                        return (
                          <div key={r.id}>
                            <div className="flex items-baseline justify-between gap-2">
                              <strong className="font-bold">{r.company || r.title}</strong>
                              {dates && <span className="shrink-0">{dates}</span>}
                            </div>
                            {sub && r.company && <p className="m-0">{sub}</p>}
                            {r.bullets.some((b) => b.text.trim()) && (
                              <ul className="m-0 list-disc pl-4">
                                {r.bullets
                                  .filter((b) => b.text.trim())
                                  .map((b) => (
                                    <li key={b.id} className="m-0">
                                      {b.text}
                                    </li>
                                  ))}
                              </ul>
                            )}
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}

              {/* Education */}
              {active.education.some((ed) => ed.school.trim()) && (
                <div className="mt-2">
                  <h3 className="m-0 border-b border-black pb-[1px] text-[10.5px] font-bold text-black">Education</h3>
                  <div className="mt-1 flex flex-col gap-1">
                    {active.education
                      .filter((ed) => ed.school.trim())
                      .map((ed) => {
                        const dates = [ed.start.trim(), ed.end.trim()].filter(Boolean).join(" – ");
                        const deg =
                          ed.degree.trim() && ed.field.trim()
                            ? `${ed.degree.trim()} in ${ed.field.trim()}`
                            : ed.degree.trim() || ed.field.trim();
                        const sub = [deg, ed.location.trim()].filter(Boolean).join(" · ");
                        return (
                          <div key={ed.id}>
                            <div className="flex items-baseline justify-between gap-2">
                              <strong className="font-bold">{ed.school}</strong>
                              {dates && <span className="shrink-0">{dates}</span>}
                            </div>
                            {sub && <p className="m-0">{sub}</p>}
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}

              {/* Projects */}
              {active.projects.some((p) => p.name.trim()) && (
                <div className="mt-2">
                  <h3 className="m-0 border-b border-black pb-[1px] text-[10.5px] font-bold text-black">Projects</h3>
                  <div className="mt-1 flex flex-col gap-1.5">
                    {active.projects
                      .filter((p) => p.name.trim())
                      .map((p) => (
                        <div key={p.id}>
                          <div className="flex items-baseline justify-between gap-2">
                            <strong className="font-bold">{p.name}</strong>
                            {p.url.trim() && (
                              <span className="shrink-0 underline decoration-black/40">
                                {p.linkLabel.trim() || "Link"}
                              </span>
                            )}
                          </div>
                          {p.bullets.some((b) => b.text.trim()) && (
                            <ul className="m-0 list-disc pl-4">
                              {p.bullets
                                .filter((b) => b.text.trim())
                                .map((b) => (
                                  <li key={b.id} className="m-0">
                                    {b.text}
                                  </li>
                                ))}
                            </ul>
                          )}
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {/* Certifications */}
              {active.certifications.some((c) => c.trim()) && (
                <div className="mt-2">
                  <h3 className="m-0 border-b border-black pb-[1px] text-[10.5px] font-bold text-black">
                    Certifications
                  </h3>
                  <ul className="mt-0.5 list-disc pl-4">
                    {active.certifications
                      .filter((c) => c.trim())
                      .map((c, i) => (
                        <li key={i} className="m-0">
                          {c}
                        </li>
                      ))}
                  </ul>
                </div>
              )}
            </article>
          </div>
        </section>
      </div>
    </div>
  );
}
