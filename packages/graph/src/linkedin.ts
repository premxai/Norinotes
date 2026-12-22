import JSZip from "jszip";
import { parse } from "csv-parse/sync";
import { extractResumeText } from "./extract.js";
import { heuristicPoints, type DraftPoint } from "./heuristic.js";
import { findSkills, normalizeSkills } from "./skills.js";
import { extractMetrics, normalizeDate } from "./text.js";
import type { ImportedFact } from "./import.js";

const sections = new Map<string, DraftPoint["kind"]>([
  ["positions.csv", "role"], ["education.csv", "education"], ["projects.csv", "project"],
  ["skills.csv", "skill"], ["certifications.csv", "certification"],
]);

function csvPoint(kind: DraftPoint["kind"], row: Record<string, string>): DraftPoint | null {
  const title = row["Title"] || row["Degree Name"] || row["Name"] || row["School Name"];
  if (!title) return null;
  const org = row["Company Name"] || row["School Name"] || row["Authority"] || null;
  const text = row["Description"] || row["Notes"] || title;
  return {
    kind, title: title.slice(0, 200), org, text, sourceQuote: text,
    startDate: normalizeDate(row["Started On"] || row["Start Date"]), endDate: normalizeDate(row["Finished On"] || row["End Date"]),
    skills: kind === "skill" ? normalizeSkills([title]) : text === title ? [] : findSkills(text), scope: {}, metrics: extractMetrics(text),
  };
}

/** Read only career sections, never connections, messages or the rest of the archive. */
export async function linkedinExport(bytes: Uint8Array): Promise<ImportedFact[]> {
  if (Buffer.from(bytes.subarray(0, 5)).toString() === "%PDF-") {
    const { text } = await extractResumeText({ bytes, name: "Profile.pdf", mime: "application/pdf" });
    return heuristicPoints(text.slice(0, 100_000)).map((draft) => {
      const ref = "Profile.pdf";
      if (draft.kind !== "role") return { ref, draft };
      // The parser falls back to the employer/date header when there are no bullets.
      const statement = draft.text === draft.sourceQuote ? draft.title : draft.text;
      return { ref, draft: { ...draft, text: statement, sourceQuote: statement, skills: statement === draft.title ? [] : findSkills(statement) } };
    });
  }
  const archive = await JSZip.loadAsync(bytes);
  const facts: ImportedFact[] = [];
  let remaining = 2_000_000;
  for (const entry of Object.values(archive.files)) {
    const name = entry.name.split("/").pop()!;
    const kind = sections.get(name.toLowerCase());
    if (!kind || entry.dir) continue;
    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      const stream = entry.nodeStream("nodebuffer");
      stream.on("data", (chunk: Buffer) => {
        remaining -= chunk.length;
        if (remaining < 0) {
          stream.pause();
          reject(new Error("Export too large"));
        } else chunks.push(chunk);
      }).on("error", reject).on("end", resolve);
    });
    const rows: Record<string, string>[] = parse(Buffer.concat(chunks), {
      columns: true, bom: true, skip_empty_lines: true, trim: true, max_record_size: 32_768, to: 200,
    });
    for (const row of rows) {
      const draft = csvPoint(kind, row);
      if (draft) facts.push({ draft, ref: name });
    }
  }
  return facts;
}
