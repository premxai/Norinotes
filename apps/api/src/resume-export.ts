import { z } from "zod";
import { closeSharedBrowser, exportResumePdf, ResumeFitError, type ResumeContent } from "@norinote/tailor";
import { HttpError } from "./http.js";

const field = z.string().trim().max(300);
const link = field.refine((s) => !/^[a-z][\w+.-]*:/i.test(s) || /^https?:\/\//i.test(s));
const dates = { start: field.max(40), end: field.max(40), location: field };
const bullets = z.array(z.object({ text: z.string().trim().max(2000) })).max(100);

// Only draft content crosses this boundary. Never trust client weights, IDs or render options.
export const ResumeDraft = z.object({
  fullName: field.min(1),
  contact: z.object({ email: field, phone: field, location: field, linkedin: link, github: link, website: link }),
  summary: z.string().trim().max(5000),
  skills: z.array(z.object({ group: field, items: z.string().trim().max(3000) })).max(40),
  experience: z.array(z.object({ company: field, companyUrl: link, title: field, titleUrl: link, ...dates, bullets })).max(50),
  education: z.array(z.object({ school: field, degree: field, field, ...dates })).max(40),
  projects: z.array(z.object({ name: field, linkLabel: field, url: link, bullets })).max(50),
  certifications: z.array(field).max(150),
}).refine((draft) => JSON.stringify(draft).length <= 64_000, "Shorten this draft before exporting.");

export function draftContent(draft: z.infer<typeof ResumeDraft>): ResumeContent {
  const entries = <T extends { bullets: { text: string }[] }>(prefix: string, rows: T[]) =>
    rows.map((row, i) => ({
      ...row, careerPointId: prefix + i,
      bullets: row.bullets.filter((b) => b.text).map(({ text }, j) => ({
        id: prefix + i + "-" + j, text, weight: 1, careerPointIds: [],
      })),
    }));
  return {
    name: draft.fullName, contact: draft.contact, summary: draft.summary,
    skills: draft.skills.filter((g) => g.items).map((g) => ({
      group: g.group || "Skills", items: g.items.split(",").map((s) => s.trim()).filter(Boolean),
    })),
    experience: entries("role", draft.experience.filter((r) => r.company || r.title)),
    education: draft.education.filter((e) => e.school).map((e, i) => ({ ...e, careerPointId: "edu" + i })),
    projects: entries("project", draft.projects.filter((p) => p.name)),
    certifications: draft.certifications.filter(Boolean),
  };
}

// Bound Chromium memory per API process. Drafts are never queued or written to storage.
let rendering = false;
export async function exportDraft(draft: z.infer<typeof ResumeDraft>) {
  if (rendering) throw new HttpError(503, "The PDF renderer is busy. Try again in a moment.");
  rendering = true;
  try {
    return await exportResumePdf(draftContent(draft));
  } catch (err) {
    if (err instanceof ResumeFitError) throw new HttpError(422, err.message);
    throw err;
  } finally {
    try { await closeSharedBrowser(); } finally { rendering = false; }
  }
}
