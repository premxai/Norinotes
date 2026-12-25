import type { GraphNode, Profile } from "./api";
import { month } from "./graph-words";

/* The resume a person writes themself (/resume?tab=write): its shape, and the same resume as text, LaTeX and a page to print. */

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

export const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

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
{\\LARGE \\textbf{${escapeTex(r.fullName)}}}\\\\[2pt]
{\\small ${contactParts.join(" \\textbar{} ")}}
\\end{center}

${sections.join("\n\n")}

\\end{document}
`;
}

/** Generates standalone print-ready ATS HTML matching the LaTeX baseline 1:1. */
export function resumeToPrintHtml(r: SavedResume): string {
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
/* On screen (the picture beside the form) the page shows its margins too. */
@media screen { body { padding: 0.30in 0.50in 0.40in; } }
</style>
</head>
<body>
<header>
  <h1>${e(r.fullName)}</h1>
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

export function buildStarterFromProfile(profile: Profile | undefined, email: string | undefined, graphNodes: GraphNode[]): SavedResume {
  const roles = graphNodes.filter((n) => n.type === "role");
  const projects = graphNodes.filter((n) => n.type === "project");
  const edu = graphNodes.filter((n) => n.type === "education");
  const skills = graphNodes.filter((n) => n.type === "skill");
  const certs = graphNodes.filter((n) => n.type === "certification");

  return {
    id: uid(),
    name: "My resume",
    targetRole: "",
    isDefault: true,
    updatedAt: new Date().toISOString(),
    fullName: profile?.fullName || "",
    contact: {
      location: profile?.location || "",
      phone: profile?.phone || "",
      email: email || "",
      linkedin: profile?.linkedin || "",
      github: profile?.github || "",
      website: profile?.website || "",
    },
    summary: "",
    skills: skills.length
      ? [{ id: uid(), group: "Skills", items: skills.map((s) => s.props.title ?? s.label).join(", ") }]
      : [],
    experience: roles.map((r) => ({
      id: uid(),
      company: r.props.org ?? r.label,
      companyUrl: "",
      title: r.props.title ?? r.label,
      titleUrl: "",
      location: "",
      start: month(r.startDate ?? ""),
      end: r.endDate ? month(r.endDate) : "Present",
      bullets: r.props.statement ? [{ id: uid(), text: r.props.statement }] : [{ id: uid(), text: "" }],
    })),
    education: edu.map((ed) => ({
      id: uid(),
      school: ed.props.org ?? ed.props.title ?? ed.label,
      degree: ed.props.title ?? "",
      field: "",
      location: "",
      start: month(ed.startDate ?? ""),
      end: month(ed.endDate ?? ""),
    })),
    projects: projects.map((p) => ({
      id: uid(),
      name: p.props.title ?? p.label,
      linkLabel: "",
      url: "",
      bullets: p.props.statement ? [{ id: uid(), text: p.props.statement }] : [{ id: uid(), text: "" }],
    })),
    certifications: certs.map((c) => c.props.title ?? c.label),
  };
}

/** The same resume under another name, with ids of its own. */
export const copyOf = (r: SavedResume, name: string): SavedResume => ({ ...structuredClone(r), id: uid(), name, isDefault: false, updatedAt: new Date().toISOString() });

/** One line each in the form; the ids of lines that stay are kept. */
export const toLines = (bullets: EditableBullet[]) => bullets.map((b) => b.text).join("\n");
export const fromLines = (text: string, before: EditableBullet[]): EditableBullet[] => text.split("\n").map((line, i) => ({ id: before[i]?.id ?? uid(), text: line }));

/** What this browser kept, with anything an older version left out filled in. Null when there is nothing usable. */
export function readSaved(raw: string | null): SavedResume[] | null {
  try {
    const kept: unknown = JSON.parse(raw ?? "null");
    if (!Array.isArray(kept)) return null;
    const blank = buildStarterFromProfile(undefined, undefined, []);
    const list = kept.filter((r): r is SavedResume => !!r && typeof r === "object" && typeof (r as SavedResume).id === "string").map((r) => ({ ...blank, ...r, contact: { ...blank.contact, ...r.contact } }));
    return list.length ? list : null;
  } catch {
    return null;
  }
}
